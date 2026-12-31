"""
OneView v1 - the original dashboard layout, opened from the NP Digital AI Portal.

    python app.py          ->  http://localhost:8070

Portal lock: on a public address only people who open OneView from the portal get in (off until AGENT_LAUNCH_SECRET
is set; on this computer it is never locked). Admin panel: the super admin and admins turn projects on/off and the
super admin adds/removes admins; everyone else sees only the projects that are on. The on/off list and admins are
the same ones OneView v2 uses (BigQuery dataset npd-mcp-intelligence.oneview).
All numbers come from BigQuery (project npd-mcp-intelligence), read-only, and GA4 live.
"""
from __future__ import annotations

import json
import os
import re

import uvicorn
from fastapi import Body, FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

from traffic import access, ai_insight, bigquery, config, ga4, portal_usage
from traffic.portal_gate import PortalGateMiddleware, iap_mode, launch_secret, portal_url, secret_fingerprint

app = FastAPI(title="OneView v1", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=2000)
# On Cloud Run refuse to start without the portal lock, so client data is never public by accident,
# unless ONEVIEW_PUBLIC=1 is set on purpose (anyone with the address can open it).
print(f"[portal_gate] launch secret {secret_fingerprint()}", flush=True)
if os.getenv("K_SERVICE") and not launch_secret() and not iap_mode() and os.getenv("ONEVIEW_PUBLIC", "").strip() != "1":
    raise RuntimeError("AGENT_LAUNCH_SECRET is not set: OneView will not start on Cloud Run without the portal lock.")
app.add_middleware(PortalGateMiddleware)  # portal lock for a public address; off until AGENT_LAUNCH_SECRET is set
# Usage analytics for the portal's Admin -> Analytics page. Fire-and-forget: never blocks or breaks a request.
app.add_middleware(portal_usage.UsageMiddleware,
                   skip=[r"^/api/gsc/(query|keywords|brand_daily|brand_pages)$", r"^/api/ga4/report$",
                         r"^/api/(me|projects|opened|insight)$"])
app.mount("/static", StaticFiles(directory=config.STATIC_DIR), name="static")


@app.middleware("http")
async def headers(request, call_next):
    r = await call_next(request)
    r.headers["X-Robots-Tag"] = "noindex, nofollow"  # keep client data out of search engines
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "no-referrer"
    return r


@app.get("/", response_class=HTMLResponse)
def index():
    version = str(int(max(f.stat().st_mtime for f in config.STATIC_DIR.glob("*.*"))))
    url = portal_url()
    html = (config.STATIC_DIR / "index.html").read_text(encoding="utf-8").replace("{{VERSION}}", version)
    html = html.replace("{{PORTAL_URL}}", url).replace("{{PORTAL_HIDDEN}}", "" if url else "hidden")
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots():
    return "User-agent: *\nDisallow: /\n"


@app.get("/api/health")
def health():
    return {"ok": True}


def shown(site: str, name: str = "") -> bool:
    text = f"{site} {name}".lower().replace(" ", "").replace("-", "")
    return "all" in config.SITES or any(w in text for w in config.SITES)


def _who(request: Request) -> tuple[str, str]:
    """(email, role) of the person making this request. role: super / admin / user."""
    st = request.scope.get("state", {}) or {}
    email = st.get("user") or ""
    return email, access.role(email, bool(st.get("local")))


def _names() -> dict:
    try:
        return {r["gsc_site"]: r.get("name") or "" for r in bigquery.clients() if r.get("gsc_site")}
    except Exception:  # noqa: BLE001
        return {}


def _allowed(request: Request, site: str) -> bool:
    """Admins can open every project; everyone else only projects that are turned on."""
    names = _names()
    if site not in names or not shown(site, names[site]):
        return False
    return access.is_admin(_who(request)[1]) or access.enabled(site, names[site])


def _error(e: Exception) -> JSONResponse:
    if isinstance(e, bigquery.NotConfigured):
        return JSONResponse({"code": "server_not_connected", "error": "BigQuery is not connected on this server."}, status_code=503)
    if isinstance(e, LookupError):
        return JSONResponse({"code": "tool_error", "error": str(e)}, status_code=404)
    if isinstance(e, (ValueError, TypeError)):
        return JSONResponse({"code": "tool_error", "error": str(e)}, status_code=400)
    print(f"[oneview-v1] {e}", flush=True)  # details stay in the log, not on a public page
    limit = "data limit" in str(e)
    return JSONResponse({"code": "tool_error" if limit else "server_unavailable",
                         "error": str(e) if limit else "The data could not be loaded."}, status_code=502)


def _answer(request: Request, site: str, fn) -> Response:
    """Run one data request for an allowed website. fn returns gzip-compressed JSON."""
    try:
        if not _allowed(request, site):
            return JSONResponse({"code": "tool_error", "error": "This website is not available here."}, status_code=404)
        return Response(content=fn(), media_type="application/json", headers={"Content-Encoding": "gzip"})
    except Exception as e:  # noqa: BLE001
        return _error(e)


def _settings(r: dict) -> dict:
    try:
        return json.loads(r.get("settings") or "{}") or {}
    except ValueError:
        return {}


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)  # no icon file; stops a 404 on every visit


@app.post("/api/opened")
def opened(request: Request, a: dict = Body(...)):
    """The page calls this once each time someone opens a website: one "Opened a website" line in the portal's
    Analytics (the data requests themselves are not counted, so several servers can't log it twice)."""
    site = str(a.get("site") or "")[:300]
    if site and _allowed(request, site):
        portal_usage.track(_who(request)[0], "action", "Viewed website", meta={"site": site}, dedupe_seconds=60)
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    email, r = _who(request)
    if email:
        access.seen(email)
    return {"email": email or ("this computer" if r == "super" else ""), "role": r}


@app.get("/api/projects")
def projects(request: Request):
    try:
        rows = bigquery.clients()
    except Exception as e:  # noqa: BLE001
        return _error(e)
    admin = access.is_admin(_who(request)[1])
    out = []
    for r in rows:
        site, name = r.get("gsc_site"), r.get("name") or ""
        if not site or not shown(site, name):
            continue
        on = access.enabled(site, name)
        if not (admin or on):
            continue
        out.append({"site_url": site, "permission_level": "siteFullUser", "client_id": r["client_id"], "name": r["name"],
                    "settings": _settings(r), "status": r.get("status") or "ready", "progress": r.get("progress"),
                    "loaded_to": r.get("loaded_to"), "has_ga4": r.get("has_ga4") in (True, "true"),
                    "has_data": r.get("has_data") not in (False, "false"), "enabled": on})
    return {"properties": out}


@app.post("/api/gsc/query")
def gsc_query(request: Request, a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(request, site, lambda: bigquery.search_analytics(site, a.get("dimensions", ""), a.get("start_date", ""), a.get("end_date", "")))


@app.post("/api/gsc/keywords")
def gsc_keywords(request: Request, a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(request, site, lambda: bigquery.keywords(
        site, a.get("start_date", ""), a.get("end_date", ""), a.get("compare_start"), a.get("compare_end"), a.get("page"),
        a.get("search") or "", a.get("tab") or "all", a.get("sort") or "dc", a.get("dir") or 1, a.get("offset") or 0,
        a.get("limit") or 25, a.get("brand") or "all", a.get("brand_terms") or []))


@app.post("/api/gsc/brand_daily")
def gsc_brand_daily(request: Request, a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(request, site, lambda: bigquery.brand_daily(site, a.get("start_date", ""), a.get("end_date", ""),
                                                      a.get("compare_start"), a.get("compare_end"), a.get("brand_terms") or []))


@app.post("/api/gsc/brand_pages")
def gsc_brand_pages(request: Request, a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(request, site, lambda: bigquery.brand_pages(site, a.get("start_date", ""), a.get("end_date", ""), a.get("compare_start"),
                                                      a.get("compare_end"), a.get("brand") or "brand", a.get("brand_terms") or []))


@app.post("/api/gsc/keyword_history")
def gsc_keyword_history(request: Request, a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(request, site, lambda: bigquery.keyword_history(site, a.get("query", ""), a.get("start_date", ""), a.get("end_date", "")))


@app.post("/api/ga4/report")
def ga4_report(request: Request, a: dict = Body(...)):
    """GA4 numbers for exactly the chosen dates, read live from GA4 so they match the GA4 reports."""
    day = re.compile(r"\d{4}-\d{2}-\d{2}")
    ok = lambda f: bool(day.fullmatch(str(a.get(f) or "")))
    if not (ok("start_date") and ok("end_date")):
        return JSONResponse({"code": "tool_error", "error": "Missing or bad dates."}, status_code=400)
    two = ok("compare_start") and ok("compare_end")
    site = a.get("site_url", "")
    try:
        if not _allowed(request, site):
            return JSONResponse({"code": "tool_error", "error": "This website is not available here."}, status_code=404)
        r = ga4.report(site, a["start_date"], a["end_date"], a["compare_start"] if two else None, a["compare_end"] if two else None)
        if not r.get("connected") and r.get("detail"):
            print(f"[ga4] {site}: {r['detail']}", flush=True)  # details stay in the log, not on a public page
            r = {k: v for k, v in r.items() if k != "detail"}
        return r
    except Exception as e:  # noqa: BLE001
        return _error(e)


@app.post("/api/insight")
def insight(request: Request, a: dict = Body(...)):
    """ProtoAI insight (4-5 points) for one website + dates: a saved one if there is one, else written once."""
    k = a.get("key") if isinstance(a.get("key"), dict) else {}
    day = re.compile(r"\d{4}-\d{2}-\d{2}")
    good = all(day.fullmatch(str(k.get(f) or "")) for f in ("start", "end")) and all(
        not k.get(f) or day.fullmatch(str(k[f])) for f in ("cstart", "cend", "fresh"))
    if not good:
        return JSONResponse({"status": "error", "message": "Missing or bad dates."}, status_code=400)
    if any(len(str(k.get(f) or "")) > 2000 for f in ai_insight.FILTERS):
        return JSONResponse({"status": "error", "message": "Too much data."}, status_code=400)
    summary = a.get("summary") if isinstance(a.get("summary"), dict) else None
    if summary and len(json.dumps(summary)) > 60000:
        return JSONResponse({"status": "error", "message": "Too much data."}, status_code=400)
    try:
        if not _allowed(request, k.get("site", "")):
            return JSONResponse({"status": "error", "message": "This website is not available here."}, status_code=404)
        res = ai_insight.insight(k, summary, a.get("generate") is True, a.get("update") is True)
        st = res.get("status") if isinstance(res, dict) else None
        if st in ("new", "saved"):  # a check that finds nothing ("missing") is not an insight request
            portal_usage.track(_who(request)[0], "action", "POST /api/insight" if st == "new" else "Viewed saved AI insight",
                               meta={"site": k.get("site", "")})
        return res
    except Exception as e:  # noqa: BLE001
        return _error(e)


@app.get("/api/admin/projects")
def admin_projects(request: Request):
    """Every project in BigQuery with its on/off state (admins only)."""
    _, r = _who(request)
    if not access.is_admin(r):
        return JSONResponse({"error": "Admins only."}, status_code=403)
    try:
        rows = bigquery.clients()
    except Exception as e:  # noqa: BLE001
        return _error(e)
    out = []
    for c in rows:
        site = c.get("gsc_site")
        if not site:
            continue
        rec = access.project_record(site) or {}
        out.append({"site": site, "name": c.get("name") or "", "status": c.get("status") or "ready",
                    "has_data": c.get("has_data") not in (False, "false"),
                    "enabled": access.enabled(site, c.get("name") or ""), "by": rec.get("by", ""), "at": rec.get("at", "")})
    return {"projects": out, "role": r, "warning": access.last_error()}


@app.post("/api/admin/projects")
def admin_set_project(request: Request, a: dict = Body(...)):
    email, r = _who(request)
    if not access.is_admin(r):
        return JSONResponse({"error": "Admins only."}, status_code=403)
    site = str(a.get("site", ""))
    if site not in _names():
        return JSONResponse({"error": "Unknown project."}, status_code=400)
    try:
        access.set_project(site, bool(a.get("enabled")), email or "this computer")
    except Exception as e:  # noqa: BLE001
        return _error(e)
    return {"ok": True, "site": site, "enabled": access.enabled(site)}


@app.get("/api/admin/admins")
def admin_list(request: Request):
    _, r = _who(request)
    if r != "super":
        return JSONResponse({"error": "Super admin only."}, status_code=403)
    return {"admins": access.admins()}


@app.get("/api/admin/people")
def admin_people(request: Request):
    """Company emails that have opened OneView, for the add-admin suggestions (super admin only)."""
    _, r = _who(request)
    if r != "super":
        return JSONResponse({"error": "Super admin only."}, status_code=403)
    return {"people": access.people()}


@app.post("/api/admin/admins")
def admin_change(request: Request, a: dict = Body(...)):
    email, r = _who(request)
    if r != "super":
        return JSONResponse({"error": "Super admin only."}, status_code=403)
    target = str(a.get("email", "")).strip().lower()
    if not access.valid_email(target):
        return JSONResponse({"error": f"Use a @{access.DOMAIN} email address."}, status_code=400)
    if target == access.SUPER_ADMIN:
        return JSONResponse({"error": "The super admin cannot be changed here."}, status_code=400)
    try:
        access.set_admin(target, a.get("action") != "remove", email or "this computer")
    except Exception as e:  # noqa: BLE001
        return _error(e)
    return {"ok": True, "admins": access.admins()}


if __name__ == "__main__":
    print(f"\n  OneView v1 running at  http://localhost:{config.PORT}   (Ctrl+C to stop)\n")
    uvicorn.run(app, host="127.0.0.1", port=config.PORT, log_level="warning")
