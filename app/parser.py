"""
Rule-based parser for Bolbahi (voice-first udhaar ledger).

The DEFAULT, deterministic parser. Understands English, Hinglish, and Telugu in
Roman script, including filler words ("today", "aaj", "please", "ji"...),
different tenses/word orders, and typos ("udhar", "udhaaar").

Public function: parse(text) -> dict with keys
    intent, customer, item, amount, quantity, confidence, raw

Design (easy to explain in a demo):
  1. PRE-CLEAN  : lowercase + drop filler words for intent detection.
  2. AMOUNT     : find any number / number-word anywhere (Rs 150, 150/-, ₹150,
                  1.5k, do sau, dedh sau, nooru, paanch sau, hazaar, one fifty).
  3. INTENT     : verb lexicon with DIRECTION awareness so
                  "I gave Kumar 100" (credit) differs from "Ramu gave me 100"
                  (payment).
  4. NAME       : capitalized word, or first non-stopword token; honorifics
                  stripped; prefer a word next to ko/ne/ka/ki/ke/to/from/for.
  5. ITEM       : known-item list + "for <word>" patterns.
  6. FALLBACK   : if an amount AND a name exist but intent is unclear, default
                  to add_credit with LOW confidence (the editable confirm card
                  lets the user fix it).
"""

from __future__ import annotations

import re

# ---------------------------------------------------------------------------
# 1. FILLER WORDS  (dropped before intent detection)
# ---------------------------------------------------------------------------
FILLER_WORDS = {
    "today", "aaj", "kal", "yesterday", "tomorrow", "please", "plz", "ji",
    "bhai", "uncle", "anna", "aunty", "brother", "sir", "madam", "hello",
    "hi", "hii", "hey", "only", "just", "also", "even", "had", "has", "have",
    "the", "a", "an", "actually", "bas", "toh", "ab", "now", "so", "well",
}

# Honorifics / pronouns / place words that are never a customer name.
NAME_STOPWORDS = {
    "i", "me", "my", "we", "us", "you", "he", "she", "it", "they", "them",
    "him", "her", "liye", "shop", "store", "dukaan", "kirana", "counter",
    # question / query words (e.g. "How much does Ramu owe?")
    "how", "what", "when", "where", "why", "who", "whom", "whose",
    "much", "many", "does", "do", "did", "is", "are", "am", "was", "were",
    "owe", "owes", "owing", "due", "balance", "pending", "remaining",
}

# Common first names used in the demo/corpus. Lets us recognize a lowercase
# name ("sita 200") without grabbing random words ("random text 12345").
KNOWN_NAMES = {
    "ramu", "sita", "ravi", "mohan", "kumar", "raj", "raju", "ajay", "ramesh",
    "suresh", "naresh", "mahesh", "ganesh", "lata", "geeta", "sita", "rani",
    "mohit", "amit", "sumit", "ashok", "vikram", "sanjay", "deepak", "pankaj",
}

# ---------------------------------------------------------------------------
# 2. NUMBER WORDS
# ---------------------------------------------------------------------------
UNIT_WORDS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
    # Hindi / Hinglish
    "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5,
    "panch": 5, "pancho": 5, "chhe": 6, "chhah": 6, "saat": 7, "aath": 8,
    "nau": 9, "das": 10, "bees": 20, "bais": 20, "tees": 30, "chaalis": 40,
    "chalis": 40, "pachas": 50, "saath": 60, "sattar": 70, "assan": 80,
    "nabbe": 90,
    # Telugu in Roman script
    "okati": 1, "rendu": 2, "moodu": 3, "naalugu": 4, "aayidu": 5,
    "aaru": 6, "edu": 7, "enimidi": 8, "tommidi": 9, "padi": 10,
    "iravai": 20, "muppai": 30, "nalvai": 40, "ayavvai": 50,
    "aravadhu": 60, "devvai": 70, "enbadhu": 80, "tombadhu": 90,
    "nooru": 100, "nuru": 100,
}

HALF_WORDS = {"dedh": 1.5, "dhede": 1.5, "dhaai": 2.5, "aadha": 0.5, "half": 0.5}

SCALE_WORDS = {
    "sau": 100, "so": 100, "hundred": 100, "hundreds": 100,
    "hazaar": 1000, "hazar": 1000, "thousand": 1000,
}

# ---------------------------------------------------------------------------
# 3. VERB LEXICONS  (intent + direction)
# ---------------------------------------------------------------------------
# customer took on credit
CREDIT_VERBS = [
    "taken", "took", "take", "borrowed", "borrow", "lena", "liya", "lelo",
    "le gaya", "tesukunnadu", "tisukunnadu", "tesukunnaadu", "udhaar",
    "udhar", "udhaaar", "udhaar", "credit",
]
# customer paid / returned
PAYMENT_VERBS = [
    "paid", "pay", "returned", "return", "diye", "wapas", "wapsi", "jama",
    "chukaya", "chukta", "settled", "cleared", "ichadu", "icharu", "deedha",
    "deedi", "cash",
]
# give-like verbs whose direction depends on word order
GIVE_VERBS = ["gave", "give", "diya", "de diya", "dede", "de", "di", "icchi"]

# balance query
BALANCE_WORDS = [
    "kitna", "kitni", "kitne", "how much", "balance", "entha", "enti",
    "eppudu", "pending", "due", "owes", "remaining", "baaki", "baki",
    "baaki hai", "baki hai",
]

# ---------------------------------------------------------------------------
# 4. ITEMS / UNITS / MARKERS
# ---------------------------------------------------------------------------
KNOWN_ITEMS = {
    "chawal", "rice", "dal", "daal", "atta", "sugar", "cheeni", "chini",
    "oil", "tel", "milk", "doodh", "chai", "tea", "biscuit", "biscuits",
    "namkeen", "soap", "sabun", "salt", "namak", "ghee", "maida", "besan",
    "toor", "moong", "chana", "coffee", "cigarette", "cig", "bidi", "cola",
    "drink", "maggie", "noodles", "bread", "double roti", "eggs", "anda",
}

QUANTITY_UNITS = {
    "kilo", "kilos", "kg", "litre", "liter", "ltr", "gram", "grams", "gm",
    "packet", "packets", "pack", "dozen", "bar", "bars", "bottle", "bottles",
    "piece", "pieces", "loaf",
}

# markers that a customer name sits next to
NAME_MARKERS = {"ko", "ne", "ka", "ki", "ke", "to", "from", "for"}

CURRENCY_RE = r"(?:rs\.?|₹|rupaye|rupees|rupee|rupayalu|rupalu|rupai|rupa)"
NUMBER_RE = re.compile(r"\d[\d,]*")

# ---------------------------------------------------------------------------
# 4b. NATIVE SCRIPT SUPPORT (Devanagari + Telugu)
# ---------------------------------------------------------------------------
# Speech recognition returns Devanagari (hi-IN) or Telugu (te-IN) script. Rather
# than duplicate the whole pipeline, we NORMALIZE native tokens into the Latin
# keywords the lexicons already understand, and transliterate common names to a
# canonical Latin form so "रामू" / "రాము" / "Ramu" resolve to one customer.
import unicodedata

# Devanagari ०-९ and Telugu ౦-౯ digits -> ASCII.
NATIVE_DIGITS = str.maketrans(
    "०१२३४५६७८९౦౧౨౩౪౫౬౭౮౯",
    "01234567890123456789",
)

# Native token -> Latin canonical token.
NORMALIZE_MAP = {
    # --- Hindi (Devanagari) verbs / currency / markers / fillers ---
    "उधार": "udhaar", "उधारी": "udhaar", "बाकी": "baaki", "बाकि": "baaki",
    "कितना": "kitna", "कितनी": "kitni", "कितने": "kitne",
    "दिए": "diye", "दिया": "diya", "लिया": "liya", "दे": "de",
    "वापस": "wapas", "किए": "diye", "जमा": "jama",
    "लौटाए": "returned", "लौटाया": "returned",
    "रुपये": "rupees", "रुपया": "rupees", "रुपए": "rupees",
    "को": "ko", "ने": "ne", "का": "ka", "की": "ki", "के": "ke",
    "आज": "aaj", "कल": "kal", "कृपया": "please",
    # --- Hindi number words ---
    "शून्य": "zero", "एक": "ek", "दो": "do", "तीन": "teen", "चार": "char",
    "पाँच": "paanch", "पांच": "paanch", "छह": "chhe", "सात": "saat",
    "आठ": "aath", "नौ": "nau", "दस": "das", "बीस": "bees", "तीस": "tees",
    "चालीस": "chaalis", "पचास": "pachas", "साठ": "saath", "सत्तर": "sattar",
    "अस्सी": "assan", "नब्बे": "nabbe",
    "सौ": "sau", "डेढ़": "dedh", "ढाई": "dhaai", "हज़ार": "hazaar", "हजार": "hazaar",
    # --- Hindi names -> canonical Latin ---
    "रामू": "ramu", "रामु": "ramu", "सीता": "sita", "रवि": "ravi",
    "कुमार": "kumar", "मोहन": "mohan", "सुरेश": "suresh", "महेश": "mahesh",
    # --- Telugu verbs / currency / markers ---
    "అప్పు": "udhaar", "అప్పులు": "udhaar", "బాకీ": "baaki",
    "ఎంత": "entha",
    "ఇచ్చారు": "diye", "ఇచ్చాడు": "diye",
    "తీసుకున్నాడు": "taken", "తీసుకున్నది": "taken",
    "ఇవ్వండి": "ivvandi", "ఐవ్వండి": "ivvandi",
    "రూపాయలు": "rupees", "రూపాయి": "rupees",
    "కోసం": "for", "కి": "ki", "కూ": "ki",
    "ఈరోజు": "today", "నిన్న": "kal",
    # --- Telugu number words ---
    "సున్నా": "zero", "ఒకటి": "okati", "రెండు": "rendu", "మూడు": "moodu",
    "నాలుగు": "naalugu", "ఐదు": "aayidu", "ఆరు": "aaru", "ఏడు": "edu",
    "ఎనిమిది": "enimidi", "తొమ్మిది": "tommidi", "పది": "padi",
    "ఇరవై": "iravai", "ముప్పై": "muppai", "నలభై": "nalvai", "యాభై": "ayavvai",
    "అరవది": "aravadhu", "డెబ్బై": "devvai", "ఎనభై": "enbadhu",
    "తొంభై": "tombadhu", "వంద": "sau", "వందలు": "sau", "వెయ్యి": "hazaar",
    "నూట": "nooru", "నూరు": "nooru",
    "రాము": "ramu", "సీత": "sita", "రవి": "ravi", "కుమార్": "kumar",
    "మోహన్": "mohan",
}


def _normalize(text: str) -> str:
    """NFC-normalize, convert native digits, and map native words to Latin."""
    text = unicodedata.normalize("NFC", text)
    text = text.translate(NATIVE_DIGITS)
    out = []
    for raw in text.split():
        tok = raw.strip(",.!?;:\"'()/-।₹")
        if not tok:
            continue
        out.append(NORMALIZE_MAP.get(tok, tok))
    return " ".join(out)


# ---------------------------------------------------------------------------
# 5. HELPERS
# ---------------------------------------------------------------------------

def _to_int(value) -> int | None:
    if value is None:
        return None
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def _clean_tokens(text: str) -> list[str]:
    """Lowercase, strip punctuation, drop filler words (keeps order)."""
    out = []
    for raw in text.lower().split():
        tok = raw.strip(",.!?;:\"'()/-")
        if not tok:
            continue
        if tok in FILLER_WORDS:
            continue
        out.append(tok)
    return out


def _words_to_number(tokens: list[str]) -> float | None:
    """Combine spoken number words -> number ("do sau"=200, "two fifty"=250)."""
    total = 0.0
    current = 0.0
    found = False
    for tok in tokens:
        if tok in HALF_WORDS:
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
            if 20 <= val <= 90 and 0 < current < 10:
                current = current * 100 + val   # "two fifty" -> 250
            else:
                current += val
            found = True
            continue
    if not found:
        return None
    return total + current


def _extract_amount(text: str) -> int | None:
    """Find any money amount anywhere in the sentence."""
    # (a) currency BEFORE number:  "Rs 150", "₹150", "rupees 200"
    m = re.search(CURRENCY_RE + r"\s*(\d[\d,]*(?:\.\d+)?)", text)
    if m:
        return _to_int(m.group(1).replace(",", ""))
    # (b) number BEFORE currency / "/-":  "150 rs", "150/-", "200 rupees"
    m = re.search(r"(\d[\d,]*(?:\.\d+)?)\s*(?:/-|" + CURRENCY_RE + r")", text)
    if m:
        return _to_int(m.group(1).replace(",", ""))
    # (c) "k" suffix:  "1.5k", "2k"
    m = re.search(r"(\d+(?:\.\d+)?)\s*k\b", text)
    if m:
        return _to_int(float(m.group(1)) * 1000)
    # (d) bare integers that are not quantities; take the last one.
    #     (Checked before number-words so "likh do 40" -> 40, not "do"=2.)
    tokens = text.split()
    candidates: list[int] = []
    for i, tok in enumerate(tokens):
        clean = tok.strip(",/")
        if not NUMBER_RE.fullmatch(clean):
            continue
        nxt = tokens[i + 1].strip(",") if i + 1 < len(tokens) else ""
        if nxt in QUANTITY_UNITS:
            continue  # "2 kilo" is a quantity, not money
        candidates.append(_to_int(clean.replace(",", "")))
    if candidates:
        return candidates[-1]
    # (e) number-words anywhere:  "do sau", "dedh sau", "nooru", "one fifty"
    words_val = _words_to_number(tokens)
    if words_val is not None:
        return _to_int(words_val)
    return None


def _has_phrase(text: str, phrase: str) -> bool:
    return re.search(r"(?<!\w)" + re.escape(phrase) + r"(?!\w)", text) is not None


def _detect_intent(text: str, tokens: list[str]) -> tuple[str, float]:
    """
    Direction-aware intent detection.
    Returns (intent, confidence). "text" is filler-stripped lowercase.
    """
    # (1) balance query wins if a query word is present
    for kw in BALANCE_WORDS:
        if _has_phrase(text, kw):
            return "balance_query", 0.9

    score = 0  # positive -> credit, negative -> payment
    for v in CREDIT_VERBS:
        if _has_phrase(text, v):
            score += 1
    for v in PAYMENT_VERBS:
        if _has_phrase(text, v):
            score -= 1

    # (2) direction for give-like verbs
    give_idx = None
    for i, tok in enumerate(tokens):
        if tok in GIVE_VERBS or (tok == "de" and i + 1 < len(tokens)
                                 and tokens[i + 1] == "diya"):
            give_idx = i
            break
    if give_idx is not None:
        after = tokens[give_idx + 1:give_idx + 3]
        before = tokens[max(0, give_idx - 2):give_idx]
        if "me" in after or "mujhe" in after or "mujhe" in before:
            score -= 2                      # "gave me" -> payment
        elif after and _looks_like_name(after[0]):
            score += 2                      # "gave Kumar" -> credit
        elif "i" in before or "we" in before or "maine" in before:
            score += 1                      # "I gave ..." -> credit
        else:
            score -= 1                      # "<Name> diya" -> payment

    # (3) "udhaar ... ivvandi" (Telugu credit) when "customer ko"
    if "ivvandi" in tokens or "ivvandee" in tokens:
        if "ko" in tokens:
            score += 1

    if score > 0:
        return "add_credit", 0.9
    if score < 0:
        return "add_payment", 0.9
    return "unknown", 0.2


def _looks_like_name(tok: str) -> bool:
    tok = tok.strip(",.")
    return (
        tok.isalpha()
        and tok not in NAME_STOPWORDS
        and tok not in FILLER_WORDS
        and tok not in UNIT_WORDS
        and tok not in SCALE_WORDS
        and tok not in HALF_WORDS
        and tok not in KNOWN_ITEMS
        and tok not in CREDIT_VERBS
        and tok not in PAYMENT_VERBS
        and tok not in GIVE_VERBS
    )


def _extract_customer(text: str, tokens: list[str], original: str) -> str | None:
    """Extract the customer name and normalize to Title Case."""
    # (1) word adjacent to a marker (ko/ne/ka/ki/ke/to/from/for)
    for i, tok in enumerate(tokens):
        if tok in NAME_MARKERS:
            if i > 0 and _looks_like_name(tokens[i - 1]):
                return tokens[i - 1].capitalize()
            if i + 1 < len(tokens) and _looks_like_name(tokens[i + 1]):
                return tokens[i + 1].capitalize()
    # (2) a capitalized word in the ORIGINAL text
    for raw in original.split():
        clean = raw.strip(",.!?₹\"'()")
        if clean[:1].isupper() and _looks_like_name(clean.lower()):
            return clean.capitalize()
    # (3) a known lowercase name (e.g. "sita 200") — avoids grabbing random
    #     words like "random text 12345".
    for tok in tokens:
        if tok in KNOWN_NAMES:
            return tok.capitalize()
    return None


def _extract_item(text: str, tokens: list[str]) -> str | None:
    """Known item, or the word after 'for'."""
    for tok in tokens:
        if tok in KNOWN_ITEMS:
            return tok
    for i, tok in enumerate(tokens):
        if tok == "for" and i + 1 < len(tokens):
            nxt = tokens[i + 1]
            if nxt.isalpha() and nxt not in NAME_STOPWORDS:
                return nxt
    return None


def _extract_quantity(text: str) -> str | None:
    m = re.search(
        r"(\d+)\s*(kilo|kilos|kg|litre|liter|ltr|gram|gm|packet|pack|dozen"
        r"|bar|bottle|piece|loaf)",
        text,
    )
    if m:
        return f"{m.group(1)} {m.group(2)}"
    return None


# ---------------------------------------------------------------------------
# 6. PUBLIC API
# ---------------------------------------------------------------------------

def parse(text: str) -> dict:
    """Parse one utterance into a structured dict. Never raises."""
    raw = text if isinstance(text, str) else str(text)
    lowered = _normalize(raw).lower().strip()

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
        return result

    tokens = _clean_tokens(lowered)
    intent, confidence = _detect_intent(lowered, tokens)

    amount = _extract_amount(lowered)
    customer = _extract_customer(lowered, tokens, raw)
    item = _extract_item(lowered, tokens)
    quantity = _extract_quantity(lowered)

    # (6) FALLBACK: amount + name but unclear intent -> low-confidence credit.
    if intent == "unknown" and amount is not None and customer is not None:
        intent = "add_credit"
        confidence = 0.35

    # A truly unknown utterance has no meaningful amount to report.
    if intent == "unknown":
        amount = None

    result.update(
        intent=intent, customer=customer, amount=amount,
        item=item, quantity=quantity,
    )

    if intent != "unknown":
        if customer is None:
            confidence -= 0.25
        if intent in ("add_credit", "add_payment") and amount is None:
            confidence -= 0.35
        if intent == "balance_query" and customer is None:
            confidence -= 0.3

    result["confidence"] = round(max(0.0, min(1.0, confidence)), 2)
    return result