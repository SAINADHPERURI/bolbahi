"""
Natural-language corpus for the Bolbahi parser (100+ varied sentences).

Each case is a dict:
    {"text": str, "intent": str, "amount": int | None, "customer": str | None}

`customer` is optional (None means "don't check the name"). The pytest
parametrization in tests/test_natural.py checks intent + amount for every case,
and the customer name when provided.

Covers English, Hinglish, Telugu-in-Roman-script, filler words, different
tenses, word orders, currency/number-word formats, and common typos.
"""

CASES = [
    # ---- the exact cases called out in the fix request ----
    {"text": "today Ramu had taken Rs 150", "intent": "add_credit", "amount": 150, "customer": "Ramu"},
    {"text": "Ramu took 200 rupees credit", "intent": "add_credit", "amount": 200, "customer": "Ramu"},
    {"text": "Sita gave me 100", "intent": "add_payment", "amount": 100, "customer": "Sita"},
    {"text": "I gave Kumar 50 for sugar", "intent": "add_credit", "amount": 50, "customer": "Kumar"},
    {"text": "aaj Ramu ne 150 ka udhaar liya", "intent": "add_credit", "amount": 150, "customer": "Ramu"},
    {"text": "Ramu ki balance entha", "intent": "balance_query", "amount": None, "customer": "Ramu"},

    # ---- add_credit (customer took on credit) ----
    {"text": "Ramu ko 150 udhaar", "intent": "add_credit", "amount": 150, "customer": "Ramu"},
    {"text": "Ramu ko 2 kilo chawal 150 udhaar", "intent": "add_credit", "amount": 150, "customer": "Ramu"},
    {"text": "Ravi ki 100 rupayalu udhaar ivvandi", "intent": "add_credit", "amount": 100, "customer": "Ravi"},
    {"text": "Mohan ko paanch sau udhaar diya", "intent": "add_credit", "amount": 500, "customer": "Mohan"},
    {"text": "Ramu ko do sau rupaye udhaar", "intent": "add_credit", "amount": 200, "customer": "Ramu"},
    {"text": "Sita ko dedh sau ka udhaar", "intent": "add_credit", "amount": 150, "customer": "Sita"},
    {"text": "Ramu ko hazaar rupaye udhaar", "intent": "add_credit", "amount": 1000, "customer": "Ramu"},
    {"text": "Raju borrowed 300 from shop", "intent": "add_credit", "amount": 300, "customer": "Raju"},
    {"text": "Ajay took 75 on credit", "intent": "add_credit", "amount": 75, "customer": "Ajay"},
    {"text": "please give Ramu 100 credit", "intent": "add_credit", "amount": 100, "customer": "Ramu"},
    {"text": "kal Ramu ne 120 udhar liya tha", "intent": "add_credit", "amount": 120, "customer": "Ramu"},
    {"text": "Ramu udhar 90", "intent": "add_credit", "amount": 90, "customer": "Ramu"},
    {"text": "Ramu udhaaar 90", "intent": "add_credit", "amount": 90, "customer": "Ramu"},
    {"text": "bhai Ramu ko 60 udhaar", "intent": "add_credit", "amount": 60, "customer": "Ramu"},
    {"text": "Ramu ji ko 60 udhaar diya", "intent": "add_credit", "amount": 60, "customer": "Ramu"},
    {"text": "I gave Ramu 1.5k credit", "intent": "add_credit", "amount": 1500, "customer": "Ramu"},
    {"text": "gave Kumar 2k for rice", "intent": "add_credit", "amount": 2000, "customer": "Kumar"},
    {"text": "Ramu took one fifty credit", "intent": "add_credit", "amount": 150, "customer": "Ramu"},
    {"text": "Sita ko nooru rupayalu ivvandi", "intent": "add_credit", "amount": 100, "customer": "Sita"},
    {"text": "Ramesh took Rs 1,000 credit", "intent": "add_credit", "amount": 1000, "customer": "Ramesh"},

    # ---- add_payment (customer paid / returned) ----
    {"text": "Sita ne 200 rupaye diye", "intent": "add_payment", "amount": 200, "customer": "Sita"},
    {"text": "Sita paid 200", "intent": "add_payment", "amount": 200, "customer": "Sita"},
    {"text": "Ramu ne 500 wapas kiye", "intent": "add_payment", "amount": 500, "customer": "Ramu"},
    {"text": "Mohan ne jama kar diye 300", "intent": "add_payment", "amount": 300, "customer": "Mohan"},
    {"text": "Ravi paid rupees 150", "intent": "add_payment", "amount": 150, "customer": "Ravi"},
    {"text": "Sita ne do sau diye", "intent": "add_payment", "amount": 200, "customer": "Sita"},
    {"text": "Kumar paid 1,000 rupees", "intent": "add_payment", "amount": 1000, "customer": "Kumar"},
    {"text": "ramu ne 50 rupees diye", "intent": "add_payment", "amount": 50, "customer": "Ramu"},
    {"text": "Ramu gave me 100", "intent": "add_payment", "amount": 100, "customer": "Ramu"},
    {"text": "today Sita returned 250", "intent": "add_payment", "amount": 250, "customer": "Sita"},
    {"text": "Ravi paid back 400 rupees", "intent": "add_payment", "amount": 400, "customer": "Ravi"},
    {"text": "Mohan settled his dues 600", "intent": "add_payment", "amount": 600, "customer": "Mohan"},
    {"text": "aaj Ramu ne 175 diye", "intent": "add_payment", "amount": 175, "customer": "Ramu"},
    {"text": "Sita chukaya 300", "intent": "add_payment", "amount": 300, "customer": "Sita"},
    {"text": "Ramu wapas 80", "intent": "add_payment", "amount": 80, "customer": "Ramu"},
    {"text": "Kumar ne ichadu 500", "intent": "add_payment", "amount": 500, "customer": "Kumar"},
    {"text": "Ramu paid 2k", "intent": "add_payment", "amount": 2000, "customer": "Ramu"},

    # ---- balance_query ----
    {"text": "Ramu ka kitna baaki hai", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "Ramu ki balance entha", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "Sita ka balance batao", "intent": "balance_query", "amount": None, "customer": "Sita"},
    {"text": "Ravi ki kitni baaki hai", "intent": "balance_query", "amount": None, "customer": "Ravi"},
    {"text": "Mohan ka kitna dena hai", "intent": "balance_query", "amount": None, "customer": "Mohan"},
    {"text": "ramu ka baaki kitna hai", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "how much does Ramu owe", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "what is Sita balance", "intent": "balance_query", "amount": None, "customer": "Sita"},
    {"text": "Ramu ka pending kitna", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "Ravi ki entha baaki", "intent": "balance_query", "amount": None, "customer": "Ravi"},
    {"text": "tell me Ramu balance", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "Kumar ka due kitna hai", "intent": "balance_query", "amount": None, "customer": "Kumar"},

    # ---- unknown / gibberish (no amount+name) ----
    {"text": "hello world", "intent": "unknown", "amount": None, "customer": None},
    {"text": "the weather is nice today", "intent": "unknown", "amount": None, "customer": None},
    {"text": "random text 12345", "intent": "unknown", "amount": None, "customer": None},
    {"text": "kya haal hai", "intent": "unknown", "amount": None, "customer": None},
    {"text": "asdfgh jkl qwerty", "intent": "unknown", "amount": None, "customer": None},
    {"text": "thanks bhai", "intent": "unknown", "amount": None, "customer": None},
    {"text": "ok good morning", "intent": "unknown", "amount": None, "customer": None},

    # ---- filler-heavy / tense / word-order variety ----
    {"text": "so basically today Ramu had taken only Rs 150 please", "intent": "add_credit", "amount": 150, "customer": "Ramu"},
    {"text": "actually kal Sita ne 200 diye the", "intent": "add_payment", "amount": 200, "customer": "Sita"},
    {"text": "just now Ravi took 90 on udhaar", "intent": "add_credit", "amount": 90, "customer": "Ravi"},
    {"text": "hello uncle Ramu ko 70 udhaar dena", "intent": "add_credit", "amount": 70, "customer": "Ramu"},
    {"text": "aunty Sita paid 500 today", "intent": "add_payment", "amount": 500, "customer": "Sita"},
    {"text": "bhai please Mohan ka 40 udhaar likh do", "intent": "add_credit", "amount": 40, "customer": "Mohan"},
    {"text": "Ramu anna 110 udhaar", "intent": "add_credit", "amount": 110, "customer": "Ramu"},
    {"text": "today I gave Sita 2 kilo dal 130 credit", "intent": "add_credit", "amount": 130, "customer": "Sita"},
    {"text": "Ramu ne aaj 220 rupees wapas kiye", "intent": "add_payment", "amount": 220, "customer": "Ramu"},
    {"text": "kitna Ramu ka baaki", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "entha Sita balance", "intent": "balance_query", "amount": None, "customer": "Sita"},
    {"text": "Ramu ko ₹75 udhaar", "intent": "add_credit", "amount": 75, "customer": "Ramu"},
    {"text": "Sita paid Rs. 125", "intent": "add_payment", "amount": 125, "customer": "Sita"},
    {"text": "Ravi 150/- udhaar", "intent": "add_credit", "amount": 150, "customer": "Ravi"},
    {"text": "Mohan 90/- diye", "intent": "add_payment", "amount": 90, "customer": "Mohan"},
    {"text": "Kumar took 3k credit for atta", "intent": "add_credit", "amount": 3000, "customer": "Kumar"},
    {"text": "Ramu doodh 60 udhaar", "intent": "add_credit", "amount": 60, "customer": "Ramu"},
    {"text": "Sita cheeni 45 ke liye 200 paid", "intent": "add_payment", "amount": 200, "customer": "Sita"},
    {"text": "Ramu tel 1 litre 180 udhaar", "intent": "add_credit", "amount": 180, "customer": "Ramu"},
    {"text": "Ravi biscuits 25 credit", "intent": "add_credit", "amount": 25, "customer": "Ravi"},
    {"text": "today no entry just checking Ramu balance", "intent": "balance_query", "amount": None, "customer": "Ramu"},
    {"text": "Ramu had has have taken 500", "intent": "add_credit", "amount": 500, "customer": "Ramu"},
    {"text": "please Sita ne 1.2k paid kiya", "intent": "add_payment", "amount": 1200, "customer": "Sita"},
    {"text": "Ramu borrowed 2500 rupees", "intent": "add_credit", "amount": 2500, "customer": "Ramu"},
    {"text": "Sita cleared 750", "intent": "add_payment", "amount": 750, "customer": "Sita"},
    {"text": "Ramu ko saath rupaye udhaar", "intent": "add_credit", "amount": 60, "customer": "Ramu"},
    {"text": "Ravi ko assan rupaye udhaar", "intent": "add_credit", "amount": 80, "customer": "Ravi"},
    {"text": "Mohan paid pachas", "intent": "add_payment", "amount": 50, "customer": "Mohan"},
    {"text": "ramu ko 100", "intent": "add_credit", "amount": 100, "customer": "Ramu"},
    {"text": "sita 200", "intent": "add_credit", "amount": 200, "customer": "Sita"},
]