/* Milap NLU: rule-based Hindi / Hinglish / regional-word understanding.
   Works in the browser (window.MilapNLU) and Node (module.exports) for tests.
   Design rule: never guess on money or location. Return null instead. */
(function (root) {
  const DIGITS = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };

  function norm(t) {
    return (t || "")
      .toLowerCase()
      .replace(/[०-९]/g, (d) => DIGITS[d])
      .replace(/₹|rs\.?|rupee[a-z]*|रुपये|रुपए|रु\./g, " ")
      .replace(/[।,.!?;:'"]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  function tokens(t) { return norm(t).split(" ").filter(Boolean); }
  function hasWord(t, list) {
    const n = norm(t), tk = n.split(" ");
    return list.some((w) => (w.includes(" ") ? n.includes(w) : tk.includes(w)));
  }

  const YES = ["haan", "han", "haa", "ha", "haanji", "hanji", "ji", "जी", "हाँ", "हां", "हा", "हाँजी", "हांजी", "सही", "sahi", "yes", "yeah", "yep", "ok", "okay", "theek", "thik", "ठीक", "bilkul", "बिल्कुल", "avunu", "అవును", "hyan", "হ্যাঁ", "ho", "हो"];
  const NO = ["nahi", "nahin", "nhi", "नहीं", "नही", "na", "ना", "no", "nope", "galat", "गलत", "kadu", "కాదు", "లేదు", "না", "नाही"];
  const REPEAT = ["phir se", "phirse", "फिर से", "फिरसे", "dobara", "दोबारा", "repeat", "again", "once more", "फिर", "phir"];
  const isNo = (t) => hasWord(t, NO);
  const isYes = (t) => !isNo(t) && hasWord(t, YES);
  const isRepeat = (t) => hasWord(t, REPEAT);

  /* ---------- role ---------- */
  const EMPLOYER_W = ["lagana", "लगाना", "lagwana", "लगवाना", "post", "hire", "mazdoor chahiye", "मजदूर चाहिए", "मज़दूर चाहिए", "aadmi", "आदमी", "banda", "बंदा", "karigar chahiye", "कारीगर चाहिए", "dena", "देना", "workers", "worker chahiye", "labour chahiye", "need workers", "need a worker", "need worker", "deewar", "दीवार"];
  const WORKER_W = ["kaam chahiye", "काम चाहिए", "kaam dhoondh", "kaam dhundh", "काम ढूंढ", "काम ढूँढ", "dhoondna", "ढूँढना", "ढूंढना", "dhundna", "job", "looking for work", "need work", "need a job", "work", "kaam", "काम"];
  function parseRole(t) {
    const n = norm(t);
    if (EMPLOYER_W.some((w) => n.includes(w))) return "employer";
    if (WORKER_W.some((w) => n.includes(w))) return "worker";
    // "mujhe painter chahiye" = someone who wants to hire a painter
    if (/chahiye|चाहिए/.test(n) && parseSkill(t)) return "employer";
    return null;
  }

  /* ---------- skills ---------- */
  const SKILLS = {
    painter: { hi: "पेंटर", en: "painter", alias: ["painter", "paint", "paintar", "penter", "पेंटर", "पेन्टर", "पेंट", "रंग", "rang", "putai", "puttai", "पुताई", "पुट्टी", "painting", "पेंटिंग", "rangai", "रंगाई", "colour", "color", "रंग-रोगन", "rogan", "रोगन", "పెయింటర్", "রং"] },
    electrician: { hi: "इलेक्ट्रीशियन", en: "electrician", alias: ["electrician", "electric", "bijli", "बिजली", "इलेक्ट्रीशियन", "इलेक्ट्रिशियन", "lineman", "বিদ্যুৎ"] },
    loader: { hi: "लोडर", en: "loader", alias: ["loader", "loading", "load", "लोडर", "लोडिंग", "palledar", "पल्लेदार", "hamal", "हमाल", "bojha", "बोझा"] },
    driver: { hi: "ड्राइवर", en: "driver", alias: ["driver", "ड्राइवर", "ड्राईवर", "chalak", "चालक", "gaadi", "gadi", "गाड़ी", "ड्राइविंग"] },
    mali: { hi: "माली", en: "gardener", alias: ["mali", "माली", "gardener", "bagwan", "बागवान", "garden", "बगीचा"] },
    mason: { hi: "राजमिस्त्री", en: "mason", alias: ["mason", "raj mistri", "rajmistri", "mistri", "मिस्त्री", "राजमिस्त्री", "राज मिस्त्री", "मिस्री", "karigar", "कारीगर"] },
    helper: { hi: "मज़दूर", en: "labourer", alias: ["helper", "mazdoor", "majdoor", "मजदूर", "मज़दूर", "labour", "labor", "beldar", "बेलदार"] },
    domestic: { hi: "घरेलू काम", en: "home help", alias: ["domestic", "maid", "bai", "बाई", "safai", "सफाई", "jhadu", "झाड़ू", "cook", "cleaner", "ghar ka kaam", "घर का काम"] },
  };
  function parseSkill(t) {
    const n = norm(t), tk = n.split(" ");
    for (const id of Object.keys(SKILLS)) {
      if (SKILLS[id].alias.some((a) => (a.includes(" ") ? n.includes(a) : tk.includes(a)))) return id;
    }
    return null;
  }

  /* ---------- places ---------- */
  const PLACES = {
    noida62: { hi: "सेक्टर बासठ, नोएडा", en: "Sector 62, Noida", alias: ["sector 62", "sector62", "sector sixty two", "सेक्टर 62", "सेक्टर बासठ", "सेक्टर बासट", "noida", "नोएडा", "sector baasath"] },
    azadpur: { hi: "आज़ादपुर मंडी", en: "Azadpur Mandi", alias: ["azadpur", "azadpur mandi", "आज़ादपुर", "आजादपुर", "आज़ादपुर मंडी", "आजादपुर मंडी"] },
    laxmi: { hi: "लक्ष्मी नगर", en: "Laxmi Nagar", alias: ["laxmi nagar", "lakshmi nagar", "लक्ष्मी नगर"] },
    agra: { hi: "संजय प्लेस, आगरा", en: "Sanjay Place, Agra", alias: ["agra", "आगरा", "sanjay place", "संजय प्लेस"] },
    bhopal: { hi: "हमीदिया रोड, भोपाल", en: "Hamidia Road, Bhopal", alias: ["bhopal", "भोपाल", "hamidia", "हमीदिया"] },
    ameerpet: { hi: "अमीरपेट", en: "Ameerpet", alias: ["ameerpet", "amirpet", "अमीरपेट", "hyderabad", "हैदराबाद", "అమీర్‌పేట్"] },
    howrah: { hi: "हावड़ा", en: "Howrah", alias: ["howrah", "haora", "हावड़ा", "हावड़ा", "kolkata", "कोलकाता", "হাওড়া"] },
    patna: { hi: "राजेंद्र नगर, पटना", en: "Rajendra Nagar, Patna", alias: ["patna", "पटना", "rajendra nagar", "राजेंद्र नगर"] },
    lanka: { hi: "लंका, वाराणसी", en: "Lanka, Varanasi", alias: ["lanka", "लंका", "varanasi", "banaras", "benares", "वाराणसी", "बनारस"] },
  };
  function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }
  function parsePlace(t) {
    const n = norm(t);
    let best = null, bestLen = 0;
    for (const id of Object.keys(PLACES)) {
      for (const a of PLACES[id].alias) {
        if (n.includes(a) && a.length > bestLen) { best = id; bestLen = a.length; }
      }
    }
    if (best) return best;
    // fuzzy: only for single clear tokens/phrases, strict threshold (never guess)
    const cands = [n, ...n.split(" ")].filter((x) => x.length >= 5);
    let fid = null, fr = 1;
    for (const id of Object.keys(PLACES)) {
      for (const a of PLACES[id].alias) {
        if (a.length < 5) continue;
        for (const c of cands) {
          const r = lev(a, c) / Math.max(a.length, c.length);
          if (r <= 0.25 && r < fr) { fr = r; fid = id; }
        }
      }
    }
    return fid;
  }

  // Any place the caller names, not just a fixed list. Strips filler, keeps the place words.
  const PLACE_STOP = new Set(["mein", "me", "main", "mai", "hoon", "hu", "hun", "hai", "ka", "ki", "ke", "se", "ko", "par", "pe", "paas", "kaam", "chahiye", "aaj", "kal", "abhi", "today", "i", "am", "in", "at", "near", "area", "the", "from", "my", "is", "ilaake", "ilaka", "sheher", "city", "रहता", "मैं", "मै", "मुझे", "mujhe", "में", "हूँ", "हूं", "है", "से", "पर", "का", "के", "की", "को", "पास", "इलाके", "इलाका", "शहर", "hmm", "umm", "um", "uh", "uhh", "arre", "are", "accha", "achha", "haan", "nahi", "yes", "no", "ok", "okay", "ji", "जी", "हाँ", "नहीं"]);
  function extractPlace(t) {
    const toks = norm(t).split(" ").filter((w) => w && !PLACE_STOP.has(w));
    if (!toks.length || toks.length > 3) return null;
    if (toks.every((w) => /^\d+$/.test(w) || NUM[w] !== undefined || SAU.includes(w) || HAZAAR.includes(w))) return null; // a bare number is not a place
    if (toks.every((w) => parseSkill(w))) return null; // "painter" is a trade, not a place
    const name = toks.join(" ");
    return name.length >= 3 && name.length <= 30 ? name : null;
  }

  /* ---------- numbers ---------- */
  const NUM = {
    ek: 1, एक: 1, do: 2, दो: 2, teen: 3, तीन: 3, char: 4, chaar: 4, चार: 4, paanch: 5, panch: 5, पांच: 5, पाँच: 5,
    chhe: 6, chhah: 6, chah: 6, che: 6, छह: 6, छे: 6, छः: 6, saat: 7, सात: 7, aath: 8, आठ: 8, nau: 9, नौ: 9, das: 10, दस: 10,
    gyarah: 11, ग्यारह: 11, barah: 12, बारह: 12, pandrah: 15, पंद्रह: 15, bees: 20, बीस: 20, tees: 30, तीस: 30,
    chalis: 40, चालीस: 40, pachaas: 50, pachas: 50, पचास: 50, saath: 60, साठ: 60, sattar: 70, सत्तर: 70,
    assi: 80, अस्सी: 80, nabbe: 90, नब्बे: 90, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  };
  const SAU = ["sau", "सौ", "hundred"];
  const HAZAAR = ["hazaar", "hazar", "hajar", "हज़ार", "हजार", "thousand"];
  function parseNumber(t) {
    const n = norm(t);
    const d = n.match(/\d+/);
    if (d) {
      let v = parseInt(d[0], 10);
      if (/hazaar|hazar|हज़ार|हजार|thousand|\bk\b/.test(n) && v < 100) v *= 1000;
      return v;
    }
    let total = 0, cur = 0, seen = false;
    for (const tk of n.split(" ")) {
      if (NUM[tk] !== undefined) { cur += NUM[tk]; seen = true; }
      else if (SAU.includes(tk)) { total += (cur || 1) * 100; cur = 0; seen = true; }
      else if (HAZAAR.includes(tk)) { total += (cur || 1) * 1000; cur = 0; seen = true; }
    }
    return seen ? total + cur : null;
  }
  function parseWage(t) {
    const v = parseNumber(t);
    return v !== null && v >= 200 && v <= 3000 ? v : null; // implausible = ask again
  }
  function parseCount(t) {
    const v = parseNumber(t);
    return v !== null && v >= 1 && v <= 20 ? v : null;
  }
  function parseDuration(t) {
    const n = norm(t);
    if (/\b(hafte|hafta|week|saptah)\b|हफ्ते|हफ़्ते|हफ्ता|सप्ताह/.test(n)) return 7;
    if (/\b(mahine|mahina|month)\b|महीने|महीना/.test(n)) return 30;
    if (/\b(aaj|today|abhi)\b|आज|अभी/.test(n)) return 1;
    const m = n.match(/(\S+)\s+(din|days?|दिन)/);
    if (m) {
      const v = parseNumber(m[1]);
      if (v && v <= 60) return v;
    }
    if (/\b(kal|tomorrow)\b|कल/.test(n)) return 1;
    return null;
  }

  /* ---------- language per utterance ---------- */
  const EN_W = ["need", "want", "work", "job", "looking", "today", "week", "please", "days", "day", "hire", "post", "workers", "worker", "labour", "for", "in", "at", "i", "am", "is", "the", "yes", "no", "gardener"];
  const HI_W = ["chahiye", "chahie", "kaam", "hai", "haan", "nahi", "mujhe", "aaj", "ka", "ke", "ki", "ko", "mein", "me", "boliye", "kya", "kar", "hu", "hoon", "sheher", "hafte", "din", "lagana", "dena", "ek", "do", "teen", "sau"];
  function detectLang(raw) {
    if (/[\u0900-\u097F]/.test(raw || "")) return "hi";
    const tk = tokens(raw);
    let en = 0, hi = 0;
    for (const w of tk) {
      if (HI_W.includes(w)) hi++;
      else if (EN_W.includes(w)) en++;
    }
    return en > hi ? "en" : "hi";
  }

  /* ---------- speaking numbers ---------- */
  const ONES_HI = ["", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ", "दस", "ग्यारह", "बारह"];
  const ONES_ROM = ["", "ek", "do", "teen", "char", "paanch", "chhe", "saat", "aath", "nau", "das", "gyarah", "barah"];
  function speakNum(n, lang) {
    if (lang === "en") return String(n);
    if (n % 50 !== 0 || n > 9950 || n < 50) return String(n);
    const rom = lang === "rom", ones = rom ? ONES_ROM : ONES_HI;
    const th = Math.floor(n / 1000), h = Math.floor((n % 1000) / 100), r = n % 100;
    const parts = [];
    if (th) parts.push(ones[th] + (rom ? " hazaar" : " हज़ार"));
    if (h) parts.push(ones[h] + (rom ? " sau" : " सौ"));
    if (r === 50) parts.push(rom ? "pachaas" : "पचास");
    return parts.join(" ");
  }
  function speakHour(h, lang) {
    const k = h < 12 ? 0 : h < 16 ? 1 : 2;
    const hh = h <= 12 ? h : h - 12;
    if (lang === "en") return `${hh} ${["in the morning", "in the afternoon", "in the evening"][k]}`;
    if (lang === "rom") return `${["subah", "dopahar", "shaam"][k]} ${hh} baje`;
    return `${["सुबह", "दोपहर", "शाम"][k]} ${ONES_HI[hh]} बजे`;
  }

  const api = { norm, isYes, isNo, isRepeat, parseRole, parseSkill, parsePlace, extractPlace, parseNumber, parseWage, parseCount, parseDuration, detectLang, speakNum, speakHour, SKILLS, PLACES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MilapNLU = api;
})(typeof window !== "undefined" ? window : globalThis);
