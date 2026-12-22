"""OneView v1 with made-up data instead of BigQuery, for checking the screens.   python tests/fake_server.py  -> :8071"""
import datetime as dt, gzip, json, math, os, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import uvicorn
from traffic import bigquery as bq

SITES = [("angelone", "Angel One", "sc-domain:angelone.in"), ("qualys", "Qualys", "https://www.qualys.com/"), ("empty", "No Data Client", "sc-domain:nodata.example")] + [(f"c{i}", f"Client {i}", f"https://www.client{i}.com/") for i in range(171)]
bq.clients = lambda: [{"client_id": i, "name": n, "gsc_site": s, "settings": "{}", "status": "ready", "progress": 1, "site_num": k, "has_data": i != "empty", "has_ga4": i in ("qualys", "c0")} for k, (i, n, s) in enumerate(SITES)]
z = lambda o: gzip.compress(json.dumps(o).encode())
SECS = ["stocks", "mutual-funds", "ipo", "blog", "calculators"]

def query(site, dims, start, end, limit=0, offset=0):
    bq._check(site, start, end)
    a, last = dt.date.fromisoformat(start), dt.date.today() - dt.timedelta(days=3)
    b = min(dt.date.fromisoformat(end), last); n = (b - a).days + 1; r = random.Random(1)
    if dims == "date":
        return z({"compact": True, "dates": [str(a + dt.timedelta(d)) for d in range(n)], "pages": [], "queries": [], "pagination": {"has_more": False},
                  "rows": [[d, -1, -1, int((4200 + d * 3 + 500 * math.sin(d)) * (3 if d == n - 35 else 1)), int(90000 + d * 40), 9.2] for d in range(n)]})
    ents = []
    for k in range(120):
        base, u = 60 / (1 + k / 10), f"https://www.example.com/{SECS[k % 5]}/page-{k}/"; drop = .6 if k % 3 == 0 else 1.25
        for q in ([None] if dims == "date,page" else [f"{'angel one ' if k % 4 == 0 else ''}{SECS[k % 5]} keyword {k}{' vs tenable' if k % 6 == 0 else ''}"]):
            f = 1 if q is None else .6
            ents.append([u, q, ";".join(f"{d},{int(base*f*(drop if d > n-28 else 1)*r.uniform(.8,1.2))},{int(base*20*f)},{5+k%14+(2 if d > n-28 and k%3==0 else 0)}" for d in range(n))])
    return z({"packed": True, "start": start, "ents": ents, "rows": [], "pagination": {"has_more": False}})

def keywords(site, *a, **k):
    import time; time.sleep(.4)
    rows = [[f"live keyword {i}", "https://www.example.com/blog/page-3/", 100 - i, 2000, 5.2, 80, 1800, 7.1] for i in range(25)]
    return z({"rows": rows, "counts": {t: 25 for t in bq._TABS}, "offset": 0, "limit": 25, "totals": {"c": 2000, "i": 50000, "c0": 1900, "i0": 45000}})

bq.search_analytics, bq.keywords = query, keywords
bq.brand_daily = lambda *a: z({"terms": [], "rows": [[str(dt.date.today() - dt.timedelta(d)), 900, 9000, 1.4, 2500, 60000, 9.9] for d in range(70, 2, -1)]})
def brand_pages(site, s, e, cs, ce, brand, terms):
    ents = json.loads(gzip.decompress(query(site, "date,page", min(s, cs or s), max(e, ce or e))))
    ents["ents"] = [x for i, x in enumerate(ents["ents"]) if (i % 4 == 0) == (brand == "brand")]
    return z(ents)
bq.brand_pages = brand_pages
bq.keyword_history = lambda site, q, s, e: z({"packed": True, "start": s, "ents": [["https://www.example.com/blog/page-3/", q, ";".join(f"{d},{5+d%4},90,6" for d in range(440, 515))]]})
from traffic import ai_insight as ai, ga4
CH = {"Direct": 4000, "Organic Search": 3000, "Paid Search": 900, "Referral": 400, "Organic Social": 200, "Email": 90, "Unassigned": 20}
def fake_ga4(site, a, b, ca=None, cb=None):
    import time; time.sleep(.8)
    if "client0" in site: return {"connected": False, "reason": "api_error", "detail": "secret detail"}
    D = lambda x, y: [str(dt.date.fromisoformat(x) + dt.timedelta(i)) for i in range((dt.date.fromisoformat(y) - dt.date.fromisoformat(x)).days + 1)]
    day = lambda x, y, f: [{"date": d, "total": sum(CH.values()) * f, "channels": {k: v * f * (1 + .2 * math.sin(i + v)) for k, v in CH.items()}} for i, d in enumerate(D(x, y))]
    m = lambda s: {"sessions": s, "engagedSessions": s * .6, "engagementRate": .6, "keyEvents": s * .01, "totalRevenue": s * .5, "activeUsers": s * .8}
    n = len(D(a, b)); pr = lambda d: [{"key": [k], "now": m(v * n), "before": m(v * n * .9) if ca else None} for k, v in d.items()]
    return {"connected": True, "property": "123", "host_filter": None, "currency": "INR", "time_zone": "Asia/Calcutta", "fetched_at": "2026-12-22T10:00:00Z",
            "totals": {"now": m(sum(CH.values()) * n), "before": m(sum(CH.values()) * n * .9) if ca else None}, "channels": pr(CH), "daily": day(a, b, 1), "daily_compare": day(ca, cb, 1.6) if ca else [],
            "devices": pr({"desktop": 5000, "mobile": 3610}), "countries": pr({"India": 6000, "United States": 2610}), "landing_pages": [{"page": f"/p{i}", **m(900 - i)} for i in range(25)]}
ga4.report = fake_ga4
VER = {"v": "2026-01-01 00:00:00+00"}  # time of the last data load
bq.client_for_site, bq.data_version = (lambda s: {"client_id": s}), (lambda c: VER["v"])
ai.TABLE, ai.api_key, ai._FILE = "", (lambda: "fake"), Path("/tmp/oneview-v1-fake-insights.json")
ai._FILE.unlink(missing_ok=True)
def points(summary):
    print("GEN", summary["scope"], "|", summary["period"], "|", sorted(summary), flush=True)
    return [f"Sample insight {n} for {summary['scope']}: refresh the pages that lost rankings and expect clicks to recover over the next weeks." for n in range(1, 6)]
ai._call_gemini = points
import app
app.app.get("/reload")(lambda: VER.update(v="2099-01-01 00:00:00+00") or VER)  # pretend new data arrived
uvicorn.run(app.app, port=int(os.getenv("PORT", 8071)), log_level="warning")
