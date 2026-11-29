"""
Bolbahi API — a voice-first udhaar (credit) ledger for Indian kirana shops.

Run (local):   uvicorn app.main:app --reload --port 3000
Run (Docker):  docker compose up --build   (serves on http://localhost:3000)

The rule-based parser (app/parser.py) is the DEFAULT path. The optional LLM
endpoint (POST /api/parse-llm) only activates if ANTHROPIC_API_KEY is set;
otherwise it returns {"error": "key not set"} with HTTP 200 (never crashes).
"""

from __future__ import annotations

import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app import db, llm, parser
from app.models import EntryRequest, ParseRequest, QueryRequest


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Auto-create the SQLite tables when the app boots."""
    db.init_db()
    yield


app = FastAPI(
    title="Bolbahi API",
    version="0.1.0",
    description="Voice-first udhaar ledger for kirana shops (Day 1 backend).",
    lifespan=lifespan,
)

# CORS enabled so tomorrow's frontend (any origin) can call the API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

STATIC_DIR = Path(__file__).parent / "static"

# Serve the frontend's CSS/JS from /static (index.html itself is served at "/").
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


# ---------------------------------------------------------------------------
# Static placeholder page + health
# ---------------------------------------------------------------------------

@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    """Serve the placeholder page."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/ai-status")
def api_ai_status() -> dict:
    """Whether the optional AI assist is configured (no secrets exposed)."""
    return {"configured": llm.is_configured()}


# ---------------------------------------------------------------------------
# Parse / entries / query
# ---------------------------------------------------------------------------

@app.post("/api/parse")
def api_parse(req: ParseRequest, request: Request) -> dict:
    """
    Parse text into a structured dict WITHOUT saving anything.

    Hybrid: run the rule parser first. Only if the result is weak (unknown,
    low confidence, or the sentence looks multi-entry) AND the AI is
    configured, try the LLM fallback. The AI result is used only if valid;
    otherwise the rule result is returned. Either way the caller sees
    ``source`` ("ai" or "rules") so the confirm card can badge it.

    Safety: the rule parser can only emit a single entry and, for a
    multi-entry sentence, pairs the wrong name/amount. So if the sentence
    looks multi-entry and the AI is unavailable, we return ``unknown`` rather
    than a silently-wrong single record (the UI then asks the user to repeat).
    """
    rule = parser.parse(req.text)
    if not _should_try_ai(req.text, rule) or not llm.is_configured():
        rule.setdefault("source", "rules")
        return _guard_multi(req.text, rule)

    ip = request.client.host if request.client else "unknown"
    ai = llm.llm_parse(req.text, ip=ip)
    if "error" not in ai:
        return ai
    # AI failed or not configured -> fall back to the rule result, but never
    # emit a garbled single entry for a multi-entry utterance.
    rule.setdefault("source", "rules")
    return _guard_multi(req.text, rule)


@app.post("/api/entries")
def api_entries(req: EntryRequest) -> dict:
    """Save a transaction and return the entry plus the new balance."""
    if req.amount < 0:
        raise HTTPException(status_code=422, detail="amount must be >= 0")
    entry = db.add_entry(
        customer=req.customer,
        amount=req.amount,
        type=req.type,
        item=req.item,
        quantity=req.quantity,
        raw_text=req.raw_text,
    )
    entry["spoken_reply"] = _spoken_reply(
        req.customer, entry["balance"]
    )
    return entry


@app.get("/api/customers")
def api_customers() -> list:
    """List all customers with their balances."""
    return db.list_customers()


@app.get("/api/customers/{name}")
def api_customer(name: str) -> dict:
    """Balance + transaction history for one customer."""
    data = db.get_customer_history(name)
    if data is None:
        raise HTTPException(status_code=404, detail="customer not found")
    data["spoken_reply"] = _spoken_reply(name, data["balance"])
    return data


@app.post("/api/query")
def api_query(req: QueryRequest) -> dict:
    """If the text is a balance query, return customer + balance + spoken reply."""
    parsed = parser.parse(req.text)
    if parsed["intent"] != "balance_query" or not parsed["customer"]:
        return {
            "handled": False,
            "parsed": parsed,
            "spoken_reply": "Sorry, samajh nahi aaya. Dobara boliye.",
        }
    history = db.get_customer_history(parsed["customer"])
    balance = history["balance"] if history else 0
    return {
        "handled": True,
        "customer": parsed["customer"],
        "balance": balance,
        "spoken_reply": _spoken_reply(parsed["customer"], balance),
    }


@app.get("/api/ledger")
def api_ledger() -> list:
    """All transactions, newest first."""
    return db.list_ledger()


@app.delete("/api/entries/{entry_id}")
def api_delete_entry(entry_id: int) -> dict:
    """Soft-delete a transaction (used by the 10-second 'Undo' link)."""
    ok = db.soft_delete_entry(entry_id)
    if not ok:
        raise HTTPException(status_code=404, detail="entry not found")
    return {"deleted": True, "id": entry_id}


@app.get("/api/summary")
def api_summary() -> dict:
    """Shop-wide stats for the top strip: outstanding, customers, today's entries."""
    return db.get_summary()


@app.get("/api/passport")
def api_passport() -> dict:
    """Credit Passport: repayment rate, active customers, entries, days, status."""
    return db.get_passport()


@app.post("/api/demo/seed")
def api_demo_seed() -> dict:
    """Reset and load ~25 realistic demo entries (6 customers, 14 days)."""
    summary = db.seed_demo()
    return {"seeded": True, "summary": summary}


@app.post("/api/demo/reset")
def api_demo_reset() -> dict:
    """Delete all customers and entries."""
    db.reset_all()
    return {"reset": True}


# ---------------------------------------------------------------------------
# Optional LLM parser (direct testing endpoint)
# ---------------------------------------------------------------------------

@app.post("/api/parse-llm")
def api_parse_llm(req: ParseRequest, request: Request) -> dict:
    """
    Optional LLM-assisted parse, for direct testing of the AI path.

    If Token Harbor is not configured (no key or no model), returns
    ``{"error": "key not set"}`` with HTTP 200 instead of crashing. The
    rule-based parser remains the default for the app; this endpoint always
    attempts the AI (subject to rate/cost limits and the circuit breaker).
    """
    ip = request.client.host if request.client else "unknown"
    return llm.llm_parse(req.text, ip=ip)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# Two amounts anywhere (e.g. "Ramu 150 aur Sita 200") hint at multiple entries.
_AMOUNT_RE = re.compile(r"\d+")


def _looks_multi_entry(text: str) -> bool:
    """Heuristic: two amounts, or 'aur'/'and'/',' between name-ish tokens."""
    if len(_AMOUNT_RE.findall(text)) >= 2:
        return True
    low = text.lower()
    if " aur " in low or " and " in low:
        return True
    # a comma separating two capitalized / name-like words
    if "," in text:
        parts = [p.strip() for p in text.split(",") if p.strip()]
        if len(parts) >= 2:
            return True
    return False


def _should_try_ai(text: str, rule: dict) -> bool:
    """Decide whether the LLM fallback is worth attempting for this utterance."""
    if rule.get("intent") == "unknown":
        return True
    if float(rule.get("confidence", 0.0)) < 0.6:
        return True
    if _looks_multi_entry(text):
        return True
    return False


def _guard_multi(text: str, rule: dict) -> dict:
    """Never emit a garbled single entry for a multi-entry utterance.

    The rule parser is single-entry only; given "Ramu 150 aur Sita 200" it
    returns one wrong record (first name + last amount). When the AI is
    unavailable we would rather ask the user to repeat than save bad data.
    """
    if _looks_multi_entry(text) and rule.get("intent") != "unknown":
        blocked = dict(rule)
        blocked["intent"] = "unknown"
        blocked["entries"] = []
        return blocked
    return rule


def _spoken_reply(customer: str, balance: int) -> str:
    """Short Hinglish sentence the frontend will read aloud."""
    if balance > 0:
        return f"{customer} ka {balance} rupaye baaki hai."
    if balance < 0:
        return f"{customer} ko {abs(balance)} rupaye wapas dene hain."
    return f"{customer} ka hisaab clear hai."