# Bolbahi

**A voice-first udhaar (credit) ledger for Indian kirana shops.**

Shopkeepers speak naturally — Hinglish, Telugu in Roman script, or English — and
Bolbahi records credit given, payments received, and answers "kitna baaki hai?"
out loud. This is the **Day 1 backend**: API, rule-based parser, SQLite, tests,
and Docker. (Frontend comes later; there is a placeholder page for now.)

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

### Optional: enable the LLM parser

```bash
copy .env.example .env      # then edit ANTHROPIC_API_KEY
docker compose up --build
```

If the key is not set, `POST /api/parse-llm` returns `{"error":"key not set"}`
with HTTP 200 — it never crashes.

---

## Run the tests

```bash
pip install -r requirements.txt
pytest -q
```

All parser and API tests pass (50 tests).

---

## API reference

| Method | Path                     | Purpose                                            |
|--------|--------------------------|----------------------------------------------------|
| GET    | `/`                      | Placeholder page                                   |
| GET    | `/health`                | `{"status":"ok"}`                                  |
| POST   | `/api/parse`             | Parse text into a dict (does **not** save)         |
| POST   | `/api/entries`           | Save an entry; returns entry + new balance         |
| GET    | `/api/customers`         | List customers with balances                       |
| GET    | `/api/customers/{name}`  | Balance + transaction history for one customer     |
| POST   | `/api/query`             | Ask a balance question in natural language         |
| GET    | `/api/ledger`            | All transactions, newest first                     |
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
| 10 | `Ajay ko ₹75 udhaar` | add_credit | Ajay | 75 | ₹ symbol |

Number words supported alongside digits: `sau`, `do sau`, `dedh sau`,
`paanch sau`, `hazaar`, `hundred`, `two fifty`, `nooru`, and more. Currency
markers: `Rs`, `₹`, `rupaye`, `rupees`, `rupayalu`. Names are normalized so
`ramu` and `Ramu` map to the same customer.

---

## Project structure

```
bolbahi/
  app/
    main.py            # FastAPI app, routes, serves static/index.html at "/"
    parser.py          # rule-based parser (the core logic)
    db.py              # SQLite helpers (sqlite3, no ORM)
    models.py          # Pydantic request models
    static/index.html  # placeholder page
  tests/
    test_parser.py     # 40 parser cases
    test_api.py        # API flow tests
  Dockerfile
  docker-compose.yml
  requirements.txt
  .env.example
  .gitignore
  README.md
```

## How it works (for the demo)

1. **Speak / type** an utterance.
2. `POST /api/parse` runs the **rule-based parser**: it detects the intent from
   keyword lists (udhaar, baaki, diye, paid, ivvandi, entha...), pulls out the
   amount (digits or number-words next to a currency marker), and finds the
   customer (a capitalized word or the word before `ko/ne/ka/ki`).
3. `POST /api/entries` stores the transaction in **SQLite**; balance is
   `sum(credit) - sum(payment)`.
4. `POST /api/query` parses a balance question and returns a short **Hinglish
   `spoken_reply`** the frontend will read aloud.

Built for the hackathon. No external services, minimal dependencies.