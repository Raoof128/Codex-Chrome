"""Bounded Chrome native-messaging frames, also used on the private Unix socket."""

import asyncio
import json
import re
import struct
from typing import Any
from urllib.parse import urlsplit

from . import EXTENSION_ID

MAX_FRAME = 128 * 1024
HEADER = struct.Struct("=I")  # Chrome specifies a native-endian unsigned 32-bit length.
ID = re.compile(r"[A-Za-z0-9_-]{1,100}", re.ASCII)
CODE = re.compile(r"[0-9]{8}", re.ASCII)
EXTENSION_ORIGIN = f"chrome-extension://{EXTENSION_ID}/"


class WireError(ValueError):
    """A frame is malformed, oversized or inappropriate for this connection."""


def decode(data: bytes) -> dict[str, Any]:
    def unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result = dict(pairs)
        if len(result) != len(pairs):
            raise WireError("Duplicate JSON key.")
        return result

    def invalid(_: str) -> None:
        raise WireError("Invalid JSON number.")

    try:
        value = json.loads(
            data.decode("utf-8"), object_pairs_hook=unique, parse_constant=invalid
        )
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise WireError("Invalid JSON message.") from exc
    if type(value) is not dict:
        raise WireError("Expected an object.")
    return value


def encode(value: dict[str, Any]) -> bytes:
    try:
        # Chrome's JSON strings can contain an escaped, isolated UTF-16 unit.
        # Leave that unit escaped while counting all ordinary Unicode as UTF-8.
        data = json.dumps(
            value, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode("utf-8", errors="backslashreplace")
    except (ValueError, RecursionError) as exc:
        raise WireError("Invalid outgoing message.") from exc
    if len(data) > MAX_FRAME:
        raise WireError("Message exceeds the size limit.")
    return data


async def receive(reader: asyncio.StreamReader) -> dict[str, Any]:
    header = await reader.readexactly(HEADER.size)
    (size,) = HEADER.unpack(header)
    if not 0 < size <= MAX_FRAME:
        raise WireError("Invalid frame length.")
    return decode(await reader.readexactly(size))


async def send(writer: asyncio.StreamWriter, value: dict[str, Any]) -> None:
    data = encode(value)
    writer.write(HEADER.pack(len(data)) + data)
    await asyncio.wait_for(writer.drain(), timeout=5)


def is_origin(origin: object) -> bool:
    if not isinstance(origin, str) or len(origin) > 300 or not origin.isascii():
        return False
    if not re.fullmatch(r"https://[a-z0-9.\[\]:-]+", origin, re.ASCII):
        return False
    try:
        parsed = urlsplit(origin)
        host, port = parsed.hostname, parsed.port
    except ValueError:
        return False
    if not host or parsed.username or parsed.password:
        return False
    netloc = f"[{host}]" if ":" in host else host
    if port is not None and port != 443:
        netloc += f":{port}"
    return origin == f"https://{netloc}"


def valid_id(value: object) -> bool:
    return isinstance(value, str) and ID.fullmatch(value) is not None


def valid_text(value: object, limit: int) -> bool:
    if not isinstance(value, str) or not (0 < len(value) <= limit):
        return False
    try:
        # Match the JavaScript string-length limit, including astral characters.
        return value.isprintable() and len(value.encode("utf-16-le")) <= 2 * limit
    except UnicodeError:
        return False


def valid_plain(value: object, limit: int) -> bool:
    """Match reviewed Chrome text, including line feeds and joining marks."""
    if not isinstance(value, str):
        return False
    return valid_text(value.translate({10: 32, 0x200C: 32, 0x200D: 32}), limit)


def valid_fill(value: object) -> bool:
    return valid_plain(value, 32_000)
