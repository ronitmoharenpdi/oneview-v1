"""Read-only BigQuery access for the dashboard.

Data comes from the Traffic Analysis datasets built by the Hermes load jobs:
  registry.clients                  -> which clients are loaded (the Project dropdown)
  client_<id>.vw_site_daily         -> site totals per day (16 months)
  client_<id>.gsc_page_daily        -> page per day
  client_<id>.gsc_page_query_daily  -> page x keyword per day

Credentials: Google "application default credentials" - on the laptop the gcloud login
(%APPDATA%/gcloud/application_default_credentials.json), on a server a service account file set in
GOOGLE_APPLICATION_CREDENTIALS. The account needs BigQuery Data Viewer + Job User on the project.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import datetime as _dt
import os
import re
import threading
import time
from pathlib import Path

import google.auth
import requests
from google.auth.transport.requests import Request

PROJECT = os.getenv("BQ_PROJECT", "npd-mcp-intelligence")
LOCATION = os.getenv("BQ_LOCATION", "asia-south1")
DATASET = os.getenv("BQ_DATASET", "traffic")
SCOPES = ["https://www.googleapis.com/auth/bigquery"]  # this app only ever runs SELECTs
_CLIENT_ID = re.compile(r"^[a-z0-9_]{1,60}$")

_lock = threading.Lock()
_creds = None
_cache: dict = {}
CACHE_SECONDS = 3600
# Cost cap: one dashboard query may read at most this much (tables are split by project, so a big project reads a
# few GB). A query that would read more stops with an error instead of being billed. Override with BQ_MAX_GB.
MAX_BYTES = int(float(os.getenv("BQ_MAX_GB", "25")) * 1e9)
# This version has no login, so there is also a daily cap per running copy: once this much has been read today,
# new questions stop until midnight UTC (anything already cached still opens). Override with BQ_DAILY_GB.
DAILY_BYTES = int(float(os.getenv("BQ_DAILY_GB", "300")) * 1e9)
_used = {"day": "", "bytes": 0}


def _budget(add: int = 0) -> None:
    day = time.strftime("%Y-%m-%d", time.gmtime())
    with _lock:
        if _used["day"] != day:
            _used.update(day=day, bytes=0)
        _used["bytes"] += add
        over = _used["bytes"] >= DAILY_BYTES
    if over and not add:
        raise RuntimeError("Today's data limit has been reached. Please try again tomorrow.")


class NotConfigured(Exception):
    """No Google credentials on this machine/server."""


def _token() -> str:
    global _creds
    with _lock:
        if _creds is None:
            try:
                _creds, _ = google.auth.default(scopes=SCOPES)
            except google.auth.exceptions.DefaultCredentialsError as e:
                raise NotConfigured(str(e)) from None
        if not _creds.valid:
            _creds.refresh(Request())
        return _creds.token


def query(sql: str, params: dict | None = None) -> list[dict]:
    """Run a read-only query with named STRING/INT64 parameters; returns rows as dicts with typed values."""
    _budget()
    body = {"query": sql, "useLegacySql": False, "location": LOCATION, "timeoutMs": 60000,
            "maximumBytesBilled": str(MAX_BYTES)}
    if params:
        body["parameterMode"] = "NAMED"
        body["queryParameters"] = [
            {"name": k, "parameterType": {"type": "INT64" if isinstance(v, int) else "STRING"},
             "parameterValue": {"value": str(v)}}
            for k, v in params.items()
        ]
    headers = {"Authorization": f"Bearer {_token()}"}
    if not os.getenv("K_SERVICE"):
        # Personal gcloud logins need a quota project; the Cloud Run service account does not
        # (and would need an extra Service Usage permission on the data project if it were sent).
        headers["x-goog-user-project"] = PROJECT
    base = f"https://bigquery.googleapis.com/bigquery/v2/projects/{PROJECT}/queries"
    r = requests.post(base, json=body, headers=headers, timeout=90)
    if r.status_code >= 400:
        raise RuntimeError(f"BigQuery {r.status_code}: {r.text[:300]}")
    data = r.json()
    job = data["jobReference"]["jobId"]
    while not data.get("jobComplete"):
        time.sleep(1)
        data = requests.get(f"{base}/{job}", params={"location": LOCATION, "timeoutMs": 60000}, headers=headers, timeout=90).json()
    _budget(int(data.get("totalBytesProcessed") or 0))
    fields = data.get("schema", {}).get("fields", [])
    rows = list(data.get("rows", []))
    token = data.get("pageToken")
    while token:
        page = requests.get(f"{base}/{job}", params={"location": LOCATION, "pageToken": token}, headers=headers, timeout=90).json()
        rows += page.get("rows", [])
        token = page.get("pageToken")

    def cast(f, v):
        if v is None:
            return None
        t = f["type"]
        if t in ("INTEGER", "INT64"):
            return int(v)
        if t in ("FLOAT", "FLOAT64", "NUMERIC"):
            return float(v)
        return v

    return [{f["name"]: cast(f, c.get("v")) for f, c in zip(fields, row["f"])} for row in rows]


def cached(key, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]
    val = fn()
    _cache[key] = (time.time(), val)
    if len(_cache) > 500:
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:100]:
            _cache.pop(k, None)
    return val


# ---------- Disk cache ----------
# The data only changes once a day (Hermes daily load), so each client's page/keyword batches are saved to
# disk after the first request and reused until the next load is recorded in client_<id>.load_log.
# Reopening the tab or restarting the tool then skips BigQuery. On Vercel set CACHE_DIR=/tmp/traffic-cache.
CACHE_DIR = Path(os.getenv("CACHE_DIR", Path(__file__).resolve().parent.parent / "cache"))
VERSION_SECONDS = 600  # how often to check load_log for a newer daily load
_versions: dict = {}


def data_version(client_id: str) -> str:
    """Time of the latest successful load for this client; changes after every daily load."""
    hit = _versions.get(client_id)
    if hit and time.time() - hit[0] < VERSION_SECONDS:
        return hit[1]
    try:
        rows = query(f"SELECT CAST(MAX(run_at) AS STRING) v FROM `{PROJECT}.{DATASET}.load_log` "
                     f"WHERE site_id = @site AND status IN ('ok', 'partial')", {"site": client_id})
        v = (rows[0]["v"] if rows else None) or "none"
    except Exception:  # noqa: BLE001 - no load_log yet: still cache, keyed on the day
        v = "day-" + time.strftime("%Y-%m-%d")
    _versions[client_id] = (time.time(), v)
    return v


def disk_cached(client_id: str, key: tuple, fn) -> bytes:
    """Return the gzip-compressed JSON response for `key`, building it with fn() only when it is not on disk
    for the current data version. The bytes are sent as-is (Content-Encoding: gzip), so a cached request
    costs only a file read."""
    version = re.sub(r"[^0-9A-Za-z]", "", data_version(client_id))[:32]
    folder = CACHE_DIR / client_id
    name = hashlib.sha1(repr(key).encode()).hexdigest()[:20]
    path = folder / f"{version}-{name}.json.gz"
    try:
        if path.is_file():
            return path.read_bytes()
    except OSError:
        pass  # unreadable cache file: rebuild it
    body = gzip.compress(json.dumps(fn(), separators=(",", ":")).encode("utf-8"), 5)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        for old in folder.glob("*.json.gz"):  # drop files from older loads
            if not old.name.startswith(version + "-"):
                old.unlink(missing_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(body)
        tmp.replace(path)
    except OSError:
        pass  # read-only disk: just serve without caching
    return body


def clients() -> list[dict]:
    """Every website in registry.sites (ready, loading or waiting), ready ones first."""
    return cached(("clients",), lambda: query(
        f"SELECT site_id AS client_id, name, root_domain AS domain, gsc_site, TO_JSON_STRING(settings) AS settings, "
        f"status, progress, CAST(loaded_to AS STRING) loaded_to, ga4_property IS NOT NULL AS has_ga4, site_num, "
        f"IFNULL(d.n, 0) > 0 AS has_data "
        f"FROM `{PROJECT}.registry.sites` s LEFT JOIN (SELECT site_num, COUNTIF(impressions > 0) n "
        f"FROM `{PROJECT}.{DATASET}.gsc_site_daily` GROUP BY 1) d USING (site_num) "
        f"WHERE active ORDER BY status = 'ready' DESC, IFNULL(d.n, 0) > 0 DESC, name"))


def client_for_site(site: str) -> dict | None:
    for c in clients():
        if c["gsc_site"] == site and _CLIENT_ID.match(c["client_id"] or ""):
            return c
    return None


# What a project loads when it opens:
#  - every URL with its daily clicks (URL table is asked by URL alone, so it holds ~all clicks);
#  - the top PAIRS_PER_PROJECT URL x keyword pairs with their daily history (trend lines, reasons, drill-downs).
# Every other keyword is still in the dashboard: keyword tables ask BigQuery for the chosen dates (keywords()).
PAIRS_PER_PROJECT = int(os.getenv("PAIRS_PER_PROJECT", "3000"))


def _check(site: str, start: str, end: str) -> dict:
    if not site:
        raise ValueError("site_url is required")
    for name, d in (("start_date", start), ("end_date", end)):
        try:
            _dt.date.fromisoformat(str(d))
        except ValueError:
            raise ValueError(f"{name} must be a date like 2026-11-30, got {d!r}") from None
    c = client_for_site(site)
    if not c:
        raise LookupError(f"{site} is not in the site list yet")
    if c.get("status") != "ready":
        pct = round(float(c.get("progress") or 0) * 100)
        raise LookupError(f"{c['name']} is still loading its history ({pct}% done). It opens once loading finishes.")
    return c


def search_analytics(site: str, dimensions: str, start: str, end: str, limit: int = 0, offset: int = 0) -> bytes:
    """date        -> {"compact": true, "dates": [...], "rows": [[d, -1, -1, clicks, impr, pos], ...]}
    date,page       -> {"packed": true, "start": start, "ents": [[url, null, "d,c,i,pos;..."], ...]}  every URL
    date,page,query -> same shape with the keyword in place of null, top PAIRS_PER_PROJECT pairs
    Returns gzip-compressed JSON bytes (see disk_cached)."""
    c = _check(site, start, end)
    dims = [d.strip() for d in dimensions.split(",") if d.strip()]
    if dims not in (["date"], ["date", "page"], ["date", "page", "query"]):
        raise ValueError(f"Unsupported dimensions: {dimensions}")
    key = ("v2", dimensions, start, end, PAIRS_PER_PROJECT)
    return disk_cached(c["client_id"], key, lambda: _build(c, dims, start, end))


POS = "SAFE_DIVIDE(SUM(position * impressions), SUM(impressions))"


def _packed(site: str, table: str, keys: list, start: str, end: str, limit: int | None, where: str = "",
            extra: dict | None = None, num: int | None = None) -> list:
    """[[page, query|None, 'day,clicks,impr,pos;...'], ...] ranked by clicks. One row per entity with its days
    packed into a string: far fewer rows to page through from BigQuery than one row per day."""
    k = ", ".join(keys)
    sql = f"""
    WITH daily AS (
      SELECT date, {k}, SUM(clicks) clicks, SUM(impressions) impressions, {POS} position
      FROM `{PROJECT}.{DATASET}.{table}` WHERE site_num = @n AND site_id = @site AND date BETWEEN @start AND @end {where}
      GROUP BY date, {k}),
    ranked AS (
      SELECT {k}, ROW_NUMBER() OVER (ORDER BY SUM(clicks) DESC, SUM(impressions) DESC, {k}) rn
      FROM daily GROUP BY {k})
    SELECT r.rn, {k},
           STRING_AGG(FORMAT('%d,%d,%d,%.2f', DATE_DIFF(d.date, DATE(@start), DAY), d.clicks, d.impressions,
                             IFNULL(d.position, 0)), ';' ORDER BY d.date) days
    FROM daily d JOIN ranked r USING ({k})
    {"WHERE r.rn <= @lim" if limit else ""}
    GROUP BY r.rn, {k}
    ORDER BY r.rn"""
    params = {"site": site, "start": start, "end": end, "n": int(num if num is not None else _num(site)), **(extra or {})}
    if limit:
        params["lim"] = limit
    return [[r["page"], r.get("query"), r["days"] or ""] for r in query(sql, params)]


def _num(site_id: str) -> int:
    """Project number: the data tables are split into one section per project by it."""
    for c in clients():
        if c["client_id"] == site_id and c.get("site_num") is not None:
            return int(c["site_num"])
    raise LookupError(f"{site_id} has no project number yet")


def _build(c: dict, dims: list, start: str, end: str) -> dict:
    site = c["client_id"]
    if dims == ["date"]:
        sql = (f"SELECT CAST(date AS STRING) date, SUM(clicks) clicks, SUM(impressions) impressions, {POS} position "
               f"FROM `{PROJECT}.{DATASET}.gsc_site_daily` WHERE site_num = @n AND site_id = @site AND date BETWEEN @start AND @end "
               f"GROUP BY date ORDER BY date")
        rows = query(sql, {"site": site, "start": start, "end": end, "n": _num(site)})
        return {"compact": True, "dates": [r["date"] for r in rows], "pages": [], "queries": [],
                "rows": [[i, -1, -1, r["clicks"], r["impressions"], round(r["position"] or 0, 2)] for i, r in enumerate(rows)],
                "pagination": {"has_more": False}}
    if dims == ["date", "page"]:
        ents = _packed(site, "gsc_page_daily", ["page"], start, end, None)
    else:
        ents = _packed(site, "gsc_page_query_daily", ["page", "query"], start, end, PAIRS_PER_PROJECT)
    return {"packed": True, "start": start, "ents": ents, "rows": [], "pagination": {"has_more": False}}


def keyword_history(site: str, q: str, start: str, end: str) -> bytes:
    """Daily history of one keyword on every URL it ranked with (opening a keyword that is not in the
    project's top pairs)."""
    c = _check(site, start, end)
    if not q:
        raise ValueError("query is required")
    key = ("kwh", q, start, end)
    return disk_cached(c["client_id"], key, lambda: {"packed": True, "start": start, "ents": _packed(
        c["client_id"], "gsc_page_query_daily", ["page", "query"], start, end, None, "AND query = @q", {"q": q})})


# Brand words match a search with spaces, hyphens, underscores and dots ignored on both sides, so "angelone"
# also matches "angel one" and "angel-one", and "khanacademy" matches "khan academy class 9".
_QNORM = r"REGEXP_REPLACE(LOWER(query), r'[\s._-]', '')"


def _brand_cond(col: str, i: int, t: str) -> str:
    """Brand words of 4+ letters match anywhere (spaces/hyphens ignored); 3-letter words ("cry", "a23") only as a
    whole word, so "cry" does not match "crypto" or "crying"."""
    if len(t) >= 4:
        return f"STRPOS({_QNORM.replace('query', col)}, @t{i}) > 0"
    return f"REGEXP_CONTAINS(LOWER({col}), CONCAT(r'(^|[^a-z0-9])', @t{i}, r'([^a-z0-9]|$)'))"


def brand_norm(brand_terms) -> list:
    out = set()
    for t in brand_terms or []:
        n = re.sub(r"[\s._-]", "", str(t).lower())
        if len(n) >= 3:
            out.add(n)
    return sorted(out)[:30]


def brand_daily(site: str, start: str, end: str, cstart: str | None, cend: str | None, brand_terms: list | None) -> bytes:
    """Exact daily brand / non-brand totals for the chosen dates (and comparison dates), from every keyword
    Google reports. Rows: [date, brand clicks, brand impressions, brand avg position, non-brand clicks,
    non-brand impressions, non-brand avg position]. Searches Google hides (anonymized) are in neither group."""
    c = _check(site, start, end)
    if cstart or cend:
        for d in (cstart, cend):
            _dt.date.fromisoformat(str(d))
    else:
        cstart = cend = "1900-01-01"
    terms = brand_norm(brand_terms)
    key = ("bd3", start, end, cstart, cend, tuple(terms))

    def build():
        params = {"site": c["client_id"], "a": start, "b": end, "ca": cstart, "cb": cend, "n": _num(c["client_id"])}
        conds = []
        for i, t in enumerate(terms):
            params[f"t{i}"] = t
            conds.append(_brand_cond("query", i, t))
        isb = "(" + " OR ".join(conds) + ")" if conds else "FALSE"
        rows = query(f"""SELECT CAST(date AS STRING) d,
            SUM(IF({isb}, clicks, 0)) bc, SUM(IF({isb}, impressions, 0)) bi, SUM(IF({isb}, position * impressions, 0)) bps,
            SUM(IF({isb}, 0, clicks)) nc, SUM(IF({isb}, 0, impressions)) ni, SUM(IF({isb}, 0, position * impressions)) nps
          FROM `{PROJECT}.{DATASET}.gsc_page_query_daily`
          WHERE site_num = @n AND site_id = @site AND (date BETWEEN @a AND @b OR date BETWEEN @ca AND @cb)
          GROUP BY d ORDER BY d""", params)
        avg = lambda ps, i: round(ps / i, 2) if i else 0
        return {"terms": terms, "rows": [[r["d"], r["bc"] or 0, r["bi"] or 0, avg(r["bps"] or 0, r["bi"] or 0),
                                          r["nc"] or 0, r["ni"] or 0, avg(r["nps"] or 0, r["ni"] or 0)] for r in rows]}
    return disk_cached(c["client_id"], key, build)


def brand_pages(site: str, start: str, end: str, cstart: str | None, cend: str | None, brand: str, brand_terms: list | None) -> bytes:
    """Every URL's daily clicks from brand (or non-brand) searches only, for the chosen and comparison dates, from
    every keyword Google reports. Same packed shape as search_analytics, so sections and page types add up exactly."""
    c = _check(site, start, end)
    if cstart or cend:
        for d in (cstart, cend):
            _dt.date.fromisoformat(str(d))
    else:
        cstart, cend = start, end
    terms, brand = brand_norm(brand_terms), "nonbrand" if brand == "nonbrand" else "brand"
    lo, hi = min(start, cstart), max(end, cend)

    def build():
        extra = {"a": start, "b": end, "ca": cstart, "cb": cend}
        conds = []
        for i, t in enumerate(terms):
            extra[f"t{i}"] = t
            conds.append(_brand_cond("query", i, t))
        isb = "(" + " OR ".join(conds) + ")" if conds else "FALSE"
        where = f"AND (date BETWEEN @a AND @b OR date BETWEEN @ca AND @cb) AND {'' if brand == 'brand' else 'NOT '}{isb}"
        return {"packed": True, "start": lo, "ents": _packed(c["client_id"], "gsc_page_query_daily", ["page"], lo, hi, None, where, extra)}
    return disk_cached(c["client_id"], ("bp1", start, end, cstart, cend, brand, tuple(terms)), build)


_SORT = {"q": "q", "page": "page", "c": "c", "i": "i", "pos": "pos", "pos0": "pos0", "dc": "c - c0", "di": "i - i0",
         "dp": "pos - pos0", "ctr": "SAFE_DIVIDE(c, i)"}
_TABS = {
    "all": "TRUE",
    "moving": "pos IS NOT NULL AND pos0 IS NOT NULL AND ABS(pos - pos0) >= 1",
    "up": "pos IS NOT NULL AND pos0 IS NOT NULL AND pos0 - pos >= 1",
    "down": "pos IS NOT NULL AND pos0 IS NOT NULL AND pos - pos0 >= 1",
    "new": "i > 0 AND i0 = 0",
    "lost": "i = 0 AND i0 > 0",
    "near": "pos > 10 AND pos <= 20",
    "left": "pos0 <= 10 AND pos > 10",
    "aio": "FALSE",
    "aionew": "FALSE",
}


def keywords(site: str, start: str, end: str, cstart: str | None, cend: str | None, page: str | None = None,
             search: str = "", tab: str = "all", sort: str = "dc", direction: int = 1, offset: int = 0,
             limit: int = 25, brand: str = "all", brand_terms: list | None = None) -> bytes:
    """Every keyword of a site (or of one URL) for the chosen dates, computed in BigQuery: one table page of rows
    plus the count of every tab. Keyword totals add up all URLs the keyword ranked with; 'page' is its top URL."""
    c = _check(site, start, end)
    if cstart or cend:
        for d in (cstart, cend):
            _dt.date.fromisoformat(str(d))
    else:
        cstart = cend = "1900-01-01"  # no comparison
    tab = tab if tab in _TABS else "all"
    order = _SORT.get(sort, "c - c0")
    direction = 1 if int(direction or 1) > 0 else -1
    offset, limit = max(0, int(offset or 0)), max(1, min(int(limit or 25), 100000))
    terms = brand_norm(brand_terms)
    key = ("kw4", start, end, cstart, cend, page or "", search.lower(), tab, order, direction, offset, limit, brand, tuple(terms))
    return disk_cached(c["client_id"], key, lambda: _keywords(c["client_id"], start, end, cstart, cend, page, search,
                                                              tab, order, direction, offset, limit, brand, terms))


def _keywords(site, start, end, cstart, cend, page, search, tab, order, direction, offset, limit, brand, terms):
    params = {"site": site, "a": start, "b": end, "ca": cstart, "cb": cend, "lim": limit, "off": offset, "n": _num(site)}
    where = []
    if page:
        params["page"] = page
    if search:
        params["s"] = search.lower()
        where.append("STRPOS(LOWER(q), @s) > 0")
    if brand in ("brand", "nonbrand") and terms:
        conds = []
        for i, t in enumerate(terms):
            params[f"t{i}"] = t
            conds.append(_brand_cond("q", i, t))
        where.append(("" if brand == "brand" else "NOT ") + "(" + " OR ".join(conds) + ")")
    flt = " AND ".join(where) or "TRUE"
    counts = ", ".join(f"COUNTIF({v}) n_{k}" for k, v in _TABS.items())
    sql = f"""
    WITH base AS (
      SELECT query q, page,
        SUM(IF(date BETWEEN @a AND @b, clicks, 0)) xc, SUM(IF(date BETWEEN @a AND @b, impressions, 0)) xi,
        SUM(IF(date BETWEEN @a AND @b, position * impressions, 0)) xps,
        SUM(IF(date BETWEEN @ca AND @cb, clicks, 0)) xc0, SUM(IF(date BETWEEN @ca AND @cb, impressions, 0)) xi0,
        SUM(IF(date BETWEEN @ca AND @cb, position * impressions, 0)) xps0
      FROM `{PROJECT}.{DATASET}.gsc_page_query_daily`
      WHERE site_num = @n AND site_id = @site AND (date BETWEEN @a AND @b OR date BETWEEN @ca AND @cb) {"AND page = @page" if page else ""}
      GROUP BY q, page),
    k AS (
      SELECT q, SUM(xc) c, SUM(xi) i, SAFE_DIVIDE(SUM(xps), SUM(xi)) pos, SUM(xc0) c0, SUM(xi0) i0,
             SAFE_DIVIDE(SUM(xps0), SUM(xi0)) pos0, ARRAY_AGG(page ORDER BY xc DESC, xi DESC LIMIT 1)[OFFSET(0)] page
      FROM base GROUP BY q HAVING SUM(xc) + SUM(xi) + SUM(xc0) + SUM(xi0) > 0),
    f AS (SELECT * FROM k WHERE {flt}),
    n AS (SELECT {counts}, SUM(c) tc, SUM(i) ti, SUM(c0) tc0, SUM(i0) ti0 FROM f)
    SELECT f.*, n.* FROM f CROSS JOIN n WHERE {_TABS[tab]}
    ORDER BY {order} {"ASC" if direction > 0 else "DESC"} NULLS LAST, c DESC, q
    LIMIT @lim OFFSET @off"""
    rows = query(sql, params)
    if rows:
        head = rows[0]
    else:  # empty page (or empty tab): still return the tab counts
        head = query(f"""WITH base AS (SELECT query q, page,
        SUM(IF(date BETWEEN @a AND @b, clicks, 0)) xc, SUM(IF(date BETWEEN @a AND @b, impressions, 0)) xi,
            SUM(IF(date BETWEEN @a AND @b, position * impressions, 0)) xps,
            SUM(IF(date BETWEEN @ca AND @cb, clicks, 0)) xc0, SUM(IF(date BETWEEN @ca AND @cb, impressions, 0)) xi0,
            SUM(IF(date BETWEEN @ca AND @cb, position * impressions, 0)) xps0
          FROM `{PROJECT}.{DATASET}.gsc_page_query_daily`
          WHERE site_num = @n AND site_id = @site AND (date BETWEEN @a AND @b OR date BETWEEN @ca AND @cb) {"AND page = @page" if page else ""}
          GROUP BY q, page),
        k AS (SELECT q, SUM(xc) c, SUM(xi) i, SAFE_DIVIDE(SUM(xps), SUM(xi)) pos, SUM(xc0) c0, SUM(xi0) i0,
                     SAFE_DIVIDE(SUM(xps0), SUM(xi0)) pos0 FROM base GROUP BY q HAVING SUM(xc) + SUM(xi) + SUM(xc0) + SUM(xi0) > 0),
        f AS (SELECT * FROM k WHERE {flt})
        SELECT {counts}, SUM(c) tc, SUM(i) ti, SUM(c0) tc0, SUM(i0) ti0 FROM f""",
                     {k2: v for k2, v in params.items() if k2 not in ("lim", "off")})[0]
    rnd = lambda v: None if v is None else round(v, 2)
    return {"rows": [[r["q"], r["page"], r["c"], r["i"], rnd(r["pos"]), r["c0"], r["i0"], rnd(r["pos0"])] for r in rows],
            "counts": {k: int(head.get(f"n_{k}") or 0) for k in _TABS},
            "totals": {"c": head.get("tc") or 0, "i": head.get("ti") or 0, "c0": head.get("tc0") or 0, "i0": head.get("ti0") or 0},
            "offset": offset, "limit": limit}
