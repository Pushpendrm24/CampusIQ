from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..config import settings
from ..security import (
    SESSION_COOKIE,
    authenticated_session,
    create_admin_session,
    credentials_configured,
    require_admin_request,
    revoke_session,
    verify_admin_credentials,
)

router = APIRouter(prefix="/api/auth", tags=["admin-auth"])

FAILURE_LIMIT = 5
FAILURE_WINDOW_SECONDS = 15 * 60
_attempts: dict[str, deque[float]] = defaultdict(deque)
_attempt_lock = threading.Lock()


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=1024)


def _client_key(request: Request) -> str:
    # Do not trust forwarded headers unless a trusted proxy is explicitly configured.
    return request.client.host if request.client else "unknown"


def _check_rate_limit(key: str) -> int:
    now = time.monotonic()
    with _attempt_lock:
        attempts = _attempts[key]
        while attempts and attempts[0] <= now - FAILURE_WINDOW_SECONDS:
            attempts.popleft()
        if len(attempts) >= FAILURE_LIMIT:
            return max(1, int(FAILURE_WINDOW_SECONDS - (now - attempts[0])))
    return 0


def _record_failure(key: str) -> None:
    now = time.monotonic()
    with _attempt_lock:
        attempts = _attempts[key]
        while attempts and attempts[0] <= now - FAILURE_WINDOW_SECONDS:
            attempts.popleft()
        attempts.append(now)


def _clear_failures(key: str) -> None:
    with _attempt_lock:
        _attempts.pop(key, None)


@router.get("/session")
def get_session(request: Request) -> dict[str, object]:
    session = authenticated_session(request.cookies.get(SESSION_COOKIE))
    if session is None:
        return {"authenticated": False, "csrf_token": None}
    return {
        "authenticated": True,
        "csrf_token": session.csrf_token,
        "expires_at": session.expires_at.replace(tzinfo=timezone.utc).isoformat(),
    }


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response) -> dict[str, object]:
    if not credentials_configured():
        raise HTTPException(
            status_code=503,
            detail=(
                "Admin login is not configured. Set CAMPIQ_ADMIN_USERNAME and "
                "CAMPIQ_ADMIN_PASSWORD (at least 12 characters)."
            ),
        )
    key = _client_key(request)
    retry_after = _check_rate_limit(key)
    if retry_after:
        raise HTTPException(
            status_code=429,
            detail="Too many login attempts. Try again later.",
            headers={"Retry-After": str(retry_after)},
        )
    if not verify_admin_credentials(payload.username, payload.password):
        _record_failure(key)
        raise HTTPException(status_code=401, detail="Invalid username or password.")
    _clear_failures(key)
    token, csrf_token, expires_at = create_admin_session()
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=settings.session_ttl_hours * 60 * 60,
        expires=expires_at,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    return {
        "authenticated": True,
        "csrf_token": csrf_token,
        "expires_at": expires_at.isoformat(),
    }


@router.post("/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    require_admin_request(request)
    revoke_session(request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(
        key=SESSION_COOKIE,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )
    return {"authenticated": False}
