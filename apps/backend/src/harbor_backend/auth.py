"""Loopback token shared with the Electron main process through a mode-0600 file."""

import logging
import os
import secrets
from pathlib import Path

from fastapi import Header, HTTPException, Request

from harbor_backend.config import Settings

logger = logging.getLogger(__name__)


def ensure_token(settings: Settings) -> str:
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    path = settings.data_dir / "auth.token"
    token = settings.token.strip() if settings.token else ""
    if not token and path.is_file():
        token = path.read_text(encoding="utf-8").strip()
    if not token:
        token = secrets.token_urlsafe(32)
    _write_private(path, token)
    return token


def _write_private(path: Path, text: str) -> None:
    """Create the token file as mode 0600 from the start, not after a public write."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    try:
        fd = os.open(path, flags, 0o600)
    except OSError:
        logger.warning("Could not create the local auth token file.")
        raise
    try:
        os.write(fd, text.encode("utf-8"))
    finally:
        os.close(fd)
    try:
        path.chmod(0o600)
    except OSError:
        logger.warning("Could not restrict permissions on the local auth token file.")


def tokens_match(provided: str, expected: str) -> bool:
    if not provided or not expected:
        return False
    try:
        return secrets.compare_digest(provided, expected)
    except Exception:
        return False


def read_bearer(authorization: str | None) -> str:
    if not authorization:
        return ""
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer":
        return ""
    return value.strip()


async def require_token(
    request: Request,
    authorization: str | None = Header(default=None),
) -> None:
    settings: Settings = request.app.state.services.settings
    expected = settings.token or ""
    if tokens_match(read_bearer(authorization), expected):
        return
    raise HTTPException(
        status_code=401,
        detail={"code": "unauthorized", "message": "A local service token is required."},
    )


def token_file(data_dir: Path) -> Path:
    return data_dir / "auth.token"
