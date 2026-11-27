"""
Parametrized parser test over the 100+ sentence natural-language corpus.

Checks intent + amount for every case, and the customer name when provided.
Prints a clear failure report and asserts a 95%+ pass rate on intent+amount.

Run:  pytest -q tests/test_natural.py
"""

import pytest

from app.parser import parse
from tests.natural_sentences import CASES


def _check(case):
    """Return a list of human-readable failure strings for one case."""
    r = parse(case["text"])
    problems = []
    if r["intent"] != case["intent"]:
        problems.append(
            f"intent {r['intent']!r} != {case['intent']!r}")
    if r["amount"] != case["amount"]:
        problems.append(
            f"amount {r['amount']!r} != {case['amount']!r}")
    if case.get("customer") is not None and r["customer"] != case["customer"]:
        problems.append(
            f"customer {r['customer']!r} != {case['customer']!r}")
    return problems


@pytest.mark.parametrize("case", CASES, ids=[c["text"] for c in CASES])
def test_natural_sentence(case):
    problems = _check(case)
    assert not problems, f"{case['text']!r}: " + "; ".join(problems)


def test_corpus_accuracy_threshold():
    """At least 95% of the corpus must pass on intent + amount."""
    failures = []
    for case in CASES:
        r = parse(case["text"])
        if r["intent"] != case["intent"] or r["amount"] != case["amount"]:
            failures.append(
                f"  {case['text']!r}\n"
                f"     expected intent={case['intent']!r} amount={case['amount']!r}\n"
                f"     got      intent={r['intent']!r} amount={r['amount']!r}"
            )
    total = len(CASES)
    passed = total - len(failures)
    rate = passed / total
    report = (
        f"\nParser corpus: {passed}/{total} passed ({rate:.0%})\n"
        + ("Failures:\n" + "\n".join(failures) if failures else "All good.\n")
    )
    print(report)
    assert rate >= 0.95, report