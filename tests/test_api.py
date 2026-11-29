"""
API flow tests using FastAPI TestClient.

Covers the full Day-1 demo flow:
  parse -> save entry -> check balance -> query by text
plus health, customers, ledger, error handling, and the optional LLM endpoint.

A throwaway SQLite file is used via the BOLBAHI_DB env var so tests never
touch the real database.
"""

import os
import tempfile

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(monkeypatch):
    """A TestClient backed by a fresh temporary database per test."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    monkeypatch.setenv("BOLBAHI_DB", path)

    # Reimport app modules so db.DB_PATH picks up the env var.
    import importlib
    from app import db as db_module
    importlib.reload(db_module)
    from app import main as main_module
    importlib.reload(main_module)

    with TestClient(main_module.app) as c:
        yield c
    os.unlink(path)


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_index_page(client):
    r = client.get("/")
    assert r.status_code == 200
    assert "Bolbahi" in r.text


def test_static_assets_served(client):
    # The frontend's CSS and JS must be reachable for the page to work.
    css = client.get("/static/styles.css")
    js = client.get("/static/app.js")
    assert css.status_code == 200
    assert js.status_code == 200
    assert "mic-btn" in css.text
    assert "handleUtterance" in js.text


def test_parse_no_save(client):
    r = client.post("/api/parse", json={"text": "Ramu ko 150 udhaar"})
    assert r.status_code == 200
    data = r.json()
    assert data["intent"] == "add_credit"
    assert data["customer"] == "Ramu"
    assert data["amount"] == 150
    # nothing saved yet
    assert client.get("/api/customers").json() == []


def test_full_flow(client):
    # 1. parse
    parsed = client.post("/api/parse", json={"text": "Ramu ko 150 udhaar"}).json()
    assert parsed["intent"] == "add_credit"

    # 2. save entry
    r = client.post("/api/entries", json={
        "customer": parsed["customer"],
        "amount": parsed["amount"],
        "type": "credit",
        "raw_text": "Ramu ko 150 udhaar",
    })
    assert r.status_code == 200
    entry = r.json()
    assert entry["balance"] == 150
    assert "spoken_reply" in entry

    # 3. add a payment of 50
    client.post("/api/entries", json={
        "customer": "Ramu", "amount": 50, "type": "payment",
    })

    # 4. query by text -> balance should be 100
    q = client.post("/api/query", json={"text": "Ramu ka kitna baaki hai?"}).json()
    assert q["handled"] is True
    assert q["customer"] == "Ramu"
    assert q["balance"] == 100
    assert "baaki" in q["spoken_reply"]


def test_customers_listing(client):
    client.post("/api/entries", json={"customer": "Sita", "amount": 200, "type": "credit"})
    r = client.get("/api/customers")
    assert r.status_code == 200
    sita = next(c for c in r.json() if c["customer"] == "Sita")
    assert sita["balance"] == 200
    assert "last_at" in sita


def test_customer_history_404(client):
    r = client.get("/api/customers/Nobody")
    assert r.status_code == 404


def test_ledger_newest_first(client):
    client.post("/api/entries", json={"customer": "A", "amount": 10, "type": "credit"})
    client.post("/api/entries", json={"customer": "B", "amount": 20, "type": "credit"})
    ledger = client.get("/api/ledger").json()
    assert [row["customer"] for row in ledger] == ["B", "A"]


def test_summary(client):
    s0 = client.get("/api/summary").json()
    assert s0["total_outstanding"] == 0
    assert s0["customer_count"] == 0
    assert s0["entries_today"] == 0
    assert s0["week_credit"] == 0
    assert s0["week_received"] == 0
    assert s0["oldest_unpaid_customer"] is None
    assert s0["oldest_unpaid_days"] == 0
    assert s0["top_debtors"] == []
    # add a credit 150 and a payment 50 for Ramu, plus a credit for Sita
    client.post("/api/entries", json={"customer": "Ramu", "amount": 150, "type": "credit"})
    client.post("/api/entries", json={"customer": "Ramu", "amount": 50, "type": "payment"})
    client.post("/api/entries", json={"customer": "Sita", "amount": 200, "type": "credit"})
    s = client.get("/api/summary").json()
    assert s["total_outstanding"] == 300  # (150-50) + 200
    assert s["customer_count"] == 2
    assert s["entries_today"] == 3


def test_summary_extras(client):
    """New Home-screen summary fields are computed from real data."""
    # Ramu owes 100 (150 credit - 50 paid today); Sita owes 200 (credit today).
    client.post("/api/entries", json={"customer": "Ramu", "amount": 150, "type": "credit"})
    client.post("/api/entries", json={"customer": "Ramu", "amount": 50, "type": "payment"})
    client.post("/api/entries", json={"customer": "Sita", "amount": 200, "type": "credit"})
    s = client.get("/api/summary").json()
    # week_credit = 150 + 200 = 350 ; week_received = 50
    assert s["week_credit"] == 350
    assert s["week_received"] == 50
    # both paid/created today, so oldest_unpaid_days is 0
    assert s["oldest_unpaid_days"] == 0
    assert s["oldest_unpaid_customer"] in {"Ramu", "Sita"}
    # top debtors sorted by balance desc, capped at 3
    assert [d["customer"] for d in s["top_debtors"]] == ["Sita", "Ramu"]
    assert s["top_debtors"][0]["balance"] == 200
    assert s["top_debtors"][1]["balance"] == 100


def test_summary_oldest_unpaid(client):
    """oldest_unpaid reflects the customer whose last payment was longest ago."""
    # Mohan: credit 500 today, never paid -> oldest (no payment).
    client.post("/api/entries", json={"customer": "Mohan", "amount": 500, "type": "credit"})
    # Sita: credit 200 today + a payment today -> last_paid today.
    client.post("/api/entries", json={"customer": "Sita", "amount": 200, "type": "credit"})
    client.post("/api/entries", json={"customer": "Sita", "amount": 50, "type": "payment"})
    s = client.get("/api/summary").json()
    # Mohan never paid -> reported as oldest with days 0 (sentinel clamped).
    assert s["oldest_unpaid_customer"] == "Mohan"
    assert s["oldest_unpaid_days"] == 0


def test_delete_entry_soft(client):
    entry = client.post(
        "/api/entries",
        json={"customer": "Ramu", "amount": 150, "type": "credit"},
    ).json()
    assert client.get("/api/summary").json()["total_outstanding"] == 150

    d = client.delete(f"/api/entries/{entry['id']}")
    assert d.status_code == 200
    assert d.json()["deleted"] is True

    # balance is gone, ledger empty, summary back to zero
    assert client.get("/api/summary").json()["total_outstanding"] == 0
    assert client.get("/api/ledger").json() == []
    # deleting again -> 404
    assert client.delete(f"/api/entries/{entry['id']}").status_code == 404


def test_passport(client):
    # empty passport
    p0 = client.get("/api/passport").json()
    assert p0 == {
        "repayment_rate": 0, "active_customers": 0, "total_entries": 0,
        "days_active": 0, "status": "Building history",
    }
    # 1 credit 200 + 1 payment 50 => repayment_rate 25%
    client.post("/api/entries", json={"customer": "Ramu", "amount": 200, "type": "credit"})
    client.post("/api/entries", json={"customer": "Ramu", "amount": 50, "type": "payment"})
    p = client.get("/api/passport").json()
    assert p["repayment_rate"] == 25
    assert p["active_customers"] == 1
    assert p["total_entries"] == 2
    assert p["days_active"] == 1
    assert p["status"] == "Building history"  # < 10 entries


def test_query_non_balance(client):
    q = client.post("/api/query", json={"text": "Ramu ko 150 udhaar"}).json()
    assert q["handled"] is False
    assert "spoken_reply" in q


def test_bad_input_no_500(client):
    # missing required field -> 422, not 500
    r = client.post("/api/entries", json={"customer": "X"})
    assert r.status_code == 422


def test_parse_llm_without_key(client, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    r = client.post("/api/parse-llm", json={"text": "Ramu ko 150 udhaar"})
    assert r.status_code == 200
    assert r.json() == {"error": "key not set"}


def test_multi_entry_guarded_without_ai(client, monkeypatch):
    """Without AI, a multi-entry sentence must NOT yield a garbled single entry."""
    monkeypatch.delenv("TOKENHARBOR_API_KEY", raising=False)
    monkeypatch.delenv("TOKENHARBOR_MODEL", raising=False)
    r = client.post("/api/parse", json={"text": "Ramu 150 aur Sita 200"})
    body = r.json()
    assert body["intent"] == "unknown"
    assert body.get("entries") == []
    # A single-entry sentence still parses via rules.
    r2 = client.post("/api/parse", json={"text": "Ramu ko 150 udhaar"})
    assert r2.json()["intent"] == "add_credit"


def test_demo_seed_and_reset(client):
    # Empty to start.
    assert client.get("/api/customers").json() == []
    # Load demo data.
    r = client.post("/api/demo/seed")
    assert r.status_code == 200
    summary = r.json()["summary"]
    assert summary["customer_count"] == 6
    assert summary["total_outstanding"] > 0
    customers = client.get("/api/customers").json()
    assert len(customers) == 6
    # Exactly one cleared customer (balance 0).
    cleared = [c for c in customers if c["balance"] == 0]
    assert len(cleared) == 1
    # ~25 ledger entries over the last 14 days.
    assert len(client.get("/api/ledger").json()) == 25
    # Reset wipes everything.
    assert client.post("/api/demo/reset").json() == {"reset": True}
    assert client.get("/api/customers").json() == []
    assert client.get("/api/ledger").json() == []