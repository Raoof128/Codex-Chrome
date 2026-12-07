"""Authenticated namespace and immutable request-body binding, before live dispatch gates."""

from __future__ import annotations

import hmac
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

import rfc8785

from .validation import ProtocolError, read_request


@dataclass(frozen=True)
class RequestKey:
    scope: Literal["principal", "task"]
    namespace: str
    request_id: str


@dataclass(frozen=True)
class ReplayCheck:
    key: RequestKey
    digest: bytes = field(repr=False)
    disposition: Literal["new", "existing"]


def inspect_request(
    raw: bytes,
    *,
    principal: str,
    installation_key: bytes,
    can_read_task: Callable[[str, str], bool],
    lookup_digest: Callable[[RequestKey], bytes | None],
) -> ReplayCheck:
    """Classify one request in an already authenticated broker context.

    The broker supplies every keyword argument. Run the lookup within the
    broker's atomic admission transaction. 'new' still requires its live gates.
    Requests never supply a credential, principal, digest or trusted callback.
    """
    if not isinstance(principal, str) or not principal:
        raise ProtocolError("CALLER_SCOPE_MISMATCH")
    if not isinstance(installation_key, bytes) or len(installation_key) < 32:
        raise ValueError("A server-managed HMAC key of at least 32 bytes is required.")
    request = read_request(raw)
    if request["method"] == "task.create":
        key = RequestKey("principal", principal, request["requestId"])
    else:
        task_id = request["params"]["taskId"]
        try:
            authorised = can_read_task(principal, task_id)
        except Exception:
            raise ProtocolError("BROKER_UNAVAILABLE") from None
        if authorised is not True:
            raise ProtocolError("CALLER_SCOPE_MISMATCH")
        key = RequestKey("task", task_id, request["requestId"])
    try:
        canonical = rfc8785.dumps(request)
    except rfc8785.CanonicalizationError:
        raise ProtocolError("canonical_domain") from None
    digest = hmac.digest(installation_key, canonical, "sha256")
    try:
        previous = lookup_digest(key)
    except Exception:
        # A failed protection-store read cannot be treated as an unused ID.
        raise ProtocolError("BROKER_UNAVAILABLE") from None
    if previous is None:
        return ReplayCheck(key, digest, "new")
    if not isinstance(previous, bytes) or len(previous) != len(digest):
        raise ProtocolError("invalid_stored_digest")
    if not hmac.compare_digest(digest, previous):
        raise ProtocolError("REQUEST_ID_CONFLICT")
    return ReplayCheck(key, digest, "existing")
