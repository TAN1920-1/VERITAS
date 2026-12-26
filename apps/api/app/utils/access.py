"""Shared authorization helpers for submission-scoped resources."""

from typing import Any, Dict

from app.core.errors import VeritasError

PRIVILEGED_ROLES = {"faculty", "admin"}


def is_privileged(user: Dict[str, Any]) -> bool:
    return user.get("role") in PRIVILEGED_ROLES


def ensure_submission_access(user: Dict[str, Any], submission: Dict[str, Any]) -> None:
    """Allow privileged users and the owning student; deny everyone else."""
    if is_privileged(user):
        return
    owner = str(submission.get("user_id") or "")
    if owner and owner == str(user["_id"]):
        return
    raise VeritasError(
        "You do not have access to this submission.",
        status_code=403,
        code="FORBIDDEN",
    )
