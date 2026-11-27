"""
Parser tests: 30+ parametrized sentences across all intents.

Covers Hinglish, Telugu-in-Roman-script, English, number words, and name
casing. Run with:  pytest -q
"""

import pytest

from app.parser import parse


# Each case: (text, expected_intent, expected_customer, expected_amount)
CASES = [
    # --- add_credit ---
    ("Ramu ko 2 kilo chawal, 150 udhaar", "add_credit", "Ramu", 150),
    ("Ramu ko 150 rupaye ka udhaar diya", "add_credit", "Ramu", 150),
    ("Ravi ki 100 rupayalu udhaar ivvandi", "add_credit", "Ravi", 100),
    ("Give Kumar 50 rupees credit for sugar", "add_credit", "Kumar", 50),
    ("Ramu ko do sau rupaye udhaar", "add_credit", "Ramu", 200),
    ("Sita ko dedh sau rupaye ka udhaar", "add_credit", "Sita", 150),
    ("Mohan ko paanch sau udhaar diya", "add_credit", "Mohan", 500),
    ("Ramu ko hazaar rupaye udhaar", "add_credit", "Ramu", 1000),
    ("Ramu ko nooru rupayalu ivvandi", "add_credit", "Ramu", 100),
    ("Ajay ko ₹75 udhaar", "add_credit", "Ajay", 75),
    ("ravi ko 100 rupaye udhaar diya", "add_credit", "Ravi", 100),
    ("RAJU ko 90 rupaye ka udhaar", "add_credit", "Raju", 90),

    # --- add_payment ---
    ("Sita ne 200 rupaye diye", "add_payment", "Sita", 200),
    ("Sita paid 200", "add_payment", "Sita", 200),
    ("Ramu ne 500 wapas kiye", "add_payment", "Ramu", 500),
    ("Mohan ne jama kar diye 300", "add_payment", "Mohan", 300),
    ("Ravi paid rupees 150", "add_payment", "Ravi", 150),
    ("Sita ne do sau diye", "add_payment", "Sita", 200),
    ("Kumar paid 1,000 rupees", "add_payment", "Kumar", 1000),
    ("ramu ne 50 rupees diye", "add_payment", "Ramu", 50),

    # --- balance_query ---
    ("Ramu ka kitna baaki hai?", "balance_query", "Ramu", None),
    ("Ramu ki balance entha?", "balance_query", "Ramu", None),
    ("Sita ka balance batao", "balance_query", "Sita", None),
    ("Ravi ki kitni baaki hai", "balance_query", "Ravi", None),
    ("Mohan ka kitna dena hai", "balance_query", "Mohan", None),
    ("ramu ka baaki kitna hai", "balance_query", "Ramu", None),

    # --- unknown / gibberish ---
    ("hello world", "unknown", None, None),
    ("the weather is nice today", "unknown", None, None),
    ("", "unknown", None, None),
    ("random text 12345", "unknown", None, None),
    ("kya haal hai", "unknown", None, None),
]


@pytest.mark.parametrize(
    "text,intent,customer,amount",
    CASES,
)
def test_parse_cases(text, intent, customer, amount):
    result = parse(text)
    assert result["intent"] == intent, f"{text!r} -> {result}"
    assert result["customer"] == customer, f"{text!r} -> {result}"
    assert result["amount"] == amount, f"{text!r} -> {result}"
    # raw text is always echoed back unchanged
    assert result["raw"] == text


def test_result_shape():
    """Every result has exactly the documented keys."""
    result = parse("Ramu ko 150 udhaar")
    assert set(result.keys()) == {
        "intent", "customer", "item", "amount",
        "quantity", "confidence", "raw",
    }


def test_quantity_extracted():
    result = parse("Ramu ko 2 kilo chawal, 150 udhaar")
    assert result["quantity"] == "2 kilo"
    assert result["item"] == "chawal"


def test_item_extracted_english():
    result = parse("Give Kumar 50 rupees credit for sugar")
    assert result["item"] == "sugar"


def test_name_casing_normalized():
    """'ramu' and 'Ramu' must map to the same customer name."""
    a = parse("ramu ko 100 udhaar")
    b = parse("Ramu ko 100 udhaar")
    assert a["customer"] == b["customer"] == "Ramu"


def test_confidence_in_range():
    for text, *_ in CASES:
        r = parse(text)
        assert 0.0 <= r["confidence"] <= 1.0


def test_unknown_low_confidence():
    r = parse("asdfgh jkl qwerty")
    assert r["intent"] == "unknown"
    assert r["confidence"] <= 0.3


def test_missing_amount_lowers_confidence():
    with_amount = parse("Ramu ko 150 udhaar")
    without_amount = parse("Ramu ko udhaar")
    assert without_amount["confidence"] < with_amount["confidence"]


def test_empty_string_safe():
    r = parse("")
    assert r["intent"] == "unknown"
    assert r["customer"] is None


def test_non_string_input_safe():
    # never crash on weird input
    r = parse(None)  # type: ignore[arg-type]
    assert r["intent"] == "unknown"