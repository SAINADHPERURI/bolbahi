/* =========================================================================
   Bolbahi name localization — canonical Latin -> localized display name.
   No dependencies. Mirrors app/translit.py (_KNOWN).

   displayName(canonical, lang): return the localized spelling for a known
   name (hi -> Devanagari, te -> Telugu), else the Latin canonical. Never
   returns a name in a script that doesn't match the UI language.

   avatarInitial(displayed): first letter (code point) of the DISPLAYED name,
   so the avatar is in the UI script.
   ========================================================================= */
window.NAMES = (function () {
  "use strict";

  var MAP = {
    Ramu: { hi: "रामू", te: "రాము" },
    Sita: { hi: "सीता", te: "సీత" },
    Ravi: { hi: "रवि", te: "రవి" },
    Kumar: { hi: "कुमार", te: "కుమార్" },
    Mohan: { hi: "मोहन", te: "మోహన్" },
    Lata: { hi: "लता", te: "లత" },
    Ajay: { hi: "अजय", te: "అజయ్" },
    Gita: { hi: "गीता", te: "గీత" },
    Suresh: { hi: "सुरेश", te: "సురेश్" },
    Ramesh: { hi: "रमेश", te: "రమేష్" },
    Mahesh: { hi: "महेश", te: "మహేష్" },
    Naresh: { hi: "नरेश", te: "నరేష్" },
    Raju: { hi: "राजू", te: "రాజు" },
    Rani: { hi: "रानी", te: "రాణి" },
    Sunita: { hi: "सुनीता", te: "సునీత" },
    Anita: { hi: "अनिता", te: "అనిత" },
    Vinod: { hi: "विनोद", te: "వినోద్" },
    Deepak: { hi: "दीपक", te: "దీపక్" },
    Vikas: { hi: "विकास", te: "వికాస్" },
    Amit: { hi: "अमित", te: "అమిత్" },
    Sumit: { hi: "सुमित", te: "సుమిత్" },
    Pooja: { hi: "पूजा", te: "పూజ" },
    Neha: { hi: "नेहा", te: "నెहा" },
    Priya: { hi: "प्रिया", te: "ప్రియ" },
    Sanjay: { hi: "संजय", te: "సంజయ్" },
    Vijay: { hi: "विजय", te: "విజయ్" },
    Ajit: { hi: "अजीत", te: "అజిత్" },
    Usha: { hi: "उषा", te: "ఉష" },
    Meena: { hi: "मीना", te: "మీనా" },
    Kavita: { hi: "कविता", te: "కవిత" }
  };

  function displayName(canonical, lang) {
    if (!canonical) return "";
    var entry = MAP[canonical];
    if (entry && lang && entry[lang]) return entry[lang];
    return canonical;
  }

  function avatarInitial(displayed) {
    if (!displayed) return "?";
    var first = Array.from(displayed)[0] || "?";
    return first.toUpperCase();
  }

  function hasMapping(canonical) { return !!MAP[canonical]; }

  return { displayName: displayName, avatarInitial: avatarInitial,
           hasMapping: hasMapping, MAP: MAP };
})();