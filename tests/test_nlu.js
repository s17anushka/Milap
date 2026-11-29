// Run: node tests/test_nlu.js
const assert = require("assert");
const N = require("../static/nlu.js");
let n = 0;
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

// role (Hindi, Hinglish, Devanagari)
eq(N.parseRole("kaam chahiye"), "worker");
eq(N.parseRole("मुझे काम चाहिए"), "worker");
eq(N.parseRole("deewar pe kaam lagana hai"), "employer");
eq(N.parseRole("mujhe 3 mazdoor chahiye"), "employer");
eq(N.parseRole("I need work"), "worker");
eq(N.parseRole("blah"), null);

// skills incl. dialect/regional words
eq(N.parseSkill("main painter hoon"), "painter");
eq(N.parseSkill("bijli ka kaam"), "electrician");
eq(N.parseSkill("palledar"), "loader");
eq(N.parseSkill("राजमिस्त्री"), "mason");
eq(N.parseSkill("mali"), "mali");
eq(N.parseSkill("xyz"), null);

// places
eq(N.parsePlace("sector 62"), "noida62");
eq(N.parsePlace("Sector 62 Noida mein"), "noida62");
eq(N.parsePlace("आज़ादपुर मंडी"), "azadpur");
eq(N.parsePlace("azadpur"), "azadpur");
eq(N.parsePlace("azadpoor"), "azadpur"); // accent variant, fuzzy
eq(N.parsePlace("kuch bhi"), null);
eq(N.parsePlace("lakshmi nagar"), "laxmi");

// numbers / wages: Hindi words, digits, Devanagari, mixed
eq(N.parseWage("saat sau"), 700);
eq(N.parseWage("₹800 per day, urgent chahiye"), 800);
eq(N.parseWage("साढ़े"), null);
eq(N.parseWage("छह सौ पचास"), 650);
eq(N.parseWage("७००"), 700);
eq(N.parseWage("ek hazaar"), 1000);
eq(N.parseWage("seven hundred"), 700);
eq(N.parseWage("paanch"), null, "5 rupees is implausible: ask again, do not guess");
eq(N.parseWage("50000"), null);
eq(N.parseCount("teen"), 3);
eq(N.parseCount("3 painter"), 3);
eq(N.parseCount("bahut"), null);

// duration
eq(N.parseDuration("aaj ke liye"), 1);
eq(N.parseDuration("hafte bhar"), 7);
eq(N.parseDuration("teen din"), 3);
eq(N.parseDuration("3 days"), 3);
eq(N.parseDuration("आज"), 1);

// yes / no
eq(N.isYes("haan"), true); eq(N.isYes("हाँ जी"), true); eq(N.isYes("avunu"), true);
eq(N.isNo("nahi"), true); eq(N.isNo("नहीं"), true); eq(N.isYes("nahi"), false);
eq(N.isRepeat("phir se"), true); eq(N.isRepeat("फिर से बोलो"), true);

// language per utterance
eq(N.detectLang("I need a painter job today"), "en");
eq(N.detectLang("kaam chahiye"), "hi");
eq(N.detectLang("मुझे काम चाहिए"), "hi");
eq(N.detectLang("800 per day urgent chahiye"), "hi");

// spoken numbers
eq(N.speakNum(700, "rom"), "saat sau");
eq(N.speakNum(650, "rom"), "chhe sau pachaas");
eq(N.speakNum(1000, "rom"), "ek hazaar");
eq(N.speakNum(700, "hi"), "सात सौ");
eq(N.speakHour(8, "rom"), "subah 8 baje");
eq(N.speakHour(17, "rom"), "shaam 5 baje");

// any place the caller names (no fixed list), but never a trade, a bare number or filler
eq(N.extractPlace("gomti nagar mein hoon"), "gomti nagar");
eq(N.extractPlace("मैं गोमती नगर में हूँ"), "गोमती नगर");
eq(N.extractPlace("sector 45 noida"), "sector 45 noida");
eq(N.extractPlace("painter"), null);
eq(N.extractPlace("teen sau"), null);
eq(N.extractPlace("hmm"), null);

console.log(`NLU: ${n} assertions passed`);
