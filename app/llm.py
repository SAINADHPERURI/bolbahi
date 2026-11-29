"""
Optional Token Harbor LLM fallback for Bolbahi.

Token Harbor is an OpenAI-compatible gateway. This module turns one spoken
sentence into the SAME dict schema as ``parser.parse()`` plus an ``entries``
list (to support several entries in one sentence) and ``source: "ai"``.

Design goals:
  * The app works fully with NO key and NO .env. If the key or model is
    missing, ``llm_parse`` returns ``{"error": "key not set"}`` and never
    raises.
  * Only the single sentence is ever sent. No ledger data, no customer lists.
  * The key is read from the environment, never hardcoded, logged, or returned.
  * Cost / abuse control: per-IP hourly rate limit, a global daily cap, a
    300-character text limit, and a circuit breaker after repeated failures.
  * All HTTP is mocked in tests; no network is touched there.

Public API:
    llm_parse(text, lang) -> dict
    is_configured() -> bool
    reset_state() -> None   (test helper)
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from typing import Any

import httpx

from app import parser as rule_parser

# ---------------------------------------------------------------------------
# Configuration (all from env; no hardcoded secrets or model names)
# ---------------------------------------------------------------------------

DEFAULT_BASE_URL = "https://tokenharbor.ai/v1"
TEXT_LIMIT = 300
REQUEST_TIMEOUT = 20.0
MAX_AMOUNT = 10_000_000  # clamp to a sane rupee range
MIN_AMOUNT = 0

# Rate / cost control
HOURLY_LIMIT_PER_IP = 20
DAILY_CAP_DEFAULT = 200
CIRCUIT_FAIL_THRESHOLD = 5
CIRCUIT_COOLDOWN = 30.0  # seconds

SYSTEM_PROMPT = (
    "Extract kirana ledger entries from one spoken sentence in Hinglish, "
    "Hindi, Telugu or English. Respond with JSON only: {entries:[{"
    "intent: add_credit|add_payment|balance_query, customer, item, quantity, "
    "amount (integer rupees), confidence 0-1}]}. Names are people, never "
    "currency words. If unsure, lower confidence. No prose."
)

# Currency / filler words that can never be a customer name (shared stop-list).
CURRENCY_WORDS = {
    "rs", "rupee", "rupees", "rupaye", "rupayalu", "rupalu", "rupai", "rupa",
    "credit", "payment", "udhaar", "udhar", "udhaaar", "baaki", "baki",
    "balance", "due", "loan", "cash",
}
FILLER_WORDS = rule_parser.FILLER_WORDS | rule_parser.NAME_STOPWORDS


# ---------------------------------------------------------------------------
# In-memory state (rate limit, daily cap, circuit breaker)
# ---------------------------------------------------------------------------

class _State:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.ip_calls: dict[str, list[float]] = {}   # ip -> [epoch seconds]
        self.daily_count = 0
        self.daily_day = time.strftime("%Y-%m-%d", time.gmtime())
        self.consecutive_failures = 0
        self.circuit_open_until = 0.0

    def _roll_day(self) -> None:
        today = time.strftime("%Y-%m-%d", time.gmtime())
        if today != self.daily_day:
            self.daily_day = today
            self.daily_count = 0

    def allow(self, ip: str, daily_cap: int) -> tuple[bool, str]:
        """Return (allowed, reason). reason is a short code for logging."""
        with self.lock:
            self._roll_day()
            now = time.time()
            # circuit breaker
            if now < self.circuit_open_until:
                return False, "circuit_open"
            # daily cap
            if self.daily_count >= daily_cap:
                return False, "daily_cap"
            # per-IP hourly limit
            calls = [t for t in self.ip_calls.get(ip, []) if now - t < 3600]
            if len(calls) >= HOURLY_LIMIT_PER_IP:
                self.ip_calls[ip] = calls
                return False, "ip_rate"
            calls.append(now)
            self.ip_calls[ip] = calls
            self.daily_count += 1
            return True, "ok"

    def record_success(self) -> None:
        with self.lock:
            self.consecutive_failures = 0

    def record_failure(self) -> None:
        with self.lock:
            self.consecutive_failures += 1
            if self.consecutive_failures >= CIRCUIT_FAIL_THRESHOLD:
                self.circuit_open_until = time.time() + CIRCUIT_COOLDOWN


STATE = _State()


def reset_state() -> None:
    """Clear all in-memory counters (used by tests)."""
    with STATE.lock:
        STATE.ip_calls.clear()
        STATE.daily_count = 0
        STATE.daily_day = time.strftime("%Y-%m-%d", time.gmtime())
        STATE.consecutive_failures = 0
        STATE.circuit_open_until = 0.0


# ---------------------------------------------------------------------------
# Config helpers
# ---------------------------------------------------------------------------

def _base_url() -> str:
    return (os.environ.get("TOKENHARBOR_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")


def _api_key() -> str:
    return os.environ.get("TOKENHARBOR_API_KEY", "").strip()


def _model() -> str:
    return os.environ.get("TOKENHARBOR_MODEL", "").strip()


def _daily_cap() -> int:
    try:
        return int(os.environ.get("LLM_DAILY_CAP", DAILY_CAP_DEFAULT))
    except (TypeError, ValueError):
        return DAILY_CAP_DEFAULT


def is_configured() -> bool:
    """True only when BOTH a key and a model are set."""
    return bool(_api_key()) and bool(_model())


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

def _valid_name(name: Any) -> bool:
    if not isinstance(name, str):
        return False
    n = name.strip().lower()
    if not n or n.isdigit():
        return False
    if n in CURRENCY_WORDS or n in FILLER_WORDS:
        return False
    return True


def _clamp_amount(value: Any) -> int | None:
    try:
        amt = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    if amt < MIN_AMOUNT:
        amt = MIN_AMOUNT
    if amt > MAX_AMOUNT:
        amt = MAX_AMOUNT
    return amt


def _normalize_entry(raw: dict) -> dict | None:
    """Validate one entry dict; return a clean dict or None if unusable."""
    if not isinstance(raw, dict):
        return None
    intent = raw.get("intent")
    if intent not in ("add_credit", "add_payment", "balance_query"):
        return None
    customer = raw.get("customer")
    if not _valid_name(customer):
        return None
    amount = _clamp_amount(raw.get("amount"))
    if intent in ("add_credit", "add_payment") and amount is None:
        return None
    try:
        conf = float(raw.get("confidence", 0.5))
    except (TypeError, ValueError):
        conf = 0.5
    conf = max(0.0, min(1.0, conf))
    item = raw.get("item")
    quantity = raw.get("quantity")
    return {
        "intent": intent,
        "customer": customer.strip().capitalize(),
        "item": item.strip() if isinstance(item, str) and item.strip() else None,
        "quantity": quantity.strip() if isinstance(quantity, str) and quantity.strip() else None,
        "amount": amount,
        "confidence": round(conf, 2),
    }


def _strip_fences(text: str) -> str:
    """Remove ```json ... ``` or ``` ... ``` markdown fences."""
    t = text.strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z0-9]*\s*", "", t)
        t = re.sub(r"\s*```$", "", t)
    return t.strip()


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

def _post_chat(messages: list[dict]) -> str:
    """POST to the gateway; return the assistant text. Raises on failure."""
    url = _base_url() + "/chat/completions"
    headers = {
        "Authorization": "Bearer " + _api_key(),
        "Content-Type": "application/json",
    }
    payload = {
        "model": _model(),
        "messages": messages,
        "temperature": 0,
        "max_tokens": 512,
    }
    with httpx.Client(timeout=REQUEST_TIMEOUT) as client:
        resp = client.post(url, headers=headers, json=payload)
        if resp.status_code in (429, 500, 502, 503, 504):
            raise _Retryable(f"status {resp.status_code}")
        resp.raise_for_status()
        data = resp.json()
    return data["choices"][0]["message"]["content"]


class _Retryable(Exception):
    """Raised for 429/5xx so the caller can retry once with backoff."""


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def llm_parse(text: str, lang: str = "en", ip: str = "unknown") -> dict:
    """
    Parse one sentence via Token Harbor. Never raises.

    Returns the parser.parse() schema plus ``entries`` and ``source: "ai"`` on
    success, or ``{"error": ...}`` on any failure / not-configured.
    """
    if not is_configured():
        return {"error": "key not set"}

    raw = text if isinstance(text, str) else str(text)
    if len(raw) > TEXT_LIMIT:
        return {"error": "ai failed"}
    if not raw.strip():
        return {"error": "ai failed"}

    allowed, reason = STATE.allow(ip, _daily_cap())
    if not allowed:
        # Log only the reason code, never the text or key.
        print(f"[llm] skip ({reason})")
        return {"error": "ai failed"}

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": raw},
    ]

    content = None
    try:
        try:
            content = _post_chat(messages)
        except _Retryable:
            time.sleep(0.5)  # short backoff, then one retry
            content = _post_chat(messages)
    except httpx.TimeoutException:
        print("[llm] error (timeout)")
        STATE.record_failure()
        return {"error": "ai failed"}
    except Exception as exc:  # noqa: BLE001 - never raise to the route
        print(f"[llm] error ({type(exc).__name__})")
        STATE.record_failure()
        return {"error": "ai failed"}

    try:
        cleaned = _strip_fences(content)
        data = json.loads(cleaned)
        entries_raw = data.get("entries") if isinstance(data, dict) else None
        if not isinstance(entries_raw, list) or not entries_raw:
            raise ValueError("no entries")
        entries = []
        for er in entries_raw:
            ne = _normalize_entry(er)
            if ne is not None:
                entries.append(ne)
        if not entries:
            raise ValueError("no valid entries")
    except Exception as exc:  # noqa: BLE001
        print(f"[llm] error (parse:{type(exc).__name__})")
        STATE.record_failure()
        return {"error": "ai failed"}

    STATE.record_success()

    # Build the parser.parse()-compatible top-level dict from the first entry,
    # and attach the full entries list for multi-entry confirm cards.
    first = entries[0]
    result = {
        "intent": first["intent"],
        "customer": first["customer"],
        "item": first["item"],
        "amount": first["amount"],
        "quantity": first["quantity"],
        "confidence": first["confidence"],
        "raw": raw,
        "entries": entries,
        "source": "ai",
    }
    return result