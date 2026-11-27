/* =========================================================================
   Bolbahi frontend — "Digital Khata"
   Vanilla JS, no dependencies. Sections:
     1 state/DOM · 2 helpers · 3 theme · 4 language/chips · 5 speech ·
     6 core flow · 7 confirm sheet · 8 balance · 9 voice confirm ·
     10 summary · 11 customers · 12 ledger+undo · 13 events · 14 init
   User text is always rendered with textContent (never innerHTML).
   i18n via window.I18N (en/hi/te); voice via window.VOICE.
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
  transcriptText: $("transcriptText"), clearTranscript: $("clearTranscript"),
  heroHint: $("heroHint"), chips: $("chips"),
  typedInput: $("typedInput"), sendBtn: $("sendBtn"), statusMsg: $("statusMsg"),
  statOutstanding: $("statOutstanding"), statCustomers: $("statCustomers"),
  statToday: $("statToday"), custSearch: $("custSearch"), customersList: $("customersList"),
  undoBar: $("undoBar"), undoBtn: $("undoBtn"), ledgerList: $("ledgerList"),
  confirmModal: $("confirmModal"), cfAvatar: $("cfAvatar"), sourceBadge: $("sourceBadge"),
  cfCustomer: $("cfCustomer"), typeCredit: $("typeCredit"), typePayment: $("typePayment"),
  cfAmount: $("cfAmount"), cfItem: $("cfItem"), cfQuantity: $("cfQuantity"),
  confBar: $("confBar"), confHint: $("confHint"), cfHint: $("cfHint"),
  confirmBtn: $("confirmBtn"), cancelBtn: $("cancelBtn"),
  custModal: $("custModal"), cmAvatar: $("cmAvatar"), custModalTitle: $("custModalTitle"),
  cmBalance: $("cmBalance"), custClose: $("custClose"), custTimeline: $("custTimeline"),
  reminderBtn: $("reminderBtn"), toast: $("toast"),
  understood: $("understood"), uChips: $("uChips"), uReply: $("uReply"), uSource: $("uSource"),
  recentList: $("recentList"),
  ppRing: $("ppRing"), ppRate: $("ppRate"), ppStatus: $("ppStatus"),
  ppActive: $("ppActive"), ppEntries: $("ppEntries"), ppDays: $("ppDays"),
  menuBtn: $("menuBtn"), sidebar: $("sidebar"), sideClose: $("sideClose"),
  sideBackdrop: $("sideBackdrop"),
  loadDemoBtn: $("loadDemoBtn"), resetBtn: $("resetBtn"), chart: $("chart"),
};

// 6 brand-compatible hues: teal, saffron, indigo, rose, olive, slate.
const AVATAR_COLORS = ["#0F766E", "#F59E0B", "#4F46E5", "#E11D48", "#65A30D", "#475569"];

// ---------- 2. HELPERS ----------
const LANGKEY = () => (state.lang.split("-")[0] || "en");
function tr(key, vars) { return window.I18N ? I18N.t(key, vars) : key; }
function speak(text) {
  if (!text || !window.VOICE) return;
  const ok = VOICE.speak(text, LANGKEY());
  if (ok) {
    els.micBtn.classList.add("speaking");
    clearTimeout(speak._t);
    const words = String(text).split(/\s+/).length;
    speak._t = setTimeout(() => els.micBtn.classList.remove("speaking"),
      Math.max(1500, words * 320));
  }
}
const nf = new Intl.NumberFormat("en-IN");
function fmt(n) { return nf.format(n); }

// Live transcript with a typewriter reveal + clear button.
let typeTimer = null;
function setTranscript(text, typing = true) {
  if (typeTimer) { clearInterval(typeTimer); typeTimer = null; }
  const t = text || "";
  els.transcriptPlaceholder.classList.toggle("hidden", !!t);
  els.clearTranscript.classList.toggle("hidden", !t);
  const el = els.transcriptText;
  if (!typing || reduceMotion || !t) {
    el.textContent = t; el.classList.remove("typing"); return;
  }
  el.textContent = ""; el.classList.add("typing");
  let i = 0;
  typeTimer = setInterval(() => {
    el.textContent = t.slice(0, ++i);
    if (i >= t.length) {
      clearInterval(typeTimer); typeTimer = null; el.classList.remove("typing");
    }
  }, 12);
}
function clearTranscript() {
  if (typeTimer) { clearInterval(typeTimer); typeTimer = null; }
  els.transcriptText.textContent = "";
  els.transcriptText.classList.remove("typing");
  els.clearTranscript.classList.add("hidden");
  els.transcriptPlaceholder.classList.remove("hidden");
}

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
  const loading = !!msg && !kind;   // spinner only for neutral progress
  els.statusMsg.className = "status-msg" + (kind ? " " + kind : "") + (loading ? " loading" : "");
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
  if (diff <= 0) return tr("rel_aaj");
  if (diff === 1) return tr("rel_kal");
  return tr("rel_days", { n: diff });
}
function dayLabel(iso) {
  const d = new Date(iso); const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff <= 0) return tr("day_aaj");
  if (diff === 1) return tr("day_kal");
  return d.toLocaleDateString(state.lang, { day: "numeric", month: "short" });
}
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Apply data-i18n / data-i18n-ph / data-i18n-aria to static DOM.
function applyStaticI18n() {
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = tr(el.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    el.placeholder = tr(el.getAttribute("data-i18n-ph"));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", tr(el.getAttribute("data-i18n-aria")));
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.setAttribute("title", tr(el.getAttribute("data-i18n-title")));
  });
  document.title = tr("brand");
}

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
  const defs = [
    { t: tr("chip_credit"), k: "credit" },
    { t: tr("chip_payment"), k: "payment" },
    { t: tr("chip_query"), k: "query" },
  ];
  for (const c of defs) {
    const b = document.createElement("button");
    b.className = "chip"; b.dataset.text = c.t;
    const ic = document.createElement("span");
    ic.className = "c-ic"; ic.innerHTML = chipIcon(c.k);
    b.appendChild(ic);
    b.appendChild(document.createTextNode(c.t));
    els.chips.appendChild(b);
  }
  els.heroHint.textContent = "";
  els.heroHint.appendChild(document.createTextNode(tr("hero_prefix") + " "));
  const strong = document.createElement("strong");
  strong.textContent = tr("hero_example");
  els.heroHint.appendChild(strong);
}
function chipIcon(kind) {
  if (kind === "credit") return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" style="color:var(--owe)"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (kind === "payment") return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" style="color:var(--paid)"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" style="color:var(--brand)"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16.5" r="1" fill="currentColor"/></svg>';
}
function applyLang() {
  if (window.I18N) I18N.setLang(LANGKEY());
  document.documentElement.lang = state.lang;
  els.langSelect.value = state.lang;
  localStorage.setItem("bolbahi_lang", state.lang);
  if (state.recognition) state.recognition.lang = state.lang;
  applyStaticI18n();
  setMicState("idle");
  renderChips();
  refreshAll();
}
els.langSelect.addEventListener("change", () => {
  state.lang = els.langSelect.value; applyLang();
});

// ---------- 5. SPEECH ----------
function setMicState(mode) {
  els.micBtn.classList.remove("listening", "processing", "error");
  if (mode !== "idle") els.micBtn.classList.add(mode);
  els.micBtn.setAttribute("aria-pressed", mode === "listening");
  const labels = {
    idle: tr("mic_idle"), listening: tr("mic_listening"),
    processing: tr("mic_processing"), error: tr("mic_error"),
  };
  els.micLabel.textContent = labels[mode] || labels.idle;
}

// ---------- 6. CORE FLOW ----------
async function handleUtterance(text) {
  text = (text || "").trim();
  if (!text) return;
  setTranscript(text);
  setStatus(""); setMicState("processing");
  try {
    const p = await api("/api/parse", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (p.intent === "balance_query") { await runQuery(text); setMicState("idle"); return; }
    if (p.intent === "unknown") {
      setStatus(tr("unknown_reply"), "error");
      speak(tr("unknown_reply"));
      els.typedInput.focus(); setMicState("idle"); return;
    }
    renderUnderstood(p, tr("voice_ask_yesno"));
    showConfirm(p);
    setMicState("idle");
  } catch (err) {
    setStatus(tr("toast_save_fail", { err: err.message }), "error"); setMicState("error");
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
  add(tr("u_customer"), p.customer);
  add(tr("u_amount"), p.amount != null ? "₹" + fmt(p.amount) : null);
  const typeLabel = p.intent === "add_payment" ? tr("type_payment")
    : (p.intent === "add_credit" ? tr("type_credit") : p.intent);
  add(tr("u_type"), typeLabel);
  if (p.item) add(tr("u_item"), p.item);
  if (p.quantity) add(tr("u_qty"), p.quantity);
  els.uSource.textContent = p.source === "ai" ? tr("source_ai") : tr("source_rules");
  els.uReply.textContent = reply || "";
  els.understood.classList.remove("hidden");
}

// ---------- 7. CONFIRM SHEET ----------
// Words that are never a valid customer name (currency / direction / fillers).
const INVALID_NAMES = new Set([
  "rs", "rupee", "rupees", "rupaye", "rupayalu", "credit", "payment", "udhaar",
  "udhar", "baaki", "baki", "balance", "due", "loan", "cash", "the", "a", "an",
  "ko", "ne", "ka", "ki", "ke", "to", "from", "for", "diya", "diye", "liya",
  "took", "paid", "gave", "give", "take", "pay", "how", "much", "what",
]);
function isInvalidName(name) {
  const n = name.trim().toLowerCase();
  if (!n) return true;
  if (/^\d+$/.test(n)) return true;          // pure number
  if (INVALID_NAMES.has(n)) return true;
  return false;
}
function validateConfirm() {
  const invalid = isInvalidName(els.cfCustomer.value);
  els.confirmBtn.disabled = state.saving || invalid;
  els.cfHint.textContent = invalid ? tr("save_need_name") : "";
  els.cfHint.classList.toggle("show", invalid);
}
function setType(t) {
  state.pendingType = t;
  els.typeCredit.setAttribute("aria-pressed", t === "credit");
  els.typePayment.setAttribute("aria-pressed", t === "payment");
}
function showConfirm(p) {
  state.pending = p; state.saving = false;
  els.cfCustomer.value = p.customer || "";
  els.cfAmount.value = p.amount != null ? p.amount : "";
  els.cfItem.value = p.item || "";
  els.cfQuantity.value = p.quantity || "";
  setType(p.intent === "add_payment" ? "payment" : "credit");
  els.cfAvatar.textContent = (p.customer || "?").charAt(0).toUpperCase();
  els.cfAvatar.style.background = colorFor(p.customer || "?");
  els.sourceBadge.textContent = p.source === "ai" ? tr("source_ai") : tr("source_rules");
  const conf = Math.round((p.confidence || 0) * 100);
  els.confBar.style.width = conf + "%";
  els.confHint.textContent = conf < 70 ? tr("conf_check") : "";
  validateConfirm();
  openModal(els.confirmModal);
  const spokenType = state.pendingType === "payment" ? tr("type_payment") : tr("amt_udhaar");
  speak(tr("confirm_spoken", {
    customer: p.customer || "",
    amount: p.amount != null ? p.amount : "",
    type: spokenType,
  }));
  els.cfCustomer.focus();
}
function openModal(m) { m.classList.remove("hidden"); }
function closeConfirm() {
  const wasOpen = !els.confirmModal.classList.contains("hidden");
  closeModal(els.confirmModal);
  if (wasOpen) els.micBtn.focus();
}
function closeModal(m) { m.classList.add("hidden"); }

async function confirmSave() {
  if (state.saving || !state.pending) return;
  const customer = els.cfCustomer.value.trim();
  const amount = parseInt(els.cfAmount.value, 10);
  if (isInvalidName(customer)) { setStatus(tr("err_name"), "error"); validateConfirm(); return; }
  if (isNaN(amount) || amount < 0) { setStatus(tr("err_amount"), "error"); return; }
  state.saving = true; els.confirmBtn.disabled = true;
  els.cfHint.classList.remove("show");
  setStatus(tr("status_saving"));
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
    setStatus(tr("status_saved"), "ok");
    const typeLabel = entry.type === "payment" ? tr("type_payment") : tr("amt_udhaar");
    toast(tr("toast_saved", { customer: entry.customer, amount: fmt(entry.amount), type: typeLabel }));
    if (LANGKEY() === "en") {
      speak(`Saved. ${entry.customer}, ${fmt(entry.amount)} rupees ${typeLabel}.`);
    } else {
      speak(entry.spoken_reply || tr("status_saved"));
    }
    closeConfirm();
    state.pending = null;
    state.saving = false;
    showUndo(entry.id);
    await refreshAll();
    highlightRow(entry.id);
  } catch (err) {
    setStatus(tr("toast_save_fail", { err: err.message }), "error");
    toast(tr("toast_save_fail", { err: err.message }), "error");
    state.saving = false; validateConfirm();
  }
}

// Briefly highlight the just-saved row in the ledger and recent list.
function highlightRow(id) {
  document.querySelectorAll(`[data-id="${id}"]`).forEach((el) => {
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1200);
  });
}

// ---------- 8. BALANCE QUERY ----------
async function runQuery(text) {
  try {
    const q = await api("/api/query", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!q.handled) {
      setStatus(tr("unknown_reply"), "error");
      speak(tr("unknown_reply")); return;
    }
    renderUnderstood({ intent: "balance_query", customer: q.customer }, q.spoken_reply);
    toast(q.spoken_reply);
    setStatus(q.spoken_reply, "ok");
    if (LANGKEY() === "en" && q.customer) {
      speak(q.balance > 0
        ? `${q.customer} owes ${fmt(q.balance)} rupees.`
        : `${q.customer} is all clear.`);
    } else {
      speak(q.spoken_reply);
    }
  } catch (err) { setStatus(tr("toast_undo_fail", { err: err.message }), "error"); }
}

// ---------- 9. VOICE CONFIRM ----------
const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
function setupRecognition() {
  if (!RecognitionCtor) {
    setStatus(tr("mic_unsupported"), "error");
    return;
  }
  const rec = new RecognitionCtor();
  rec.lang = state.lang; rec.interimResults = true; rec.continuous = false;
  rec.onstart = () => {
    state.listening = true; setMicState("listening"); setStatus("");
    // Never speak over the user: stop any ongoing reply.
    if (window.VOICE) VOICE.cancel();
    els.micBtn.classList.remove("speaking");
  };
  rec.onresult = (e) => {
    let finalText = "", interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += t; else interim += t;
    }
    setTranscript(finalText || interim, false);
    if (finalText && state.pending && !state.saving) handleSpokenConfirmation(finalText);
    else if (finalText) rec._finalText = finalText;
  };
  rec.onerror = (e) => {
    state.listening = false; setMicState("error");
    const map = {
      "not-allowed": "mic_denied",
      "service-not-allowed": "mic_denied",
      "no-speech": "mic_nospeech",
      "audio-capture": "mic_capture",
      "network": "mic_network",
    };
    setStatus(tr(map[e.error] || "mic_error"), "error");
  };
  rec.onend = () => {
    state.listening = false; setMicState("idle");
    if (rec._finalText) { const t = rec._finalText; rec._finalText = ""; handleUtterance(t); }
  };
  state.recognition = rec;
}
function toggleMic() {
  if (!state.recognition) { setStatus(tr("mic_unsupported"), "error"); return; }
  if (state.listening) { state.recognition.stop(); return; }
  setStatus("");
  try { state.recognition.lang = state.lang; state.recognition.start(); }
  catch (err) { setStatus(tr("mic_error"), "error"); }
}
function handleSpokenConfirmation(text) {
  const t = text.toLowerCase();
  const yes = ["haan", "ha", "yes", "sahi", "ok", "theek", "thik", "save", "karo", "kar do", "हाँ", "అవును", "సరే"];
  const no = ["nahi", "nahin", "no", "cancel", "ruko", "rehne", "नहीं", "కాదు", "రద్దు"];
  if (yes.some((w) => t.includes(w))) { setStatus(tr("voice_yes"), "ok"); confirmSave(); }
  else if (no.some((w) => t.includes(w))) {
    setStatus(tr("status_cancel"), ""); speak(tr("voice_cancel")); closeModal(els.confirmModal);
  } else { setStatus(tr("voice_ask_yesno"), "error"); speak(tr("voice_ask_yesno")); }
}

// ---------- 10. SUMMARY (count-up) ----------
function countUp(el, to, prefix) {
  const from = parseInt(el.textContent.replace(/[^0-9]/g, ""), 10) || 0;
  const render = (v) => { el.textContent = (prefix || "") + fmt(v); };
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
    const statusKey = p.status === "Lender-ready" ? "status_lender"
      : p.status === "Almost ready" ? "status_almost" : "status_building";
    els.ppStatus.textContent = tr(statusKey);
    els.ppActive.textContent = fmt(p.active_customers);
    els.ppEntries.textContent = fmt(p.total_entries);
    els.ppDays.textContent = fmt(p.days_active);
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
      p.textContent = tr("recent_empty"); els.recentList.appendChild(p); return;
    }
    for (const r of rows.slice(0, 4)) {
      const row = document.createElement("div"); row.className = "recent-row";
      row.dataset.id = r.id;
      const ic = document.createElement("span"); ic.className = "led-ic " + r.type;
      ic.innerHTML = r.type === "credit"
        ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      const meta = document.createElement("div"); meta.className = "recent-meta";
      meta.textContent = r.customer + (r.item ? " · " + r.item : "");
      const amt = document.createElement("span");
      amt.className = "recent-amt " + r.type;
      amt.textContent = r.type === "credit"
        ? "₹" + fmt(r.amount) + " " + tr("amt_udhaar")
        : "₹" + fmt(r.amount) + " " + tr("amt_mila");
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
  } catch (err) { els.customersList.textContent = tr("toast_save_fail", { err: err.message }); }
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
  if (c.balance > 0) { pill.className = "balance-pill owe"; pill.textContent = tr("balance_owe", { amount: fmt(c.balance) }); }
  else { pill.className = "balance-pill clear"; pill.textContent = tr("balance_clear"); }
  row.appendChild(av); row.appendChild(meta); row.appendChild(pill);
  row.addEventListener("click", () => showCustomer(c.customer));
  return row;
}
function demoButton() {
  const b = document.createElement("button");
  b.className = "btn-ghost"; b.style.flex = "0 0 auto";
  b.textContent = tr("load_demo");
  b.addEventListener("click", loadDemo);
  return b;
}
function emptyCustomers() {
  const d = document.createElement("div"); d.className = "empty";
  d.innerHTML = '<svg viewBox="0 0 64 64" width="72" height="72" fill="none"><circle cx="24" cy="24" r="10" stroke="var(--ink-soft)" stroke-width="3"/><path d="M8 54c0-9 7-16 16-16s16 7 16 16" stroke="var(--ink-soft)" stroke-width="3"/><circle cx="46" cy="22" r="7" stroke="var(--brand)" stroke-width="3"/></svg>';
  const p = document.createElement("p"); p.textContent = tr("empty_customers");
  d.appendChild(p); d.appendChild(demoButton()); return d;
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
    els.cmBalance.textContent = data.balance > 0 ? tr("balance_owe", { amount: fmt(data.balance) }) : tr("balance_clear");
    els.custTimeline.textContent = "";
    if (!data.transactions.length) {
      const p = document.createElement("p"); p.className = "cust-sub";
      p.textContent = tr("no_tx"); els.custTimeline.appendChild(p); return;
    }
    for (const t of data.transactions) {
      const row = document.createElement("div"); row.className = "tl-row";
      const dot = document.createElement("span"); dot.className = "tl-dot " + t.type;
      const meta = document.createElement("div"); meta.className = "tl-meta";
      const typeLabel = t.type === "credit" ? tr("amt_udhaar") : tr("amt_mila");
      meta.textContent = (t.item ? t.item + " · " : "") + typeLabel + " · " + relDay(t.created_at);
      const amt = document.createElement("span");
      amt.className = "tl-amt"; amt.style.color = t.type === "credit" ? "var(--owe)" : "var(--paid)";
      amt.textContent = "₹" + fmt(t.amount) + " " + typeLabel;
      row.appendChild(dot); row.appendChild(meta); row.appendChild(amt);
      els.custTimeline.appendChild(row);
    }
  } catch (err) {
    els.custTimeline.textContent = tr("toast_save_fail", { err: err.message });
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
  } catch (err) { els.ledgerList.textContent = tr("toast_save_fail", { err: err.message }); }
}
function ledgerRow(r) {
  const row = document.createElement("div"); row.className = "led-row";
  row.dataset.id = r.id;
  const ic = document.createElement("span"); ic.className = "led-ic " + r.type;
  ic.innerHTML = r.type === "credit"
    ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const meta = document.createElement("div"); meta.className = "led-meta";
  const title = document.createElement("div"); title.className = "led-title";
  title.textContent = r.customer + (r.item ? " · " + r.item : "");
  const sub = document.createElement("div"); sub.className = "led-sub";
  sub.textContent = new Date(r.created_at).toLocaleTimeString(state.lang, { hour: "2-digit", minute: "2-digit" });
  meta.appendChild(title); meta.appendChild(sub);
  const amt = document.createElement("div");
  amt.className = "led-amt " + r.type;
  amt.textContent = r.type === "credit"
    ? "₹" + fmt(r.amount) + " " + tr("amt_udhaar")
    : "₹" + fmt(r.amount) + " " + tr("amt_mila");
  row.appendChild(ic); row.appendChild(meta); row.appendChild(amt);
  return row;
}
function emptyLedger() {
  const d = document.createElement("div"); d.className = "empty";
  d.innerHTML = '<svg viewBox="0 0 64 64" width="72" height="72" fill="none"><rect x="10" y="12" width="44" height="40" rx="6" stroke="var(--ink-soft)" stroke-width="3"/><path d="M20 26h24M20 36h16" stroke="var(--ink-soft)" stroke-width="3" stroke-linecap="round"/><circle cx="48" cy="46" r="10" fill="var(--accent)"/><path d="M45 46h6M48 43v6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>';
  const p = document.createElement("p"); p.textContent = tr("empty_ledger");
  d.appendChild(p); d.appendChild(demoButton()); return d;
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
    toast(tr("toast_undo"));
    els.undoBar.classList.add("hidden");
    state.lastEntryId = null;
    await refreshAll();
  } catch (err) { toast(tr("toast_undo_fail", { err: err.message }), "error"); }
}
async function refreshAll() {
  await Promise.all([refreshStats(), refreshPassport(), refreshCustomers(), refreshLedger(), refreshRecent(), renderChart()]);
}

// ---------- 10d. 7-DAY MINI CHART (inline SVG, no library) ----------
function _dayKey(d) { return d.toISOString().slice(0, 10); }
async function renderChart() {
  try {
    const rows = await api("/api/ledger");
    const now = new Date();
    const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const days = [];
    for (let i = 6; i >= 0; i--) {
      days.push({ date: new Date(base - i * 86400000), credit: 0, payment: 0 });
    }
    const idx = {};
    days.forEach((d, i) => { idx[_dayKey(d.date)] = i; });
    for (const r of rows) {
      const k = _dayKey(new Date(r.created_at));
      if (k in idx) {
        if (r.type === "credit") days[idx[k]].credit += r.amount;
        else days[idx[k]].payment += r.amount;
      }
    }
    drawChart(days);
  } catch (_) { /* chart is best-effort */ }
}
function niceMax(v) {
  if (v <= 0) return 10;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}
function drawChart(days) {
  const W = 340, H = 190;
  const mL = 36, mR = 10, mT = 12, mB = 24;
  const plotW = W - mL - mR, plotH = H - mT - mB;
  const max = niceMax(Math.max(1, ...days.map((d) => Math.max(d.credit, d.payment))));
  const yBase = mT + plotH;
  const group = plotW / days.length;
  const bw = Math.min(13, group * 0.28), gap = 3;
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  let s = "";
  // horizontal gridlines + y-axis value labels
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const val = (max * i) / steps;
    const y = yBase - (val / max) * plotH;
    s += `<line class="grid" x1="${mL}" y1="${y.toFixed(1)}" x2="${W - mR}" y2="${y.toFixed(1)}"/>`;
    s += `<text class="y-lbl" x="${mL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${Math.round(val)}</text>`;
  }
  s += `<line class="axis" x1="${mL}" y1="${yBase}" x2="${W - mR}" y2="${yBase}"/>`;
  days.forEach((d, i) => {
    const cx = mL + group * i + group / 2;
    const ch = (d.credit / max) * plotH;
    const ph = (d.payment / max) * plotH;
    const x1 = cx - bw - gap / 2, x2 = cx + gap / 2;
    const wd = WD[d.date.getUTCDay()];
    s += `<rect class="bar-credit" x="${x1.toFixed(1)}" y="${(yBase - ch).toFixed(1)}" width="${bw.toFixed(1)}" height="${ch.toFixed(1)}" rx="3"><title>${wd} · credit ${d.credit}</title></rect>`;
    s += `<rect class="bar-payment" x="${x2.toFixed(1)}" y="${(yBase - ph).toFixed(1)}" width="${bw.toFixed(1)}" height="${ph.toFixed(1)}" rx="3"><title>${wd} · received ${d.payment}</title></rect>`;
    s += `<text class="day-lbl" x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${wd}</text>`;
  });
  els.chart.innerHTML = s;
}

// ---------- 10e. DEMO DATA / RESET ----------
async function loadDemo() {
  try {
    await api("/api/demo/seed", { method: "POST" });
    toast(tr("demo_loaded"));
    await refreshAll();
  } catch (err) { toast(tr("seed_fail", { err: err.message }), "error"); }
}
async function resetData() {
  if (!window.confirm(tr("reset_title") + "\n\n" + tr("reset_body"))) return;
  try {
    await api("/api/demo/reset", { method: "POST" });
    toast(tr("reset_done"));
    await refreshAll();
  } catch (err) { toast(tr("reset_fail", { err: err.message }), "error"); }
}
function openSidebar() {
  els.sidebar.classList.add("open");
  els.sideBackdrop.classList.remove("hidden");
  els.menuBtn.setAttribute("aria-expanded", "true");
}
function closeSidebar() {
  els.sidebar.classList.remove("open");
  els.sideBackdrop.classList.add("hidden");
  els.menuBtn.setAttribute("aria-expanded", "false");
}
function toggleSidebar() {
  if (els.sidebar.classList.contains("open")) closeSidebar(); else openSidebar();
}

// ---------- 13. EVENTS ----------
els.micBtn.addEventListener("click", toggleMic);
els.clearTranscript.addEventListener("click", clearTranscript);
els.menuBtn.addEventListener("click", toggleSidebar);
els.sideClose.addEventListener("click", closeSidebar);
els.sideBackdrop.addEventListener("click", closeSidebar);
document.querySelectorAll(".side-link").forEach((link) => {
  link.addEventListener("click", () => {
    document.querySelectorAll(".side-link").forEach((l) => l.classList.remove("active"));
    link.classList.add("active");
    const target = document.getElementById(link.dataset.target);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    if (window.matchMedia("(max-width: 1199px)").matches) closeSidebar();
  });
});
els.loadDemoBtn.addEventListener("click", () => { closeSidebar(); loadDemo(); });
els.resetBtn.addEventListener("click", () => { closeSidebar(); resetData(); });
els.sendBtn.addEventListener("click", () => { const v = els.typedInput.value; els.typedInput.value = ""; handleUtterance(v); });
els.typedInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); els.sendBtn.click(); } });
els.chips.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip"); if (!chip) return;
  els.typedInput.value = chip.dataset.text; els.sendBtn.click();
});
els.typeCredit.addEventListener("click", () => setType("credit"));
els.typePayment.addEventListener("click", () => setType("payment"));
els.confirmBtn.addEventListener("click", confirmSave);
els.cfCustomer.addEventListener("input", validateConfirm);
els.cancelBtn.addEventListener("click", () => { closeConfirm(); setStatus(tr("status_cancel"), ""); speak(tr("voice_cancel")); });
els.undoBtn.addEventListener("click", undoLast);
els.custClose.addEventListener("click", () => closeModal(els.custModal));
els.custSearch.addEventListener("input", filterCustomers);
document.querySelectorAll('[data-close="confirm"]').forEach((b) => b.addEventListener("click", closeConfirm));
document.querySelectorAll('[data-close="cust"]').forEach((b) => b.addEventListener("click", () => closeModal(els.custModal)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeConfirm(); closeModal(els.custModal); closeSidebar(); }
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
  if (window.I18N && I18N.checkCompleteness) I18N.checkCompleteness();
  applyLang();
  setupRecognition();
  if (!RecognitionCtor) setStatus(tr("mic_unsupported"), "error");
  if (window.VOICE && !VOICE.supported) { /* text-only fallback already handled */ }
  // page-load stagger
  document.querySelectorAll(".stat, .panel, .voice-stage").forEach((el) => el.classList.add("reveal"));
}
init();