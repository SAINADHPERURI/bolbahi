"""Tests for app/translit.py — canonicalization + transliteration."""

from app import translit


def test_known_devanagari_to_latin():
    assert translit.canonical("रामू") == "Ramu"
    assert translit.canonical("रामु") == translit.canonical("रामु")  # stable
    assert translit.canonical("सीता") == "Sita"


def test_known_telugu_to_latin():
    assert translit.canonical("రాము") == "Ramu"
    assert translit.canonical("సీత") == "Sita"


def test_all_three_scripts_resolve_to_one():
    # The headline requirement: रामू, రాము and Ramu -> ONE canonical "Ramu".
    forms = ["रामू", "రాము", "Ramu", "ramu", "  RAMU "]
    assert {translit.canonical(f) for f in forms} == {"Ramu"}


def test_latin_normalization():
    assert translit.canonical("ramu") == "Ramu"
    assert translit.canonical("  kumar  ") == "Kumar"
    assert translit.canonical("sunita devi") == "Sunita Devi"


def test_unknown_devanagari_is_transliterated():
    # Not in the known map -> rule-based, must be Latin and non-empty.
    out = translit.canonical("बाबू")
    assert out and translit.has_non_latin(out) is False
    assert out[0].isupper()


def test_unknown_telugu_is_transliterated():
    out = translit.canonical("బాబు")
    assert out and not translit.has_non_latin(out)


def test_has_non_latin():
    assert translit.has_non_latin("रामू") is True
    assert translit.has_non_latin("రాము") is True
    assert translit.has_non_latin("Ramu") is False
    assert translit.has_non_latin("Ramu 150") is False


def test_display_name_localizes():
    assert translit.display_name("Ramu", "hi") == "रामू"
    assert translit.display_name("Ramu", "te") == "రాము"
    assert translit.display_name("Ramu", "en") == "Ramu"
    # Unknown name falls back to the Latin canonical.
    assert translit.display_name("Bablu", "hi") == "Bablu"


def test_empty_and_none():
    assert translit.canonical("") == ""
    assert translit.canonical("   ") == ""
    assert translit.canonical(None) == ""