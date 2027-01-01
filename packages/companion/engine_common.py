"""Domain identifiers and redacted executor refusals."""

import secrets

FAMILIES = ("dashboard_lookup", "structured_record_update", "semantic_ui_regression")


def ident(prefix: str) -> str:
    return prefix + "-" + secrets.token_hex(12)


class Refusal(ValueError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def failure(code: str) -> dict:
    error = {
        "code": code,
        "message": code.replace("_", " ").capitalize() + ".",
        "retryPolicy": "never",
        "contextRefresh": "required",
        "effectDisposition": "none_dispatched",
    }
    if code == "UNCERTAIN_EFFECT_BLOCK":
        error.update(
            retryPolicy="reconcile_before_mutation", effectDisposition="possible"
        )
    if code == "QUEUE_FULL":
        error.update(retryPolicy="retry_after", retryAfterMs=250)
    if code == "CONNECTION_NOT_QUIESCENT":
        error["retryPolicy"] = "wait_for_quiescence"
    return {"error": error}
