"""
Bolbahi API — a voice-first udhaar (credit) ledger for Indian kirana shops.

Run (local):   uvicorn app.main:app --reload --port 3000
Run (Docker):  docker compose up --build   (serves on http://localhost:3000)

The rule-based parser (app/parser.py) is the DEFAULT path. The optional LLM
endpoint (POST /api/parse-llm) only activates if ANTHROPIC_API_KEY is set;
otherwise it returns {"error": "key not set"} with HTTP 200 (never crashes).
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app import db, parser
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


# ---------------------------------------------------------------------------
# Parse / entries / query
# ---------------------------------------------------------------------------

@app.post("/api/parse")
def api_parse(req: ParseRequest) -> dict:
    """Parse text into a structured dict WITHOUT saving anything."""
    return parser.parse(req.text)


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
# Optional LLM parser (only works if ANTHROPIC_API_KEY is set)
# ---------------------------------------------------------------------------

@app.post("/api/parse-llm")
def api_parse_llm(req: ParseRequest) -> dict:
    """
    Optional LLM-assisted parse. If no API key is configured, return a clear
    message with HTTP 200 instead of crashing. The rule-based parser remains
    the default for the app.
    """
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key or api_key == "your_key_here":
        return {"error": "key not set"}

    # Minimal Anthropic call using httpx. Kept small and dependency-light.
    try:
        import httpx

        resp = httpx.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": "claude-3-5-sonnet-latest",
                "max_tokens": 300,
                "messages": [
                    {
                        "role": "user",
                        "content": (
                            "Parse this kirana-shop udhaar utterance into JSON with "
                            "keys intent,customer,item,amount,quantity,confidence,raw. "
                            "intent is one of add_credit,add_payment,balance_query,"
                            "unknown. Utterance: " + req.text
                        ),
                    }
                ],
            },
            timeout=20,
        )
        resp.raise_for_status()
        text = resp.json()["content"][0]["text"]
        return {"llm_raw": text, "source": "anthropic"}
    except Exception as exc:  # noqa: BLE001 - never 500 on optional path
        return {"error": "llm call failed", "detail": str(exc)}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _spoken_reply(customer: str, balance: int) -> str:
    """Short Hinglish sentence the frontend will read aloud."""
    if balance > 0:
        return f"{customer} ka {balance} rupaye baaki hai."
    if balance < 0:
        return f"{customer} ko {abs(balance)} rupaye wapas dene hain."
    return f"{customer} ka hisaab clear hai."