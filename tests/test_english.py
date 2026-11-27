"""
Regression tests for the English example sentences shown in the UI
(hero hint + example chips). These must parse correctly so the English
mode is usable end to end.
"""

import pytest

from app.parser import parse


CASES = [
    # (text, intent, customer, amount)
    ("Ramu took 150 on credit", "add_credit", "Ramu", 150),
    ("Sita paid 200", "add_payment", "Sita", 200),
    ("How much does Ramu owe?", "balance_query", "Ramu", None),
    ("How much does Ramu owe", "balance_query", "Ramu", None),
    ("Ramu took 2 kilos of rice, 150 on credit", "add_credit", "Ramu", 150),
]


@pytest.mark.parametrize("text,intent,customer,amount", CASES,
                         ids=[c[0] for c in CASES])
def test_english_example_parses(text, intent, customer, amount):
    r = parse(text)
    assert r["intent"] == intent, f"{text!r}: intent {r['intent']!r} != {intent!r}"
    assert r["customer"] == customer, f"{text!r}: customer {r['customer']!r} != {customer!r}"
    assert r["amount"] == amount, f"{text!r}: amount {r['amount']!r} != {amount!r}"


def test_english_rice_item_and_quantity():
    r = parse("Ramu took 2 kilos of rice, 150 on credit")
    assert r["item"] == "rice"
    assert r["quantity"].startswith("2 kilo")