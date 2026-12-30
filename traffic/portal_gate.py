"""
Portal lock: only people who open OneView from the NP Digital AI Portal get in
(same scheme as the Content Outline Generator and SEO Internal Linking Tool).

  1. In the portal, "Open agent" goes to /launch/traffic-analysis-tool. The portal checks the Google login
     and redirects here with ?portal_token=<signed, 2-minute token>.
  2. This middleware verifies it, sets an 8-hour signed HttpOnly cookie and reloads without the token.
  3. Anyone opening the public (ngrok / hosted) address directly gets "Access restricted".

Local use stays open: requests made on this computer to http://localhost:8060 (you in the browser,
or Hermes) are not locked. Requests that come through ngrok carry an X-Forwarded-For
header and a public Host, so they are always checked.

Settings (.env):
    AGENT_LAUNCH_SECRET  same value as the portal. While empty, the lock is OFF.
    AGENT_SLUG           traffic-analysis-tool
    PORTAL_URL           https://np-digital-ai-agent-portal.vercel.app
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from http.cookies import CookieError, SimpleCookie
from urllib.parse import parse_qsl, urlencode

TOKEN_PARAM = "portal_token"
COOKIE_NAME = "np_portal_session"
SESSION_SECONDS = 8 * 60 * 60
ALLOWED_DOMAIN = "neilpateldigital.in"
OPEN_PATHS = ("/api/health", "/favicon.ico")
LOCAL_HOSTS = ("localhost", "127.0.0.1", "[::1]")


def _b64d(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _sign(payload: str, secret: str) -> str:
    return _b64e(hmac.new(secret.encode(), payload.encode(), hashlib.sha256).digest())


def check(token: str, secret: str) -> tuple[dict | None, str]:
    """Return (payload, "") when the pass is valid, else (None, short reason). The reason never contains secrets."""
    try:
        payload_b64, signature = token.split(".", 1)
    except ValueError:
        return None, "malformed pass"
    if not hmac.compare_digest(_sign(payload_b64, secret), signature):
        return None, "signature does not match (the portal and OneView use different AGENT_LAUNCH_SECRET values)"
    try:
        payload = json.loads(_b64d(payload_b64))
    except ValueError:
        return None, "unreadable pass"
    if not isinstance(payload, dict):
        return None, "unreadable pass"
    exp = int(payload.get("exp", 0) or 0)
    if exp < time.time():
        return None, f"pass expired {int(time.time() - exp)} seconds ago"
    if not str(payload.get("sub", "")).lower().endswith("@" + ALLOWED_DOMAIN):
        return None, "not a company account"
    return payload, ""


def verify(token: str, secret: str) -> dict | None:
    return check(token, secret)[0]


def make_session(email: str, secret: str) -> str:
    payload = _b64e(json.dumps({"sub": email, "exp": int(time.time()) + SESSION_SECONDS}).encode())
    return f"{payload}.{_sign(payload, secret)}"


def iap_mode() -> bool:
    """ONEVIEW_IAP=1 only on a copy deployed with Cloud Run's built-in Google sign-in (IAP)."""
    return os.environ.get("ONEVIEW_IAP", "").strip() == "1"


def launch_secret() -> str:
    """The shared secret, with spaces, line breaks, quotes and invisible marks (BOM, zero-width) removed,
    which Windows tools sometimes add when the value is saved from a file."""
    raw = os.environ.get("AGENT_LAUNCH_SECRET", "")
    return raw.strip().strip("\ufeff\u200b\"'").strip()


def secret_fingerprint() -> str:
    """Short, one-way fingerprint for logs, so the value in use can be checked without showing it."""
    s = launch_secret()
    return f"len={len(s)} sha256={hashlib.sha256(s.encode()).hexdigest()[:8]}" if s else "not set"


def portal_url() -> str:
    return os.environ.get("PORTAL_URL", "").strip().rstrip("/")


class PortalGateMiddleware:
    """Pure ASGI middleware (keeps file downloads and streaming working)."""

    def __init__(self, app):
        self.app = app

    @staticmethod
    def _headers(scope) -> dict:
        return {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}

    @staticmethod
    def _is_local(scope, headers) -> bool:
        host = headers.get("host", "").split(":")[0].lower()
        client = (scope.get("client") or ("", 0))[0]
        return (host in LOCAL_HOSTS and "x-forwarded-for" not in headers and "x-forwarded-host" not in headers
                and client in ("127.0.0.1", "::1", "localhost", "testclient"))

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        if iap_mode():
            # Separate copy behind Google IAP (Cloud Run --iap): Google signs the person in and only lets
            # company accounts through; IAP sets this header itself, so it is the signed-in person.
            headers = self._headers(scope)
            raw = headers.get("x-goog-authenticated-user-email", "")
            email = raw.split(":", 1)[-1].strip().lower()
            state = scope.setdefault("state", {})
            state["user"], state["local"] = (email or None), False
            if not email:
                return await self._deny(headers, send, "Please sign in with your NP Digital Google account.")
            return await self.app(scope, receive, send)
        secret = launch_secret()
        path = scope.get("path", "/")
        headers = self._headers(scope)
        local = self._is_local(scope, headers)
        state = scope.setdefault("state", {})
        state["user"], state["local"] = None, local
        if local or not secret or path in OPEN_PATHS:
            if not local and secret:
                state["user"] = self._session_email(headers, secret)
            return await self.app(scope, receive, send)

        query = dict(parse_qsl(scope.get("query_string", b"").decode()))
        token = query.pop(TOKEN_PARAM, None)
        if token:
            payload, why = check(token, secret)
            slug = os.environ.get("AGENT_SLUG", "").strip()
            if payload and slug and payload.get("aud") != slug:
                why = f"pass is for '{payload.get('aud')}', this tool is '{slug}'"
                payload = None
            if payload:
                clean = path + (f"?{urlencode(query)}" if query else "")
                cookie = (f"{COOKIE_NAME}={make_session(payload['sub'], secret)}; Max-Age={SESSION_SECONDS}; "
                          "Path=/; HttpOnly; Secure; SameSite=Lax")
                await send({"type": "http.response.start", "status": 303,
                            "headers": [(b"location", clean.encode()), (b"set-cookie", cookie.encode()),
                                        (b"cache-control", b"no-store")]})
                return await send({"type": "http.response.body", "body": b""})
            print(f"[portal_gate] launch pass rejected: {why}", flush=True)
            return await self._deny(headers, send, f"This launch link could not be accepted ({why}). Please open OneView again from the portal.")

        jar = SimpleCookie()
        try:
            jar.load(headers.get("cookie", ""))
        except CookieError:
            pass
        session = jar.get(COOKIE_NAME)
        payload = verify(session.value, secret) if session else None
        if payload:
            state["user"] = str(payload.get("sub", "")).lower()
            return await self.app(scope, receive, send)
        return await self._deny(headers, send, "Please open OneView from the NP Digital AI Portal.")

    @staticmethod
    def _session_email(headers, secret) -> str | None:
        jar = SimpleCookie()
        try:
            jar.load(headers.get("cookie", ""))
        except CookieError:
            return None
        c = jar.get(COOKIE_NAME)
        p = verify(c.value, secret) if c else None
        return str(p.get("sub", "")).lower() if p else None

    async def _deny(self, headers, send, message: str):
        if "text/html" in headers.get("accept", ""):
            link = (f'<a href="{portal_url()}/dashboard" style="display:inline-block;margin-top:20px;padding:10px 18px;'
                    'border-radius:8px;background:#FF5A1F;color:#fff;text-decoration:none;font-weight:600">'
                    'Go to the portal</a>') if portal_url() else ""
            body = ("<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,"
                    "initial-scale=1'><title>Access via portal</title></head><body style='margin:0;min-height:100vh;"
                    "display:grid;place-items:center;background:#0B0D12;color:#F5F7FA;font-family:system-ui,sans-serif;"
                    "text-align:center'><div style='padding:24px'><h1 style='font-size:22px;margin:0 0 8px'>Access restricted</h1>"
                    f"<p style='color:#A3ADBD;margin:0'>{message}</p>{link}</div></body></html>").encode()
            ctype = b"text/html; charset=utf-8"
        else:
            body = json.dumps({"detail": message, "portal_required": True}).encode()
            ctype = b"application/json"
        await send({"type": "http.response.start", "status": 401,
                    "headers": [(b"content-type", ctype), (b"cache-control", b"no-store")]})
        await send({"type": "http.response.body", "body": body})
