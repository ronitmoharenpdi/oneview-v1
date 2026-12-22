"""AI insights (ProtoAI, built on Google Gemini).

The browser sends a short summary of the numbers OneView already worked out (totals, the rule-based reasons,
the biggest page and section changes, Google updates, seasonality). Gemini turns it into 4-5 short points.

Every insight is saved under a key made of: website, dates, comparison dates and filters. Anyone who opens the
same combination later gets the saved text, so Gemini is only paid for once per combination.

Where insights are saved:
- TABLE (npd-mcp-intelligence.oneview.ai_insights), the same table OneView v2 uses. Insights v2 already saved are
  reused here. New ones are saved under this version's own keys, so nobody using this open link can change what
  v2 users read. Only the hosted version saves to the table; a laptop copy uses a file in the cache folder.

This version has no login, so DAILY_LIMIT caps how many new insights each running copy may write per day.
"""
from __future__ import annotations

import hashlib
import datetime as _dt
import json
import os
import re
import threading
import time
from pathlib import Path

import requests

from . import bigquery

MODEL = os.getenv("GEMINI_MODEL", "gemini-flash-latest").strip()
TABLE = os.getenv("INSIGHT_TABLE", "npd-mcp-intelligence.oneview.ai_insights").strip()
SAVE_TO_TABLE = bool(os.getenv("K_SERVICE"))
DAILY_LIMIT = int(os.getenv("INSIGHT_DAILY", "100"))
_count = {"day": "", "n": 0}
_FILE = Path(os.getenv("CACHE_DIR", Path(__file__).resolve().parent.parent / "cache")) / "ai_insights.json"
_lock = threading.Lock()
_mem: dict[str, dict] = {}
_pending: dict[str, threading.Event] = {}


def api_key() -> str:
    return os.getenv("GEMINI_API_KEY", "").strip().strip("﻿\"'")


def enabled() -> bool:
    return bool(api_key())


FILTERS = ("section", "ptype", "brand", "page", "kw")


def is_whole(k: dict) -> bool:
    return all(str(k.get(f) or "all") == "all" for f in FILTERS)


def make_key(k: dict, ga4: bool = False, own: bool = False) -> str:
    """Same key as OneView v2 for an unfiltered website, so its saved insights are found. own=True: this version's key."""
    vals = [str(k.get(f, "")) for f in ("site", "start", "end", "cstart", "cend")] + ["all", "all", "all", str(k.get("fresh", ""))]
    parts = ["v4"] + vals + (["ga4"] if ga4 else []) + (["oneview-v1"] if own else []) + ([] if is_whole(k) else [json.dumps([str(k.get(f) or "all") for f in FILTERS])])
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:32]


def _take_one() -> bool:
    """Count one new insight; False when today's limit is used up."""
    day = time.strftime("%Y-%m-%d", time.gmtime())
    with _lock:
        if _count["day"] != day:
            _count.update(day=day, n=0)
        if _count["n"] >= DAILY_LIMIT:
            return False
        _count["n"] += 1
        return True


# ---------- storage ----------

def _file_load() -> dict:
    try:
        return json.loads(_FILE.read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def _file_save(key: str, rec: dict) -> None:
    data = _file_load()
    data[key] = rec
    _FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = _FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), "utf-8")
    tmp.replace(_FILE)


def _bq_get(key: str) -> dict | None:
    rows = bigquery.query(f"SELECT body FROM `{TABLE}` WHERE k = @k ORDER BY created_at DESC LIMIT 1", {"k": key})
    return json.loads(rows[0]["body"]) if rows else None


def _bq_put(key: str, site: str, rec: dict) -> None:
    bigquery.query(f"INSERT INTO `{TABLE}` (k, site, created_at, body) VALUES (@k, @site, CURRENT_TIMESTAMP(), @body)",
                   {"k": key, "site": site, "body": json.dumps(rec)})


def get(key: str) -> dict | None:
    rec = _get(key)
    if rec and len(_clean(rec.get("points"))) >= 3:
        return rec
    return None


def _get(key: str) -> dict | None:
    if key in _mem:
        return _mem[key]
    rec = None
    if TABLE:
        try:
            rec = _bq_get(key)
        except Exception as e:  # noqa: BLE001 - fall back to the local file
            print(f"[ai_insight] could not read saved insight from {TABLE}: {e}", flush=True)
    if rec is None:
        with _lock:
            rec = _file_load().get(key)
    if rec is not None:
        _mem[key] = rec
    return rec


def put(key: str, site: str, rec: dict) -> None:
    _mem[key] = rec
    saved = False
    if TABLE and SAVE_TO_TABLE:
        try:
            _bq_put(key, site, rec)
            saved = True
        except Exception as e:  # noqa: BLE001
            print(f"[ai_insight] could not save insight to {TABLE}: {e}", flush=True)
    if not saved:
        with _lock:
            _file_save(key, rec)


# ---------- Gemini ----------

PROMPT = """You are ProtoAI, a senior SEO strategist at NP Digital. A busy account manager will read your points
before a client call. Study the Google Search Console numbers in the JSON below and decide for yourself what matters
most for this website right now.

Write 4 or 5 short points, most important first. Choose the points freely: the key insight behind the change, the
real cause, the biggest risk or opportunity, and the actions that would help most. At least two points must be
concrete SEO actions that name specific pages, sections or keywords from the data and say what result to expect
(for example: rewrite titles and meta descriptions where click-through rate is low, refresh content that lost
rankings, add internal links from strong pages, fix pages competing for the same keyword, push keywords ranking
8 to 20 onto page one, prepare seasonal pages early). Interpret the numbers; do not just repeat them.

When the JSON also has a "ga4" section (Google Analytics 4 for the same dates), combine both sources: connect search
clicks with organic sessions, engagement rate, key events and revenue, and with the other channels. Point out what
only the combination shows (for example: organic sessions rising while key events fall, landing pages with many
sessions but low engagement or no key events, a channel that is growing or shrinking). Use the GA4 numbers exactly
as given; a GSC click and a GA4 session are different counts, so never say one should equal the other.

"scope" says what the numbers cover. If it is not the whole website, write only about that section, page type, page,
keyword or kind of search, and never describe the numbers as the whole website's. A lower average position is better.
"google_updates_in_period" are confirmed dates only: mention one only if the numbers changed around it.

Rules: each point is one or two plain sentences, at most 40 words; no labels or headings at the start of a point;
no markdown, no emojis; use the numbers as given; never invent numbers, pages, competitors or causes that the data
does not support; say "likely" when a cause is not certain; do not mention Gemini, AI, JSON or "the data".

Return JSON only: {"points": ["...", "..."]}

DATA:
"""
# (When "ga4" is present the data came from Search Console and Google Analytics 4.)


SCHEMA = {"type": "OBJECT", "properties": {"points": {"type": "ARRAY", "items": {"type": "STRING"}}}, "required": ["points"]}


def _clean(points) -> list[str]:
    """Keep only real sentences; anything broken (cut-off text, markdown, numbering) makes the answer invalid."""
    import re
    out = []
    for p in points if isinstance(points, list) else []:
        t = re.sub(r"^\s*(?:(?:[-*•]|\d+[.)])\s*)+", "", str(p).replace("**", "").replace("__", "")).strip()
        if len(t) < 25 or len(re.findall(r"[A-Za-z]", t)) < 15 or len(t.split()) < 5:
            continue
        t = re.sub(r"^(?:what happened|why|opportunity|strategy|insight|risk|action|next step|next)\s*\d*\s*[:\-–]\s*", "", t, flags=re.I)
        out.append(t[:1].upper() + t[1:])
    return out[:5]


def _call_gemini(summary: dict) -> list[str]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
    body = {
        "contents": [{"role": "user", "parts": [{"text": PROMPT + json.dumps(summary, ensure_ascii=False)}]}],
        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 8192,
                             "responseMimeType": "application/json", "responseSchema": SCHEMA},
    }
    r = requests.post(url, json=body, headers={"x-goog-api-key": api_key()}, timeout=90)
    if r.status_code >= 400:
        raise RuntimeError(f"Gemini {r.status_code}: {r.text[:300]}")
    data = r.json()
    cand = (data.get("candidates") or [{}])[0]
    # Thinking models return their reasoning as parts marked "thought": never show those.
    text = "".join(p.get("text", "") for p in cand.get("content", {}).get("parts", []) if not p.get("thought"))
    usage = data.get("usageMetadata", {})
    print(f"[ai_insight] finish={cand.get('finishReason')} tokens in={usage.get('promptTokenCount')} "
          f"out={usage.get('candidatesTokenCount')} thinking={usage.get('thoughtsTokenCount')}", flush=True)
    if cand.get("finishReason") not in (None, "STOP"):
        raise RuntimeError(f"Gemini stopped early ({cand.get('finishReason')})")
    try:
        points = _clean(json.loads(text).get("points"))
    except (ValueError, AttributeError) as e:
        raise RuntimeError(f"Gemini answer was not valid JSON: {text[:120]!r}") from e
    if len(points) < 3:
        raise RuntimeError(f"Gemini answer had only {len(points)} usable points")
    return points


def _outdated(k: dict, rec: dict) -> bool:
    """True when the website's data was loaded again after this insight was written (only for dates that still change)."""
    if not k.get("fresh"):
        return False
    try:
        c = bigquery.client_for_site(str(k.get("site", "")))
        loaded = _dt.datetime.fromisoformat(re.sub(r"\+00$", "+00:00", bigquery.data_version(c["client_id"])))
        written = _dt.datetime.fromisoformat(str(rec["created"]).replace("Z", "+00:00"))
        return loaded > written
    except Exception:  # noqa: BLE001 - no load time known: treat it as current
        return False


def insight(k: dict, summary: dict | None, generate: bool, update: bool = False) -> dict:
    """The newest saved insight for this key; writes and saves one when `generate` is true and none is saved yet, or
    when `update` is true and the data changed after the saved one was written."""
    key = make_key(k, own=True)
    shared = ((make_key(k, ga4=True), True), (make_key(k), False)) if is_whole(k) else ()  # v2 only has whole-site insights
    found = [{"ga4": ga4, **rec} for kk, ga4 in (*shared, (key, False)) if (rec := get(kk))]
    if found:
        best = max(found, key=lambda x: str(x.get("created") or ""))
        old = _outdated(k, best)
        if not (old and update and generate and summary):
            return {"status": "saved", "outdated": old, "enabled": enabled(), **best}
    if not generate or not summary:
        return {"status": "missing", "enabled": enabled()}
    if not enabled():
        return {"status": "off"}
    # One generation per key at a time, even if several people open it together.
    with _lock:
        ev = _pending.get(key)
        mine = ev is None
        if mine:
            ev = _pending[key] = threading.Event()
    if not mine:
        ev.wait(70)
        rec = get(key)
        return {"status": "saved", **rec} if rec else {"status": "error", "message": "Insight is still being written. Try again in a moment."}
    try:
        if not _take_one():
            return {"status": "error", "message": "Today's ProtoAI limit has been reached."}
        rec = {"points": _call_gemini(summary), "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
               "ga4": bool(summary.get("ga4"))}
        put(key, str(k.get("site", "")), rec)
        return {"status": "new", **rec}
    except Exception as e:  # noqa: BLE001
        print(f"[ai_insight] generation failed: {e}", flush=True)
        return {"status": "error", "message": "The AI insight could not be written right now."}
    finally:
        with _lock:
            _pending.pop(key, None)
        ev.set()
