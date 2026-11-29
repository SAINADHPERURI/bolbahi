"""
Tests for the optional Token Harbor LLM fallback (app/llm.py).

All HTTP is mocked (monkeypatch on httpx.Client.post) — no network is touched.
Covers: no key, missing model, valid single, multi-entry, invalid JSON, fenced
JSON, currency-word-as-name rejection, 429-then-success, timeout, circuit
breaker, per-IP rate limit, daily cap, and fallback to rules at the route level.
"""

import json
import os

import httpx
import pytest
from fastapi.testclient import TestClient


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _configure(monkeypatch, model="test-model", key="sk-test", cap="200"):
    monkeypatch.setenv("TOKENHARBOR_BASE_URL", "https://example.test/v1")
    if key is None:
        monkeypatch.delenv("TOKENHARBOR_API_KEY", raising=False)
    else:
        monkeypatch.setenv("TOKENHARBOR_API_KEY", key)
    if model is None:
        monkeypatch.delenv("TOKENHARBOR_MODEL", raising=False)
    else:
        monkeypatch.setenv("TOKENHARBOR_MODEL", model)
    monkeypatch.setenv("LLM_DAILY_CAP", cap)
    import importlib
    from app import llm as llm_module
    importlib.reload(llm_module)
    llm_module.reset_state()
    return llm_module


class _FakeResp:
    def __init__(self, status_code=200, body=None):
        self.status_code = status_code
        self._body = body if body is not None else {}
        self.text = json.dumps(self._body)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("err", request=None, response=None)

    def json(self):
        return self._body


def _ok_body(entries):
    content = json.dumps({"entries": entries})
    return {"choices": [{"message": {"content": content}}]}


def _patch_post(monkeypatch, responses):
    """responses: list of _FakeResp OR Exception, returned in order (last repeats)."""
    calls = {"n": 0}

    def fake_post(self, url, headers=None, json=None, **kw):
        i = min(calls["n"], len(responses) - 1)
        calls["n"] += 1
        r = responses[i]
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(httpx.Client, "post", fake_post)
    return calls


# ---------------------------------------------------------------------------
# Config / not-configured
# ---------------------------------------------------------------------------

def test_no_key(monkeypatch):
    llm = _configure(monkeypatch, key=None)
    assert llm.is_configured() is False
    out = llm.llm_parse("Ramu 150 udhaar", ip="1.1.1.1")
    assert out == {"error": "key not set"}


def test_missing_model(monkeypatch):
    llm = _configure(monkeypatch, model=None)
    assert llm.is_configured() is False
    out = llm.llm_parse("Ramu 150 udhaar", ip="1.1.1.1")
    assert out == {"error": "key not set"}


# ---------------------------------------------------------------------------
# Happy paths
# ---------------------------------------------------------------------------

def test_valid_single(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "ramu", "item": "rice",
         "quantity": "2 kilo", "amount": 150, "confidence": 0.9},
    ]))])
    out = llm.llm_parse("Ramu 150 udhaar", ip="1.1.1.1")
    assert out["source"] == "ai"
    assert out["intent"] == "add_credit"
    assert out["customer"] == "Ramu"
    assert out["amount"] == 150
    assert len(out["entries"]) == 1


def test_multi_entry(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "ramu", "amount": 150, "confidence": 0.8},
        {"intent": "add_payment", "customer": "sita", "amount": 200, "confidence": 0.8},
    ]))])
    out = llm.llm_parse("Ramu 150 aur Sita 200", ip="1.1.1.1")
    assert out["source"] == "ai"
    assert len(out["entries"]) == 2
    assert out["entries"][1]["intent"] == "add_payment"


def test_fenced_json(monkeypatch):
    llm = _configure(monkeypatch)
    fenced = "```json\n" + json.dumps({"entries": [
        {"intent": "add_credit", "customer": "Ramu", "amount": 100, "confidence": 0.7},
    ]}) + "\n```"
    _patch_post(monkeypatch, [_FakeResp(200, {"choices": [{"message": {"content": fenced}}]})])
    out = llm.llm_parse("Ramu 100", ip="1.1.1.1")
    assert out["source"] == "ai"
    assert out["amount"] == 100


# ---------------------------------------------------------------------------
# Validation / rejection
# ---------------------------------------------------------------------------

def test_invalid_json(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [_FakeResp(200, {"choices": [{"message": {"content": "not json"}}]})])
    out = llm.llm_parse("Ramu 150", ip="1.1.1.1")
    assert out == {"error": "ai failed"}


def test_currency_word_as_name_rejected(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "rupees", "amount": 150, "confidence": 0.9},
    ]))])
    out = llm.llm_parse("150 rupees", ip="1.1.1.1")
    assert out == {"error": "ai failed"}


def test_amount_clamped(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "Ramu", "amount": 999999999, "confidence": 0.9},
    ]))])
    out = llm.llm_parse("Ramu crore", ip="1.1.1.1")
    assert out["amount"] == llm.MAX_AMOUNT


# ---------------------------------------------------------------------------
# Retry / timeout / circuit breaker
# ---------------------------------------------------------------------------

def test_429_then_success(monkeypatch):
    llm = _configure(monkeypatch)
    calls = _patch_post(monkeypatch, [
        _FakeResp(429, {}),
        _FakeResp(200, _ok_body([
            {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
        ])),
    ])
    out = llm.llm_parse("Ramu 150", ip="1.1.1.1")
    assert out["source"] == "ai"
    assert calls["n"] == 2  # one retry


def test_timeout(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [httpx.TimeoutException("t")])
    out = llm.llm_parse("Ramu 150", ip="1.1.1.1")
    assert out == {"error": "ai failed"}


def test_circuit_breaker(monkeypatch):
    llm = _configure(monkeypatch)
    # CIRCUIT_FAIL_THRESHOLD consecutive failures open the circuit.
    _patch_post(monkeypatch, [httpx.TimeoutException("t")])
    for _ in range(llm.CIRCUIT_FAIL_THRESHOLD):
        assert llm.llm_parse("Ramu 150", ip="1.1.1.1") == {"error": "ai failed"}
    # Next call is skipped by the open circuit (no HTTP attempted).
    calls = _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
    ]))])
    out = llm.llm_parse("Ramu 150", ip="1.1.1.1")
    assert out == {"error": "ai failed"}
    assert calls["n"] == 0


# ---------------------------------------------------------------------------
# Rate limit / daily cap
# ---------------------------------------------------------------------------

def test_rate_limit_per_ip(monkeypatch):
    llm = _configure(monkeypatch, cap="1000")
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
    ]))])
    ok = 0
    for _ in range(llm.HOURLY_LIMIT_PER_IP + 5):
        out = llm.llm_parse("Ramu 150", ip="9.9.9.9")
        if out.get("source") == "ai":
            ok += 1
    assert ok == llm.HOURLY_LIMIT_PER_IP


def test_daily_cap(monkeypatch):
    llm = _configure(monkeypatch, cap="2")
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
    ]))])
    ok = 0
    for _ in range(5):
        out = llm.llm_parse("Ramu 150", ip="8.8.8.8")
        if out.get("source") == "ai":
            ok += 1
    assert ok == 2


def test_text_limit(monkeypatch):
    llm = _configure(monkeypatch)
    _patch_post(monkeypatch, [_FakeResp(200, _ok_body([
        {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
    ]))])
    out = llm.llm_parse("x" * 400, ip="1.1.1.1")
    assert out == {"error": "ai failed"}


# ---------------------------------------------------------------------------
# Route-level: hybrid routing + fallback + confirm-card routing
# ---------------------------------------------------------------------------

def _make_client():
    """Build a TestClient from the current app.main (no reload).

    main.py reads all config lazily via app.llm at call time, so setting env +
    reloading app.llm (in _configure) is enough; main's `llm` reference stays
    valid because it points at the same module object in sys.modules.
    """
    from app import main as main_module
    return TestClient(main_module.app)


def test_route_no_key_returns_rules(monkeypatch):
    _configure(monkeypatch, key=None, model=None)
    c = _make_client()
    with c:
        r = c.post("/api/parse", json={"text": "Ramu ko 150 udhaar"})
    assert r.status_code == 200
    body = r.json()
    assert body["source"] == "rules"
    assert body["intent"] == "add_credit"


def test_route_fallback_to_rules_on_ai_failure(monkeypatch):
    llm = _configure(monkeypatch)
    # Patch the internal _post_chat (TestClient uses httpx.Client too, so we
    # must not patch httpx globally here).
    def boom(messages):
        raise httpx.TimeoutException("t")
    monkeypatch.setattr(llm, "_post_chat", boom)
    c = _make_client()
    with c:
        r = c.post("/api/parse", json={"text": "random text 12345"})
    assert r.status_code == 200
    body = r.json()
    assert body.get("source") == "rules"


def test_route_uses_ai_when_configured(monkeypatch):
    llm = _configure(monkeypatch)
    content = json.dumps({"entries": [
        {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
    ]})
    monkeypatch.setattr(llm, "_post_chat", lambda messages: content)
    c = _make_client()
    with c:
        r = c.post("/api/parse", json={"text": "Ramu 150 aur Sita 200"})
    body = r.json()
    assert body["source"] == "ai"
    assert "entries" in body


def test_parse_llm_direct(monkeypatch):
    llm = _configure(monkeypatch)
    content = json.dumps({"entries": [
        {"intent": "add_credit", "customer": "Ramu", "amount": 150, "confidence": 0.9},
    ]})
    monkeypatch.setattr(llm, "_post_chat", lambda messages: content)
    c = _make_client()
    with c:
        r = c.post("/api/parse-llm", json={"text": "Ramu 150"})
    assert r.status_code == 200
    assert r.json()["source"] == "ai"


def test_ai_status_endpoint(monkeypatch):
    _configure(monkeypatch, key=None, model=None)
    c = _make_client()
    with c:
        r = c.get("/api/ai-status")
    assert r.json() == {"configured": False}