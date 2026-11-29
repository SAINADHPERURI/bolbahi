"""
Name transliteration + canonicalization for Bolbahi.

Goal: one canonical *Latin* name per customer, so "रामू", "రాము" and "Ramu"
all resolve to a single customer "Ramu".

Public API:
    canonical(name)     -> canonical Latin display/storage name
    transliterate(text) -> best-effort Latin rendering of Devanagari/Telugu text
    has_non_latin(text) -> True if the text contains Devanagari/Telugu chars

Strategy:
  1. A KNOWN map of ~30 common Indian names gives exact Latin <-> Devanagari
     <-> Telugu forms (so "रामू" -> "Ramu", not a literal "raamaa").
  2. Unknown names fall back to a rule-based, character-by-character
     transliteration (abugida-aware: inherent 'a', virama/halant suppression).
  3. Latin input is normalised (trim, collapse spaces, Title Case).

No third-party dependencies.
"""

from __future__ import annotations

import re

# ---------------------------------------------------------------------------
# Known names: canonical Latin + Devanagari + Telugu forms.
# The Devanagari/Telugu columns are the common colloquial spellings.
# ---------------------------------------------------------------------------
_KNOWN = [
    ("Ramu", "रामू", "రాము"),
    ("Sita", "सीता", "సీత"),
    ("Ravi", "रवि", "రవి"),
    ("Kumar", "कुमार", "కుమార్"),
    ("Mohan", "मोहन", "మోహన్"),
    ("Lata", "लता", "లత"),
    ("Ajay", "अजय", "అజయ్"),
    ("Gita", "गीता", "గీత"),
    ("Suresh", "सुरेश", "సురेश్"),
    ("Ramesh", "रमेश", "రమేష్"),
    ("Mahesh", "महेश", "మహేష్"),
    ("Naresh", "नरेश", "నరేష్"),
    ("Raju", "राजू", "రాజు"),
    ("Rani", "रानी", "రాణి"),
    ("Sunita", "सुनीता", "సునీత"),
    ("Anita", "अनिता", "అనిత"),
    ("Vinod", "विनोद", "వినోద్"),
    ("Deepak", "दीपक", "దీపక్"),
    ("Vikas", "विकास", "వికాస్"),
    ("Amit", "अमित", "అమిత్"),
    ("Sumit", "सुमित", "సుమిత్"),
    ("Pooja", "पूजा", "పూజ"),
    ("Neha", "नेहा", "నెहा"),
    ("Priya", "प्रिया", "ప్రియ"),
    ("Sanjay", "संजय", "సంజయ్"),
    ("Vijay", "विजय", "విజయ్"),
    ("Ajit", "अजीत", "అజిత్"),
    ("Usha", "उषा", "ఉష"),
    ("Meena", "మీना", "మీనా"),
    ("Kavita", "कविता", "కవిత"),
]

# Reverse lookups (exact string match, case-sensitive for the scripts).
_DEV_TO_LATIN = {dev: lat for lat, dev, _tel in _KNOWN}
_TEL_TO_LATIN = {tel: lat for lat, _dev, tel in _KNOWN}
_LATIN_TO_DEV = {lat: dev for lat, dev, _tel in _KNOWN}
_LATIN_TO_TEL = {lat: tel for lat, _dev, tel in _KNOWN}

# ---------------------------------------------------------------------------
# Rule-based transliteration tables (abugida: consonant + inherent 'a').
# Each consonant maps to its syllable WITHOUT the inherent vowel; the inherent
# 'a' is added back unless a vowel sign or virama follows.
# ---------------------------------------------------------------------------
_DEV_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "T", "ठ": "Th", "ड": "D", "ढ": "Dh", "ण": "N",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
    "ष": "sh", "स": "s", "ह": "h", "ळ": "l", "क़": "q",
    "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "r", "ढ़": "r",
    "फ़": "f", "य़": "y",
}
# Vowel signs (matras) replace the inherent 'a'.
_DEV_SIGNS = {
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
    "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o",
    "ं": "n", "ँ": "n", "ः": "h",
}
_DEV_INDEP = {
    "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u",
    "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऍ": "e",
}
_DEV_VIRAMA = "्"

_TEL_CONSONANTS = {
    "క": "k", "ఖ": "kh", "గ": "g", "ఘ": "gh", "ఙ": "ng",
    "చ": "ch", "ఛ": "chh", "జ": "j", "ఝ": "jh", "ఞ": "ny",
    "ట": "T", "ఠ": "Th", "డ": "D", "ఢ": "Dh", "ణ": "N",
    "త": "t", "థ": "th", "ద": "d", "ధ": "dh", "న": "n",
    "ప": "p", "ఫ": "ph", "బ": "b", "భ": "bh", "మ": "m",
    "య": "y", "ర": "r", "ల": "l", "వ": "v", "శ": "sh",
    "ష": "sh", "స": "s", "హ": "h", "ళ": "l", "ఱ": "r",
}
_TEL_SIGNS = {
    "ా": "a", "ి": "i", "ీ": "i", "ు": "u", "ూ": "u", "ృ": "ri",
    "ె": "e", "ై": "ai", "ొ": "o", "ౌ": "au", "ఒ": "o",
    "ం": "n", "ఁ": "n", "ః": "h",
}
_TEL_INDEP = {
    "అ": "a", "ఆ": "a", "ఇ": "i", "ఈ": "i", "ఉ": "u", "ఊ": "u",
    "ఋ": "ri", "ఎ": "e", "ఐ": "ai", "ఓ": "o", "ఔ": "au",
}
_TEL_VIRAMA = "్"

_DEV_RANGE = ("\u0900", "\u097F")
_TEL_RANGE = ("\u0C00", "\u0C7F")


def _in_range(ch: str, lo: str, hi: str) -> bool:
    return lo <= ch <= hi


def has_non_latin(text: str) -> bool:
    """True if the text contains any Devanagari or Telugu characters."""
    for ch in text:
        if _in_range(ch, *_DEV_RANGE) or _in_range(ch, *_TEL_RANGE):
            return True
    return False


def _script_of(text: str) -> str:
    for ch in text:
        if _in_range(ch, *_DEV_RANGE):
            return "dev"
        if _in_range(ch, *_TEL_RANGE):
            return "tel"
    return "latin"


def _translit_dev(text: str) -> str:
    out = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in _DEV_CONSONANTS:
            out.append(_DEV_CONSONANTS[ch])
            # Peek: a following sign/virama modifies the inherent 'a'.
            nxt = text[i + 1] if i + 1 < n else ""
            if nxt not in _DEV_SIGNS and nxt != _DEV_VIRAMA:
                out.append("a")  # default inherent vowel
        elif ch in _DEV_SIGNS:
            out.append(_DEV_SIGNS[ch])
        elif ch in _DEV_INDEP:
            out.append(_DEV_INDEP[ch])
        elif ch == _DEV_VIRAMA:
            pass  # already suppressed the preceding consonant's 'a'
        elif ch in ("।", "॥"):
            out.append(".")
        elif ch.isspace():
            out.append(" ")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _translit_tel(text: str) -> str:
    out = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in _TEL_CONSONANTS:
            out.append(_TEL_CONSONANTS[ch])
            nxt = text[i + 1] if i + 1 < n else ""
            if nxt not in _TEL_SIGNS and nxt != _TEL_VIRAMA:
                out.append("a")
        elif ch in _TEL_SIGNS:
            out.append(_TEL_SIGNS[ch])
        elif ch in _TEL_INDEP:
            out.append(_TEL_INDEP[ch])
        elif ch == _TEL_VIRAMA:
            pass
        elif ch.isspace():
            out.append(" ")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def transliterate(text: str) -> str:
    """Best-effort Latin rendering of Devanagari/Telugu text (keeps Latin)."""
    if not text:
        return ""
    script = _script_of(text)
    if script == "dev":
        return _translit_dev(text)
    if script == "tel":
        return _translit_tel(text)
    return text


def _title(name: str) -> str:
    return " ".join(w[:1].upper() + w[1:].lower() for w in name.split())


def canonical(name: str) -> str:
    """Return the canonical Latin name for storage/display.

    - Known scripts map to the exact Latin form (रामू/రాము -> "Ramu").
    - Unknown non-Latin names are transliterated then Title-Cased.
    - Latin names are trimmed / space-collapsed / Title-Cased.
    """
    if name is None:
        return ""
    raw = name.strip()
    if not raw:
        return ""
    if raw in _DEV_TO_LATIN:
        return _DEV_TO_LATIN[raw]
    if raw in _TEL_TO_LATIN:
        return _TEL_TO_LATIN[raw]
    if has_non_latin(raw):
        return _title(transliterate(raw))
    return _title(re.sub(r"\s+", " ", raw))


def display_name(canonical_latin: str, lang: str) -> str:
    """Localize a canonical Latin name for the given UI language.

    Server-side helper mirroring app/static/names.js. Unknown names fall back
    to the Latin canonical form.
    """
    if lang == "hi" and canonical_latin in _LATIN_TO_DEV:
        return _LATIN_TO_DEV[canonical_latin]
    if lang == "te" and canonical_latin in _LATIN_TO_TEL:
        return _LATIN_TO_TEL[canonical_latin]
    return canonical_latin