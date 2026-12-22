"""GA4 numbers for OneView, read live from the Google Analytics Data API.

Why live and not from BigQuery: GA4 estimates sessions and users, so adding up stored daily or
per-channel rows gives a total that can differ slightly from what GA4 shows. Asking GA4 for exactly
the dates on screen, one breakdown per request (the same way GA4's own reports do), gives the same
numbers as the GA4 interface:
  - totals        = GA4 > Reports > Acquisition > Traffic acquisition, total row
  - channels      = the same report, one row per "Session default channel group"
  - landing pages = GA4 > Reports > Engagement > Landing page
  - device / country / daily = the matching GA4 breakdowns
Only difference that can exist: when a site has a hostname filter (one GA4 property shared by several
websites). The answer then says which hostname, so the same filter can be used in GA4.

Logins: each Google account's saved GA4 login (read-only), the same files the loader uses:
  LOGINS_DIR/<account>/ga4.json (Cloud Run secrets) or the Proto laptop paths.
Answers are kept for CACHE_SECONDS so the page stays fast and GA4 quota is not used up.
"""
from __future__ import annotations

import os
import threading
import time

import requests
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials

from . import bigquery

QUOTA_PROJECT = os.getenv("GA4_QUOTA_PROJECT", "proto-ga4-mcp")
CACHE_SECONDS = int(os.getenv("GA4_CACHE_SECONDS", "1800"))
API = "https://analyticsdata.googleapis.com/v1beta/properties/{}:batchRunReports"

_lock = threading.Lock()
_creds: dict[str, Credentials] = {}
_cache: dict[tuple, tuple[float, dict]] = {}


def _login_file(account: str) -> str:
    d = os.getenv("LOGINS_DIR")
    if d:
        return os.path.join(d, account, "ga4.json")
    la, ad = os.getenv("LOCALAPPDATA", ""), os.getenv("APPDATA", "")
    if account == "proto":
        return rf"{ad}\gcloud\application_default_credentials.json"
    return rf"D:\Proto\mcp\ga4\{account}\application_default_credentials.json"


def _token(account: str) -> str:
    with _lock:
        c = _creds.get(account)
        if c is None:
            path = _login_file(account)
            if not os.path.exists(path):
                raise LookupError(f"no GA4 login for account '{account}'")
            c = _creds[account] = Credentials.from_authorized_user_file(path)
        if not c.valid:
            c.refresh(Request())
        return c.token


def site_info(site: str) -> dict | None:
    """GA4 property, login account and hostname filter for one website (from registry.sites)."""
    rows = bigquery.cached(("ga4_sites",), lambda: bigquery.query(
        f"SELECT gsc_site, ga4_property, ga4_account, ga4_host FROM `{bigquery.PROJECT}.registry.sites` "
        f"WHERE active AND ga4_property IS NOT NULL"))
    for r in rows:
        if r.get("gsc_site") == site and r.get("ga4_property") and r.get("ga4_account"):
            return r
    return None


def _req(dims: list[str], metrics: list[str], ranges: list[dict], host: str | None, limit: int = 10000,
         order_metric: str | None = None) -> dict:
    body = {"dateRanges": ranges, "dimensions": [{"name": d} for d in dims],
            "metrics": [{"name": m} for m in metrics], "limit": limit, "keepEmptyRows": False}
    if host:
        body["dimensionFilter"] = {"filter": {"fieldName": "hostName", "stringFilter": {"matchType": "EXACT", "value": host}}}
    if order_metric:
        body["orderBys"] = [{"metric": {"metricName": order_metric}, "desc": True}]
    return body


TOTAL_METRICS = ["sessions", "engagedSessions", "engagementRate", "keyEvents", "totalRevenue", "activeUsers"]
ROW_METRICS = ["sessions", "engagedSessions", "engagementRate", "keyEvents", "totalRevenue"]


def _rows(rep: dict, n_dims: int, two_ranges: bool) -> list[dict]:
    """Rows as {"key": (dims...), "range": 0|1, "m": [metrics...]}. With two date ranges GA4 adds a
    'dateRange' dimension at the end."""
    out = []
    for r in rep.get("rows", []) or []:
        dv = [x.get("value", "") for x in r.get("dimensionValues", [])]
        mv = [float(x.get("value") or 0) for x in r.get("metricValues", [])]
        rng = 0
        if two_ranges:
            rng = 1 if dv[-1] == "compare" else 0
            dv = dv[:-1]
        out.append({"key": tuple(dv[:n_dims]), "range": rng, "m": mv})
    return out


def _metrics_dict(names: list[str], vals: list[float] | None) -> dict | None:
    if vals is None:
        return None
    return {n: v for n, v in zip(names, vals)}


def _pairs(rows: list[dict], names: list[str]) -> list[dict]:
    """Merge current + compare rows that share a key."""
    by: dict[tuple, dict] = {}
    for r in rows:
        e = by.setdefault(r["key"], {"key": list(r["key"]), "now": None, "before": None})
        e["now" if r["range"] == 0 else "before"] = _metrics_dict(names, r["m"])
    return list(by.values())


def report(site: str, start: str, end: str, cstart: str | None = None, cend: str | None = None) -> dict:
    """Everything the GA4 tab and the AI insight need, for exactly these dates."""
    info = site_info(site)
    if not info:
        return {"connected": False, "reason": "no_property"}
    key = (site, start, end, cstart or "", cend or "")
    now = time.time()
    hit = _cache.get(key)
    if hit and now - hit[0] < CACHE_SECONDS:
        return hit[1]

    prop, acct, host = str(info["ga4_property"]), str(info["ga4_account"]), (info.get("ga4_host") or None)
    two = bool(cstart and cend)
    cur = {"startDate": start, "endDate": end, "name": "current"}
    ranges = [cur] + ([{"startDate": cstart, "endDate": cend, "name": "compare"}] if two else [])
    batch1 = [
        _req([], TOTAL_METRICS, ranges, host),
        _req(["sessionPrimaryChannelGroup"], ROW_METRICS, ranges, host, order_metric="sessions"),
        _req(["date", "sessionPrimaryChannelGroup"], ["sessions"], [cur], host, limit=100000),
        _req(["date"], ["sessions"], [cur], host, limit=100000),
        _req(["deviceCategory"], ["sessions"], ranges, host, order_metric="sessions"),
    ]
    batch2 = [
        _req(["country"], ["sessions"], ranges, host, limit=40, order_metric="sessions"),
        _req(["landingPagePlusQueryString"], ROW_METRICS, [cur], host, limit=25, order_metric="sessions"),
    ]
    if two:  # comparison dates, day by day (dotted lines in the chart)
        cmp_range = {"startDate": cstart, "endDate": cend, "name": "compare"}
        batch2 += [_req(["date", "sessionPrimaryChannelGroup"], ["sessions"], [cmp_range], host, limit=100000),
                   _req(["date"], ["sessions"], [cmp_range], host, limit=100000)]
    try:
        tok = _token(acct)
    except LookupError:
        return {"connected": False, "reason": "no_login"}
    except Exception as e:  # noqa: BLE001
        return {"connected": False, "reason": "login_error", "detail": str(e)[:200]}

    def run(reqs):
        r = requests.post(API.format(prop), json={"requests": reqs}, timeout=60,
                          headers={"Authorization": f"Bearer {tok}", "x-goog-user-project": QUOTA_PROJECT})
        if r.status_code >= 400:
            raise RuntimeError(f"GA4 {r.status_code}: {r.text[:300]}")
        return r.json().get("reports", [])

    try:
        r1, r2 = run(batch1), run(batch2)
    except Exception as e:  # noqa: BLE001
        return {"connected": False, "reason": "api_error", "detail": str(e)[:300]}

    tot = _rows(r1[0], 0, two)
    totals = {"now": None, "before": None}
    for r in tot:
        totals["now" if r["range"] == 0 else "before"] = _metrics_dict(TOTAL_METRICS, r["m"])
    if totals["now"] is None:
        totals["now"] = {m: 0.0 for m in TOTAL_METRICS}

    daily: dict[str, dict] = {}
    for r in _rows(r1[2], 2, False):
        d, ch = r["key"]
        daily.setdefault(d, {})[ch] = r["m"][0]
    day_total = {r["key"][0]: r["m"][0] for r in _rows(r1[3], 1, False)}

    def by_day(rep_ch, rep_tot):
        d: dict[str, dict] = {}
        for r in _rows(rep_ch, 2, False):
            d.setdefault(r["key"][0], {})[r["key"][1]] = r["m"][0]
        t = {r["key"][0]: r["m"][0] for r in _rows(rep_tot, 1, False)}
        return [{"date": f"{k[:4]}-{k[4:6]}-{k[6:]}", "total": t.get(k, sum(v.values())), "channels": v} for k, v in sorted(d.items())]

    out = {
        "connected": True,
        "property": prop,
        "host_filter": host,
        "currency": (r1[0].get("metadata") or {}).get("currencyCode"),
        "time_zone": (r1[0].get("metadata") or {}).get("timeZone"),
        "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "start": start, "end": end, "cstart": cstart if two else None, "cend": cend if two else None,
        "totals": totals,
        "channels": _pairs(_rows(r1[1], 1, two), ROW_METRICS),
        "daily": [{"date": f"{d[:4]}-{d[4:6]}-{d[6:]}", "total": day_total.get(d, sum(v.values())), "channels": v}
                  for d, v in sorted(daily.items())],
        "daily_compare": by_day(r2[2], r2[3]) if two and len(r2) >= 4 else [],
        "devices": _pairs(_rows(r1[4], 1, two), ["sessions"]),
        "countries": _pairs(_rows(r2[0], 1, two), ["sessions"]),
        "landing_pages": [{"page": r["key"][0], **_metrics_dict(ROW_METRICS, r["m"])} for r in _rows(r2[1], 1, False)],
    }
    _cache[key] = (now, out)
    if len(_cache) > 500:
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:100]:
            _cache.pop(k, None)
    return out
