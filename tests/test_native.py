"""
Native-script parser tests: Devanagari (Hindi) and Telugu script, plus
mixed-script sentences. Complements tests/natural_sentences.py (Latin).

Each case: (text, intent, amount, customer). Customer None = don't check.
Run: pytest -q tests/test_native.py
"""

import pytest

from app.parser import parse

CASES = [
    # ---- Devanagari credit ----
    ("रामू को डेढ़ सौ रुपये उधार", "add_credit", 150, "Ramu"),
    ("रामू को दो सौ रुपये उधारी", "add_credit", 200, "Ramu"),
    ("सीता को पाँच सौ रुपये उधार दीजिए", "add_credit", 500, "Sita"),
    ("रवि को एक हज़ार रुपये उधार", "add_credit", 1000, "Ravi"),
    ("कुमार को ढाई सौ रुपये उधार", "add_credit", 250, "Kumar"),
    ("रामू १५० उधार", "add_credit", 150, "Ramu"),
    ("रामू को ₹७५ उधार", "add_credit", 75, "Ramu"),
    ("मोहन को सौ रुपये उधार", "add_credit", 100, "Mohan"),

    # ---- Devanagari payment ----
    ("सीता ने दो सौ रुपये दिए", "add_payment", 200, "Sita"),
    ("रामू ने पचास रुपये दिए", "add_payment", 50, "Ramu"),
    ("रवि ने एक सौ रुपये लौटाए", "add_payment", 100, "Ravi"),
    ("सीता ने २०० रुपये दिए", "add_payment", 200, "Sita"),

    # ---- Devanagari balance ----
    ("रामू का कितना बाकी है", "balance_query", None, "Ramu"),
    ("सीता का बाकी कितना है", "balance_query", None, "Sita"),
    ("रवि का balance बताओ", "balance_query", None, "Ravi"),
    ("रामू की बाकी रकम कितनी है", "balance_query", None, "Ramu"),

    # ---- Telugu credit ----
    ("రాము కి నూట రూపాయలు అప్పు", "add_credit", 100, "Ramu"),
    ("సీత కి రెండు వందలు రూపాయలు అప్పు", "add_credit", 200, "Sita"),
    ("రవి కి ఐదు వందలు అప్పు", "add_credit", 500, "Ravi"),
    ("కుమార్ కి వెయ్యి రూపాయలు అప్పు", "add_credit", 1000, "Kumar"),
    ("రాము కి ౧౫౦ రూపాయలు అప్పు", "add_credit", 150, "Ramu"),
    ("రాము అప్పు తీసుకున్నాడు ౭౫ రూపాయలు", "add_credit", 75, "Ramu"),

    # ---- Telugu payment ----
    ("సీత ఇచ్చారు రెండు వందలు రూపాయలు", "add_payment", 200, "Sita"),
    ("రాము ఇచ్చాడు నూట రూపాయలు", "add_payment", 100, "Ramu"),
    ("రవి తిరిగి ఇచ్చారు ఐదు వందలు", "add_payment", 500, "Ravi"),

    # ---- Telugu balance ----
    ("రాము బాకీ ఎంత", "balance_query", None, "Ramu"),
    ("సీత బాకీ ఎంత ఉంది", "balance_query", None, "Sita"),
    ("రవి కి ఎంత బాకీ", "balance_query", None, "Ravi"),

    # ---- Mixed script (native name + Latin number/word) ----
    ("रामू ko 150 udhaar", "add_credit", 150, "Ramu"),
    ("Ramu కి 150 అప్పు", "add_credit", 150, "Ramu"),
    ("सीता paid 200", "add_payment", 200, "Sita"),
    ("Ravi ने 200 दिए", "add_payment", 200, "Ravi"),
    ("రాము ka kitna baaki", "balance_query", None, "Ramu"),

    # ---- extra Devanagari credit variety ----
    ("रामू को आज तीन सौ रुपये उधार", "add_credit", 300, "Ramu"),
    ("कल रामू ने चार सौ रुपये उधार लिए", "add_credit", 400, "Ramu"),
    ("सीता को नब्बे रुपये उधार", "add_credit", 90, "Sita"),
    ("रवि को अस्सी रुपये उधारी", "add_credit", 80, "Ravi"),
    ("कुमार को पचास रुपये उधार", "add_credit", 50, "Kumar"),
    ("मोहन को बीस रुपये उधार", "add_credit", 20, "Mohan"),
    ("रामू को दो हज़ार रुपये उधार", "add_credit", 2000, "Ramu"),
    ("सीता को ३०० रुपये उधार", "add_credit", 300, "Sita"),
    ("रामू को ढाई सौ रुपये उधार", "add_credit", 250, "Ramu"),

    # ---- extra Devanagari payment variety ----
    ("रामू ने तीन सौ रुपये दिए", "add_payment", 300, "Ramu"),
    ("सीता ने पचास रुपये वापस किए", "add_payment", 50, "Sita"),
    ("रवि ने चार सौ रुपये जमा किए", "add_payment", 400, "Ravi"),
    ("कुमार ने ५०० रुपये दिए", "add_payment", 500, "Kumar"),
    ("मोहन ने बीस रुपये लौटाए", "add_payment", 20, "Mohan"),

    # ---- extra Devanagari balance variety ----
    ("सीता का कितना बाकी है", "balance_query", None, "Sita"),
    ("रवि का कितना बाकी है", "balance_query", None, "Ravi"),
    ("कुमार का balance कितना है", "balance_query", None, "Kumar"),
    ("मोहन का बाकी पैसा कितना", "balance_query", None, "Mohan"),

    # ---- extra Telugu credit variety ----
    ("రాము కి మూడు వందలు రూపాయలు అప్పు", "add_credit", 300, "Ramu"),
    ("సీత కి నాలుగు వందలు అప్పు", "add_credit", 400, "Sita"),
    ("రవి కి ౫౦౦ రూపాయలు అప్పు", "add_credit", 500, "Ravi"),
    ("కుమార్ కి ఐదు వందలు అప్పు", "add_credit", 500, "Kumar"),
    ("రాము కి నూట రూపాయలు అప్పు ఇవ్వండి", "add_credit", 100, "Ramu"),
    ("మోహన్ కి ఇరవై రూపాయలు అప్పు", "add_credit", 20, "Mohan"),
    ("రాము కి రెండు వెయ్యి రూపాయలు అప్పు", "add_credit", 2000, "Ramu"),

    # ---- extra Telugu payment variety ----
    ("రాము ఇచ్చారు మూడు వందలు రూపాయలు", "add_payment", 300, "Ramu"),
    ("సీత ఇచ్చారు ఐదు వందలు", "add_payment", 500, "Sita"),
    ("రవి తిరిగి ఇచ్చారు నూట రూపాయలు", "add_payment", 100, "Ravi"),
    ("కుమార్ ఇచ్చాడు ౨౦౦ రూపాయలు", "add_payment", 200, "Kumar"),

    # ---- extra Telugu balance variety ----
    ("సీత కి ఎంత బాకీ ఉంది", "balance_query", None, "Sita"),
    ("రవి బాకీ ఎంత ఉంది", "balance_query", None, "Ravi"),
    ("కుమార్ బాకీ ఎంత", "balance_query", None, "Kumar"),
]


@pytest.mark.parametrize(
    "text,intent,amount,customer",
    CASES,
    ids=[c[0] for c in CASES],
)
def test_native_sentence(text, intent, amount, customer):
    r = parse(text)
    assert r["intent"] == intent, f"{text!r} -> {r}"
    assert r["amount"] == amount, f"{text!r} -> {r}"
    if customer is not None:
        assert r["customer"] == customer, f"{text!r} -> {r}"
    assert r["raw"] == text


def test_native_name_resolves_to_canonical():
    """रामू, రాము and Ramu must all map to the same canonical customer."""
    for t in ["रामू को १०० उधार", "రాము కి ౧౦౦ అప్పు", "Ramu ko 100 udhaar"]:
        assert parse(t)["customer"] == "Ramu"


def test_native_digits_converted():
    assert parse("रामू को १५० उधार")["amount"] == 150
    assert parse("రాము కి ౧౫౦ అప్పు")["amount"] == 150


def test_count_native_cases():
    assert len(CASES) >= 30