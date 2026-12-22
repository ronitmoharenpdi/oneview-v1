"""Settings, read from the .env file (copy .env.example to .env)."""
from __future__ import annotations

import os
import re
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:  # python-dotenv is optional
    pass


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


ROOT = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT / "static"

# 8070 on purpose: 8000 is the CRO Agent and 8060 is OneView v2.
PORT = _int("PORT", 8070)

# Which websites this open (no-login) version shows: "all" (default), or a shorter list. Words separated by ; matched against the website address and
# name, for example angelone;qualys. Everything else stays hidden and cannot be opened.
SITES = [x.strip().lower().replace(" ", "").replace("-", "") for x in re.split(r"[,;]", os.getenv("SITES", "all")) if x.strip()]
