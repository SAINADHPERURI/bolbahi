"""
Rule-based parser for Bolbahi (voice-first udhaar ledger).

This is the DEFAULT, deterministic parser. It understands a mix of:
  - English
  - Hinglish (Hindi words written in Roman script)
  - Telugu written in Roman script (e.g. "ivvandi", "entha", "rupayalu")

The single public function is `parse(text) -> dict`. It never raises on bad
input; for gibberish it returns intent "unknown" with low confidence.

Design notes (so every part is easy to explain in a demo):
  - Keyword lists and number-word dictionaries live in clearly named constants.
  - We lowercase everything first, so casing of the *input* does not matter.
  - Customer-name extraction uses two signals: a capitalized word in the
    ORIGINAL text, or a word that sits right before a Hindi/English marker
    (ko / ne / ka / ki / ke).
"""

from __future__ import annotations

import re

# ---------------------------------------------------------------------------
# 1. KEYWORD CONSTANTS  (intent detection)
# ---------------------------------------------------------------------------

# Words that mean "credit was given" -> add_credit
CREDIT_KEYWORDS = [
    "udhaar", "udhar", "credit", "de diya", "dede", "diya", "dila",
    "ivvandi", "ivvandee", "isukoni", "pettu", "pettadu",
]

# Words that mean "payment was received" -> add_payment
PAYMENT_KEYWORDS = [
    "paid", "payment", "pay", "diye", "wapas", "wapsi", "jama",
    "chukta", "chukaya", "cash", "deedha", "deedi", "icchi",
]

# Words that mean "what is the balance?" -> balance_query
BALANCE_KEYWORDS = [
    "baaki", "baki", "balance", "kitna", "entha", "enti", "eppudu",
    "how much", "remaining", "dena", "dhana",
]

# ---------------------------------------------------------------------------
# 2. NUMBER-WORD CONSTANTS  (spoken numbers -> integer)
# ---------------------------------------------------------------------------
# Each dict maps a spoken word to its numeric value. We keep ones/tens and a
# few scales (sau/hundred/hazaar) separate so we can combine them, e.g.
# "do sau" -> 2 * 100 = 200, "dedh sau" -> 150.

UNIT_WORDS = {
    # English
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
    # Hindi / Hinglish
    "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5,
    "pancho": 5, "chhe": 6, "chhah": 6, "saat": 7, "aath": 8, "nau": 9,
    "das": 10, "bees": 20, "bais": 20, "tees": 30, "chaalis": 40,
    "chalis": 40, "pachas": 50, "saath": 60, "sattar": 70, "assan": 80,
    "nabbe": 90,
    # Telugu in Roman script
    "okati": 1, " rendu": 2, "rendu": 2, "moodu": 3, "naalugu": 4,
    "aayidu": 5, "aaru": 6, "edu": 7, "enimidi": 8, "tommidi": 9,
    "padi": 10, "iravai": 20, "muppai": 30, "nalvai": 40, "ayavvai": 50,
    "aravadhu": 60, "devvai": 70, "enbadhu": 80, "tombadhu": 90,
    "nooru": 100, "nuru": 100,
}

# "dedh"/"dhede" = one and a half -> "dedh sau" = 150 (treated as 1.5)
HALF_WORDS = {"dedh": 1.5, "dhede": 1.5, "aadha": 0.5, "half": 0.5}

# Scale words that multiply what came before them.
SCALE_WORDS = {
    "sau": 100, "so": 100, "hundred": 100, "hundreds": 100,
    "hazaar": 1000, "hazar": 1000, "thousand": 1000,
    "k": 1000,
}

# ---------------------------------------------------------------------------
# 3. AMOUNT / CURRENCY MARKERS
# ---------------------------------------------------------------------------
CURRENCY_MARKERS = ["rs", "rs.", "₹", "rupaye", "rupaye", "rupees", "rupee",
                    "rupayalu", "rupalu", "rupai", "rupa", "rupee"]

# Regex for a plain integer (supports Indian digit grouping like 1,000).
NUMBER_RE = re.compile(r"\d[\d,]*")

# Words that mark the start of a "ka udhaar" style item phrase.
ITEM_STOPWORDS = {
    "ko", "ne", "ka", "ki", "ke", "la", "li", "le", "diya", "dede",
    "diye", "udhaar", "udhar", "credit", "paid", "payment", "wapas",
    "jama", "ivvandi", "rupaye", "rupees", "rupee", "rupayalu", "rs",
    "for", "the", "a", "an", "and", "to", "of", "150", "100", "50", "200",
}

# Unit words that follow a quantity (so "2 kilo" -> 2 is a quantity, not money).
QUANTITY_UNITS = {
    "kilo", "kilos", "kg", "litre", "liter", "ltr", "gram", "grams", "gm",
    "packet", "packets", "pack", "dozen",
}

# Capitalized words that are NOT customer names (sentence starters / verbs).
CUSTOMER_STOPWORDS = {
    "give", "get", "take", "add", "he", "she", "it", "we", "they",
}


# ---------------------------------------------------------------------------
# 4. HELPERS
# ---------------------------------------------------------------------------

def _to_int(value) -> int | None:
    """Best-effort conversion of a parsed numeric value to int."""
    if value is None:
        return None
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def _extract_amount(text: str) -> int | None:
    """
    Find a money amount in the text.

    Priority:
      1. A number that sits next to a currency marker (Rs / ₹ / rupaye ...).
      2. A number-word phrase like "do sau" / "dedh sau" / "two fifty".
      3. A bare integer that is NOT a quantity (i.e. not followed by a unit
         like "kilo"); if several remain, take the last one.
    Returns an int or None.
    """
    tokens = text.split()

    # (1) number adjacent to a currency marker
    for i, tok in enumerate(tokens):
        if tok in CURRENCY_MARKERS or tok.startswith("₹"):
            if i > 0:
                prev = tokens[i - 1].strip(",")
                if NUMBER_RE.fullmatch(prev):
                    return _to_int(prev.replace(",", ""))
                if prev in UNIT_WORDS or prev in SCALE_WORDS or prev in HALF_WORDS:
                    val = _words_to_number(tokens[max(0, i - 4):i])
                    if val is not None:
                        return _to_int(val)

    # (1b) attached forms like "₹150" / "rs150"
    m = re.search(r"(?:₹|rs\.?)\s*(\d[\d,]*)", text)
    if m:
        return _to_int(m.group(1).replace(",", ""))

    # (2) number-word phrase anywhere (e.g. "do sau", "two fifty", "nooru")
    words_val = _words_to_number(tokens)
    if words_val is not None:
        return _to_int(words_val)

    # (3) bare integers that are not quantities; take the last remaining one.
    candidates: list[int] = []
    for i, tok in enumerate(tokens):
        clean = tok.strip(",")
        if not NUMBER_RE.fullmatch(clean):
            continue
        nxt = tokens[i + 1].strip(",") if i + 1 < len(tokens) else ""
        if nxt in QUANTITY_UNITS:
            continue  # this number is a quantity like "2 kilo"
        candidates.append(_to_int(clean.replace(",", "")))
    if candidates:
        return candidates[-1]

    return None


def _words_to_number(tokens: list[str]) -> float | None:
    """
    Convert a sequence of spoken number words into a number.

    Handles hundreds ("do sau" = 200), "dedh sau" = 150, and a trailing
    two-digit pair ("two fifty" = 250). Returns None if no number words found.
    """
    total = 0.0
    current = 0.0
    found = False

    for tok in tokens:
        tok = tok.strip(",")
        if tok in HALF_WORDS:
            # "dedh sau" -> 1.5 * 100 = 150
            current += HALF_WORDS[tok]
            found = True
            continue
        if tok in SCALE_WORDS:
            scale = SCALE_WORDS[tok]
            if current == 0:
                current = 1
            total += current * scale
            current = 0
            found = True
            continue
        if tok in UNIT_WORDS:
            val = UNIT_WORDS[tok]
            # "two fifty" -> 2 then 50 -> 250 (ones digit becomes hundreds)
            if 20 <= val <= 90 and 0 < current < 10:
                current = current * 100 + val
            else:
                current += val
            found = True
            continue

    if not found:
        return None
    total += current
    return total


def _has_phrase(text: str, phrase: str) -> bool:
    """Whole-word/phrase match so 'pay' does not match inside 'rupaye'."""
    pattern = r"(?<!\w)" + re.escape(phrase) + r"(?!\w)"
    return re.search(pattern, text) is not None


def _detect_intent(text: str) -> tuple[str, float]:
    """Return (intent, base_confidence) from keyword matching."""
    # balance first (a query can also contain "kitna"/"baaki")
    for kw in BALANCE_KEYWORDS:
        if _has_phrase(text, kw):
            return "balance_query", 0.9
    for kw in PAYMENT_KEYWORDS:
        if _has_phrase(text, kw):
            return "add_payment", 0.9
    for kw in CREDIT_KEYWORDS:
        if _has_phrase(text, kw):
            return "add_credit", 0.9
    return "unknown", 0.2


def _extract_customer(text: str, original: str) -> str | None:
    """
    Extract the customer name.

    Two signals:
      1. A capitalized word in the ORIGINAL text (e.g. "Ramu").
      2. The word right before a marker: ko / ne / ka / ki / ke.
    The name is normalized to Title Case so "ramu" and "Ramu" match.
    """
    tokens = text.split()
    markers = {"ko", "ne", "ka", "ki", "ke"}

    # Signal 2: word before a marker.
    for i in range(1, len(tokens)):
        if tokens[i] in markers:
            candidate = tokens[i - 1].strip(",")
            if candidate.isalpha() and candidate not in UNIT_WORDS:
                return candidate.capitalize()

    # Signal 1: first capitalized word in the original text that is not a
    # common sentence-starter / verb.
    for raw in original.split():
        clean = raw.strip(",.!?₹")
        if clean[:1].isupper() and clean.isalpha():
            if clean.lower() in CUSTOMER_STOPWORDS:
                continue
            return clean.capitalize()

    return None


def _extract_item(text: str) -> str | None:
    """Grab a likely item name (e.g. 'chawal', 'sugar')."""
    tokens = text.split()

    # "for <item>" (English)
    for i, tok in enumerate(tokens):
        if tok == "for" and i + 1 < len(tokens):
            return tokens[i + 1].strip(",")

    # "<qty> <unit> <item>" e.g. "2 kilo chawal"
    for i, tok in enumerate(tokens):
        if tok in QUANTITY_UNITS and i + 1 < len(tokens):
            nxt = tokens[i + 1].strip(",")
            if nxt.isalpha() and nxt not in ITEM_STOPWORDS:
                return nxt

    # "ka/ki <item> udhaar" pattern
    for i, tok in enumerate(tokens):
        if tok in {"ka", "ki"} and i + 1 < len(tokens):
            nxt = tokens[i + 1].strip(",")
            if nxt not in ITEM_STOPWORDS and nxt.isalpha():
                return nxt
    return None


def _extract_quantity(text: str) -> str | None:
    """Grab a quantity phrase like '2 kilo'."""
    m = re.search(r"(\d+)\s*(kilo|kg|litre|liter|ltr|gram|gm|packet|pack|dozen)",
                  text)
    if m:
        return f"{m.group(1)} {m.group(2)}"
    return None


# ---------------------------------------------------------------------------
# 5. PUBLIC API
# ---------------------------------------------------------------------------

def parse(text: str) -> dict:
    """
    Parse a single utterance into a structured dict.

    Returns:
        {
          "intent": "add_credit" | "add_payment" | "balance_query" | "unknown",
          "customer": str | None,
          "item": str | None,
          "amount": int | None,
          "quantity": str | None,
          "confidence": float,
          "raw": text,
        }
    """
    raw = text if isinstance(text, str) else str(text)
    lowered = raw.lower().strip()

    result = {
        "intent": "unknown",
        "customer": None,
        "item": None,
        "amount": None,
        "quantity": None,
        "confidence": 0.0,
        "raw": raw,
    }

    if not lowered:
        result["confidence"] = 0.0
        return result

    intent, confidence = _detect_intent(lowered)

    # Unknown / gibberish: bail out early with low confidence.
    if intent == "unknown":
        result["confidence"] = confidence
        return result

    customer = _extract_customer(lowered, raw)
    amount = _extract_amount(lowered)
    item = _extract_item(lowered)
    quantity = _extract_quantity(lowered)

    result["intent"] = intent
    result["customer"] = customer
    result["amount"] = amount
    result["item"] = item
    result["quantity"] = quantity

    # Lower confidence when key fields are missing.
    if customer is None:
        confidence -= 0.25
    if intent in ("add_credit", "add_payment") and amount is None:
        confidence -= 0.35
    if intent == "balance_query" and customer is None:
        confidence -= 0.3

    result["confidence"] = round(max(0.0, min(1.0, confidence)), 2)
    return result