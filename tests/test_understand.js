// Run: node tests/test_understand.js. A fake Evon proves free-form speech fills the fields.
const { Dialog } = require("../static/dialog.js");
const said = []; const calls = [];
const evon = { // what Evon would return for each utterance
  "I want to paint walls in Bhopal for a week": { role: "worker", skill: "painter", place: "bhopal", days: 7, lang: "en" },
  "ஆமாம்": { answer: "yes" },
};
const d = new Dialog({
  say: (m, l) => said.push([m.en, l]), phone: "9000000001",
  api: async (method, url, body) => { calls.push([method, url, body]); return url.startsWith("/api/jobs") ? [] : {}; },
  understand: async (t) => evon[t] || {},
});
(async () => {
  d.start();
  await d.input("I want to paint walls in Bhopal for a week", 1);
  const ok = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } };
  ok(d.mode === "worker" && d.d.skill === "painter" && d.d.place === "bhopal" && d.d.days === 7, "fields not mapped: " + JSON.stringify(d.d));
  ok(d.step === "confirm", "should jump straight to confirm, was " + d.step);
  ok(said.at(-1)[1] === "en" && /Is that right/.test(said.at(-1)[0]), "should answer in English");
  await d.input("ஆமாம்", 1);
  ok(calls.some((c) => c[1].startsWith("/api/jobs?skill=painter&place=bhopal")), "yes in Tamil should search");
  console.log("understand: ok");
})();
