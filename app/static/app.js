/* Bolbahi frontend — vanilla JS, no dependencies.
 *
 * Flow:
 *   speak/type -> POST /api/parse -> show CONFIRM card -> speak it aloud
 *   -> user confirms (tap or say "haan") -> POST /api/entries -> refresh.
 *   Balance queries -> POST /api/query -> show + speak (no confirm step).
 *
 * Everything degrades gracefully: if the mic or speech is unavailable, the
 * typed input keeps working. User text is always rendered with textContent
 * (never innerHTML) so nothing is injected as HTML.
 */

"use strict";

// ---------------------------------------------------------------------------
// 1. STATE + DOM SHORTCUTS
// ---------------------------------------------------------------------------
const state = {
  lang: localStorage.getItem("bolbahi_lang") || "hi-IN",
  pending: null,      // parsed entry awaiting confirmation
  saving: false,      // prevents double-saves
  recognition: null,  // SpeechRecognition instance (if available)
  listening: false,
};

const $ = (id) => document.getElementById(id);

const els = {
  micBtn: $("micBtn"),
  micLabel: $("micLabel"),
  transcriptBox: $("transcriptBox"),
  transcriptPlaceholder: $("transcriptPlaceholder"),
  statusMsg: $("statusMsg"),
  typedInput: $("typedInput"),
  sendBtn: $("sendBtn"),
  chips: $("chips"),
  langSelect: $("langSelect"),

  confirmCard: $("confirmCard"),
  confirmTitle: $("confirmTitle"),
  cfCustomer: $("cfCustomer"),
  cfType: $("cfType"),
  cfAmount: $("cfAmount"),
  cfItem: $("cfItem"),
  cfQuantity: $("cfQuantity"),
  cfConfidence: $("cfConfidence"),
  confirmBtn: $("confirmBtn"),
  cancelBtn: $("cancelBtn"),

  balanceCard: $("balanceCard"),
  balanceTitle: $("balanceTitle"),
  balanceAmount: $("balanceAmount"),
  balanceReply: $("balanceReply"),

  customersList: $("customersList"),
  historyBox: $("historyBox"),
  historyTitle: $("historyTitle"),
  historyList: $("historyList"),
  ledgerBody: $("ledgerBody"),

  statOutstanding: $("statOutstanding"),
  statCustomers: $("statCustomers"),
  statToday: $("statToday"),
  toast: $("toast"),
  heroHint: $("heroHint"),
};

// Language-aware example chips + hero hint.
const CHIPS = {
  "hi-IN": [
    "Ramu ko 150 udhaar",
    "Sita ne 200 diye",
    "Ramu ka kitna baaki hai?",
  ],
  "te-IN": [
    "Ravi ki 100 rupayalu udhaar ivvandi",
    "Sita ne 200 rupaye diye",
    "Ramu ki balance entha?",
  ],
  "en-IN": [
    "Ramu took 150 credit",
    "Sita paid 200",
    "Ramu ka kitna baaki hai?",
  ],
};
const HINTS = {
  "hi-IN": "Dabakar boliye: Ramu ko 2 kilo chawal, 150 udhaar",
  "te-IN": "Nokandi cheppandi: Ramu ko 2 kilo chawal, 150 udhaar",
  "en-IN": "Tap and say: Ramu ko 2 kilo chawal, 150 udhaar",
};

// ---------------------------------------------------------------------------
// 2. SMALL HELPERS
// ---------------------------------------------------------------------------
async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) {
    // Surface a readable error instead of a blank screen.
    let detail = res.statusText;
    try { detail = (await res.json()).detail || detail; } catch (_) {}
    throw new Error(detail || ("HTTP " + res.status));
  }
  return res.json();
}

function setStatus(msg, kind) {
  els.statusMsg.textContent = msg || "";
  els.statusMsg.className = "status-msg" + (kind ? " " + kind : "");
}

// Transient toast (success/error). Auto-hides after ~2.5s.
let toastTimer = null;
function toast(msg, kind) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.className = "toast" + (kind === "error" ? " error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2500);
}

// Render the example chips + hero hint for the current language.
function renderChips() {
  els.chips.textContent = "";
  for (const text of CHIPS[state.lang] || CHIPS["hi-IN"]) {
    const b = document.createElement("button");
    b.className = "chip";
    b.dataset.text = text;
    b.textContent = text;
    els.chips.appendChild(b);
  }
  if (els.heroHint) {
    els.heroHint.textContent = "";
    els.heroHint.appendChild(document.createTextNode(
      (HINTS[state.lang] || HINTS["hi-IN"]).split(":")[0] + ": "));
    const strong = document.createElement("strong");
    strong.textContent = (HINTS[state.lang] || HINTS["hi-IN"]).split(":").slice(1).join(":").trim();
    els.heroHint.appendChild(strong);
  }
}

function setMicState(mode) {
  // mode: idle | listening | processing | error
  els.micBtn.classList.remove("listening", "processing", "error");
  if (mode !== "idle") els.micBtn.classList.add(mode);
  const labels = {
    idle: "Tap to speak",
    listening: "Sun raha hoon…",
    processing: "Samajh raha hoon…",
    error: "Mic error — tap to retry",
  };
  els.micLabel.textContent = labels[mode] || labels.idle;
}

// Pick a speech voice matching the selected language, else default.
function pickVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const exact = voices.find((v) => v.lang === state.lang);
  if (exact) return exact;
  const base = state.lang.split("-")[0];
  return voices.find((v) => v.lang && v.lang.startsWith(base)) || null;
}

// Speak a short reply aloud (no-op if speech is unavailable).
function speak(text) {
  if (!text || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = state.lang;
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 0.98;
    window.speechSynthesis.speak(u);
  } catch (_) {
    /* speech is best-effort; never break the app */
  }
}

// ---------------------------------------------------------------------------
// 3. LANGUAGE SELECTOR (persisted)
// ---------------------------------------------------------------------------
function applyLang() {
  els.langSelect.value = state.lang;
  localStorage.setItem("bolbahi_lang", state.lang);
  if (state.recognition) state.recognition.lang = state.lang;
  renderChips();
}

els.langSelect.addEventListener("change", () => {
  state.lang = els.langSelect.value;
  applyLang();
});

// ---------------------------------------------------------------------------
// 4. CORE: take an utterance -> parse -> confirm card OR balance card
// ---------------------------------------------------------------------------
async function handleUtterance(text) {
  text = (text || "").trim();
  if (!text) return;

  // Show the transcript (works for both voice and typed input).
  els.transcriptPlaceholder.classList.add("hidden");
  els.transcriptBox.textContent = text;
  setStatus("");
  setMicState("processing");

  try {
    const parsed = await api("/api/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });

    if (parsed.intent === "balance_query") {
      await runQuery(text);
      setMicState("idle");
      return;
    }

    if (parsed.intent === "unknown" || parsed.confidence < 0.4) {
      setStatus("Samajh nahi aaya, dobara boliye.", "error");
      setMicState("idle");
      speak("Samajh nahi aaya, dobara boliye.");
      els.typedInput.focus();
      return;
    }

    // add_credit / add_payment -> show the editable confirm card.
    showConfirmCard(parsed, text);
    setMicState("idle");
  } catch (err) {
    setStatus("Kuch galat ho gaya: " + err.message, "error");
    setMicState("error");
  }
}

// ---------------------------------------------------------------------------
// 5. CONFIRM CARD
// ---------------------------------------------------------------------------
function showConfirmCard(parsed, rawText) {
  state.pending = parsed;
  state.saving = false;
  els.confirmBtn.disabled = false;

  els.cfCustomer.value = parsed.customer || "";
  els.cfType.value = parsed.intent === "add_payment" ? "payment" : "credit";
  els.cfAmount.value = parsed.amount != null ? parsed.amount : "";
  els.cfItem.value = parsed.item || "";
  els.cfQuantity.value = parsed.quantity || "";
  els.cfConfidence.textContent =
    "Confidence: " + Math.round((parsed.confidence || 0) * 100) + "%";

  const who = parsed.customer || "Customer";
  const amt = parsed.amount != null ? parsed.amount : "";
  els.confirmTitle.textContent = "Confirm karein";
  els.confirmCard.classList.remove("hidden");
  els.balanceCard.classList.add("hidden");

  // Read the card aloud: "Ramu, 150 rupaye udhaar. Sahi hai?"
  const kind = els.cfType.value === "payment" ? "payment" : "udhaar";
  speak(`${who}, ${amt} rupaye ${kind}. Sahi hai?`);

  // Scroll the card into view on small screens.
  els.confirmCard.scrollIntoView({ behavior: "smooth", block: "center" });
}

function hideConfirmCard() {
  els.confirmCard.classList.add("hidden");
  state.pending = null;
}

async function confirmSave() {
  if (state.saving || !state.pending) return;
  const customer = els.cfCustomer.value.trim();
  const amount = parseInt(els.cfAmount.value, 10);
  if (!customer) { setStatus("Customer ka naam chahiye.", "error"); return; }
  if (isNaN(amount) || amount < 0) {
    setStatus("Sahi amount daaliye.", "error");
    return;
  }

  state.saving = true;
  els.confirmBtn.disabled = true; // prevent double-save
  setStatus("Save kar raha hoon…");

  try {
    const entry = await api("/api/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer,
        amount,
        type: els.cfType.value,
        item: els.cfItem.value.trim() || null,
        quantity: els.cfQuantity.value.trim() || null,
        raw_text: state.pending.raw,
      }),
    });
    setStatus("Save ho gaya ✅", "ok");
    const kindLabel = entry.type === "payment" ? "payment" : "udhaar";
    toast(`Saved: ${entry.customer}, ₹${entry.amount} ${kindLabel}`);
    speak(entry.spoken_reply || "Save ho gaya.");
    hideConfirmCard();
    await refreshAll();
  } catch (err) {
    setStatus("Save nahi hua: " + err.message, "error");
    toast("Save nahi hua: " + err.message, "error");
    state.saving = false;
    els.confirmBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// 6. BALANCE QUERY
// ---------------------------------------------------------------------------
async function runQuery(text) {
  try {
    const q = await api("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!q.handled) {
      setStatus("Samajh nahi aaya, dobara boliye.", "error");
      speak("Samajh nahi aaya, dobara boliye.");
      return;
    }
    els.balanceTitle.textContent = q.customer + " ka balance";
    els.balanceAmount.textContent = "₹" + q.balance;
    els.balanceReply.textContent = q.spoken_reply;
    els.balanceCard.classList.remove("hidden");
    els.confirmCard.classList.add("hidden");
    speak(q.spoken_reply);
    els.balanceCard.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (err) {
    setStatus("Query fail: " + err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 7. VOICE INPUT (Web Speech API) + spoken confirm
// ---------------------------------------------------------------------------
const RecognitionCtor =
  window.SpeechRecognition || window.webkitSpeechRecognition;

function setupRecognition() {
  if (!RecognitionCtor) {
    setStatus("Is browser me mic support nahi hai — type karke use karein.",
      "error");
    return;
  }
  const rec = new RecognitionCtor();
  rec.lang = state.lang;
  rec.interimResults = true; // live transcript while speaking
  rec.continuous = false;
  rec.maxAlternatives = 1;

  rec.onstart = () => {
    state.listening = true;
    setMicState("listening");
    setStatus("Bol raha hai… (band karne ke liye phir tap karein)");
  };

  rec.onresult = (event) => {
    let finalText = "";
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += t;
      else interim += t;
    }
    // Live transcript in the box.
    els.transcriptPlaceholder.classList.add("hidden");
    els.transcriptBox.textContent = finalText || interim;

    // If we are waiting for a spoken yes/no, handle it on final result.
    if (finalText && state.pending && !state.saving) {
      handleSpokenConfirmation(finalText);
    } else if (finalText) {
      // store for the mic-restart path
      rec._finalText = finalText;
    }
  };

  rec.onerror = (event) => {
    state.listening = false;
    setMicState("error");
    const map = {
      "not-allowed": "Mic ki permission nahi mili. Browser settings me allow "
        + "karein, ya type karein.",
      "service-not-allowed": "Mic service block hai. Type karke use karein.",
      "no-speech": "Kuch sunai nahi diya. Dobara tap karke boliye.",
      "audio-capture": "Mic nahi mila. Check karein mic laga hai ya nahi.",
      "network": "Network issue. Type karke use karein.",
    };
    setStatus(map[event.error] || ("Mic error: " + event.error), "error");
  };

  rec.onend = () => {
    state.listening = false;
    setMicState("idle");
    // If mic stopped on its own with a final result that wasn't handled yet,
    // process it now (covers the normal "speak then stop" flow).
    if (rec._finalText) {
      const t = rec._finalText;
      rec._finalText = "";
      handleUtterance(t);
    }
  };

  state.recognition = rec;
}

function toggleMic() {
  if (!state.recognition) {
    setStatus("Mic support nahi hai — type karein.", "error");
    return;
  }
  if (state.listening) {
    state.recognition.stop();
    return;
  }
  // If a confirm card is open, the next utterance is a yes/no answer.
  setStatus("");
  try {
    state.recognition.lang = state.lang;
    state.recognition.start();
  } catch (err) {
    setStatus("Mic start nahi hua: " + err.message, "error");
  }
}

// Decide yes/no from a spoken confirmation.
function handleSpokenConfirmation(text) {
  const t = text.toLowerCase();
  const yes = ["haan", "ha", "yes", "sahi", "ok", "theek", "thik", "save",
    "karo", "kar do"];
  const no = ["nahi", "nahin", "no", "cancel", "ruko", "rehne"];
  if (yes.some((w) => t.includes(w))) {
    setStatus("Aapne haan kaha — save kar raha hoon…", "ok");
    confirmSave();
  } else if (no.some((w) => t.includes(w))) {
    setStatus("Cancel kar diya.", "");
    speak("Theek hai, cancel kar diya.");
    hideConfirmCard();
  } else {
    setStatus("Haan ya nahi boliye.", "error");
    speak("Haan ya nahi boliye.");
  }
}

// ---------------------------------------------------------------------------
// 8. PANELS: customers, history, ledger, stats
// ---------------------------------------------------------------------------
async function refreshStats() {
  try {
    const s = await api("/api/summary");
    els.statOutstanding.textContent = "₹" + s.total_outstanding;
    els.statCustomers.textContent = s.customer_count;
    els.statToday.textContent = s.entries_today;
  } catch (_) { /* non-fatal */ }
}

async function refreshCustomers() {
  try {
    const list = await api("/api/customers");
    els.customersList.textContent = "";
    if (!list.length) {
      const p = document.createElement("p");
      p.className = "empty";
      p.textContent = "Abhi koi customer nahi.";
      els.customersList.appendChild(p);
      return;
    }
    for (const c of list) {
      const row = document.createElement("div");
      row.className = "customer-item";

      const name = document.createElement("span");
      name.textContent = c.customer;

      const bal = document.createElement("span");
      bal.className = "customer-bal " + (c.balance > 0 ? "pos"
        : c.balance < 0 ? "neg" : "");
      bal.textContent = "₹" + c.balance;

      row.appendChild(name);
      row.appendChild(bal);
      row.addEventListener("click", () => showHistory(c.customer));
      els.customersList.appendChild(row);
    }
  } catch (err) {
    els.customersList.textContent = "Load error: " + err.message;
  }
}

async function showHistory(name) {
  els.historyBox.classList.remove("hidden");
  els.historyTitle.textContent = name + " ki history";
  els.historyList.textContent = "";
  try {
    const data = await api("/api/customers/" + encodeURIComponent(name));
    if (!data.transactions.length) {
      const li = document.createElement("li");
      li.textContent = "Koi transaction nahi.";
      els.historyList.appendChild(li);
      return;
    }
    for (const t of data.transactions) {
      const li = document.createElement("li");
      const left = document.createElement("span");
      left.textContent = (t.item || t.type) + " · " + t.type;
      const right = document.createElement("strong");
      right.textContent = "₹" + t.amount;
      li.appendChild(left);
      li.appendChild(right);
      els.historyList.appendChild(li);
    }
  } catch (err) {
    const li = document.createElement("li");
    li.textContent = "Load error: " + err.message;
    els.historyList.appendChild(li);
  }
}

async function refreshLedger() {
  try {
    const rows = await api("/api/ledger");
    els.ledgerBody.textContent = "";
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 4;
      td.className = "empty";
      td.textContent = "Abhi koi entry nahi, bolke shuru karo.";
      tr.appendChild(td);
      els.ledgerBody.appendChild(tr);
      return;
    }
    for (const r of rows) {
      const tr = document.createElement("tr");

      const c = document.createElement("td");
      c.textContent = r.customer;

      const i = document.createElement("td");
      i.textContent = r.item || "—";

      const ty = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "badge " + r.type;
      badge.textContent = r.type;
      ty.appendChild(badge);

      const a = document.createElement("td");
      a.className = "num amount-" + r.type;
      a.textContent = "₹" + r.amount;

      tr.appendChild(c);
      tr.appendChild(i);
      tr.appendChild(ty);
      tr.appendChild(a);
      els.ledgerBody.appendChild(tr);
    }
  } catch (err) {
    els.ledgerBody.textContent = "";
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.className = "empty";
    td.textContent = "Load error: " + err.message;
    tr.appendChild(td);
    els.ledgerBody.appendChild(tr);
  }
}

async function refreshAll() {
  // Show a small spinner in the stats strip while loading.
  const so = els.statOutstanding;
  const prev = so.textContent;
  so.innerHTML = '<span class="spinner" aria-label="loading"></span>';
  try {
    await Promise.all([refreshStats(), refreshCustomers(), refreshLedger()]);
  } finally {
    if (so.querySelector(".spinner")) so.textContent = prev;
  }
}

// ---------------------------------------------------------------------------
// 9. WIRE UP EVENTS
// ---------------------------------------------------------------------------
els.micBtn.addEventListener("click", toggleMic);

els.sendBtn.addEventListener("click", () => {
  const v = els.typedInput.value;
  els.typedInput.value = "";
  handleUtterance(v);
});

// Enter key sends the typed text.
els.typedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    els.sendBtn.click();
  }
});

// Example chips fill the input and run immediately.
els.chips.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  els.typedInput.value = chip.dataset.text;
  els.sendBtn.click();
});

els.confirmBtn.addEventListener("click", confirmSave);
els.cancelBtn.addEventListener("click", () => {
  hideConfirmCard();
  setStatus("Cancel kar diya.", "");
  speak("Theek hai, cancel kar diya.");
});

// ---------------------------------------------------------------------------
// 10. INIT
// ---------------------------------------------------------------------------
function init() {
  applyLang();
  setupRecognition();
  refreshAll();
  if (!RecognitionCtor) {
    setStatus("Mic is browser me available nahi — typed input use karein.",
      "error");
  }
}

// Voices load asynchronously in some browsers; no action needed beyond
// pickVoice() reading the latest list at speak-time.
init();