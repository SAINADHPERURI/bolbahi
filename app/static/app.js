/* =========================================================================
   Bolbahi frontend — "Digital Khata"
   Vanilla JS, no dependencies. Sections:
     1 state/DOM · 2 helpers · 3 theme · 4 language/chips · 5 speech ·
     6 core flow · 7 confirm sheet · 8 balance · 9 voice confirm ·
     10 summary · 11 customers · 12 ledger+undo · 13 events · 14 init
   User text is always rendered with textContent (never innerHTML).
   ========================================================================= */
"use strict";

// ---------- 1. STATE + DOM ----------
const state = {
  lang: localStorage.getItem("bolbahi_lang") || "hi-IN",
  pending: null,        // parsed entry awaiting confirmation
  pendingType: "credit",// segmented switch value
  saving: false,
  recognition: null,
  listening: false,
  lastEntryId: null,    // for the 10s undo link
  undoTimer: null,
};
const $ = (id) => document.getElementById(id);
const els = {
  themeToggle: $("themeToggle"), langSelect: $("langSelect"),
  micBtn: $("micBtn"), micLabel: $("micLabel"),
  transcriptBox: $("transcriptBox"), transcriptPlaceholder: $("transcriptPlaceholder"),
  heroHint: $("heroHint"), chips: $("chips"),
  typedInput: $("typedInput"), sendBtn: $("sendBtn"), statusMsg: $("statusMsg"),
  statOutstanding: $("statOutstanding"), statCustomers: $("statCustomers"),
  statToday: $("statToday"), custSearch: $("custSearch"), customersList: $("customersList"),
  undoBar: $("undoBar"), undoBtn: $("undoBtn"), ledgerList: $("ledgerList"),
  confirmModal: $("confirmModal"), cfAvatar: $("cfAvatar"), sourceBadge: $("sourceBadge"),
  cfCustomer: $("cfCustomer"), typeCredit: $("typeCredit"), typePayment: $("typePayment"),
  cfAmount: $("cfAmount"), cfItem: $("cfItem"), cfQuantity: $("cfQuantity"),
  confBar: $("confBar"), confHint: $("confHint"),
  confirmBtn: $("confirmBtn"), cancelBtn: $("cancelBtn"),
  custModal: $("custModal"), cmAvatar: $("cmAvatar"), custModalTitle: $("custModalTitle"),
  cmBalance: $("cmBalance"), custClose: $("custClose"), custTimeline: $("custTimeline"),
  reminderBtn: $("reminderBtn"), toast: $("toast"),
  understood: $("understood"), uChips: $("uChips"), uReply: $("uReply"), uSource: $("uSource"),
  recentList: $("recentList"),
  ppRing: $("ppRing"), ppRate: $("ppRate"), ppStatus: $("ppStatus"),
  ppActive: $("ppActive"), ppEntries: $("ppEntries"), ppDays: $("ppDays"),
};

const CHIPS = {
  "hi-IN": [
    { t: "Ramu ko 150 udhaar", k: "credit" },
    { t: "Sita ne 200 diye", k: "payment" },
    { t: "Ramu ka kitna baaki hai?", k: "query" },
  ],
  "te-IN": [
    { t: "Ravi ki 100 rupayalu udhaar ivvandi", k: "credit" },
    { t: "Sita ne 200 rupaye diye", k: "payment" },
    { t: "Ramu ki balance entha?", k: "query" },
  ],
  "en-IN": [
    { t: "Ramu took 150 credit", k: "credit" },
    { t: "Sita paid 200", k: "payment" },
    { t: "Ramu ka kitna baaki hai?", k: "query" },
  ],
};
const HINTS = {
  "hi-IN": "Dabakar boliye: Ramu ko 2 kilo chawal, 150 udhaar",
  "te-IN": "Nokandi cheppandi: Ramu ko 2 kilo chawal, 150 udhaar",
  "en-IN": "Tap and say: Ramu ko 2 kilo chawal, 150 udhaar",
};
// 6 brand-compatible hues: teal, saffron, indigo, rose, olive, slate.
const AVATAR_COLORS = ["#0F766E", "#F59E0B", "#4F46E5", "#E11D48", "#65A30D", "#475569"];

// ---------- 2. HELPERS ----------
async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) {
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
let toastTimer = null;
function toast(msg, kind) {
  els.toast.textContent = msg;
  els.toast.className = "toast" + (kind === "error" ? " error" : "");
  requestAnimationFrame(() => els.toast.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
}
function colorFor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function relDay(iso) {
  if (!iso) return "";
  const d = new Date(iso); const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff <= 0) return "aaj";
  if (diff === 1) return "kal";
  return diff + " din pehle";
}
function dayLabel(iso) {
  const d = new Date(iso); const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff <= 0) return "Aaj";
  if (diff === 1) return "Kal";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- 3. THEME ----------
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  els.themeToggle.setAttribute("aria-pressed", theme === "dark");
  localStorage.setItem("bolbahi_theme", theme);
}
function initTheme() {
  const saved = localStorage.getItem("bolbahi_theme");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(saved || (prefersDark ? "dark" : "light"));
}
els.themeToggle.addEventListener("click", () => {
  applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
});

// ---------- 4. LANGUAGE + CHIPS ----------
function renderChips() {
  els.chips.textContent = "";
  for (const c of CHIPS[state.lang] || CHIPS["hi-IN"]) {
    const b = document.createElement("button");
    b.className = "chip"; b.dataset.text = c.t;
    const ic = document.createElement("span");
    ic.className = "c-ic"; ic.innerHTML = chipIcon(c.k);
    b.appendChild(ic);
    b.appendChild(document.createTextNode(c.t));
    els.chips.appendChild(b);
  }
  const hint = HINTS[state.lang] || HINTS["en-IN"];
  const idx = hint.indexOf(":");
  els.heroHint.textContent = "";
  els.heroHint.appendChild(document.createTextNode(hint.slice(0, idx + 1) + " "));
  const strong = document.createElement("strong");
  strong.textContent = hint.slice(idx + 1).trim();
  els.heroHint.appendChild(strong);
}
function chipIcon(kind) {
  if (kind === "credit") return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" style="color:var(--owe)"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (kind === "payment") return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" style="color:var(--paid)"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" style="color:var(--brand)"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16.5" r="1" fill="currentColor"/></svg>';
}
function applyLang() {
  els.langSelect.value = state.lang;
  localStorage.setItem("bolbahi_lang", state.lang);
  if (state.recognition) state.recognition.lang = state.lang;
  renderChips();
}
els.langSelect.addEventListener("change", () => {
  state.lang = els.langSelect.value; applyLang();
});

// ---------- 5. SPEECH ----------
function setMicState(mode) {
  els.micBtn.classList.remove("listening", "processing", "error");
  if (mode !== "idle") els.micBtn.classList.add(mode);
  els.micBtn.setAttribute("aria-pressed", mode === "listening");
  const labels = { idle: "Tap to speak", listening: "Listening…",
    processing: "Samajh raha hoon…", error: "Mic error — tap to retry" };
  els.micLabel.textContent = labels[mode] || labels.idle;
}
function pickVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => v.lang === state.lang)
    || voices.find((v) => v.lang && v.lang.startsWith(state.lang.split("-")[0])) || null;
}
function speak(text) {
  if (!text || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = state.lang;
    const v = pickVoice(); if (v) u.voice = v;
    u.rate = 0.98; window.speechSynthesis.speak(u);
  } catch (_) {}
}

// ---------- 6. CORE FLOW ----------
async function handleUtterance(text) {
  text = (text || "").trim();
  if (!text) return;
  els.transcriptPlaceholder.classList.add("hidden");
  els.transcriptBox.textContent = text;
  setStatus(""); setMicState("processing");
  try {
    const p = await api("/api/parse", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (p.intent === "balance_query") { await runQuery(text); setMicState("idle"); return; }
    if (p.intent === "unknown") {
      setStatus("Samajh nahi aaya, dobara boliye.", "error");
      speak("Samajh nahi aaya, dobara boliye.");
      els.typedInput.focus(); setMicState("idle"); return;
    }
    renderUnderstood(p, "Haan ya nahi boliye — confirm karein.");
    showConfirm(p);
    setMicState("idle");
  } catch (err) {
    setStatus("Kuch galat ho gaya: " + err.message, "error"); setMicState("error");
  }
}

// "What I Understood" panel: extracted chips + source badge + reply text.
function renderUnderstood(p, reply) {
  els.uChips.textContent = "";
  const add = (label, val, color) => {
    if (val == null || val === "") return;
    const c = document.createElement("span");
    c.className = "u-chip";
    if (color) c.style.color = color;
    c.textContent = label + ": " + val;
    els.uChips.appendChild(c);
  };
  add("Customer", p.customer);
  add("Amount", p.amount != null ? "₹" + p.amount : null);
  const typeLabel = p.intent === "add_payment" ? "Payment" : (p.intent === "add_credit" ? "Credit" : p.intent);
  add("Type", typeLabel);
  if (p.item) add("Item", p.item);
  if (p.quantity) add("Qty", p.quantity);
  els.uSource.textContent = "Rules";
  els.uReply.textContent = reply || "";
  els.understood.classList.remove("hidden");
}

// ---------- 7. CONFIRM SHEET ----------
function setType(t) {
  state.pendingType = t;
  els.typeCredit.setAttribute("aria-pressed", t === "credit");
  els.typePayment.setAttribute("aria-pressed", t === "payment");
}
function showConfirm(p) {
  state.pending = p; state.saving = false;
  els.confirmBtn.disabled = false;
  els.cfCustomer.value = p.customer || "";
  els.cfAmount.value = p.amount != null ? p.amount : "";
  els.cfItem.value = p.item || "";
  els.cfQuantity.value = p.quantity || "";
  setType(p.intent === "add_payment" ? "payment" : "credit");
  els.cfAvatar.textContent = (p.customer || "?").charAt(0).toUpperCase();
  els.cfAvatar.style.background = colorFor(p.customer || "?");
  els.sourceBadge.textContent = "Rules";
  const conf = Math.round((p.confidence || 0) * 100);
  els.confBar.style.width = conf + "%";
  els.confHint.textContent = conf < 70 ? "Please check — kam confidence hai" : "";
  openModal(els.confirmModal);
  const kind = state.pendingType === "payment" ? "payment" : "udhaar";
  speak(`${p.customer || ""}, ${p.amount != null ? p.amount : ""} rupaye ${kind}. Sahi hai?`);
  els.cfCustomer.focus();
}
function openModal(m) { m.classList.remove("hidden"); }
function closeModal(m) { m.classList.add("hidden"); }

async function confirmSave() {
  if (state.saving || !state.pending) return;
  const customer = els.cfCustomer.value.trim();
  const amount = parseInt(els.cfAmount.value, 10);
  if (!customer) { setStatus("Customer ka naam chahiye.", "error"); return; }
  if (isNaN(amount) || amount < 0) { setStatus("Sahi amount daaliye.", "error"); return; }
  state.saving = true; els.confirmBtn.disabled = true;
  setStatus("Save kar raha hoon…");
  try {
    const entry = await api("/api/entries", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer, amount, type: state.pendingType,
        item: els.cfItem.value.trim() || null,
        quantity: els.cfQuantity.value.trim() || null,
        raw_text: state.pending.raw,
      }),
    });
    setStatus("Save ho gaya ✅", "ok");
    toast(`Saved: ${entry.customer}, ₹${entry.amount} ${entry.type === "payment" ? "payment" : "udhaar"}`);
    speak(entry.spoken_reply || "Save ho gaya.");
    closeModal(els.confirmModal);
    state.pending = null;
    showUndo(entry.id);
    await refreshAll();
  } catch (err) {
    setStatus("Save nahi hua: " + err.message, "error");
    toast("Save nahi hua: " + err.message, "error");
    state.saving = false; els.confirmBtn.disabled = false;
  }
}

// ---------- 8. BALANCE QUERY ----------
async function runQuery(text) {
  try {
    const q = await api("/api/query", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!q.handled) {
      setStatus("Samajh nahi aaya, dobara boliye.", "error");
      speak("Samajh nahi aaya, dobara boliye."); return;
    }
    renderUnderstood({ intent: "balance_query", customer: q.customer }, q.spoken_reply);
    toast(q.spoken_reply);
    setStatus(q.spoken_reply, "ok");
    speak(q.spoken_reply);
  } catch (err) { setStatus("Query fail: " + err.message, "error"); }
}

// ---------- 9. VOICE CONFIRM ----------
const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
function setupRecognition() {
  if (!RecognitionCtor) {
    setStatus("Is browser me mic support nahi hai — type karke use karein.", "error");
    return;
  }
  const rec = new RecognitionCtor();
  rec.lang = state.lang; rec.interimResults = true; rec.continuous = false;
  rec.onstart = () => { state.listening = true; setMicState("listening");
    setStatus("Bol raha hai… (band karne ke liye phir tap karein)"); };
  rec.onresult = (e) => {
    let finalText = "", interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += t; else interim += t;
    }
    els.transcriptPlaceholder.classList.add("hidden");
    els.transcriptBox.textContent = finalText || interim;
    if (finalText && state.pending && !state.saving) handleSpokenConfirmation(finalText);
    else if (finalText) rec._finalText = finalText;
  };
  rec.onerror = (e) => {
    state.listening = false; setMicState("error");
    const map = {
      "not-allowed": "Mic ki permission nahi mili. Settings me allow karein, ya type karein.",
      "service-not-allowed": "Mic service block hai. Type karke use karein.",
      "no-speech": "Kuch sunai nahi diya. Dobara tap karke boliye.",
      "audio-capture": "Mic nahi mila. Check karein mic laga hai ya nahi.",
      "network": "Network issue. Type karke use karein.",
    };
    setStatus(map[e.error] || ("Mic error: " + e.error), "error");
  };
  rec.onend = () => {
    state.listening = false; setMicState("idle");
    if (rec._finalText) { const t = rec._finalText; rec._finalText = ""; handleUtterance(t); }
  };
  state.recognition = rec;
}
function toggleMic() {
  if (!state.recognition) { setStatus("Mic support nahi hai — type karein.", "error"); return; }
  if (state.listening) { state.recognition.stop(); return; }
  setStatus("");
  try { state.recognition.lang = state.lang; state.recognition.start(); }
  catch (err) { setStatus("Mic start nahi hua: " + err.message, "error"); }
}
function handleSpokenConfirmation(text) {
  const t = text.toLowerCase();
  const yes = ["haan", "ha", "yes", "sahi", "ok", "theek", "thik", "save", "karo", "kar do"];
  const no = ["nahi", "nahin", "no", "cancel", "ruko", "rehne"];
  if (yes.some((w) => t.includes(w))) { setStatus("Aapne haan kaha…", "ok"); confirmSave(); }
  else if (no.some((w) => t.includes(w))) {
    setStatus("Cancel kar diya.", ""); speak("Theek hai, cancel kar diya."); closeModal(els.confirmModal);
  } else { setStatus("Haan ya nahi boliye.", "error"); speak("Haan ya nahi boliye."); }
}

// ---------- 10. SUMMARY (count-up) ----------
function countUp(el, to, prefix) {
  const from = parseInt(el.textContent.replace(/[^0-9]/g, ""), 10) || 0;
  const render = (v) => { el.textContent = (prefix || "") + v; };
  if (reduceMotion || from === to) { render(to); return; }
  const start = performance.now(), dur = 600;
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    render(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
async function refreshStats() {
  try {
    const s = await api("/api/summary");
    countUp(els.statOutstanding, s.total_outstanding, "₹");
    countUp(els.statCustomers, s.customer_count);
    countUp(els.statToday, s.entries_today);
  } catch (_) {}
}

// ---------- 10b. CREDIT PASSPORT ----------
async function refreshPassport() {
  try {
    const p = await api("/api/passport");
    els.ppRate.textContent = p.repayment_rate + "%";
    els.ppStatus.textContent = p.status;
    els.ppActive.textContent = p.active_customers;
    els.ppEntries.textContent = p.total_entries;
    els.ppDays.textContent = p.days_active;
    // circular progress ring (r=52 => circumference ~ 326.7)
    const circ = 2 * Math.PI * 52;
    els.ppRing.style.strokeDasharray = circ.toFixed(1);
    els.ppRing.style.strokeDashoffset = (circ * (1 - p.repayment_rate / 100)).toFixed(1);
  } catch (_) {}
}

// ---------- 10c. RECENT ACTIVITY (mini list in the voice stage) ----------
async function refreshRecent() {
  try {
    const rows = await api("/api/ledger");
    els.recentList.textContent = "";
    if (!rows.length) {
      const p = document.createElement("p"); p.className = "recent-empty";
      p.textContent = "Abhi khaali hai."; els.recentList.appendChild(p); return;
    }
    for (const r of rows.slice(0, 4)) {
      const row = document.createElement("div"); row.className = "recent-row";
      const ic = document.createElement("span"); ic.className = "led-ic " + r.type;
      ic.innerHTML = r.type === "credit"
        ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      const meta = document.createElement("div"); meta.className = "recent-meta";
      meta.textContent = r.customer + (r.item ? " · " + r.item : "");
      const amt = document.createElement("span");
      amt.className = "recent-amt " + r.type;
      amt.textContent = r.type === "credit" ? "₹" + r.amount + " udhaar" : "₹" + r.amount + " mila";
      row.appendChild(ic); row.appendChild(meta); row.appendChild(amt);
      els.recentList.appendChild(row);
    }
  } catch (_) {}
}

// ---------- 11. CUSTOMERS ----------
function skeleton(n) {
  const f = document.createDocumentFragment();
  for (let i = 0; i < n; i++) { const d = document.createElement("div"); d.className = "skeleton"; f.appendChild(d); }
  return f;
}
async function refreshCustomers() {
  els.customersList.textContent = "";
  els.customersList.appendChild(skeleton(2));
  try {
    const list = await api("/api/customers");
    els.customersList.textContent = "";
    if (!list.length) { els.customersList.appendChild(emptyCustomers()); return; }
    // sort by highest baaki first
    list.sort((a, b) => b.balance - a.balance);
    els.custSearch.classList.toggle("hidden", list.length <= 5);
    for (const c of list) els.customersList.appendChild(customerRow(c));
  } catch (err) { els.customersList.textContent = "Load error: " + err.message; }
}
function customerRow(c) {
  const row = document.createElement("div"); row.className = "cust-row";
  const av = document.createElement("div"); av.className = "avatar";
  av.style.background = colorFor(c.customer);
  av.textContent = c.customer.charAt(0).toUpperCase();
  const meta = document.createElement("div"); meta.className = "cust-meta";
  const name = document.createElement("div"); name.className = "cust-name"; name.textContent = c.customer;
  const sub = document.createElement("div"); sub.className = "cust-sub"; sub.textContent = relDay(c.last_at);
  meta.appendChild(name); meta.appendChild(sub);
  const pill = document.createElement("span");
  if (c.balance > 0) { pill.className = "balance-pill owe"; pill.textContent = "Baaki ₹" + c.balance; }
  else { pill.className = "balance-pill clear"; pill.textContent = "Clear ✓"; }
  row.appendChild(av); row.appendChild(meta); row.appendChild(pill);
  row.addEventListener("click", () => showCustomer(c.customer));
  return row;
}
function emptyCustomers() {
  const d = document.createElement("div"); d.className = "empty";
  d.innerHTML = '<svg viewBox="0 0 64 64" width="72" height="72" fill="none"><circle cx="24" cy="24" r="10" stroke="var(--ink-soft)" stroke-width="3"/><path d="M8 54c0-9 7-16 16-16s16 7 16 16" stroke="var(--ink-soft)" stroke-width="3"/><circle cx="46" cy="22" r="7" stroke="var(--brand)" stroke-width="3"/></svg>';
  const p = document.createElement("p"); p.textContent = "Abhi koi customer nahi. Mic dabao aur bolo!";
  d.appendChild(p); return d;
}
async function showCustomer(name) {
  els.custModalTitle.textContent = name;
  els.cmAvatar.textContent = name.charAt(0).toUpperCase();
  els.cmAvatar.style.background = colorFor(name);
  els.custTimeline.textContent = "";
  els.custTimeline.appendChild(skeleton(2));
  openModal(els.custModal);
  try {
    const data = await api("/api/customers/" + encodeURIComponent(name));
    els.cmBalance.textContent = data.balance > 0 ? "Baaki ₹" + data.balance : "Clear ✓";
    els.custTimeline.textContent = "";
    if (!data.transactions.length) {
      const p = document.createElement("p"); p.className = "cust-sub";
      p.textContent = "Koi transaction nahi."; els.custTimeline.appendChild(p); return;
    }
    for (const t of data.transactions) {
      const row = document.createElement("div"); row.className = "tl-row";
      const dot = document.createElement("span"); dot.className = "tl-dot " + t.type;
      const meta = document.createElement("div"); meta.className = "tl-meta";
      meta.textContent = (t.item ? t.item + " · " : "") + t.type + " · " + relDay(t.created_at);
      const amt = document.createElement("span");
      amt.className = "tl-amt"; amt.style.color = t.type === "credit" ? "var(--owe)" : "var(--paid)";
      amt.textContent = t.type === "credit" ? "₹" + t.amount + " udhaar" : "₹" + t.amount + " mila";
      row.appendChild(dot); row.appendChild(meta); row.appendChild(amt);
      els.custTimeline.appendChild(row);
    }
  } catch (err) {
    els.custTimeline.textContent = "Load error: " + err.message;
  }
}

// ---------- 12. LEDGER + UNDO ----------
async function refreshLedger() {
  els.ledgerList.textContent = "";
  els.ledgerList.appendChild(skeleton(3));
  try {
    const rows = await api("/api/ledger");
    els.ledgerList.textContent = "";
    if (!rows.length) { els.ledgerList.appendChild(emptyLedger()); return; }
    let lastDay = null;
    for (const r of rows) {
      const dl = dayLabel(r.created_at);
      if (dl !== lastDay) {
        const h = document.createElement("div"); h.className = "day-header"; h.textContent = dl;
        els.ledgerList.appendChild(h); lastDay = dl;
      }
      els.ledgerList.appendChild(ledgerRow(r));
    }
  } catch (err) { els.ledgerList.textContent = "Load error: " + err.message; }
}
function ledgerRow(r) {
  const row = document.createElement("div"); row.className = "led-row";
  const ic = document.createElement("span"); ic.className = "led-ic " + r.type;
  ic.innerHTML = r.type === "credit"
    ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const meta = document.createElement("div"); meta.className = "led-meta";
  const title = document.createElement("div"); title.className = "led-title";
  title.textContent = r.customer + (r.item ? " · " + r.item : "");
  const sub = document.createElement("div"); sub.className = "led-sub";
  sub.textContent = new Date(r.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  meta.appendChild(title); meta.appendChild(sub);
  const amt = document.createElement("div");
  amt.className = "led-amt " + r.type;
  amt.textContent = r.type === "credit" ? "₹" + r.amount + " udhaar" : "₹" + r.amount + " mila";
  row.appendChild(ic); row.appendChild(meta); row.appendChild(amt);
  return row;
}
function emptyLedger() {
  const d = document.createElement("div"); d.className = "empty";
  d.innerHTML = '<svg viewBox="0 0 64 64" width="72" height="72" fill="none"><rect x="10" y="12" width="44" height="40" rx="6" stroke="var(--ink-soft)" stroke-width="3"/><path d="M20 26h24M20 36h16" stroke="var(--ink-soft)" stroke-width="3" stroke-linecap="round"/><circle cx="48" cy="46" r="10" fill="var(--accent)"/><path d="M45 46h6M48 43v6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>';
  const p = document.createElement("p"); p.textContent = "Abhi koi entry nahi. Mic dabao aur bolo!";
  d.appendChild(p); return d;
}
function showUndo(id) {
  state.lastEntryId = id; state.undoTimer && clearTimeout(state.undoTimer);
  els.undoBar.classList.remove("hidden");
  state.undoTimer = setTimeout(() => els.undoBar.classList.add("hidden"), 10000);
}
async function undoLast() {
  if (!state.lastEntryId) return;
  try {
    await api("/api/entries/" + state.lastEntryId, { method: "DELETE" });
    toast("Entry undo ho gayi.");
    els.undoBar.classList.add("hidden");
    state.lastEntryId = null;
    await refreshAll();
  } catch (err) { toast("Undo fail: " + err.message, "error"); }
}
async function refreshAll() {
  await Promise.all([refreshStats(), refreshPassport(), refreshCustomers(), refreshLedger(), refreshRecent()]);
}

// ---------- 13. EVENTS ----------
els.micBtn.addEventListener("click", toggleMic);
els.sendBtn.addEventListener("click", () => { const v = els.typedInput.value; els.typedInput.value = ""; handleUtterance(v); });
els.typedInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); els.sendBtn.click(); } });
els.chips.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip"); if (!chip) return;
  els.typedInput.value = chip.dataset.text; els.sendBtn.click();
});
els.typeCredit.addEventListener("click", () => setType("credit"));
els.typePayment.addEventListener("click", () => setType("payment"));
els.confirmBtn.addEventListener("click", confirmSave);
els.cancelBtn.addEventListener("click", () => { closeModal(els.confirmModal); setStatus("Cancel kar diya.", ""); speak("Theek hai, cancel kar diya."); });
els.undoBtn.addEventListener("click", undoLast);
els.custClose.addEventListener("click", () => closeModal(els.custModal));
els.custSearch.addEventListener("input", filterCustomers);
document.querySelectorAll('[data-close="confirm"]').forEach((b) => b.addEventListener("click", () => closeModal(els.confirmModal)));
document.querySelectorAll('[data-close="cust"]').forEach((b) => b.addEventListener("click", () => closeModal(els.custModal)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeModal(els.confirmModal); closeModal(els.custModal); }
});
function filterCustomers() {
  const q = els.custSearch.value.trim().toLowerCase();
  [...els.customersList.children].forEach((row) => {
    const name = row.querySelector(".cust-name");
    if (name) row.style.display = name.textContent.toLowerCase().includes(q) ? "" : "none";
  });
}

// ---------- 14. INIT ----------
function init() {
  initTheme();
  applyLang();
  setupRecognition();
  if (!RecognitionCtor) setStatus("Mic is browser me available nahi — typed input use karein.", "error");
  // page-load stagger
  document.querySelectorAll(".stat, .panel, .voice-stage").forEach((el) => el.classList.add("reveal"));
  refreshAll();
}
init();