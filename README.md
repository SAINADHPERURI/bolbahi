# Bolbahi

**A voice-first udhaar (credit) ledger for Indian kirana shops.**

Shopkeepers speak naturally â€” Hinglish, Telugu in Roman script, or English â€” and
Bolbahi records credit given, payments received, and answers "kitna baaki hai?"
out loud. **Day 1** was the backend (API, rule-based parser, SQLite, Docker).
**Day 2** adds the full **frontend**: a mobile-first single page with voice input
(Web Speech API), spoken confirmations, and spoken balance replies â€” plain
HTML/CSS/vanilla JS, no build step, no external dependencies.

---

## Quick start (one command)

```bash
docker compose up --build
```

Then open:

- App: <http://localhost:3000>
- API docs (Swagger): <http://localhost:3000/docs>

No `.env` file and no secret keys are required. The rule-based parser is the
default path. The optional LLM feature stays off unless you set a key.

> The SQLite database is stored in a named Docker volume (`bolbahi_data`), so
> your data survives restarts.

### Optional: enable the AI assist (Token Harbor)

Bolbahi works fully **without any key** — the rule-based parser is the default.
To enable the optional AI fallback (an OpenAI-compatible gateway, "Token
Harbor"):

```bash
copy .env.example .env      # then set TOKENHARBOR_API_KEY and TOKENHARBOR_MODEL
docker compose up --build
```

Environment variables (all optional):

| Variable              | Default                          | Purpose                         |
|-----------------------|----------------------------------|---------------------------------|
| `TOKENHARBOR_API_KEY` | _(empty)_                        | Bearer key. Never logged/returned. |
| `TOKENHARBOR_BASE_URL`| `https://tokenharbor.ai/v1`      | Gateway base URL.               |
| `TOKENHARBOR_MODEL`   | _(empty — AI off if unset)_      | Model id. No hardcoded default. |
| `LLM_DAILY_CAP`       | `200`                            | Global daily AI-call cap.       |

**How routing works:** the rule parser runs first. The AI is consulted only
when the rule result is weak (unknown intent, confidence < 0.6, or the sentence
looks multi-entry) **and** a key + model are configured. AI results always go
through the confirm card — never auto-saved. Without a key/model,
`POST /api/parse` returns the rule result (`source: "rules"`) and
`POST /api/parse-llm` returns `{"error":"key not set"}` with HTTP 200.

**Privacy:** only the single spoken sentence is sent to the gateway — never
ledger data, customer lists, or other users' data. The key is never hardcoded,
logged, or returned to the frontend. Cost/abuse controls: 20 AI calls per IP
per hour, a global daily cap, a 300-character text limit, and a circuit breaker
that pauses AI for 60s after 3 consecutive failures.

---

## Run the tests

```bash
pip install -r requirements.txt
pytest -q
```

All parser, API, native-script, and i18n tests pass (220 tests).

---

## API reference

| Method | Path                     | Purpose                                            |
|--------|--------------------------|----------------------------------------------------|
| GET    | `/`                      | Single-page frontend                               |
| GET    | `/health`                | `{"status":"ok"}`                                  |
| POST   | `/api/parse`             | Parse text into a dict (does **not** save)         |
| POST   | `/api/entries`           | Save an entry; returns entry + new balance         |
| GET    | `/api/customers`         | List customers with balances                       |
| GET    | `/api/customers/{name}`  | Balance + transaction history for one customer     |
| POST   | `/api/query`             | Ask a balance question in natural language         |
| GET    | `/api/ledger`            | All transactions, newest first                     |
| DELETE | `/api/entries/{id}`      | Soft-delete an entry (10s "Undo")                  |
| GET    | `/api/summary`           | Shop stats: total_outstanding, customer_count, entries_today |
| POST   | `/api/parse-llm`         | Optional Anthropic parse (or `key not set`)        |

### End-to-end curl demo

```bash
# 1. Parse an utterance
curl -X POST http://localhost:3000/api/parse \
  -H "Content-Type: application/json" \
  -d '{"text":"Ramu ko 150 rupaye ka udhaar diya"}'

# 2. Save the entry
curl -X POST http://localhost:3000/api/entries \
  -H "Content-Type: application/json" \
  -d '{"customer":"Ramu","amount":150,"type":"credit","raw_text":"Ramu ko 150 rupaye ka udhaar diya"}'

# 3. Ask the balance back in natural language
curl -X POST http://localhost:3000/api/query \
  -H "Content-Type: application/json" \
  -d '{"text":"Ramu ka kitna baaki hai?"}'
# -> {"handled":true,"customer":"Ramu","balance":150,"spoken_reply":"Ramu ka 150 rupaye baaki hai."}
```

---

## Parser examples (10 sentences + expected output)

The parser (`app/parser.py`) is deterministic and rule-based. `parse(text)`
returns: `intent, customer, item, amount, quantity, confidence, raw`.

| # | Input | intent | customer | amount | notes |
|---|-------|--------|----------|--------|-------|
| 1 | `Ramu ko 2 kilo chawal, 150 udhaar` | add_credit | Ramu | 150 | item=chawal, quantity="2 kilo" |
| 2 | `Ramu ko 150 rupaye ka udhaar diya` | add_credit | Ramu | 150 | |
| 3 | `Sita ne 200 rupaye diye` | add_payment | Sita | 200 | |
| 4 | `Sita paid 200` | add_payment | Sita | 200 | English |
| 5 | `Ramu ka kitna baaki hai?` | balance_query | Ramu | null | |
| 6 | `Ramu ki balance entha?` | balance_query | Ramu | null | Telugu roman |
| 7 | `Ravi ki 100 rupayalu udhaar ivvandi` | add_credit | Ravi | 100 | Telugu roman |
| 8 | `Give Kumar 50 rupees credit for sugar` | add_credit | Kumar | 50 | item=sugar |
| 9 | `Mohan ko paanch sau udhaar diya` | add_credit | Mohan | 500 | "paanch sau" = 500 |
| 10 | `Ajay ko â‚¹75 udhaar` | add_credit | Ajay | 75 | â‚¹ symbol |

Number words supported alongside digits: `sau`, `do sau`, `dedh sau`,
`paanch sau`, `hazaar`, `hundred`, `two fifty`, `nooru`, and more. Currency
markers: `Rs`, `â‚¹`, `rupaye`, `rupees`, `rupayalu`. Names are normalized so
`ramu` and `Ramu` map to the same customer.

---

## Project structure

```
bolbahi/
  app/
    main.py            # FastAPI app, routes, serves the frontend at "/"
    parser.py          # rule-based parser (the core logic)
    db.py              # SQLite helpers (sqlite3, no ORM)
    models.py          # Pydantic request models
    static/
      index.html       # single-page frontend (mobile-first)
      styles.css       # Digital Khata design system (tokens, themes)
      i18n.js          # en / hi / te dictionary + t() + completeness check
      voice.js         # speech output: voice picking, number-to-words, queue
      app.js           # voice + typed flow, confirm sheet, panels
  tests/
    test_parser.py     # 40 parser cases
    test_natural.py    # 92-sentence natural-language corpus
    test_native.py     # Devanagari / Telugu native-script cases
    test_i18n.py       # dictionary key-parity + placeholder checks
    test_api.py        # API flow + summary + static-asset tests
  Dockerfile
  docker-compose.yml
  requirements.txt
  .env.example
  .gitignore
  README.md
```

## How it works (for the demo)

1. **Speak / type** an utterance (tap the mic, or use the typed box / example chips).
2. `POST /api/parse` runs the **rule-based parser**: it detects the intent from
   keyword lists (udhaar, baaki, diye, paid, ivvandi, entha...), pulls out the
   amount (digits or number-words next to a currency marker), and finds the
   customer (a capitalized word or the word before `ko/ne/ka/ki`).
3. The **confirm card** appears with editable fields; the app **speaks it aloud**
   ("Ramu, 150 rupaye udhaar. Sahi hai?"). Say **haan/yes/sahi/ok** or tap
   **Haan, save karo** to save; **nahi/no/cancel** to cancel.
4. `POST /api/entries` stores the transaction in **SQLite**; balance is
   `sum(credit) - sum(payment)`. The ledger, customers, and stats refresh.
5. Balance questions ("Ramu ka kitna baaki hai?") go through `POST /api/query`
   and the app **speaks the balance** â€” no confirm step.

### Voice support & graceful fallback
- Voice input uses the browser **Web Speech API** (`SpeechRecognition`) and
  replies use `speechSynthesis`. No API keys.
- Works best in **Chrome/Edge**. If the mic is unavailable (Firefox, denied
  permission, no HTTPS), the app shows a clear message and the **typed input
  keeps working** fully.

### Languages (English / Hindi / Telugu)
- A language selector in the top bar switches the whole UI, voice input
  language, and spoken replies between **English**, **Hindi (Devanagari)**, and
  **Telugu (Telugu script)**. Choice is remembered in `localStorage`.
- Spoken replies pick the best installed voice for the language and convert
  amounts to natural words (e.g. "one hundred fifty rupees" / "ek sau pachaas
  rupaye" / "noota yabbai rupayalu"). If a device has no voice for the
  chosen language, the text is still shown.

---

## Manual QA checklist (Day 2)

Run `docker compose up --build`, open <http://localhost:3000>, and try these.

**Spoken or typed sentences (expect the shown result):**

| # | Say / type | Expected |
|---|-----------|----------|
| 1 | `Ramu ko 150 udhaar` | Confirm card: Ramu, credit, â‚¹150; spoken "Ramu, 150 rupaye udhaar. Sahi hai?" |
| 2 | `Ramu ko 2 kilo chawal, 150 udhaar` | Confirm card: Ramu, â‚¹150, item chawal, qty "2 kilo" |
| 3 | `Sita ne 200 diye` | Confirm card: Sita, **payment**, â‚¹200 |
| 4 | `Sita paid 200` | Confirm card: Sita, payment, â‚¹200 |
| 5 | `Ravi ki 100 rupayalu udhaar ivvandi` | Confirm card: Ravi, credit, â‚¹100 |
| 6 | `Give Kumar 50 rupees credit for sugar` | Confirm card: Kumar, â‚¹50, item sugar |
| 7 | `Mohan ko paanch sau udhaar diya` | Confirm card: Mohan, credit, â‚¹500 |
| 8 | `Ramu ka kitna baaki hai?` | Balance card + spoken reply (no confirm) |
| 9 | `Ramu ki balance entha?` | Balance card for Ramu |
| 10 | `hello world` (gibberish) | "Samajh nahi aaya, dobara boliye." + typed box focused |

**Confirm-by-voice:** after a card appears, say **"haan"** â†’ saves; say **"nahi"**
â†’ cancels. Confirm button disables after one click (no double-save).

**Mic-denied test:** open in Firefox (or deny mic permission in Chrome). Expected:
a clear message like "Mic ki permission nahi miliâ€¦ ya type karein", mic button
shows an error state, and the **typed box + Send + chips still work end to end**.

**Firefox test:** mic is unsupported â†’ banner "Mic is browser me available nahi",
typed flow fully functional, no console errors.

---

Built for the hackathon. No external services, no build step, minimal dependencies.
