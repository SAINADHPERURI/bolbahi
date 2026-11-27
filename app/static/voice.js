/* =========================================================================
   Bolbahi voice output — "Siri-like" clarity, browser only, no dependencies.
   speak(text, langKey) speaks text in the chosen language using the best
   available voice. Handles number-to-words, sentence queueing, Chrome quirks,
   mute + per-language voice picker (persisted).
   ========================================================================= */
window.VOICE = (function () {
  "use strict";

  const LANGMAP = { en: "en-IN", hi: "hi-IN", te: "te-IN" };
  const PREF = ["siri", "premium", "enhanced", "natural", "neural", "online",
    "google", "microsoft", "lekha", "veena", "rishi", "heera", "kalpana",
    "swara", "madhur", "shruti", "mohan"];

  let voices = [];
  let muted = localStorage.getItem("bolbahi_muted") === "1";
  let chosen = {};
  try { chosen = JSON.parse(localStorage.getItem("bolbahi_voice") || "{}"); } catch (_) {}

  const supported = "speechSynthesis" in window;

  function load() {
    if (supported) voices = window.speechSynthesis.getVoices() || [];
  }
  if (supported) {
    load();
    window.speechSynthesis.onvoiceschanged = load;
  }

  function langOf(langKey) { return LANGMAP[langKey] || langKey || "en-IN"; }

  // Score a voice for a target language; higher is better. -1 = wrong language.
  function score(v, langKey) {
    const target = langOf(langKey);
    if (!v.lang) return -1;
    if (v.lang.toLowerCase() !== target.toLowerCase()) return -1;
    let s = 10;
    const name = (v.name || "").toLowerCase();
    for (let i = 0; i < PREF.length; i++) {
      if (name.includes(PREF[i])) { s += 20 - i; break; }
    }
    if (v.localService === false) s += 3;      // prefer higher-quality online
    return s;
  }

  function voicesFor(langKey) {
    const target = langOf(langKey).toLowerCase();
    return voices.filter((v) => (v.lang || "").toLowerCase() === target);
  }

  function pick(langKey) {
    if (chosen[langKey]) {
      const c = voices.find((v) => v.voiceURI === chosen[langKey]);
      if (c) return c;
    }
    const same = voicesFor(langKey);
    if (!same.length) return null;
    return same.map((v) => ({ v, s: score(v, langKey) }))
      .sort((a, b) => b.s - a.s)[0].v;
  }

  function hasVoice(langKey) { return voicesFor(langKey).length > 0; }

  // ---- number to words (0..99999) for natural speech ----
  const EN = {
    ones: ["zero", "one", "two", "three", "four", "five", "six", "seven",
      "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
      "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"],
    tens: ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy",
      "eighty", "ninety"],
    hundred: "hundred", scale: [1000, "thousand"], last: "rupees",
  };
  const HI = {
    ones: ["शून्य", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ",
      "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह",
      "अठारह", "उन्नीस"],
    tens: ["", "", "बीस", "तीस", "चालीस", "पचास", "साठ", "सत्तर", "अस्सी", "नब्बे"],
    hundred: "सौ", scale: [1000, "हज़ार"], last: "रुपये",
  };
  const TE = {
    ones: ["సున్నా", "ఒకటి", "రెండు", "మూడు", "నాలుగు", "ఐదు", "ఆరు", "ఏడు",
      "ఎనిమిది", "తొమ్మిది", "పది", "పదకొండు", "పన్నెండు", "పదమూడు",
      "పద్నాలుగు", "పదిహేను", "పది ఆరు", "పది ఏడు", "పది ఎనిమిది", "పది తొమ్మిది"],
    tens: ["", "", "ఇరవై", "ముప్పై", "నలభై", "యాభై", "అరవది", "డెబ్బై",
      "ఎనభై", "తొంభై"],
    hundred: "వంద", scale: [1000, "వెయ్యి"], last: "రూపాయలు",
  };

  function twoDigits(n, L) {
    if (n < 20) return L.ones[n];
    const t = Math.floor(n / 10), o = n % 10;
    return L.tens[t] + (o ? " " + L.ones[o] : "");
  }
  function numberToWords(n, langKey) {
    const L = langKey === "hi" ? HI : langKey === "te" ? TE : EN;
    n = Math.round(n);
    if (n === 0) return L.ones[0] + " " + L.last;
    let out = [];
    const th = Math.floor(n / 1000);
    let rem = n % 1000;
    if (th) out.push(twoDigits(th, L) + " " + L.scale[1]);
    if (rem) {
      if (rem >= 100) { out.push(L.ones[Math.floor(rem / 100)] + " " + L.hundred); rem %= 100; }
      if (rem) out.push(twoDigits(rem, L));
    }
    return out.join(" ") + " " + L.last;
  }

  // Replace digit groups in a reply with natural words for the language.
  function spellNumbers(text, langKey) {
    return text.replace(/\d+/g, (m) => numberToWords(parseInt(m, 10), langKey));
  }

  // ---- speaking with queue + Chrome quirks ----
  let resumeTimer = null;
  let queue = [];
  let speaking = false;

  function clearResume() { if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = null; } }

  function speakNext() {
    if (!queue.length) {
      speaking = false; clearResume(); return;
    }
    const item = queue.shift();
    const u = new SpeechSynthesisUtterance(item.text);
    u.lang = item.lang; u.rate = 0.95; u.pitch = 1.0; u.volume = 1.0;
    if (item.voice) u.voice = item.voice;
    u.onend = () => { if (queue.length) setTimeout(speakNext, 180); else { speaking = false; clearResume(); } };
    u.onerror = () => { if (queue.length) speakNext(); else { speaking = false; clearResume(); } };
    window.speechSynthesis.speak(u);
  }

  function speak(text, langKey) {
    if (!supported || muted || !text) return false;
    const lang = langOf(langKey);
    const spoken = spellNumbers(text, langKey);
    const voice = pick(langKey);
    // Chrome: cancel first, then (re)start the keep-alive resume timer.
    window.speechSynthesis.cancel();
    clearResume();
    resumeTimer = setInterval(() => {
      if (window.speechSynthesis.speaking) { window.speechSynthesis.pause(); window.speechSynthesis.resume(); }
    }, 10000);
    // split into sentences, queue with a short pause between
    const parts = spoken.split(/(?<=[.!?।])\s+/).filter(Boolean);
    queue = parts.map((p) => ({ text: p, lang, voice }));
    speaking = true;
    speakNext();
    return true;
  }

  function cancel() {
    if (!supported) return;
    queue = []; speaking = false; clearResume();
    window.speechSynthesis.cancel();
  }

  // Unlock audio on the first user gesture (Chrome autoplay policy).
  function unlock() {
    if (!supported) return;
    try {
      const u = new SpeechSynthesisUtterance("");
      u.volume = 0; window.speechSynthesis.speak(u);
    } catch (_) {}
  }
  document.addEventListener("pointerdown", unlock, { once: true });

  function setMuted(b) { muted = !!b; localStorage.setItem("bolbahi_muted", muted ? "1" : "0"); if (muted) cancel(); }
  function isMuted() { return muted; }
  function setVoice(langKey, uri) { chosen[langKey] = uri; localStorage.setItem("bolbahi_voice", JSON.stringify(chosen)); }
  function getVoices() { return voices.slice(); }
  function getChosen(langKey) { return chosen[langKey] || ""; }
  function onVoicesChanged(cb) {
    if (supported) window.speechSynthesis.addEventListener("voiceschanged", cb);
  }

  return {
    speak, cancel, unlock, voicesFor, pick, setVoice, getVoices, getChosen,
    onVoicesChanged,
    setMuted, isMuted, hasVoice, numberToWords, spellNumbers, supported,
  };
})();