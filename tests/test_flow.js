// End-to-end conversations against a running server with an EMPTY database: every job here is posted by a test "caller".
// Run: MILAP_DB=/tmp/t.db PORT=5055 python app.py &  then  BASE=http://127.0.0.1:5055 node tests/test_flow.js
const assert = require("assert");
const { Dialog } = require("../static/dialog.js");
const BASE = process.env.BASE || "http://127.0.0.1:5055";

async function api(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}
function make(phone) {
  const said = [];
  const d = new Dialog({ say: (m, lang) => said.push({ rom: m.rom, en: m.en, lang }), api, phone });
  const last = () => said[said.length - 1].rom;
  return { d, said, last };
}
const postJob = (o) => api("POST", "/api/jobs", { phone: "9000000001", name: "Rajesh Contractor", start_hour: 8, days: 1, headcount: 1, address: "Plot 14", ...o });
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };

(async () => {
  await api("POST", "/api/reset");
  ok((await api("GET", "/api/board")).length === 0, "starts with no seeded jobs");
  await postJob({ skill: "painter", place: "noida62", wage: 700, start_hour: 8, days: 1, headcount: 3 });
  await postJob({ skill: "painter", place: "noida62", wage: 650, start_hour: 10, days: 3, headcount: 2 });
  await postJob({ skill: "mali", place: "agra", wage: 500, headcount: 1, phone: "9000000002" });

  // 1. Worker happy path, one question per turn, then SMS + check-in with pay
  {
    const { d, last, said } = make("9199990001");
    d.start(); ok(/Namaste/.test(last()));
    await d.input("kaam chahiye"); ok(/kya hai/.test(last()), "asks skill");
    await d.input("painter"); ok(/kahan/.test(last()), "asks place");
    await d.input("sector 62"); ok(/Kitne din/.test(last()), "asks days");
    await d.input("aaj ke liye"); ok(/painter, Sector 62 Noida mein, aaj ke liye. Sahi hai/.test(last()), last());
    await d.input("haan"); ok(/2 kaam mile/.test(last()) && /saat sau/.test(last()) && /subah 8 baje/.test(last()), last());
    ok(/chhe sau pachaas/.test(last()), "second job spoken");
    await d.input("ek"); ok(/Pakka karein/.test(last()), "second confirmation of wage before locking");
    await d.input("haan"); ok(/Badhai ho/.test(last()), last());
    const sms = await api("GET", "/api/sms?phone=9199990001");
    ok(sms.length === 1 && /Kaam pakka/.test(sms[0].body), "worker's own inbox has the address SMS");
    const code1 = (sms[0].body.match(/\/p\/([A-Z0-9]{6})/) || [])[1];
    ok(code1, "SMS carries a parchi link");
    ok(/Rs 700 \/ din/.test(await (await fetch(BASE + "/p/" + code1)).text()), "parchi page shows the agreed wage");
    global.__code1 = code1;
    ok((await api("GET", "/api/sms?phone=9000000001")).some((s) => /aa raha hai/.test(s.body)), "employer notified on their number");
    said.forEach((s) => ok(!/\b700\b|\b650\b/.test(s.rom), "numbers spoken in words: " + s.rom));
    d.checkin(); ok(/Kaam mila/.test(last()));
    await d.input("haan"); ok(/Paisa poora mila/.test(last()), "asks about payment: " + last());
    await d.input("haan"); ok(/Bahut accha/.test(last()));
    ok(/Poora mila/.test(await (await fetch(BASE + "/p/" + global.__code1)).text()), "parchi updated to 'paid in full'");
    const js = await api("GET", "/api/jobs?skill=painter&place=noida62&days=1");
    ok(js[0].rating > 4.0 && js[0].pay_pct === 100, "rating and pay score built from a real check-in");
  }

  // 2. Code-switching: English reply when the user speaks English
  {
    const { d, said } = make("9199990002");
    d.start();
    await d.input("I need painter work in sector 62 today");
    ok(said[said.length - 1].lang === "en" && /Is that right/.test(said[said.length - 1].en), "english reply for english speaker");
    ok(d.step === "confirm", "skipped straight to confirmation: " + d.step);
    await d.input("yes"); ok(d.step === "pick");
  }

  // 3. Noise: low confidence on location -> never guess; 2 failures -> keypad choice list
  {
    const { d, last } = make("9199990003");
    d.start();
    await d.input("kaam chahiye");
    await d.input("loader"); ok(d.step === "place");
    await d.input("azadpur", 0.2); ok(/Dhoop mein awaaz saaf nahi aayi/.test(last()), "noise message");
    ok(d.d.place == null, "did not guess place at low confidence");
    await d.input("azadpur", 0.2); ok(/ke liye 1/.test(last()), "switched to choice list: " + last());
    await d.input("1"); ok(d.d.place === "noida62", "keypad 1 picks first listed place");
    ok(d.step === "days");
  }

  // 4. Skill fallback pages through choices
  {
    const { d, last } = make("9199990004");
    d.start(); await d.input("kaam chahiye");
    await d.input("hmm"); await d.input("uhh");
    ok(/painter ke liye 1/.test(last()) && /aur ke liye 5/.test(last()), last());
    await d.input("5"); ok(/mali ke liye 1/.test(last()), "page 2: " + last());
    await d.input("2"); ok(d.d.skill === "mason");
  }

  // 5. Keypad yes/no works when audio fails
  {
    const { d, last } = make("9199990005");
    d.start(); await d.input("kaam chahiye"); await d.input("mali"); await d.input("agra"); await d.input("hafte bhar");
    ok(d.step === "confirm"); await d.input("garbled"); await d.input("garbled2"); ok(/1/.test(last()) && /2/.test(last()), "keypad yes/no offered");
    await d.input("1"); ok(["confirm_pick", "pick", "done"].includes(d.step));
  }

  // 6. ANY place: a worker names a locality nobody listed, waits; an employer posts there (spelt differently); worker is matched
  {
    const w = make("9199990006");
    w.d.start(); await w.d.input("kaam chahiye"); await w.d.input("ghar ka kaam"); await w.d.input("gomti nagar mein hoon");
    ok(w.d.d.place === "gomti nagar", "free-text place accepted: " + w.d.d.place);
    await w.d.input("aaj"); ok(/Gomti Nagar mein/.test(w.last()), "reads the place back to confirm: " + w.last());
    await w.d.input("haan"); ok(/nahi mila/.test(w.last()), w.last());
    const e = make("9000000077");
    e.d.start(); await e.d.input("kaam lagana hai"); await e.d.input("ghar ka kaam"); await e.d.input("gomti nagr");
    ok(e.d.step === "wage"); await e.d.input("chaar sau"); ok(/Sahi hai/.test(e.last()) && e.d.step === "confirm_wage");
    await e.d.input("haan"); ok(e.d.step === "count");
    await e.d.input("ek"); ok(e.d.step === "confirm_post" && /char sau rupaye din/.test(e.last()), e.last());
    await e.d.input("haan"); ok(/1 ghar ka kaam mil gaye. Sab ko bhejoon/.test(e.last()), e.last());
    await e.d.input("haan"); ok(/1 logon ko bhej diya/.test(e.last()), e.last());
    const sms = await api("GET", "/api/sms?phone=9199990006");
    ok(sms.some((s) => /Pata:/.test(s.body)), "waiting worker got the SMS on their own number");
  }

  // 7. Employer wage re-entry
  {
    const { d } = make("9000000088");
    d.start(); await d.input("kaam lagana hai"); await d.input("painter"); await d.input("agra");
    await d.input("paanch"); ok(d.d.wage == null && d.step === "wage", "5 rupees rejected");
    await d.input("800 per day urgent"); ok(d.d.wage === 800 && d.step === "confirm_wage");
    await d.input("nahi"); ok(d.step === "wage" && d.d.wage == null);
  }

  // 8. Repeat + report problem
  {
    const { d, last, said } = make("9199990008");
    d.start(); await d.input("kaam chahiye"); const q = last();
    await d.input("phir se"); ok(last() === q && said.length >= 3, "repeat replays last prompt");
    d.report(); await d.input("malik ne paisa nahi diya"); ok(/call karegi/.test(last()));
  }

  // 9. Headcount can't be double-booked
  {
    const jobs = await api("GET", "/api/jobs?skill=mali&place=agra&days=1");
    const r1 = await api("POST", "/api/accept", { job_id: jobs[0].id, phone: "9199990010" });
    const r2 = await api("POST", "/api/accept", { job_id: jobs[0].id, phone: "9199990011" });
    ok(!r1.error && r2.error === "job filled", "headcount 1 job fills once");
  }

  // 10. Market-rate nudge from the live board (two painter jobs exist: 700 and 650)
  {
    const a = make("9000000090");
    a.d.start(); await a.d.input("kaam lagana hai"); await a.d.input("painter"); await a.d.input("sector 62");
    await a.d.input("paanch sau"); await a.d.input("haan");
    ok(a.d.step === "nudge" && /saat sau/.test(a.last()), "nudge offered: " + a.last());
    await a.d.input("haan"); ok(a.d.d.wage === 700 && a.d.step === "count", "raised to market rate");
    const b = make("9000000091");
    b.d.start(); await b.d.input("kaam lagana hai"); await b.d.input("painter"); await b.d.input("sector 62");
    await b.d.input("paanch sau"); await b.d.input("haan"); await b.d.input("nahi");
    ok(b.d.d.wage === 500 && b.d.step === "count", "employer keeps own wage");
    const c = make("9000000092");
    c.d.start(); await c.d.input("kaam lagana hai"); await c.d.input("painter"); await c.d.input("sector 62");
    await c.d.input("saat sau"); await c.d.input("haan"); ok(c.d.step === "count", "fair wage is not nudged");
  }

  // 11. Unpaid wages: worker says "paisa nahi mila" -> employer pay score drops and a human callback opens
  {
    const j = await postJob({ skill: "loader", place: "azadpur", wage: 700, phone: "9000000003", name: "Anwar Traders" });
    await api("POST", "/api/accept", { job_id: j.job.id, phone: "9199990012" });
    const { d, last } = make("9199990012");
    d.checkin(); await d.input("haan"); await d.input("nahi");
    ok(/team aapko aaj hi call karegi/.test(last()), last());
    const board = await api("GET", "/api/board");
    ok(board.find((x) => x.employer_name === "Anwar Traders").pay_pct === 0, "employer pay score fell to 0%");
    ok((await api("GET", "/api/stats")).unpaid_flagged === 1, "unpaid wage opened a callback");
    const code2 = ((await api("GET", "/api/sms?phone=9199990012"))[0].body.match(/\/p\/([A-Z0-9]{6})/) || [])[1];
    ok(/NAHI MILA/.test(await (await fetch(BASE + "/p/" + code2)).text()), "parchi is the worker's proof of unpaid wages");
  }

  // 12. Reputation that speaks: employer with a bad pay record is warned; workers hear it before committing
  {
    const e = make("9000000003");
    e.d.start(); await e.d.input("kaam lagana hai");
    ok(/score sirf 0 pratishat/.test(e.last()) && /Kaunsa kaam karwana hai/.test(e.last()), "employer warned about own pay record: " + e.last());
    await postJob({ skill: "loader", place: "azadpur", wage: 650, phone: "9000000003", name: "Anwar Traders" });
    const w = make("9199990020");
    w.d.start(); await w.d.input("kaam chahiye"); await w.d.input("loader"); await w.d.input("azadpur"); await w.d.input("aaj ke liye"); await w.d.input("haan");
    ok(/Savdhan: is malik ne kuch logon ko poora paisa nahi diya/.test(w.last()), "worker hears the warning before committing: " + w.last());
    const good = make("9199990021");
    good.d.start(); await good.d.input("kaam chahiye"); await good.d.input("painter"); await good.d.input("sector 62"); await good.d.input("aaj ke liye"); await good.d.input("haan");
    ok(/paisa dene ka record achha hai/.test(good.last()), "good payers are praised: " + good.last());
  }

  console.log(`Flow: ${passed} checks passed`);
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
