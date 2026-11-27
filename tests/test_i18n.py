"""
i18n dictionary tests.

Parses the strict-JSON DICT out of app/static/i18n.js and asserts:
  - en / hi / te all exist and are non-empty
  - hi and te have exactly the same keys as en (no missing translations)
  - a dev-check function exists
This is the automated "fails if any key is missing in hi or te" guard.
"""

import json
import re
from pathlib import Path

I18N_JS = Path(__file__).resolve().parent.parent / "app" / "static" / "i18n.js"


def _load_dict():
    src = I18N_JS.read_text(encoding="utf-8")
    start = src.index("const DICT = ") + len("const DICT = ")
    end = src.index("};", start)
    return json.loads(src[start:end + 1])


def test_languages_present():
    d = _load_dict()
    assert set(d.keys()) >= {"en", "hi", "te"}
    for lang in ("en", "hi", "te"):
        assert len(d[lang]) > 20, f"{lang} dictionary too small"


def test_key_parity():
    d = _load_dict()
    en = set(d["en"].keys())
    for lang in ("hi", "te"):
        missing = en - set(d[lang].keys())
        extra = set(d[lang].keys()) - en
        assert not missing, f"{lang} missing keys: {sorted(missing)}"
        assert not extra, f"{lang} has extra keys: {sorted(extra)}"


def test_no_empty_values():
    d = _load_dict()
    for lang, kv in d.items():
        for k, v in kv.items():
            assert isinstance(v, str) and v.strip(), f"{lang}.{k} is empty"


def test_dev_check_present():
    src = I18N_JS.read_text(encoding="utf-8")
    assert "checkCompleteness" in src
    assert "console.error" in src


def test_interpolation_placeholders_match():
    """Any {placeholder} used in en must also appear in hi/te for that key."""
    d = _load_dict()
    ph = re.compile(r"\{(\w+)\}")
    for k, v in d["en"].items():
        vars_en = set(ph.findall(v))
        for lang in ("hi", "te"):
            assert set(ph.findall(d[lang][k])) == vars_en, (
                f"{lang}.{k} placeholder mismatch vs en")


# Words that must never appear in the English dictionary. If the UI shows one
# of these in English mode, the en block has regressed into Hinglish.
HINGLISH_BLOCKLIST = [
    "baaki", "baki", "udhaar", "udhar", "udhaaar", "aaj", "kal", "karein",
    "karo", "dikhegi", "khaali", "khali", "bolo", "dabao", "diye", "diya",
    "haan", "nahi", "nahin", "kitna", "kitni", "kitne", "rupaye", "rupayalu",
    "rupalu", "samajh", "bhasha", "awaaz", "dhundo", "naam", "sahi", "theek",
    "ruko", "rehne", "mila", "hoon", "gaya", "gayi", "hua", "chahiye",
    "daaliye", "sunai", "dobara", "mujhe", "aap", "tum", "hain", "kya",
    "raha", "rahi", "liye", "khata", "kirana", "dukaan", "bhai", "anna",
    "uncle", "aunty", "ji", "plz",
]


def test_english_has_no_hinglish():
    d = _load_dict()
    offenders = {}
    for k, v in d["en"].items():
        low = v.lower()
        for w in HINGLISH_BLOCKLIST:
            if re.search(r"\b" + re.escape(w) + r"\b", low):
                offenders.setdefault(k, []).append(w)
    assert not offenders, f"Hinglish words in en dictionary: {offenders}"


def test_all_keys_present_in_every_language():
    d = _load_dict()
    en = set(d["en"].keys())
    for lang in ("en", "hi", "te"):
        assert set(d[lang].keys()) == en, (
            f"{lang} key set differs from en")


def test_no_english_leaks_into_indic():
    """hi/te values must not contain Latin letters (brand + ₹ + {placeholders}
    are the only allowed exceptions)."""
    d = _load_dict()
    ph = re.compile(r"\{(\w+)\}")
    offenders = {}
    for lang in ("hi", "te"):
        for k, v in d[lang].items():
            s = ph.sub("", v)                 # drop {placeholders}
            s = s.replace("Bolbahi", "")      # brand is allowed
            if re.search(r"[A-Za-z]", s):
                offenders.setdefault(lang, []).append(k)
    assert not offenders, f"English leaked into indic: {offenders}"