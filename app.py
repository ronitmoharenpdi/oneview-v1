"""
OneView v1 - the original dashboard layout, opened directly by link.

    python app.py          ->  http://localhost:8070

No login, no admin panel and no portal: anyone with the address can open it, and it shows every website in BigQuery unless
SITES is set (see traffic/config.py). All numbers come from BigQuery (project npd-mcp-intelligence), read-only.
OneView v2 (portal version) is a separate repo and a separate Cloud Run service.
"""
from __future__ import annotations

import json
import re

import uvicorn
from fastapi import Body, FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

from traffic import ai_insight, bigquery, config, ga4

app = FastAPI(title="OneView v1", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=2000)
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
    html = (config.STATIC_DIR / "index.html").read_text(encoding="utf-8").replace("{{VERSION}}", version)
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


def _allowed(site: str) -> bool:
    return any(c.get("gsc_site") == site and shown(site, c.get("name") or "") for c in bigquery.clients())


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


def _answer(site: str, fn) -> Response:
    """Run one data request for an allowed website. fn returns gzip-compressed JSON."""
    try:
        if not _allowed(site):
            return JSONResponse({"code": "tool_error", "error": "This website is not available here."}, status_code=404)
        return Response(content=fn(), media_type="application/json", headers={"Content-Encoding": "gzip"})
    except Exception as e:  # noqa: BLE001
        return _error(e)


def _settings(r: dict) -> dict:
    try:
        return json.loads(r.get("settings") or "{}") or {}
    except ValueError:
        return {}


@app.get("/api/projects")
def projects():
    try:
        rows = bigquery.clients()
    except Exception as e:  # noqa: BLE001
        return _error(e)
    return {"properties": [{"site_url": r["gsc_site"], "permission_level": "siteFullUser", "client_id": r["client_id"],
                            "name": r["name"], "settings": _settings(r), "status": r.get("status") or "ready",
                            "progress": r.get("progress"), "loaded_to": r.get("loaded_to"), "has_ga4": r.get("has_ga4") in (True, "true"),
                            "has_data": r.get("has_data") not in (False, "false")}
                           for r in rows if r.get("gsc_site") and shown(r["gsc_site"], r.get("name") or "")]}


@app.post("/api/gsc/query")
def gsc_query(a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(site, lambda: bigquery.search_analytics(site, a.get("dimensions", ""), a.get("start_date", ""), a.get("end_date", "")))


@app.post("/api/gsc/keywords")
def gsc_keywords(a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(site, lambda: bigquery.keywords(
        site, a.get("start_date", ""), a.get("end_date", ""), a.get("compare_start"), a.get("compare_end"), a.get("page"),
        a.get("search") or "", a.get("tab") or "all", a.get("sort") or "dc", a.get("dir") or 1, a.get("offset") or 0,
        a.get("limit") or 25, a.get("brand") or "all", a.get("brand_terms") or []))


@app.post("/api/gsc/brand_daily")
def gsc_brand_daily(a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(site, lambda: bigquery.brand_daily(site, a.get("start_date", ""), a.get("end_date", ""),
                                                      a.get("compare_start"), a.get("compare_end"), a.get("brand_terms") or []))


@app.post("/api/gsc/brand_pages")
def gsc_brand_pages(a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(site, lambda: bigquery.brand_pages(site, a.get("start_date", ""), a.get("end_date", ""), a.get("compare_start"),
                                                      a.get("compare_end"), a.get("brand") or "brand", a.get("brand_terms") or []))


@app.post("/api/gsc/keyword_history")
def gsc_keyword_history(a: dict = Body(...)):
    site = a.get("site_url", "")
    return _answer(site, lambda: bigquery.keyword_history(site, a.get("query", ""), a.get("start_date", ""), a.get("end_date", "")))


@app.post("/api/ga4/report")
def ga4_report(a: dict = Body(...)):
    """GA4 numbers for exactly the chosen dates, read live from GA4 so they match the GA4 reports."""
    day = re.compile(r"\d{4}-\d{2}-\d{2}")
    ok = lambda f: bool(day.fullmatch(str(a.get(f) or "")))
    if not (ok("start_date") and ok("end_date")):
        return JSONResponse({"code": "tool_error", "error": "Missing or bad dates."}, status_code=400)
    two = ok("compare_start") and ok("compare_end")
    site = a.get("site_url", "")
    try:
        if not _allowed(site):
            return JSONResponse({"code": "tool_error", "error": "This website is not available here."}, status_code=404)
        r = ga4.report(site, a["start_date"], a["end_date"], a["compare_start"] if two else None, a["compare_end"] if two else None)
        if not r.get("connected") and r.get("detail"):
            print(f"[ga4] {site}: {r['detail']}", flush=True)  # details stay in the log, not on a public page
            r = {k: v for k, v in r.items() if k != "detail"}
        return r
    except Exception as e:  # noqa: BLE001
        return _error(e)


@app.post("/api/insight")
def insight(a: dict = Body(...)):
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
        if not _allowed(k.get("site", "")):
            return JSONResponse({"status": "error", "message": "This website is not available here."}, status_code=404)
        return ai_insight.insight(k, summary, a.get("generate") is True, a.get("update") is True)
    except Exception as e:  # noqa: BLE001
        return _error(e)


if __name__ == "__main__":
    print(f"\n  OneView v1 running at  http://localhost:{config.PORT}   (Ctrl+C to stop)\n")
    uvicorn.run(app, host="127.0.0.1", port=config.PORT, log_level="warning")
