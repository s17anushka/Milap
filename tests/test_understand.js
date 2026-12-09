// Run: node tests/test_understand.js. A fake Evon proves free-form speech fills the fields.
const { Dialog } = require("../static/dialog.js");
const said = []; const calls = [];
const evon = { // what Evon would return for each utterance
  "I want to paint walls in Bhopal for a week": { role: "worker", skill: "painter", place: "bhopal", days: 7, lang: "en-IN" },
  "hamka nal theek karne wala kaam chahi": { role: "worker", skill: "plumber", place: "patna", days: 1, lang: "hi-IN" },
  "ஆமாம்": { answer: "yes" },
};
const d = new Dialog({
  say: (m, l) => said.push([m.en, l]), phone: "9000000001",
  api: async (method, url, body) => { calls.push([method, url, body]); return url.startsWith("/api/jobs") ? [] : {}; },
  understand: async (t) => evon[t] || {},
  render: async (meaning, sample, lang) => ({ text: "[" + lang + "] " + meaning }), // Evon rewrites in the caller's language
});
(async () => {
  d.start();
  await d.input("I want to paint walls in Bhopal for a week", 1);
  const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } };
  ok(d.mode === "worker" && d.d.skill === "painter" && d.d.place === "bhopal" && d.d.days === 7, "fields not mapped: " + JSON.stringify(d.d));
  ok(d.step === "confirm", "should jump straight to confirm, was " + d.step);
  ok(/^\[en-IN\].*Is that right/.test(said.at(-1)[0]), "should answer in the caller's language: " + said.at(-1)[0]);
  await d.input("ஆமாம்", 1);
  ok(calls.some((c) => c[1].startsWith("/api/jobs?skill=painter&place=bhopal")), "yes in Tamil should search");
  d.reset(); d.start(); await d.input("hamka nal theek karne wala kaam chahi", 1);
  ok(d.d.skill === "plumber", "a trade outside the old list should be accepted: " + JSON.stringify(d.d));
  ok(/^\[hi-IN\]/.test(said.at(-1)[0]) && /plumber/.test(said.at(-1)[0]), "confirmation should name the trade: " + said.at(-1)[0]);
  console.log("understand: ok");
})();
