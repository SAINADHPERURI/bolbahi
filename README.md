# Bolbahi

**A voice-first udhaar (credit) ledger for Indian kirana shops.**

Shopkeepers just speak — Hinglish, Telugu (Roman or Telugu script), Hindi, or
English — and Bolbahi records credit given, payments received, and answers
*"kitna baaki hai?"* out loud. It is a mobile-first single-page app with a
FastAPI + SQLite backend, a deterministic rule-based parser, and an **optional**
AI assist. No build step, no external services, and it works fully with **no
key and no `.env`**.

![Bolbahi home](docs/images/02-home.png)

---

## Screens (every function in the prototype)

| | |
|---|---|
| ![Empty home](docs/images/01-home-empty.png)<br>**Empty state** — onboarding strip guides the first entry | ![Home](docs/images/02-home.png)<br>**Home** — hero voice stage, KPI strip, Collect-from, insight, recent activity |
| ![Understood panel](docs/images/03-understood-panel.png)<br>**"What I understood"** — chips (Customer / Amount / Type) with a Rules/AI badge | ![Confirm single](docs/images/04-confirm-single.png)<br>**Confirm card** — editable fields, spoken confirmation, confidence |
| ![Confirm multi](docs/images/05-confirm-multi.png)<br>**Multi-entry confirm** — one checkbox row per entry from a single sentence | ![Customers](docs/images/06-customers.png)<br>**Customers** — balances sorted highest-first, search |
| ![Customer detail](docs/images/07-customer-detail.png)<br>**Customer detail** — balance + full transaction timeline | ![Ledger](docs/images/08-ledger.png)<br>**Ledger** — every transaction, newest first, with Undo |
| ![Passport](docs/images/09-passport.png)<br>**Credit Passport** — repayment rate ring + progress to "Lender-ready" | ![Insights](docs/images/10-insights.png)<br>**Insights** — 7-day credit vs received chart + smart tips |
| ![Settings](docs/images/11-settings.png)<br>**Settings** — language, theme, voice, demo data | ![Hindi](docs/images/12-home-hindi.png)<br>**Hindi UI** — full Devanagari, localized names (रामू) |
| ![Telugu](docs/images/13-home-telugu.png)<br>**Telugu UI** — full Telugu script, localized names (రాము) | ![Dark mode](docs/images/14-dark-mode.png)<br>**Dark theme** — same roles, dark surfaces |
| ![Mobile](docs/images/15-mobile-home.png)<br>**Mobile** — fixed mic dock, single-column KPIs | |

---

## Quick start (one command)

```bash
docker compose up --build
```

Then open <http://localhost:3000> (API docs at <http://localhost:3000/docs>).

No `.env` and no keys are required — the rule-based parser is the default. The
SQLite database lives in a named Docker volume (`bolbahi_data`), so data
survives restarts.

### Run locally without Docker

```bash
pip install -r requirements.txt
uvicorn app.main:app --reload --port 3000
```

---

## Features

- **Voice + typed input.** Tap the mic (Web Speech API) or type; example chips
  fill the box. Spoken confirmations and spoken balance replies via
  `speechSynthesis` with number-to-words in all three languages.
- **Three languages, one script each.** English (Latin), Hindi (Devanagari),
  Telugu (Telugu script). The UI never mixes scripts — a purity test enforces it.
- **Localized customer names.** One canonical Latin name is stored
  (`रामू`, `రాము`, `Ramu` → **Ramu**); the display name is localized per UI
  language (30 common names mapped, rule-based transliteration for the rest),
  including the avatar initial.
- **Multi-entry in one sentence.** *"Ramu 150 aur Sita 200"* → a checkbox row
  per entry; tick the ones to save.
- **Credit Passport & Insights.** Repayment-rate ring, "entries to go" progress,
  a 7-day chart, and smart tips (oldest unpaid, weekly credit/collections).
- **Undo & demo data.** Soft-delete with a 10-second Undo; one-tap demo seed/reset.
- **Themes.** Light and dark, no hardcoded colors (token-based, WCAG-checked).
- **Optional AI assist** (Token Harbor, OpenAI-compatible) with cost/abuse
  controls. Off unless you configure a key.

---

## Optional: enable the AI assist (Token Harbor)

Bolbahi works fully **without any key**. To enable the AI fallback:

```bash
cp .env.example .env      # set TOKENHARBOR_API_KEY and TOKENHARBOR_MODEL
docker compose up --build
```

| Variable               | Default                     | Purpose                              |
|------------------------|-----------------------------|--------------------------------------|
| `TOKENHARBOR_API_KEY`  | _(empty)_                   | Bearer key. Never logged or returned.|
| `TOKENHARBOR_BASE_URL` | `https://tokenharbor.ai/v1` | Gateway base URL.                    |
| `TOKENHARBOR_MODEL`    | _(empty — AI off if unset)_ | Model id. No hardcoded default.      |
| `LLM_DAILY_CAP`        | `200`                       | Global daily AI-call cap.            |

**Routing:** the rule parser runs first. The AI is consulted only when the rule
result is weak (unknown intent, confidence < 0.6, or a multi-entry sentence)
**and** a key + model are configured. AI results always go through the confirm
card — never auto-saved. Without a key, `/api/parse` returns the rule result
(`source: "rules"`) and `/api/parse-llm` returns `{"error":"key not set"}`.

**Privacy & safety:** only the single spoken sentence is sent — never ledger
data or customer lists. The key is never hardcoded, logged, or returned.
Controls: 20 calls/IP/hour, a global daily cap, a 300-character limit, and a
circuit breaker (5 failures → 30s pause). On the free model tier a slow call
(> 20s) falls back to rules; a multi-entry sentence that can't be split returns
`unknown` rather than a wrong single record.

---

## How it works

1. **Speak or type** an utterance.
2. `POST /api/parse` runs the rule parser: it detects intent from keyword lists
   (udhaar, baaki, diye, paid, ivvandi, entha…), extracts the amount (digits or
   number-words near a currency marker), and finds the customer.
3. The **confirm card** appears with editable fields and speaks it aloud
   (*"Ramu, 150 rupaye udhaar. Sahi hai?"*). Say **haan/yes** or tap to save;
   **nahi/no** to cancel.
4. `POST /api/entries` stores the transaction; balance = `Σcredit − Σpayment`.
5. Balance questions go through `POST /api/query` and the app **speaks the
   balance** — no confirm step.

---

## API reference

| Method | Path                    | Purpose                                              |
|--------|-------------------------|------------------------------------------------------|
| GET    | `/`                     | Single-page frontend                                 |
| GET    | `/health`               | `{"status":"ok"}`                                    |
| POST   | `/api/parse`            | Parse text (hybrid rules + optional AI); no save     |
| POST   | `/api/parse-llm`        | Direct AI parse (or `key not set`)                   |
| GET    | `/api/ai-status`        | `{configured: bool}` (no secrets)                    |
| POST   | `/api/entries`          | Save an entry; returns entry + new balance           |
| GET    | `/api/customers`        | List customers with balances                         |
| GET    | `/api/customers/{name}` | Balance + transaction history for one customer       |
| POST   | `/api/query`            | Ask a balance question in natural language           |
| GET    | `/api/ledger`           | All transactions, newest first                       |
| DELETE | `/api/entries/{id}`     | Soft-delete an entry (10s Undo)                      |
| GET    | `/api/summary`          | Shop stats + week totals + top debtors               |
| GET    | `/api/passport`         | Credit Passport stats                                |
| POST   | `/api/demo/seed`        | Load ~25 realistic demo entries                      |
| POST   | `/api/demo/reset`       | Clear all data                                       |

### End-to-end curl demo

```bash
# 1. Parse
curl -X POST http://localhost:3000/api/parse -H "Content-Type: application/json" \
  -d '{"text":"Ramu ko 150 rupaye ka udhaar diya"}'

# 2. Save
curl -X POST http://localhost:3000/api/entries -H "Content-Type: application/json" \
  -d '{"customer":"Ramu","amount":150,"type":"credit"}'

# 3. Ask the balance back
curl -X POST http://localhost:3000/api/query -H "Content-Type: application/json" \
  -d '{"text":"Ramu ka kitna baaki hai?"}'
# -> {"handled":true,"customer":"Ramu","balance":150,"spoken_reply":"Ramu ka 150 rupaye baaki hai."}
```

---

## Parser examples

`parse(text)` returns `intent, customer, item, amount, quantity, confidence, raw`.

| # | Input | intent | customer | amount | notes |
|---|-------|--------|----------|--------|-------|
| 1 | `Ramu ko 2 kilo chawal, 150 udhaar` | add_credit | Ramu | 150 | item=chawal, qty "2 kilo" |
| 2 | `Sita ne 200 rupaye diye` | add_payment | Sita | 200 | |
| 3 | `Sita paid 200` | add_payment | Sita | 200 | English |
| 4 | `Ramu ka kitna baaki hai?` | balance_query | Ramu | — | |
| 5 | `Ravi ki 100 rupayalu udhaar ivvandi` | add_credit | Ravi | 100 | Telugu Roman |
| 6 | `Give Kumar 50 rupees credit for sugar` | add_credit | Kumar | 50 | item=sugar |
| 7 | `Mohan ko paanch sau udhaar diya` | add_credit | Mohan | 500 | "paanch sau" = 500 |
| 8 | `Ajay ko ₹75 udhaar` | add_credit | Ajay | 75 | ₹ symbol |
| 9 | `रामू को डेढ़ सौ रुपये उधार` | add_credit | Ramu | 150 | Devanagari digits |
| 10 | `రావి కి నూరు రూపాయలు అప్పు` | add_credit | Ravi | 100 | Telugu digits |

Number words supported alongside digits: `sau`, `do sau`, `dedh sau`,
`paanch sau`, `hazaar`, `hundred`, `nooru`, and more. Currency markers: `Rs`,
`₹`, `rupaye`, `rupees`, `rupayalu`. Names are canonicalized so `ramu`,
`रामू`, and `రాము` map to one customer.

---

## Language purity & accessibility

- **One script per UI language.** English = Latin only; Hindi = Devanagari
  (+ Latin for the brand, ₹, numerals); Telugu = Telugu script (+ same
  exceptions). A Playwright test renders every view in all three languages and
  fails on any foreign-script character.
- **Contrast.** Text/background pairs meet WCAG AA (≥ 4.5:1) in light and dark
  themes, verified by an automated contrast check.

---

## Project structure

```
bolbahi/
  app/
    main.py            # FastAPI app, routes, serves the frontend at "/"
    parser.py          # rule-based parser (core logic)
    translit.py        # Devanagari/Telugu -> canonical Latin names
    db.py              # SQLite helpers (sqlite3, no ORM) + merge migration
    llm.py             # optional Token Harbor AI fallback (safety controls)
    models.py          # Pydantic request models
    static/
      index.html       # single-page frontend (mobile-first)
      styles.css       # design system (tokens, themes, responsive KPI grid)
      i18n.js          # en / hi / te dictionary + t() + completeness check
      names.js         # localized display names + avatar initials
      voice.js         # speech output: voice picking, number-to-words, queue
      app.js           # voice + typed flow, confirm sheet, panels
  tests/
    test_parser.py     # parser cases
    test_natural.py    # natural-language corpus
    test_native.py     # Devanagari / Telugu native-script cases
    test_translit.py   # name canonicalization
    test_db_merge.py   # duplicate-customer merge migration
    test_i18n.py       # dictionary key-parity + placeholder checks
    test_api.py        # API flow + summary + static-asset tests
    test_llm.py        # mocked-HTTP AI tests
    selenium/          # Playwright checks: chips, contrast, purity, KPI grid
  docs/images/         # screenshots used in this README
  Dockerfile
  docker-compose.yml
  requirements.txt
  .env.example
  .gitignore
  README.md
```

---

## Tests

```bash
pip install -r requirements.txt
pytest -q            # 263 tests: parser, natural, native, translit, db, i18n, api, llm
```

UI checks (app must be running; uses the dev-only Playwright):

```bash
node tests/selenium/chips_check.js      # chips non-empty + contrast >= 4.5 (en/hi/te)
node tests/selenium/contrast_check.js   # WCAG contrast, light + dark
node tests/selenium/purity_check.js     # no foreign script in any view/language
node tests/selenium/kpi_grid_check.js   # responsive KPI grid at 6 widths
```

---

## Manual QA checklist

Run `docker compose up --build`, open <http://localhost:3000>, and try:

| # | Say / type | Expected |
|---|------------|----------|
| 1 | `Ramu ko 150 udhaar` | Confirm card: Ramu, credit, ₹150; spoken "Ramu, 150 rupaye udhaar. Sahi hai?" |
| 2 | `Ramu ko 2 kilo chawal, 150 udhaar` | Confirm: Ramu, ₹150, item chawal, qty "2 kilo" |
| 3 | `Sita ne 200 diye` | Confirm: Sita, **payment**, ₹200 |
| 4 | `Ramu 150 aur Sita 200` | Multi-entry confirm: two checkbox rows |
| 5 | `Ramu ka kitna baaki hai?` | Balance card + spoken reply (no confirm) |
| 6 | `hello world` | "Samajh nahi aaya, dobara boliye." + typed box focused |

**Confirm-by-voice:** say **"haan"** → saves; **"nahi"** → cancels.
**Mic-denied:** the mic shows an error state and the typed box keeps working.
**Languages:** switch to हिन्दी / తెలుగు — the whole UI and names localize.

---

## Notes

- Voice works best in **Chrome/Edge**; if the mic is unavailable the typed flow
  is fully functional.
- No external services, no build step, minimal dependencies.
- The optional AI is **off by default** — Bolbahi is fully usable with no key.