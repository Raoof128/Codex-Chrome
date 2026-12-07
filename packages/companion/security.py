"""Local enrollment, authenticated Unix transports and the single-owner lock."""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
from pathlib import Path
import secrets
import ssl
import stat
import subprocess
import tempfile

DEFAULT_STATE = Path.home() / ".local" / "state" / "codex-chrome-companion"
CLIENTS = ("terminal", "desktop")
ROLES = {"terminal": "executor", "desktop": "executor", "control": "control"}


def checked(path: Path, kind: int = stat.S_IFREG) -> Path:
    info = path.lstat()
    if (
        stat.S_IFMT(info.st_mode) != kind
        or info.st_uid != os.getuid()
        or info.st_mode & 0o077
    ):
        raise PermissionError(f"Expected private, user-owned {path.name}")
    return path


def directory(path: Path) -> Path:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    return checked(path, stat.S_IFDIR)


def lock_fd(state: Path, name: str, *, blocking: bool) -> int:
    checked(state, stat.S_IFDIR)
    fd = os.open(state / name, os.O_NOFOLLOW | os.O_RDWR | os.O_CREAT, 0o600)
    try:
        info = os.fstat(fd)
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid != os.getuid()
            or info.st_mode & 0o077
            or info.st_nlink != 1
        ):
            raise PermissionError("Unsafe lock file")
        fcntl.flock(fd, fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
        return fd
    except BaseException:
        os.close(fd)
        raise


def identity(state: Path) -> Path:
    checked(state, stat.S_IFDIR)
    return checked(state / "identity", stat.S_IFDIR)


def _openssl(cwd: Path, *args: str) -> None:
    subprocess.run(
        ["/usr/bin/openssl", *args],
        cwd=cwd,
        check=True,
        env={"PATH": "/usr/bin:/bin"},
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        timeout=12,
    )


def _mint(staging: Path, enrollment: Path) -> None:
    # LibreSSL can encode explicit EC parameters through req -newkey. Generate
    # named-curve keys separately for interoperability with strict TLS clients.
    def new_key(name: str) -> None:
        _openssl(
            staging,
            "ecparam",
            "-name",
            "prime256v1",
            "-param_enc",
            "named_curve",
            "-genkey",
            "-noout",
            "-out",
            name,
        )

    new_key("ca.key")
    _openssl(
        staging,
        "req",
        "-new",
        "-x509",
        "-key",
        "ca.key",
        "-days",
        "3650",
        "-sha256",
        "-subj",
        "/CN=Companion installation",
        "-out",
        "ca.pem",
        "-addext",
        "basicConstraints=critical,CA:TRUE,pathlen:0",
        "-addext",
        "keyUsage=critical,keyCertSign,cRLSign",
        "-addext",
        "subjectKeyIdentifier=hash",
    )
    enrollment.joinpath("ca.pem").write_bytes((staging / "ca.pem").read_bytes())
    peers = {}
    for name in ("server", *ROLES):
        server = name == "server"
        new_key("leaf.key")
        _openssl(
            staging,
            "req",
            "-new",
            "-key",
            "leaf.key",
            "-sha256",
            "-subj",
            f"/CN={name}",
            "-out",
            "leaf.csr",
        )
        extensions = [
            "basicConstraints=critical,CA:FALSE",
            "keyUsage=critical,digitalSignature",
            "subjectKeyIdentifier=hash",
            "authorityKeyIdentifier=keyid",
            "extendedKeyUsage=" + ("serverAuth" if server else "clientAuth"),
        ]
        if server:
            extensions.append("subjectAltName=DNS:localhost")
        (staging / "extensions").write_text("\n".join(extensions) + "\n")
        _openssl(
            staging,
            "x509",
            "-req",
            "-in",
            "leaf.csr",
            "-CA",
            "ca.pem",
            "-CAkey",
            "ca.key",
            "-set_serial",
            "0x" + secrets.token_hex(16),
            "-days",
            "825",
            "-sha256",
            "-extfile",
            "extensions",
            "-out",
            "leaf.pem",
        )
        pem = (staging / "leaf.pem").read_bytes()
        (enrollment / f"{name}.pem").write_bytes(
            pem + (staging / "leaf.key").read_bytes()
        )
        if not server:
            fingerprint = hashlib.sha256(
                ssl.PEM_cert_to_DER_cert(pem.decode())
            ).hexdigest()
            peers[fingerprint] = {"principal": name, "role": ROLES[name]}
    (enrollment / "peers.json").write_text(json.dumps(peers))
    (enrollment / "replay.key").write_bytes(secrets.token_bytes(32))
    for item in enrollment.iterdir():
        item.chmod(0o600)


def _test_pair(server: ssl.SSLContext, client: ssl.SSLContext) -> bytes:
    inbound_server, outbound_server = ssl.MemoryBIO(), ssl.MemoryBIO()
    inbound_client, outbound_client = ssl.MemoryBIO(), ssl.MemoryBIO()
    ends = [
        client.wrap_bio(inbound_client, outbound_client, server_hostname="localhost"),
        server.wrap_bio(inbound_server, outbound_server, server_side=True),
    ]
    done = [False, False]
    for _ in range(12):
        for i, (source, destination) in enumerate(
            ((outbound_client, inbound_server), (outbound_server, inbound_client))
        ):
            if not done[i]:
                try:
                    ends[i].do_handshake()
                    done[i] = True
                except ssl.SSLWantReadError:
                    pass
            if source.pending:
                destination.write(source.read())
        if all(done):
            return ends[1].getpeercert(binary_form=True)
    raise ValueError("Local credential self-check did not complete")


def setup(state: Path) -> None:
    directory(state)
    fd = lock_fd(state, "setup.lock", blocking=True)
    try:
        target = state / "identity"
        if not os.path.lexists(target):
            # Publish only the enrolled leaf credentials. The signing key stays ephemeral.
            with tempfile.TemporaryDirectory(dir=state, prefix=".setup-") as temp:
                staging = Path(temp)
                enrollment = directory(staging / "enrollment")
                _mint(staging, enrollment)
                # A crash after publication must never leave a signing key
                # capable of issuing credentials for this installation.
                (staging / "ca.key").unlink()
                (staging / "leaf.key").unlink()
                enrollment.rename(target)
        folder = identity(state)
        for item in [
            "ca.pem",
            "replay.key",
            "peers.json",
            "server.pem",
            *(f"{name}.pem" for name in ROLES),
        ]:
            checked(folder / item)
        if len((folder / "replay.key").read_bytes()) != 32:
            raise ValueError("Invalid installation key")
        server = server_context(state)
        peers = json.loads((folder / "peers.json").read_bytes())
        for name, role in ROLES.items():
            cert = _test_pair(server, client_context(state, folder / f"{name}.pem"))
            if peers.get(hashlib.sha256(cert).hexdigest()) != {
                "principal": name,
                "role": role,
            }:
                raise ValueError("Credential role mismatch")
    finally:
        os.close(fd)


def server_context(state: Path) -> ssl.SSLContext:
    folder = identity(state)
    context = ssl.create_default_context(
        ssl.Purpose.CLIENT_AUTH, cafile=checked(folder / "ca.pem")
    )
    context.minimum_version = ssl.TLSVersion.TLSv1_3
    context.verify_mode = ssl.CERT_REQUIRED
    context.load_cert_chain(checked(folder / "server.pem"))
    return context


def client_context(state: Path, credential: Path) -> ssl.SSLContext:
    folder = identity(state)
    context = ssl.create_default_context(cafile=checked(folder / "ca.pem"))
    context.minimum_version = ssl.TLSVersion.TLSv1_3
    context.load_cert_chain(checked(credential))
    return context
