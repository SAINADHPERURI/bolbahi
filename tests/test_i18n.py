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