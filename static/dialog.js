/* Milap dialogue engine: one question per turn, confirm critical info twice,
   never guess money/location on a noisy hearing, after 2 failures on a field
   switch that field to a keypad choice list. UI-agnostic (browser + Node tests). */
(function (root) {
  const N = typeof module !== "undefined" && module.exports ? require("./nlu.js") : root.MilapNLU;

  const SK_ORDER = ["painter", "electrician", "loader", "driver", "mali", "mason", "helper", "domestic"];
  const PL_ORDER = ["noida62", "azadpur", "laxmi", "agra", "bhopal", "ameerpet", "howrah", "patna", "lanka"];
  const SK_ROM = { painter: "painter", electrician: "electrician", loader: "loader", driver: "driver", mali: "mali", mason: "raj mistri", helper: "mazdoor", domestic: "ghar ka kaam" };
  const PL_ROM = { noida62: "Sector 62 Noida", azadpur: "Azadpur Mandi", laxmi: "Laxmi Nagar", agra: "Agra", bhopal: "Bhopal", ameerpet: "Ameerpet", howrah: "Howrah", patna: "Patna", lanka: "Lanka Varanasi" };

  // message = {rom, hi, en}. rom is shown on screen, hi is spoken (hi-IN TTS), en for English speakers.
  const mk = (rom, hi, en) => ({ rom, hi, en: en || rom });
  const L = (fn) => mk(fn("rom"), fn("hi"), fn("en"));
  // The employer's payment record is read aloud BEFORE the worker commits. Silent on new employers (no record yet).
  const payNote = (j) => j.pay_pct == null ? null : j.pay_pct >= 80
    ? mk("Is malik ka paisa dene ka record achha hai.", "इस मालिक का पैसा देने का रिकॉर्ड अच्छा है।", "This employer has a good record of paying on time.")
    : j.pay_pct < 60
      ? mk("Savdhan: is malik ne kuch logon ko poora paisa nahi diya.", "सावधान: इस मालिक ने कुछ लोगों को पूरा पैसा नहीं दिया।", "Careful: this employer has not paid some workers in full.")
      : null;
  const cat = (a, b) => mk(a.rom + " " + b.rom, a.hi + " " + b.hi, a.en + " " + b.en);

  const lab = {
    skill: (id) => N.SKILLS[id] ? { rom: SK_ROM[id], hi: N.SKILLS[id].hi, en: N.SKILLS[id].en } : (() => { const t = String(id); return { rom: t, hi: t, en: t }; })(),
    place: (id) => N.PLACES[id] ? { rom: PL_ROM[id], hi: N.PLACES[id].hi, en: N.PLACES[id].en } : (() => { const t = String(id).replace(/\b\w/g, (c) => c.toUpperCase()); return { rom: t, hi: t, en: t }; })(),
    days: (d) => d === 1 ? { rom: "aaj ke liye", hi: "आज के लिए", en: "for today" }
      : d === 7 ? { rom: "hafte bhar", hi: "हफ्ते भर", en: "for a week" }
      : d === 30 ? { rom: "mahine bhar", hi: "महीने भर", en: "for a month" }
      : { rom: `${d} din`, hi: `${d} दिन`, en: `${d} days` },
    wage: (w) => ({ rom: N.speakNum(w, "rom") + " rupaye din", hi: N.speakNum(w, "hi") + " रुपये दिन", en: w + " rupees a day" }),
    count: (c) => ({ rom: String(c), hi: String(c), en: String(c) }),
  };

  const M = {
    greet: mk("Namaste! Kaam dhoondhna hai ya kaam lagana hai? Dobara suniye ke liye 'phir se' boliye.",
      "नमस्ते! काम ढूँढना है या काम लगाना है? दोबारा सुनने के लिए 'फिर से' बोलिए।",
      "Hello! Are you looking for work, or posting work? Say 'again' to hear this once more."),
    noise: mk("Dhoop mein awaaz saaf nahi aayi, phir se boliye.", "धूप में आवाज़ साफ़ नहीं आई, फिर से बोलिए।", "I could not hear that clearly, please say it again."),
    ynKeys: mk("Haan ke liye 1, nahi ke liye 2 dabaiye.", "हाँ के लिए 1, नहीं के लिए 2 दबाइए।", "Press 1 for yes, 2 for no."),
    ynRetry: mk("'Haan' ya 'Nahi' boliye.", "'हाँ' या 'नहीं' बोलिए।", "Please say 'yes' or 'no'."),
    pickKeys: mk("Pehle ke liye 1, doosre ke liye 2 dabaiye.", "पहले के लिए 1, दूसरे के लिए 2 दबाइए।", "Press 1 for the first, 2 for the second."),
    ask: {
      worker: {
        skill: mk("Aapka kaam kya hai? Jaise: painter, electrician, loader, driver, mali.", "आपका काम क्या है? जैसे: पेंटर, इलेक्ट्रीशियन, लोडर, ड्राइवर, माली।", "What work do you do? For example painter, electrician, loader, driver, gardener."),
        place: mk("Aap kahan hain? Sheher ya ilaake ka naam boliye.", "आप कहाँ हैं? शहर या इलाके का नाम बोलिए।", "Where are you? Say your city or area."),
        days: mk("Kitne din chahiye? Aaj ke liye, ya hafte bhar?", "कितने दिन चाहिए? आज के लिए, या हफ्ते भर?", "How many days of work? Today, or the whole week?"),
      },
      employer: {
        skill: mk("Kaunsa kaam karwana hai? Jaise: painter, electrician, loader, mason.", "कौन सा काम करवाना है? जैसे: पेंटर, इलेक्ट्रीशियन, लोडर, राजमिस्त्री।", "What work is needed? For example painter, electrician, loader, mason."),
        place: mk("Kaam kahan hai? Sheher ya ilaake ka naam boliye.", "काम कहाँ है? शहर या इलाके का नाम बोलिए।", "Where is the work? Say the city or area."),
        wage: mk("Din ka kitna paisa denge?", "दिन का कितना पैसा देंगे?", "How much will you pay per day?"),
        count: mk("Kitne log chahiye?", "कितने लोग चाहिए?", "How many workers do you need?"),
      },
    },
  };

  const FIELDS = {
    skill: { parse: N.parseSkill, list: SK_ORDER, label: lab.skill, critical: false },
    place: { parse: (t) => N.parsePlace(t) || N.extractPlace(t), list: PL_ORDER, label: lab.place, critical: true },
    days: { parse: N.parseDuration, list: [1, 7, 3, 30], label: lab.days, critical: false },
    wage: { parse: N.parseWage, list: [500, 600, 700, 800, 900, 1000], label: lab.wage, critical: true },
    count: { parse: N.parseCount, list: [1, 2, 3, 4, 5], label: lab.count, critical: false },
  };

  function yn(text) {
    const t = (text || "").trim();
    if (t === "1") return true;
    if (t === "2") return false;
    if (N.isNo(t)) return false;
    if (N.isYes(t)) return true;
    return null;
  }
  function pickIndex(text) {
    const n = N.norm(text);
    if (/\b(pehla|pehle|pahla|pahle|first)\b|पहला|पहले/.test(n)) return 1;
    if (/\b(doosra|doosre|dusra|dusre|second)\b|दूसरा|दूसरे/.test(n)) return 2;
    return N.parseNumber(text);
  }

  class Dialog {
    /* deps: say(msg, lang), api(method, url, body) -> json, phone, onChange() */
    constructor(deps) {
      this.say = deps.say;
      this.api = deps.api;
      this.phone = deps.phone || "91" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
      this.onChange = deps.onChange || (() => {});
      this.render = deps.render || null; // optional: (meaning, sample, lang) -> text in the caller's own language
      this.understand = deps.understand || null; // optional: (text, step, mode) -> fields from Evon
      this.reset();
    }
    reset() {
      this.step = "role"; this.mode = null; this.d = {}; this.fails = {};
      this.nudged = false; this.prefix = null; this.rate = null; this.lang = "hi"; this.last = null; this.ev = {}; this.sample = null; this.bcp = null; this.chain = Promise.resolve(); this.choice = null; this.jobs = []; this.picked = null; this.posted = null;
    }
    speak(msg) {
      if (this.prefix) { const p = this.prefix; this.prefix = null; msg = { rom: p.rom + " " + msg.rom, hi: p.hi + " " + msg.hi, en: p.en + " " + msg.en }; }
      // one at a time and in order, because rewriting in the caller's language takes a moment
      return (this.chain = this.chain.then(() => this.deliver(msg)).catch(() => {}));
    }
    async deliver(msg) {
      if (this.render && this.sample) {
        try {
          const r = await this.render(msg.en, this.sample, this.bcp);
          if (r && r.text) msg = { rom: r.text, hi: r.text, en: r.text, text: r.text, language: this.bcp };
        } catch (_) { /* the written Hindi/English message is used */ }
      }
      this.last = msg; this.say(msg, msg.text ? "x" : this.lang);
    }
    start() { this.reset(); this.speak(M.greet); }
    startAs(role) { // role comes from the button, so nothing to parse
      this.reset(); this.mode = role;
      if (role !== "employer") return this.askNext();
      return this.warnLowPay().then(() => this.askNext());
    }
    async warnLowPay() {
      const e = await this.api("GET", `/api/employer?phone=${this.phone}`);
      if (e && e.pay_pct != null && e.pay_pct < 60) {
        this.prefix = L((k) => k === "en"
          ? `Please note: your pay record is only ${e.pay_pct} percent, so fewer workers will come. Pay pending wages first.`
          : `Dhyan dijiye: aapka paisa dene ka score sirf ${N.speakNum(e.pay_pct, k)} pratishat hai. Isliye kam worker aayenge. Pehle purana paisa chukayiye.`.replace("pratishat", k === "hi" ? "प्रतिशत" : "pratishat"));
      }
    }

    async input(raw, confidence) {
      const text = (raw || "").trim();
      if (!text) return this.speak(M.noise);
      const conf = confidence == null || confidence === 0 ? 1 : confidence;
      this.lang = N.detectLang(text); // per utterance, not per call
      this.sample = text;
      if (N.isRepeat(text) && this.last) return this.speak(this.last);
      if (this.choice && (await this.tryChoice(text))) return;
      await this.understandText(text);
      if (this.ev.lang) { this.bcp = this.ev.lang; this.lang = this.ev.lang.startsWith("en") ? "en" : "hi"; }
      if (this.ev.repeat && this.last) return this.speak(this.last);
      const h = this["on_" + this.step];
      if (!h) return this.speak(M.greet);
      return h.call(this, text, conf);
    }

    /* ----- Evon: understand any language; the rules below are the fallback ----- */
    async understandText(text) {
      this.ev = {};
      if (!this.understand || /^[1-5]$/.test(text.trim())) return;
      try {
        const r = await this.understand(text, this.step, this.mode);
        if (r && typeof r === "object") this.ev = r;
      } catch (_) { /* no Evon: rules still work */ }
    }
    evField(field) {
      const v = this.ev[field];
      if (v == null || v === "") return null;
      if (field === "skill") { const s = String(v).trim().toLowerCase(); return /^[a-z][a-z \-]{1,29}$/.test(s) ? s : null; }
      if (field === "place") { const s = String(v).trim().toLowerCase(); return s.length >= 2 ? (N.parsePlace(s) || N.extractPlace(s) || s) : null; }
      const n = Math.round(Number(v));
      if (!isFinite(n)) return null;
      const lim = { wage: [200, 3000], count: [1, 20], days: [1, 30] }[field];
      return lim && n >= lim[0] && n <= lim[1] ? n : null;
    }
    prefill(except) { // "Bhopal mein painter chahiye" answers three questions at once
      const req = this.mode === "worker" ? ["skill", "place", "days"] : ["skill", "place", "count"];
      for (const f of req) {
        if (f === except || this.d[f] != null) continue;
        const v = this.evField(f);
        if (v != null) this.d[f] = v;
      }
    }

    /* ----- failure ladder ----- */
    fail(key, noisy, retryMsg) {
      this.fails[key] = (this.fails[key] || 0) + 1;
      if (key in FIELDS && this.fails[key] >= 2) {
        this.choice = { field: key, page: 0 };
        return this.offerChoices();
      }
      if (key === "yn" && this.fails[key] >= 2) return this.speak(M.ynKeys);
      if (key === "pick" && this.fails[key] >= 2) return this.speak(M.pickKeys);
      const again = retryMsg || (key in FIELDS ? M.ask[this.mode][key] : M.greet);
      return this.speak(noisy ? cat(M.noise, again) : again);
    }
    offerChoices() {
      const f = FIELDS[this.choice.field], per = 4, p = this.choice.page;
      const items = f.list.slice(p * per, p * per + per);
      const more = f.list.length > (p + 1) * per;
      const en = items.map((it, i) => `${f.label(it).en}: press ${i + 1}`).join(", ") + (more ? ", more: press 5" : "") + ".";
      const rom = items.map((it, i) => `${f.label(it).rom} ke liye ${i + 1}`).join(", ") + (more ? ", aur ke liye 5" : "") + " dabaiye.";
      const hi = items.map((it, i) => `${f.label(it).hi} के लिए ${i + 1}`).join(", ") + (more ? ", और के लिए 5" : "") + " दबाइए।";
      const msg = mk(rom, hi, en);
      this.speak(msg);
    }
    async tryChoice(text) {
      const toks = N.norm(text).split(" ");
      if (toks.length > 2) return false;
      const n = N.parseNumber(text);
      if (n == null || n < 1 || n > 5) return false;
      const f = FIELDS[this.choice.field], per = 4, p = this.choice.page;
      const more = f.list.length > (p + 1) * per;
      if (n === 5 && more) { this.choice.page++; this.offerChoices(); return true; }
      const item = f.list[p * per + n - 1];
      if (item === undefined) return false;
      const field = this.choice.field;
      this.choice = null; this.fails[field] = 0;
      await this.setField(field, item);
      return true;
    }

    /* ----- shared field flow ----- */
    askNext() {
      const req = this.mode === "worker" ? ["skill", "place", "days"] : ["skill", "place", "wage", "count"];
      for (const f of req) {
        if (this.d[f] == null) { this.step = f; return this.speak(M.ask[this.mode][f]); }
      }
      if (this.mode === "worker") {
        this.step = "confirm";
        return this.speak(L((k) => {
          const e = k === "en";
          return e ? `${lab.skill(this.d.skill).en}, in ${lab.place(this.d.place).en}, ${lab.days(this.d.days).en}. Is that right? Say yes or no.`
            : `${lab.skill(this.d.skill)[k]}, ${lab.place(this.d.place)[k]} ${k === "hi" ? "में" : "mein"}, ${lab.days(this.d.days)[k]}. ${k === "hi" ? "सही है? 'हाँ' या 'नहीं' बोलिए।" : "Sahi hai? 'Haan' ya 'Nahi' boliye."}`;
        }));
      }
      this.step = "confirm_post";
      return this.speak(L((k) => {
        const e = k === "en";
        return e ? `${this.d.count} ${lab.skill(this.d.skill).en}, ${lab.place(this.d.place).en}, ${lab.wage(this.d.wage).en}. Is that right?`
          : `${this.d.count} ${lab.skill(this.d.skill)[k]}, ${lab.place(this.d.place)[k]}, ${lab.wage(this.d.wage)[k]}. ${k === "hi" ? "सही है?" : "Sahi hai?"}`;
      }));
    }
    async setField(field, val) {
      this.d[field] = val;
      if (field === "wage") {
        this.step = "confirm_wage"; // wage is confirmed right away, and again in the final summary
        return this.speak(L((k) => k === "en" ? `${lab.wage(val).en}. Is that right?` : `${lab.wage(val)[k]}. ${k === "hi" ? "सही है? 'हाँ' या 'नहीं' बोलिए।" : "Sahi hai? 'Haan' ya 'Nahi' boliye."}`));
      }
      return this.askNext();
    }
    async onField(field, text, conf) {
      const f = FIELDS[field];
      if (f.critical && conf < 0.5) return this.fail(field, true); // never guess on money / location
      const val = this.evField(field) ?? f.parse(text);
      if (val == null) return this.fail(field, false);
      this.prefill(field);
      this.fails[field] = 0;
      return this.setField(field, val);
    }
    on_skill(t, c) { return this.onField("skill", t, c); }
    on_place(t, c) { return this.onField("place", t, c); }
    on_days(t, c) { return this.onField("days", t, c); }
    on_wage(t, c) { return this.onField("wage", t, c); }
    on_count(t, c) { return this.onField("count", t, c); }

    async yesNo(text, conf, onYes, onNo) {
      if (conf < 0.4) return this.fail("yn", true, M.ynRetry);
      const v = this.ev.answer === "yes" ? true : this.ev.answer === "no" ? false : yn(text);
      if (v === null) return this.fail("yn", false, M.ynRetry);
      this.fails.yn = 0;
      return v ? onYes() : onNo();
    }

    /* ----- role ----- */
    async on_role(text, conf) {
      let r = this.ev.role || N.parseRole(text);
      const s = this.evField("skill") || N.parseSkill(text);
      if (!r && s) r = "worker";
      if (!r) return this.fail("role", conf < 0.5);
      this.mode = r; this.fails.role = 0;
      const p = this.evField("place") || N.parsePlace(text), dd = this.evField("days") || N.parseDuration(text);
      if (r === "employer" && this.evField("count")) this.d.count = this.evField("count");
      if (s) this.d.skill = s;
      if (p && conf >= 0.5) this.d.place = p;
      if (r === "worker" && dd) this.d.days = dd;
      if (r === "employer") await this.warnLowPay();
      return this.askNext();
    }

    /* ----- worker ----- */
    on_confirm(text, conf) {
      return this.yesNo(text, conf, () => this.search(), () => {
        this.d = {}; this.fails = {};
        this.speak(cat(mk("Theek hai.", "ठीक है।", "Okay."), M.ask.worker.skill));
        this.step = "skill";
      });
    }
    async search() {
      const { skill, place, days } = this.d;
      const jobs = await this.api("GET", `/api/jobs?skill=${skill}&place=${place}&days=${days}`);
      this.jobs = jobs;
      if (!jobs.length) {
        await this.api("POST", "/api/available", { phone: this.phone, skill, place });
        this.onChange();
        this.step = "done";
        return this.speak(mk("Abhi koi kaam nahi mila. Kaam aate hi SMS bhejenge.", "अभी कोई काम नहीं मिला। काम आते ही SMS भेजेंगे।", "No work found right now. We will SMS you as soon as there is some."));
      }
      if (jobs.length === 1) { this.picked = jobs[0]; return this.confirmPick(); }
      this.step = "pick";
      const ord = [["Pehla", "पहला", "First"], ["Doosra", "दूसरा", "Second"]];
      return this.speak(L((k) => {
        const parts = jobs.map((j, i) => { const n = payNote(j); return `${ord[i][k === "hi" ? 1 : k === "en" ? 2 : 0]}: ${lab.wage(j.wage)[k]}, ${N.speakHour(j.start_hour, k)}.${n ? " " + n[k] : ""}`; }).join(" ");
        const head = k === "en" ? `${jobs.length} jobs found in ${lab.place(place).en}.` : k === "hi" ? `${lab.place(place).hi} में ${jobs.length} काम मिले।` : `${lab.place(place).rom} mein ${jobs.length} kaam mile.`;
        const tail = k === "en" ? "Say 'one' or 'two'." : k === "hi" ? "पहले के लिए 'एक', दूसरे के लिए 'दो' बोलिए।" : "Pehle ke liye 'ek', doosre ke liye 'do' boliye.";
        return `${head} ${parts} ${tail}`;
      }));
    }
    on_pick(text, conf) {
      const n = this.ev.pick || pickIndex(text);
      if (!n || n > this.jobs.length) return this.fail("pick", conf < 0.5, mk("1 ya 2 boliye.", "1 या 2 बोलिए।", "Say 1 or 2."));
      this.fails.pick = 0;
      this.picked = this.jobs[n - 1];
      return this.confirmPick();
    }
    confirmPick() {
      const j = this.picked;
      this.step = "confirm_pick";
      const n = payNote(j);
      return this.speak(L((k) => k === "en"
        ? `${lab.wage(j.wage).en}, ${N.speakHour(j.start_hour, "en")}, with ${j.employer_name}.${n ? " " + n.en : ""} Shall I lock it?`
        : `${lab.wage(j.wage)[k]}, ${N.speakHour(j.start_hour, k)}, ${j.employer_name}.${n ? " " + n[k] : ""} ${k === "hi" ? "पक्का करें? 'हाँ' या 'नहीं' बोलिए।" : "Pakka karein? 'Haan' ya 'Nahi' boliye."}`));
    }
    on_confirm_pick(text, conf) {
      return this.yesNo(text, conf, async () => {
        const r = await this.api("POST", "/api/accept", { job_id: this.picked.id, phone: this.phone });
        this.onChange();
        if (r.error) {
          this.speak(mk("Yeh kaam bhar gaya. Dusra dekhte hain.", "यह काम भर गया। दूसरा देखते हैं।", "That job just filled up. Let us look again."));
          return this.search();
        }
        this.step = "done";
        this.speak(mk(
        "Badhai ho! Kaam pakka ho gaya hai.",
        "बधाई हो! काम पक्का हो गया है।",
        "Congratulations! Your job has been confirmed."
        ));
      }, () => {
        if (this.jobs.length > 1) { this.step = "pick"; return this.speak(M.pickKeys); }
        this.step = "done";
        return this.speak(mk("Theek hai. Kaam aate hi SMS bhejenge.", "ठीक है। काम आते ही SMS भेजेंगे।", "Okay. We will SMS you when more work comes."));
      });
    }

    /* ----- end-of-day trust loop ----- */
    checkin() {
      this.step = "checkin";
      this.speak(mk("Kaam mila? 'Haan' ya 'Nahi' boliye.", "काम मिला? 'हाँ' या 'नहीं' बोलिए।", "Did you get the work? Say yes or no."));
    }
    on_checkin(text, conf) {
      return this.yesNo(text, conf, async () => {
        this.step = "checkin_pay";
        this.speak(mk("Paisa poora mila? 'Haan' ya 'Nahi' boliye.", "पैसा पूरा मिला? 'हाँ' या 'नहीं' बोलिए।", "Did you get paid in full? Say yes or no."));
      }, async () => {
        await this.api("POST", "/api/checkin", { phone: this.phone, got_work: false });
        this.onChange(); this.step = "done";
        this.speak(mk("Maaf kijiye. Hum is malik ki rating kam kar rahe hain.", "माफ़ कीजिए। हम इस मालिक की रेटिंग कम कर रहे हैं।", "Sorry about that. We are lowering this employer's rating."));
      });
    }
    on_checkin_pay(text, conf) {
      return this.yesNo(text, conf, async () => {
        await this.api("POST", "/api/checkin", { phone: this.phone, got_work: true, paid: true });
        this.onChange(); this.step = "done";
        this.speak(mk("Bahut accha! Kal phir milte hain.", "बहुत अच्छा! कल फिर मिलते हैं।", "Great! See you tomorrow."));
      }, async () => {
        await this.api("POST", "/api/checkin", { phone: this.phone, got_work: true, paid: false });
        this.onChange(); this.step = "done";
        this.speak(mk(
       "Aapki payment problem record ho gayi hai.",
       "आपकी पेमेंट समस्या रिकॉर्ड हो गई है।",
       "Your payment issue has been recorded."
       ));
      });
    }

    /* ----- report a problem: a human calls back ----- */
    report() {
      this.step = "report";
      this.speak(mk("Apni problem boliye. Hamari team aapko wapas call karegi.", "अपनी समस्या बोलिए। हमारी टीम आपको वापस कॉल करेगी।", "Tell us your problem. Our team will call you back."));
    }
    async on_report(text) {
      await this.api("POST", "/api/report", { phone: this.phone, note: text });
      this.step = "done";
      this.speak(mk("Dhanyavaad. Hamari team jaldi call karegi.", "धन्यवाद। हमारी टीम जल्दी कॉल करेगी।", "Thank you. Our team will call you soon."));
    }

    /* ----- employer ----- */
    on_confirm_wage(text, conf) {
      return this.yesNo(text, conf, async () => {
        // Market-rate nudge (once): helps the employer fill faster, protects workers from underpay.
        const { skill, place, wage } = this.d;
        if (!this.nudged) {
          const r = await this.api("GET", `/api/rate?skill=${skill}&place=${place}`);
          if (r && r.median && wage < r.median * 0.85) {
            this.nudged = true; this.rate = r.median; this.step = "nudge";
            return this.speak(L((k) => k === "en"
              ? `Painters here usually get ${r.median} rupees a day. Raise your offer to ${r.median} so the job fills faster?`.replace("Painters", lab.skill(skill).en + "s")
              : `${lab.place(place)[k]} mein ${lab.skill(skill)[k]} ko aam taur par ${N.speakNum(r.median, k)} ${k === "hi" ? "रुपये" : "rupaye"} milte hain. ${k === "hi" ? "जल्दी काम भरने के लिए इतना कर दें?" : "Jaldi kaam bharne ke liye utna kar dein?"}`));
          }
        }
        return this.askNext();
      }, () => {
        this.d.wage = null; this.step = "wage"; this.speak(M.ask.employer.wage);
      });
    }
    on_nudge(text, conf) {
      return this.yesNo(text, conf, () => { this.d.wage = this.rate; return this.askNext(); }, () => this.askNext());
    }
    on_confirm_post(text, conf) {
      return this.yesNo(text, conf, async () => {
        const d = this.d;
        const res = await this.api("POST", "/api/jobs", { phone: this.phone, name: "Caller " + this.phone.slice(-4), skill: d.skill, place: d.place, wage: d.wage, headcount: d.count, start_hour: 8, days: 1 });
        this.posted = res; this.onChange();
        const n = res.workers.length;
        if (!n) {
          this.step = "done";
          return this.speak(L((k) => k === "en" ? "Job posted. No workers free yet, we will call you." : k === "hi" ? "काम लग गया। अभी कोई खाली नहीं, मिलते ही कॉल करेंगे।" : "Kaam lag gaya. Abhi koi khali nahi, milte hi call karenge."));
        }
        this.step = "dispatch";
        this.speak(L((k) => k === "en" ? `${n} ${lab.skill(d.skill).en} found. Send them all?` : k === "hi" ? `${n} ${lab.skill(d.skill).hi} मिल गए। सबको भेजूँ?` : `${n} ${lab.skill(d.skill).rom} mil gaye. Sab ko bhejoon?`));
      }, () => {
        this.d = {}; this.fails = {}; this.step = "skill";
        this.speak(cat(mk("Theek hai.", "ठीक है।", "Okay."), M.ask.employer.skill));
      });
    }
    on_dispatch(text, conf) {
      return this.yesNo(text, conf, async () => {
        const r = await this.api("POST", "/api/dispatch", { job_id: this.posted.job.id });
        this.onChange(); this.step = "done";
        this.speak(L((k) => k === "en" ? `Sent to ${r.sent} workers. They will call you.` : k === "hi" ? `${r.sent} लोगों को भेज दिया। वे आपको कॉल करेंगे।` : `${r.sent} logon ko bhej diya. Woh aapko call karenge.`));
      }, () => {
        this.step = "done";
        this.speak(mk("Theek hai. Kaam list mein lagi rahegi.", "ठीक है। काम लिस्ट में लगा रहेगा।", "Okay. The job stays on the board."));
      });
    }
    on_done(text, conf) {
      // a new request after finishing is treated as a fresh call
      this.reset();
      return this.on_role(text, conf);
    }
  }

  const api = { Dialog, M, lab };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MilapDialog = api;
})(typeof window !== "undefined" ? window : globalThis);
