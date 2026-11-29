/* =========================================================================
   Bolbahi frontend — "Digital Khata"
   Vanilla JS, no dependencies. Sections:
     1 state/DOM · 2 helpers · 3 theme · 4 language/chips · 5 speech ·
     6 core flow · 7 confirm sheet · 8 balance · 9 voice confirm ·
     10 summary · 10b passport · 10c recent · 11 customers · 12 ledger+undo ·
     10d chart · 10e demo/reset · 15 drawer+router · 16 settings · 13 events · 14 init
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
  route: "home",        // current hash route
  muted: false,
};
const $ = (id) => document.getElementById(id);
const els = {
  themeToggle: $("themeToggle"), langSelect: $("langSelect"),
  pageTitle: $("pageTitle"),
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
  multiEntries: $("multiEntries"), multiList: $("multiList"),
  aiAssistNote: $("aiAssistNote"),
  custModal: $("custModal"), cmAvatar: $("cmAvatar"), custModalTitle: $("custModalTitle"),
  cmBalance: $("cmBalance"), custClose: $("custClose"), custTimeline: $("custTimeline"),
  reminderBtn: $("reminderBtn"), toast: $("toast"),
  understood: $("understood"), uChips: $("uChips"), uReply: $("uReply"), uSource: $("uSource"),
  recentList: $("recentList"),
  ppRing: $("ppRing"), ppRate: $("ppRate"), ppStatus: $("ppStatus"),
  ppActive: $("ppActive"), ppEntries: $("ppEntries"), ppDays: $("ppDays"),
  hRate: $("hRate"), hStatus: $("hStatus"),
  hBar: $("hBar"), hNext: $("hNext"),
  onboarding: $("onboarding"), obDemoBtn: $("obDemoBtn"),
  statTrend: $("statTrend"),
  insightChip: $("insightChip"), insightText: $("insightText"),
  collectList: $("collectList"),
  menuBtn: $("menuBtn"), drawer: $("drawer"), drawerClose: $("drawerClose"),
  drawerBackdrop: $("drawerBackdrop"),
  chart: $("chart"), chartEmpty: $("chartEmpty"),
  setLang: $("setLang"), setThemeLight: $("setThemeLight"), setThemeDark: $("setThemeDark"),
  voiceSelect: $("voiceSelect"), voiceTestBtn: $("voiceTestBtn"),
  muteToggle: $("muteToggle"), settingsLoadDemo: $("settingsLoadDemo"), settingsReset: $("settingsReset"),
  views: Array.from(document.querySelectorAll(".view")),
  drawerLinks: Array.from(document.querySelectorAll(".drawer-link")),
};

// 6 brand-compatible hues: teal, saffron, indigo, rose, olive, slate.
const AVATAR_COLORS = ["#0F766E", "#F59E0B", "#4F46E5", "#E11D48", "#65A30D", "#475569"];

// ---------- 2. HELPERS ----------
const LANGKEY = () => (state.lang.split("-")[0] || "en");
function tr(key, vars) { return window.I18N ? I18N.t(key, vars) : key; }
// Localized customer name + avatar initial (script matches the UI language).
function dname(canonical) {
  if (!canonical) return "";
  return window.NAMES ? NAMES.displayName(canonical, LANGKEY()) : canonical;
}
function dInitial(displayed) {
  if (window.NAMES) return NAMES.avatarInitial(displayed);
  return (displayed || "?").charAt(0).toUpperCase();
}
function speak(text) {
  if (!text || state.muted || !window.VOICE) return;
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

// Apply data-i18n / data-i18n-ph / data-i18n-aria / data-i18n-title to static DOM.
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
  if (els.setThemeLight) els.setThemeLight.setAttribute("aria-pressed", theme !== "dark");
  if (els.setThemeDark) els.setThemeDark.setAttribute("aria-pressed", theme === "dark");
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
if (els.setThemeLight) els.setThemeLight.addEventListener("click", () => applyTheme("light"));
if (els.setThemeDark) els.setThemeDark.addEventListener("click", () => applyTheme("dark"));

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
  if (els.setLang) els.setLang.value = state.lang;
  localStorage.setItem("bolbahi_lang", state.lang);
  if (state.recognition) state.recognition.lang = state.lang;
  applyStaticI18n();
  setMicState("idle");
  renderChips();
  renderVoiceOptions();
  applyRoute(state.route, false); // refresh page title in the new language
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
// Handles BOTH shapes: a single result (top-level fields) and a multi-entry
// result (entries[]). One row of chips is rendered per entry; empty fields are
// skipped so a chip is never rendered blank.
function renderUnderstood(p, reply) {
  els.uChips.textContent = "";
  const typeLabelFor = (intent) => (
    intent === "add_payment" ? tr("type_payment")
      : intent === "add_credit" ? tr("type_credit")
        : intent === "balance_query" ? tr("type_balance")
          : (intent || "")
  );
  const entryRow = (e) => {
    const row = document.createElement("div");
    row.className = "u-entry";
    const add = (label, val) => {
      if (val == null || val === "") return; // never render an empty chip
      const c = document.createElement("span");
      c.className = "u-chip";
      const k = document.createElement("span");
      k.className = "u-k"; k.textContent = label + ": ";
      const v = document.createElement("span");
      v.className = "u-v"; v.textContent = val;
      c.appendChild(k); c.appendChild(v);
      row.appendChild(c);
    };
    add(tr("u_customer"), dname(e.customer));
    add(tr("u_amount"), e.amount != null ? "₹" + fmt(e.amount) : null);
    add(tr("u_type"), typeLabelFor(e.intent));
    if (e.item) add(tr("u_item"), e.item);
    if (e.quantity) add(tr("u_qty"), e.quantity);
    return row;
  };
  const entries = (Array.isArray(p.entries) && p.entries.length) ? p.entries : [p];
  entries.forEach((e) => els.uChips.appendChild(entryRow(e)));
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
  els.cfCustomer.value = p.customer ? dname(p.customer) : "";
  els.cfAmount.value = p.amount != null ? p.amount : "";
  els.cfItem.value = p.item || "";
  els.cfQuantity.value = p.quantity || "";
  setType(p.intent === "add_payment" ? "payment" : "credit");
  els.cfAvatar.textContent = dInitial(dname(p.customer || "?"));
  els.cfAvatar.style.background = colorFor(p.customer || "?");
  els.sourceBadge.textContent = p.source === "ai" ? tr("source_ai") : tr("source_rules");
  const conf = Math.round((p.confidence || 0) * 100);
  els.confBar.style.width = conf + "%";
  els.confHint.textContent = conf < 70 ? tr("conf_check") : "";
  renderMultiEntries(p);
  validateConfirm();
  openModal(els.confirmModal);
  const spokenType = state.pendingType === "payment" ? tr("type_payment") : tr("amt_udhaar");
  speak(tr("confirm_spoken", {
    customer: dname(p.customer) || "",
    amount: p.amount != null ? p.amount : "",
    type: spokenType,
  }));
  els.cfCustomer.focus();
}

// Multi-entry (AI) rows: each editable + a checkbox. Shown only when the AI
// returned more than one entry. The single-entry fields above stay in sync with
// the first row for a quick glance.
function renderMultiEntries(p) {
  const entries = Array.isArray(p.entries) ? p.entries : [];
  const multi = entries.length > 1;
  els.multiEntries.classList.toggle("hidden", !multi);
  els.multiList.textContent = "";
  if (!multi) return;
  entries.forEach((e, i) => {
    const row = document.createElement("div");
    row.className = "multi-row";
    row.dataset.idx = i;

    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = true; cb.className = "multi-check";
    cb.setAttribute("aria-label", tr("multi_include"));

    const name = document.createElement("input");
    name.type = "text"; name.className = "multi-name";
    name.value = e.customer ? dname(e.customer) : "";
    name.setAttribute("aria-label", tr("field_customer"));

    const amt = document.createElement("input");
    amt.type = "number"; amt.min = "0"; amt.className = "multi-amt";
    amt.value = e.amount != null ? e.amount : "";
    amt.setAttribute("aria-label", tr("aria_amount"));

    const typeSel = document.createElement("select");
    typeSel.className = "multi-type";
    typeSel.setAttribute("aria-label", tr("aria_entry_type"));
    const optC = document.createElement("option");
    optC.value = "credit"; optC.textContent = tr("type_credit");
    const optP = document.createElement("option");
    optP.value = "payment"; optP.textContent = tr("type_payment");
    typeSel.appendChild(optC); typeSel.appendChild(optP);
    typeSel.value = e.intent === "add_payment" ? "payment" : "credit";

    row.appendChild(cb); row.appendChild(name);
    row.appendChild(typeSel); row.appendChild(amt);
    els.multiList.appendChild(row);
  });
}

// Collect the checked multi-entry rows as save payloads.
function collectMultiEntries() {
  const out = [];
  els.multiList.querySelectorAll(".multi-row").forEach((row) => {
    const cb = row.querySelector(".multi-check");
    if (!cb || !cb.checked) return;
    const name = row.querySelector(".multi-name").value.trim();
    const amt = parseInt(row.querySelector(".multi-amt").value, 10);
    const type = row.querySelector(".multi-type").value;
    if (isInvalidName(name)) return;
    if (isNaN(amt) || amt < 0) return;
    out.push({ customer: name, amount: amt, type: type });
  });
  return out;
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
  state.saving = true; els.confirmBtn.disabled = true;
  els.cfHint.classList.remove("show");
  setStatus(tr("status_saving"));
  try {
    // Multi-entry (AI): save every checked row.
    const multi = collectMultiEntries();
    if (multi.length > 1 || (multi.length === 1 && !els.multiEntries.classList.contains("hidden"))) {
      let lastId = null;
      let count = 0;
      for (const m of multi) {
        const entry = await api("/api/entries", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...m, raw_text: state.pending.raw }),
        });
        lastId = entry.id; count++;
      }
      if (count === 0) {
        setStatus(tr("multi_none"), "error");
        state.saving = false; validateConfirm(); return;
      }
      setStatus(tr("status_saved"), "ok");
      toast(tr("multi_saved", { n: count }));
      closeConfirm();
      state.pending = null; state.saving = false;
      if (lastId) showUndo(lastId);
      await refreshAll();
      if (lastId) highlightRow(lastId);
      return;
    }

    // Single entry: use the editable fields.
    const customer = els.cfCustomer.value.trim();
    const amount = parseInt(els.cfAmount.value, 10);
    if (isInvalidName(customer)) { setStatus(tr("err_name"), "error"); validateConfirm(); state.saving = false; els.confirmBtn.disabled = false; return; }
    if (isNaN(amount) || amount < 0) { setStatus(tr("err_amount"), "error"); state.saving = false; els.confirmBtn.disabled = false; return; }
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
    const dispName = dname(entry.customer);
    toast(tr("toast_saved", { customer: dispName, amount: fmt(entry.amount), type: typeLabel }));
    if (LANGKEY() === "en") {
      speak(`Saved. ${dispName}, ${fmt(entry.amount)} rupees ${typeLabel}.`);
    } else {
      // Replace the canonical name in the server reply with the localized one.
      const reply = (entry.spoken_reply || tr("status_saved"));
      speak(entry.customer && entry.customer !== dispName
        ? reply.split(entry.customer).join(dispName) : reply);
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
    const qDisp = dname(q.customer);
    const qReply = (q.customer && q.customer !== qDisp && q.spoken_reply)
      ? q.spoken_reply.split(q.customer).join(qDisp) : q.spoken_reply;
    toast(qReply);
    setStatus(qReply, "ok");
    if (LANGKEY() === "en" && q.customer) {
      speak(q.balance > 0
        ? `${qDisp} owes ${fmt(q.balance)} rupees.`
        : `${qDisp} is all clear.`);
    } else {
      speak(qReply);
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
  if (reduceMotion || from === to) { render(to); return;
  }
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
    renderTrend(s);
    renderOnboarding(s);
    renderCollect(s);
    renderInsight(s);
  } catch (_) {}
}

// Trend line on the primary KPI: net change vs the previous 7 days.
// week_credit - week_received is this week's net new credit; compare it to the
// outstanding to phrase "up/down vs last 7 days". We only have this-week data,
// so we show the direction of this week's net movement.
function renderTrend(s) {
  if (!els.statTrend) return;
  const net = (s.week_credit || 0) - (s.week_received || 0);
  const has = (s.week_credit || 0) > 0 || (s.week_received || 0) > 0;
  if (!has) { els.statTrend.classList.add("hidden"); return; }
  els.statTrend.classList.remove("hidden");
  if (net > 0) {
    els.statTrend.className = "stat-trend up";
    els.statTrend.textContent = tr("trend_up", { amount: fmt(net) });
  } else if (net < 0) {
    els.statTrend.className = "stat-trend down";
    els.statTrend.textContent = tr("trend_down", { amount: fmt(Math.abs(net)) });
  } else {
    els.statTrend.className = "stat-trend flat";
    els.statTrend.textContent = tr("trend_flat");
  }
}

// Onboarding strip: visible only while the ledger is empty.
function renderOnboarding(s) {
  if (!els.onboarding) return;
  const empty = (s.customer_count || 0) === 0 && (s.total_outstanding || 0) === 0
    && (s.week_credit || 0) === 0;
  els.onboarding.classList.toggle("hidden", !empty);
}

// "Collect from" — top 3 debtors with avatar, name, balance, last-paid.
function renderCollect(s) {
  if (!els.collectList) return;
  els.collectList.textContent = "";
  const list = s.top_debtors || [];
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "collect-empty";
    p.textContent = tr("collect_empty");
    els.collectList.appendChild(p);
    return;
  }
  for (const d of list) {
    const row = document.createElement("div");
    row.className = "collect-row";
    const av = document.createElement("div");
    av.className = "avatar";
    av.style.background = colorFor(d.customer);
    av.textContent = dInitial(dname(d.customer));
    const meta = document.createElement("div");
    meta.className = "collect-meta";
    const name = document.createElement("div");
    name.className = "collect-name";
    name.textContent = dname(d.customer);
    const sub = document.createElement("div");
    sub.className = "collect-sub";
    sub.textContent = d.last_paid_days == null ? tr("collect_never")
      : tr("collect_last_paid", { n: d.last_paid_days });
    meta.appendChild(name); meta.appendChild(sub);
    const amt = document.createElement("span");
    amt.className = "collect-amt";
    amt.textContent = "₹" + fmt(d.balance);
    row.appendChild(av); row.appendChild(meta); row.appendChild(amt);
    row.addEventListener("click", () => showCustomer(d.customer));
    els.collectList.appendChild(row);
  }
}

// One-line insight computed from real data; hidden when no data.
function renderInsight(s) {
  if (!els.insightChip) return;
  const has = (s.customer_count || 0) > 0;
  if (!has) { els.insightChip.classList.add("hidden"); return; }
  let msg = "";
  if (s.oldest_unpaid_customer && (s.oldest_unpaid_days || 0) > 0) {
    msg = tr("insight_oldest", { name: dname(s.oldest_unpaid_customer), n: s.oldest_unpaid_days });
  } else if ((s.week_received || 0) > 0) {
    msg = tr("insight_collected", { amount: fmt(s.week_received) });
  } else if ((s.week_credit || 0) > 0) {
    msg = tr("insight_week_credit", { amount: fmt(s.week_credit) });
  }
  if (!msg) { els.insightChip.classList.add("hidden"); return; }
  els.insightText.textContent = msg;
  els.insightChip.classList.remove("hidden");
}

// ---------- 10b. CREDIT PASSPORT ----------
function passportStatusKey(status) {
  return status === "Lender-ready" ? "status_lender"
    : status === "Almost ready" ? "status_almost" : "status_building";
}
function setRing(el, rate) {
  const circ = 2 * Math.PI * 52;
  el.style.strokeDasharray = circ.toFixed(1);
  el.style.strokeDashoffset = (circ * (1 - rate / 100)).toFixed(1);
}
async function refreshPassport() {
  try {
    const p = await api("/api/passport");
    const statusKey = passportStatusKey(p.status);
    // Full passport view
    els.ppRate.textContent = p.repayment_rate + "%";
    els.ppStatus.textContent = tr(statusKey);
    els.ppActive.textContent = fmt(p.active_customers);
    els.ppEntries.textContent = fmt(p.total_entries);
    els.ppDays.textContent = fmt(p.days_active);
    setRing(els.ppRing, p.repayment_rate);
    // Home summary: progress bar toward Lender-ready (entries/30, cap 100%)
    els.hRate.textContent = p.repayment_rate + "%";
    els.hStatus.textContent = tr(statusKey);
    const pct = Math.min(100, Math.round((p.total_entries / 30) * 100));
    if (els.hBar) els.hBar.style.width = pct + "%";
    if (els.hNext) {
      if (p.total_entries >= 30) {
        els.hNext.textContent = tr("passport_ready");
      } else {
        els.hNext.textContent = tr("passport_more", { n: 30 - p.total_entries });
      }
    }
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
    for (const r of rows.slice(0, 5)) {
      const row = document.createElement("div"); row.className = "recent-row";
      row.dataset.id = r.id;
      const ic = document.createElement("span"); ic.className = "led-ic " + r.type;
      ic.innerHTML = r.type === "credit"
        ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      const meta = document.createElement("div"); meta.className = "recent-meta";
      meta.textContent = dname(r.customer) + (r.item ? " · " + r.item : "");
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
    els.custSearch.value = "";
    for (const c of list) els.customersList.appendChild(customerRow(c));
  } catch (err) { els.customersList.textContent = tr("toast_save_fail", { err: err.message }); }
}
function customerRow(c) {
  const row = document.createElement("div"); row.className = "cust-row";
  const av = document.createElement("div"); av.className = "avatar";
  av.style.background = colorFor(c.customer);
  av.textContent = dInitial(dname(c.customer));
  const meta = document.createElement("div"); meta.className = "cust-meta";
  const name = document.createElement("div"); name.className = "cust-name"; name.textContent = dname(c.customer);
  const sub = document.createElement("div"); sub.className = "cust-sub"; sub.textContent = relDay(c.last_at);
  meta.appendChild(name); meta.appendChild(sub);
  const pill = document.createElement("span");
  if (c.balance > 0) { pill.className = "balance-pill owe"; pill.textContent = tr("balance_owe", { amount: fmt(c.balance) }); }
  else { pill.className = "balance-pill clear"; pill.textContent = tr("balance_clear"); }
  row.appendChild(av); row.appendChild(meta); row.appendChild(pill);
  row.addEventListener("click", () => showCustomer(c.customer));
  return row;
}
function emptyCustomers() {
  const d = document.createElement("div"); d.className = "empty";
  d.innerHTML = '<svg viewBox="0 0 64 64" width="72" height="72" fill="none"><circle cx="24" cy="24" r="10" stroke="var(--ink-soft)" stroke-width="3"/><path d="M8 54c0-9 7-16 16-16s16 7 16 16" stroke="var(--ink-soft)" stroke-width="3"/><circle cx="46" cy="22" r="7" stroke="var(--brand)" stroke-width="3"/></svg>';
  const p = document.createElement("p"); p.textContent = tr("empty_customers");
  d.appendChild(p); return d;
}
async function showCustomer(name) {
  const disp = dname(name);
  els.custModalTitle.textContent = disp;
  els.cmAvatar.textContent = dInitial(disp);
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
  title.textContent = dname(r.customer) + (r.item ? " · " + r.item : "");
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
    let any = false;
    for (const r of rows) {
      const k = _dayKey(new Date(r.created_at));
      if (k in idx) {
        any = true;
        if (r.type === "credit") days[idx[k]].credit += r.amount;
        else days[idx[k]].payment += r.amount;
      }
    }
    if (els.chartEmpty) els.chartEmpty.classList.toggle("hidden", any);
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

// ---------- 15. DRAWER + HASH ROUTER ----------
const ROUTES = ["home", "customers", "ledger", "passport", "insights", "settings"];
let lastFocused = null;

function currentRoute() {
  const m = (location.hash || "").match(/^#\/([a-z]+)/);
  return m && ROUTES.indexOf(m[1]) !== -1 ? m[1] : "home";
}
function applyRoute(route, push) {
  route = ROUTES.indexOf(route) !== -1 ? route : "home";
  state.route = route;
  els.views.forEach((v) => v.classList.toggle("hidden", v.dataset.view !== route));
  els.drawerLinks.forEach((a) => {
    const on = a.dataset.route === route;
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  // page title in the top bar
  const titleKey = "nav_" + route;
  els.pageTitle.textContent = tr(titleKey);
  els.pageTitle.setAttribute("data-i18n", titleKey);
  document.title = tr("brand") + " — " + tr(titleKey);
  if (push && location.hash !== "#/" + route) location.hash = "#/" + route;
  window.scrollTo(0, 0);
}
function navigate(route) {
  if (location.hash === "#/" + route) applyRoute(route, false);
  else location.hash = "#/" + route;
}
window.addEventListener("hashchange", () => applyRoute(currentRoute(), false));

function openDrawer() {
  lastFocused = document.activeElement;
  els.drawer.classList.add("open");
  els.drawer.setAttribute("aria-hidden", "false");
  els.drawerBackdrop.classList.remove("hidden");
  requestAnimationFrame(() => els.drawerBackdrop.classList.add("show"));
  els.menuBtn.setAttribute("aria-expanded", "true");
  document.body.classList.add("drawer-open");
  const first = els.drawer.querySelector(".drawer-link, .drawer-close, button, a");
  if (first) first.focus();
}
function closeDrawer() {
  const wasOpen = els.drawer.classList.contains("open");
  els.drawer.classList.remove("open");
  els.drawer.setAttribute("aria-hidden", "true");
  els.drawerBackdrop.classList.remove("show");
  setTimeout(() => { if (!els.drawer.classList.contains("open")) els.drawerBackdrop.classList.add("hidden"); }, 220);
  els.menuBtn.setAttribute("aria-expanded", "false");
  document.body.classList.remove("drawer-open");
  if (wasOpen && lastFocused && lastFocused.focus) lastFocused.focus();
}
function toggleDrawer() {
  if (els.drawer.classList.contains("open")) closeDrawer(); else openDrawer();
}
// focus trap: keep Tab inside the drawer while it is open
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && els.drawer.classList.contains("open")) { closeDrawer(); return; }
  if (e.key !== "Tab" || !els.drawer.classList.contains("open")) return;
  const f = els.drawer.querySelectorAll('a[href], button:not([disabled]), select, [tabindex]:not([tabindex="-1"])');
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

// ---------- 16. SETTINGS (voice picker, mute) ----------
function renderVoiceOptions() {
  if (!els.voiceSelect || !window.VOICE || !VOICE.supported) return;
  const voices = VOICE.getVoices();
  const lang = LANGKEY();
  const match = voices.filter((v) => (v.lang || "").toLowerCase().startsWith(lang));
  const list = match.length ? match : voices;
  els.voiceSelect.textContent = "";
  const auto = document.createElement("option");
  auto.value = ""; auto.textContent = tr("voice_auto");
  els.voiceSelect.appendChild(auto);
  for (const v of list) {
    const o = document.createElement("option");
    o.value = v.voiceURI; o.textContent = v.name + " (" + v.lang + ")";
    els.voiceSelect.appendChild(o);
  }
  els.voiceSelect.value = (window.VOICE && VOICE.getChosen) ? VOICE.getChosen(lang) : "";
}
function applyMute() {
  els.muteToggle.setAttribute("aria-checked", state.muted);
}
if (els.setLang) els.setLang.addEventListener("change", () => { state.lang = els.setLang.value; applyLang(); });
if (els.voiceSelect) els.voiceSelect.addEventListener("change", () => {
  if (window.VOICE && VOICE.setVoice) VOICE.setVoice(LANGKEY(), els.voiceSelect.value);
});
if (els.voiceTestBtn) els.voiceTestBtn.addEventListener("click", () => {
  const sample = tr("voice_test_sample");
  const prevMute = state.muted; state.muted = false;
  speak(sample);
  state.muted = prevMute;
});
if (els.muteToggle) els.muteToggle.addEventListener("click", () => {
  state.muted = !state.muted;
  if (window.VOICE && VOICE.setMuted) VOICE.setMuted(state.muted);
  applyMute();
});
if (els.settingsLoadDemo) els.settingsLoadDemo.addEventListener("click", loadDemo);
if (els.settingsReset) els.settingsReset.addEventListener("click", resetData);

// Reflect whether the optional AI assist is configured (no secrets exposed).
async function refreshAiStatus() {
  if (!els.aiAssistNote) return;
  try {
    const r = await api("/api/ai-status");
    els.aiAssistNote.textContent = r.configured ? tr("ai_on") : tr("ai_off");
    els.aiAssistNote.classList.toggle("on", !!r.configured);
  } catch (_) { /* leave the default "off" note */ }
}

// ---------- 13. EVENTS ----------
els.micBtn.addEventListener("click", toggleMic);
els.clearTranscript.addEventListener("click", clearTranscript);
els.menuBtn.addEventListener("click", toggleDrawer);
els.drawerClose.addEventListener("click", closeDrawer);
els.drawerBackdrop.addEventListener("click", closeDrawer);
els.drawerLinks.forEach((a) => a.addEventListener("click", () => closeDrawer()));
if (els.obDemoBtn) els.obDemoBtn.addEventListener("click", loadDemo);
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
  if (e.key === "Escape") { closeConfirm(); closeModal(els.custModal); }
});
function filterCustomers() {
  const q = els.custSearch.value.trim().toLowerCase();
  [...els.customersList.children].forEach((row) => {
    const name = row.querySelector(".cust-name");
    if (name) row.style.display = name.textContent.toLowerCase().includes(q) ? "" : "none";
  });
}
if (window.VOICE && VOICE.onVoicesChanged) {
  VOICE.onVoicesChanged(() => { renderVoiceOptions(); });
}

// ---------- 14. INIT ----------
function init() {
  initTheme();
  if (window.I18N && I18N.checkCompleteness) I18N.checkCompleteness();
  state.muted = (window.VOICE && VOICE.isMuted) ? VOICE.isMuted() : false;
  applyLang();
  applyMute();
  setupRecognition();
  applyRoute(currentRoute(), false);
  if (!RecognitionCtor) setStatus(tr("mic_unsupported"), "error");
  refreshAiStatus();
  // page-load stagger
  document.querySelectorAll(".hero, .onboarding, .stat, .panel, .insight").forEach((el) => el.classList.add("reveal"));
}
init();