"""Who can see which projects in OneView.

Roles
- super admin: SUPER_ADMIN (one email). Everything an admin can do, plus add / remove admins.
- admin: emails the super admin added. Can turn projects on / off and open any project.
- everyone else: sees and opens only the projects that are turned on.
On this computer (localhost, no portal) you are treated as the super admin.

Storage (append-only, newest row wins, so there is never an UPDATE or DELETE):
- ACCESS_DATASET (for example npd-mcp-intelligence.oneview): BigQuery tables access_projects and access_admins,
  shared by everyone (used on Cloud Run).
- otherwise: cache/access.json on this computer.
A project nobody has switched yet is ON only if it matches DEFAULT_ON (Qualys and Angel One).
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from pathlib import Path

from . import bigquery

DOMAIN = "neilpateldigital.in"
SUPER_ADMIN = os.getenv("SUPER_ADMIN", "ronit.mohare@neilpateldigital.in").strip().lower()
DEFAULT_ON = [x.strip().lower() for x in os.getenv("DEFAULT_ON_PROJECTS", "angelone,qualys").split(",") if x.strip()]


def _dataset() -> str:
    ds = os.getenv("ACCESS_DATASET", "").strip()
    if not ds and os.getenv("INSIGHT_TABLE", "").strip():
        ds = os.getenv("INSIGHT_TABLE").strip().rsplit(".", 1)[0]
    if not ds and os.getenv("K_SERVICE"):
        ds = "npd-mcp-intelligence.oneview"  # hosted: the same on/off list and admins as OneView v2
    return ds


_FILE = Path(os.getenv("CACHE_DIR", Path(__file__).resolve().parent.parent / "cache")) / "access.json"
_lock = threading.Lock()
_cache: dict = {"at": 0.0, "projects": {}, "admins": {}}
_ready = {"tables": False}
TTL = 20  # seconds; changes made on another server instance show up within this time


# ---------- storage ----------

def _ensure_tables(ds: str) -> None:
    """Create the tables once if they are missing. If creating fails (for example BigQuery says billing is off),
    carry on: the tables usually exist already, and reading them still works."""
    if _ready["tables"]:
        return
    try:
        _create_tables(ds)
    except Exception as e:  # noqa: BLE001
        print(f"[access] could not create the access tables (reading them anyway): {str(e)[:200]}", flush=True)
    _ready["tables"] = True


def _create_tables(ds: str) -> None:
    bigquery.query(f"CREATE TABLE IF NOT EXISTS `{ds}.access_projects` "
                   "(site STRING, enabled BOOL, changed_by STRING, changed_at TIMESTAMP)")
    bigquery.query(f"CREATE TABLE IF NOT EXISTS `{ds}.access_admins` "
                   "(email STRING, active BOOL, changed_by STRING, changed_at TIMESTAMP)")
    bigquery.query(f"CREATE TABLE IF NOT EXISTS `{ds}.access_users` (email STRING, seen_at TIMESTAMP)")


def _load() -> tuple[dict, dict]:
    ds = _dataset()
    if ds:
        _ensure_tables(ds)
        p = bigquery.query(f"SELECT site, enabled, changed_by, CAST(changed_at AS STRING) AS changed_at FROM `{ds}.access_projects` "
                           "WHERE TRUE QUALIFY ROW_NUMBER() OVER (PARTITION BY site ORDER BY changed_at DESC) = 1")
        a = bigquery.query(f"SELECT email, active, changed_by, CAST(changed_at AS STRING) AS changed_at FROM `{ds}.access_admins` "
                           "WHERE TRUE QUALIFY ROW_NUMBER() OVER (PARTITION BY email ORDER BY changed_at DESC) = 1")
        projects = {r["site"]: {"enabled": r["enabled"] in (True, "true"), "by": r["changed_by"], "at": r["changed_at"]} for r in p}
        admins = {r["email"]: {"by": r["changed_by"], "at": r["changed_at"]} for r in a if r["active"] in (True, "true")}
        return projects, admins
    try:
        data = json.loads(_FILE.read_text("utf-8"))
    except (OSError, ValueError):
        data = {}
    return data.get("projects", {}), data.get("admins", {})


def _save_file(projects: dict, admins: dict) -> None:
    _FILE.parent.mkdir(parents=True, exist_ok=True)
    try:
        users = json.loads(_FILE.read_text("utf-8")).get("users", {})
    except (OSError, ValueError):
        users = {}
    tmp = _FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"projects": projects, "admins": admins, "users": users}, indent=1), "utf-8")
    tmp.replace(_FILE)


def _state(force: bool = False) -> tuple[dict, dict]:
    """On/off list and admins. If storage cannot be read, keep the last good copy (or defaults) and remember why."""
    with _lock:
        if force or time.time() - _cache["at"] > TTL:
            try:
                _cache["projects"], _cache["admins"] = _load()
                _cache["error"] = ""
            except Exception as e:  # noqa: BLE001
                _cache["error"] = str(e)[:300]
                print(f"[access] could not read the on/off list: {e}", flush=True)
            _cache["at"] = time.time()
        return _cache["projects"], _cache["admins"]


def last_error() -> str:
    return _cache.get("error", "")


def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime())


# ---------- roles ----------

def role(email: str | None, local: bool) -> str:
    e = (email or "").strip().lower()
    if local or (e and e == SUPER_ADMIN):
        return "super"
    if e and e in _state()[1]:
        return "admin"
    return "user"


def is_admin(r: str) -> bool:
    return r in ("admin", "super")


# ---------- projects ----------

def default_on(site: str, name: str = "") -> bool:
    text = f"{site} {name}".lower().replace(" ", "").replace("-", "")
    return any(d.replace(" ", "") in text for d in DEFAULT_ON)


def enabled(site: str, name: str = "") -> bool:
    rec = _state()[0].get(site)
    return rec["enabled"] if rec else default_on(site, name)


def project_record(site: str) -> dict | None:
    return _state()[0].get(site)


def set_project(site: str, on: bool, by: str) -> None:
    ds = _dataset()
    if ds:
        _ensure_tables(ds)
        bigquery.query(f"INSERT INTO `{ds}.access_projects` (site, enabled, changed_by, changed_at) "
                       "VALUES (@site, @on = 'true', @by, CURRENT_TIMESTAMP())", {"site": site, "on": "true" if on else "false", "by": by})
        _state(force=True)
        return
    with _lock:
        projects, admins = _load()
        projects[site] = {"enabled": on, "by": by, "at": _now()}
        _save_file(projects, admins)
        _cache["at"] = 0


# ---------- admins ----------

def valid_email(email: str) -> bool:
    return bool(re.fullmatch(r"[a-z0-9._%+\-]+@" + re.escape(DOMAIN), email or ""))


def admins() -> list[dict]:
    a = _state()[1]
    out = [{"email": SUPER_ADMIN, "role": "super", "by": "", "at": ""}]
    out += [{"email": e, "role": "admin", **v} for e, v in sorted(a.items()) if e != SUPER_ADMIN]
    return out


def set_admin(email: str, active: bool, by: str) -> None:
    email = email.strip().lower()
    ds = _dataset()
    if ds:
        _ensure_tables(ds)
        bigquery.query(f"INSERT INTO `{ds}.access_admins` (email, active, changed_by, changed_at) "
                       "VALUES (@email, @active = 'true', @by, CURRENT_TIMESTAMP())",
                       {"email": email, "active": "true" if active else "false", "by": by})
        _state(force=True)
        return
    with _lock:
        projects, adm = _load()
        if active:
            adm[email] = {"by": by, "at": _now()}
        else:
            adm.pop(email, None)
        _save_file(projects, adm)
        _cache["at"] = 0


# ---------- people who opened OneView (suggestions when adding an admin) ----------
_seen: dict[str, float] = {}


def seen(email: str) -> None:
    """Remember that this company user opened OneView (at most once a day per server)."""
    e = (email or "").strip().lower()
    if not valid_email(e) or time.time() - _seen.get(e, 0) < 86400:
        return
    _seen[e] = time.time()
    ds = _dataset()
    try:
        if ds:
            _ensure_tables(ds)
            bigquery.query(f"INSERT INTO `{ds}.access_users` (email, seen_at) VALUES (@e, CURRENT_TIMESTAMP())", {"e": e})
        else:
            with _lock:
                try:
                    data = json.loads(_FILE.read_text("utf-8"))
                except (OSError, ValueError):
                    data = {}
                data.setdefault("users", {})[e] = _now()
                _FILE.parent.mkdir(parents=True, exist_ok=True)
                _FILE.write_text(json.dumps(data, indent=1), "utf-8")
    except Exception as ex:  # noqa: BLE001
        print(f"[access] could not record visitor: {ex}", flush=True)


def people() -> list[str]:
    """Company emails that have opened OneView, most recent first."""
    ds = _dataset()
    try:
        if ds:
            _ensure_tables(ds)
            rows = bigquery.query(f"SELECT email, MAX(seen_at) AS t FROM `{ds}.access_users` GROUP BY email ORDER BY t DESC LIMIT 500")
            return [r["email"] for r in rows]
        data = json.loads(_FILE.read_text("utf-8"))
        return [e for e, _ in sorted(data.get("users", {}).items(), key=lambda kv: kv[1], reverse=True)]
    except Exception:  # noqa: BLE001
        return []
