/* Milap browser shell: speech-to-text, text-to-speech, keypad, outbox and job board.
   The same Dialog engine runs behind a phone call (Twilio/Exotel webhook) in production. */
(function () {
  const $ = (id) => document.getElementById(id);
  const chat = $("chat"), mic = $("mic"), micLabel = $("micLabel"), statusEl = $("status");
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;

  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  let active = false;      // a "call" is in progress
  let listening = false;
  let rec = null;
  let silent = 0;          // consecutive empty hearings
  let voice = null;

  async function api(method, url, body) {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }

  let hiVoice = null, enVoice = null;
  function pickVoice() {
    if (!synth) return;
    const vs = synth.getVoices();
    hiVoice = vs.find((v) => /hi[-_]IN/i.test(v.lang)) || vs.find((v) => /^hi/i.test(v.lang)) || null;
    enVoice = vs.find((v) => /en[-_]IN/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || vs[0] || null;
    const note = $("voiceNote");
    if (!note) return;
    note.textContent = !vs.length ? "Is browser mein koi voice nahi mili. Screen par likha dikhega." : hiVoice ? "Awaaz: " + hiVoice.name : "Hindi voice nahi mili, isliye Roman Hindi English voice mein bolenge (" + (enVoice ? enVoice.name : "default") + ")";
  }
  if (synth) { pickVoice(); synth.onvoiceschanged = pickVoice; }

  // Speak one message. Never stays silent: picks a voice that can really read the text, and a watchdog
  // moves on if the browser swallows the utterance (a known Chrome quirk), so the call never freezes.
  function speak(msg, en, onDone) {
    if (!synth) return onDone(false);
    pickVoice();
    let text, voice, lang;
    if (en) { text = msg.en; voice = enVoice; lang = "en-IN"; }
    else if (hiVoice) { text = msg.hi; voice = hiVoice; lang = "hi-IN"; }
    else { text = msg.rom; voice = enVoice; lang = "en-IN"; } // no Hindi voice installed: read Roman Hindi
    let started = false, finished = false;
    const finish = (ok) => { if (finished) return; finished = true; clearTimeout(watch); clearInterval(keep); onDone(ok); };
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang; if (voice) u.voice = voice;
    u.rate = en ? 0.95 : 0.85; u.volume = 1;
    u.onstart = () => { started = true; setState("speaking"); };
    u.onend = () => finish(true);
    u.onerror = () => finish(started);
    const watch = setTimeout(() => { if (!started) { synth.cancel(); finish(false); } }, 2500);
    const keep = setInterval(() => { if (synth.speaking) { synth.pause(); synth.resume(); } }, 10000); // Chrome stops long speech after ~15s
    synth.cancel();
    setTimeout(() => synth.speak(u), 80); // cancel() immediately followed by speak() is dropped in Chrome
  }

  function setState(s, text) {
    mic.classList.toggle("listening", s === "listening");
    mic.classList.toggle("speaking", s === "speaking");
    micLabel.textContent = s === "listening" ? "Sun raha hoon…" : s === "speaking" ? "Bol raha hoon…" : active ? "Boliye" : "Shuru karein";
    statusEl.textContent = text || ({ listening: "Boliye, main sun raha hoon", speaking: "Milap bol raha hai", idle: active ? "Mic dabaiye aur boliye" : "Call shuru karne ke liye mic dabaiye" })[s];
  }

  function addMsg(who, text, low) {
    const d = document.createElement("div");
    d.className = "msg " + who + (low ? " low" : "");
    d.textContent = text;
    chat.appendChild(d);
    chat.scrollTop = chat.scrollHeight;
    if (who === "bot") { $("caption").textContent = text; $("you").textContent = ""; }
    else { const y = $("you"); y.className = "you" + (low ? " low" : ""); y.innerHTML = "Aapne kaha: <b>" + esc(text) + "</b>"; }
  }

  /* ----- Text to speech: slow, Hindi voice; then auto-listen (hands-free) ----- */
  const ICON = { painter: "🎨", electrician: "💡", loader: "📦", driver: "🚚", mali: "🌿", mason: "🧱", helper: "👷", domestic: "🏠" };
  function showHeard() {
    const d = dialog.d || {}, L = MilapDialog.lab;
    const slots = [
      ["Kaam", d.skill && (ICON[d.skill] || "🔧"), d.skill && L.skill(d.skill).rom],
      ["Jagah", d.place && "📍", d.place && L.place(d.place).rom],
      ["Din", d.days && "📅", d.days && L.days(d.days).rom],
      ["Mazdoori", d.wage && "₹", d.wage && d.wage + " / din"],
    ];
    if (d.count) slots.push(["Log", "👥", String(d.count)]);
    $("heard").innerHTML = slots.map(([k, i, v]) => `<div class="slot${v ? " on" : ""}"><i>${v ? i : "·"}</i><span>${v ? esc(v) : "—"}</span><small>${k}</small></div>`).join("");
  }

  function say(msg, lang) {
    const en = lang === "en";
    setTimeout(showHeard, 0);
    addMsg("bot", en ? msg.en : msg.rom);
    stopListening();
    speak(msg, en, (ok) => {
      setState("idle");
      if (!ok && synth) statusEl.textContent = "Awaaz nahi chali. Upar 'Awaaz test' dabaiye. Likha hua screen par hai.";
      if (active) startListening();
    });
  }

  // One number per browser tab: open two tabs = two phones (an employer and a worker) on one live marketplace.
  let myPhone = sessionStorage.getItem("milapPhone");
  if (!myPhone) { myPhone = "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"); sessionStorage.setItem("milapPhone", myPhone); }
  $("phone").value = myPhone;
  const dialog = new MilapDialog.Dialog({ say, api, phone: myPhone, onChange: refresh });
  $("phone").onchange = () => {
    const v = $("phone").value.replace(/\D/g, "").slice(0, 10);
    if (v.length >= 6) { dialog.phone = v; sessionStorage.setItem("milapPhone", v); } else $("phone").value = dialog.phone;
    refresh();
  };
  $("allSms").onchange = refresh;

  /* ----- one-click demo: two scripted "callers" run the real dialog engine against the live board ----- */
  $("demo").onclick = async () => {
    const btn = $("demo"), log = $("demoLog"), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    btn.disabled = true; log.hidden = false; log.innerHTML = ""; $("allSms").checked = true;
    const add = (cls, who, html) => { const d = document.createElement("div"); d.className = "dl " + cls; d.innerHTML = `<b>${who}</b>${html}`; log.appendChild(d); log.scrollTop = log.scrollHeight; };
    const phone = () => "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
    async function call(label, script, opts = {}) {
      const dlg = new MilapDialog.Dialog({ say: (m, lang) => add("bot", "Milap → " + label, esc(lang === "en" ? m.en : m.rom)), api, phone: opts.phone || phone(), onChange: refresh });
      opts.checkin ? dlg.checkin() : dlg.start();
      await sleep(700);
      for (const t of script) { add("me", label, `<span>${esc(t)}</span>`); await dlg.input(t); await sleep(750); }
      return dlg;
    }
    try {
      add("note", "", "Scene 1: malik (Rajesh) 3 painter chahta hai");
      await call("Malik Rajesh", ["kaam lagana hai", "painter", "sector 62", "saat sau", "haan", "teen", "haan"]);
      await refresh();
      add("note", "", "Scene 2: worker (Ramu) kaam dhoondhta hai. Board par Rajesh ka kaam dikhega");
      const ramu = phone();
      await call("Worker Ramu", ["kaam chahiye", "painter", "sector 62", "aaj ke liye", "haan", "ek", "haan"], { phone: ramu });
      await refresh();
      add("note", "", "Scene 3: shaam ko check-in. Ramu ko paisa nahi mila");
      await call("Worker Ramu", ["haan", "nahi"], { phone: ramu, checkin: true });
      await refresh();
      add("note", "", "Dekhiye: board par kaam, dono ke SMS, aur malik ka pay score gir gaya. Unpaid flag par team ka callback khula.");
    } catch (e) { add("note", "", "Demo ruk gaya: " + e.message); }
    btn.disabled = false;
  };
  $("mtest").onclick = async () => {
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || !window.isSecureContext) return warn("Mic ke liye page http://localhost ya HTTPS par kholiye, aur Chrome use kijiye.");
    let st;
    try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (err) { return warn(err.name === "NotFoundError" ? MIC_ERR["audio-capture"] : MIC_ERR["not-allowed"]); }
    warn(""); statusEl.textContent = "Kuch boliye… (5 second)";
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(st).connect(an);
    const buf = new Uint8Array(an.fftSize), box = $("levelBox"), bar = $("level"), t0 = performance.now();
    let peak = 0; box.hidden = false;
    (function tick() {
      an.getByteTimeDomainData(buf);
      let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
      const lvl = m / 128; peak = Math.max(peak, lvl); bar.style.width = Math.min(100, lvl * 300) + "%";
      if (performance.now() - t0 < 5000) return requestAnimationFrame(tick);
      st.getTracks().forEach((t) => t.stop()); ctx.close(); box.hidden = true;
      statusEl.textContent = peak > 0.04 ? "Mic theek hai, aapki awaaz aa rahi hai ✅" : "Mic chal raha hai par koi awaaz nahi pakdi";
      if (peak <= 0.04) warn("Koi awaaz nahi pakdi. Sahi mic chuniye (Windows: Sound settings → Input), mic mute to nahi, aur volume badhaiye.");
    })();
  };
  $("vtest").onclick = () => {
    if (!synth) { statusEl.textContent = "Is browser mein awaaz (text-to-speech) nahi hai. Chrome use kijiye."; return; }
    speak({ hi: "नमस्ते, मैं मिलाप हूँ। क्या आप मुझे सुन पा रहे हैं?", rom: "Namaste, main Milap hoon. Kya aap mujhe sun pa rahe hain?", en: "Hello, I am Milap." }, false,
      (ok) => { statusEl.textContent = ok ? "Awaaz theek chal rahi hai" : "Awaaz nahi aayi. Volume, tab ka mute aur system ki voices check kijiye."; });
  };

  /* ----- Speech to text ----- */
  const MIC_ERR = {
    "not-allowed": "Mic ki permission band hai. Address bar ke 🔒 par click karke Microphone ko 'Allow' kijiye, phir page reload karein.",
    "service-not-allowed": "Browser ne mic rok diya. Page ko http://localhost ya HTTPS par kholiye (IP address wala http link mic nahi chalne deta) aur Allow kijiye.",
    "audio-capture": "Is computer mein mic nahi mila, ya koi aur app mic use kar raha hai. Mic jodiye aur 'Mic test' dabaiye.",
    "network": "Speech service tak internet nahi pahunch raha. Chrome ko sunne ke liye internet chahiye (Brave mein ye band hota hai). Tab tak keypad ya likhkar bhejiye.",
    "language-not-supported": "Is browser mein Hindi sunna nahi chalta. Chrome use kijiye.",
  };
  function warn(text) { const w = $("micWarn"); w.hidden = !text; w.textContent = text || ""; }

  function startListening() {
    if (!SR || listening || !active) return;
    rec = new SR();
    rec.lang = "hi-IN"; // handles Hindi + English code-switching + regional words
    rec.interimResults = true; rec.maxAlternatives = 1;
    let failed = false, nsHandled = false;
    rec.onstart = () => { listening = true; failed = false; nsHandled = false; warn(""); setState("listening"); };
    rec.onresult = (e) => {
      rec._got = true; silent = 0;
      const r = e.results[e.results.length - 1], text = r[0].transcript;
      if (!r.isFinal) { const y = $("you"); y.className = "you"; y.innerHTML = "Sun raha hoon: <b>" + esc(text) + "…</b>"; return; } // proof the mic works
      let conf = r[0].confidence;
      if ($("noiseSim").checked) conf = Math.min(conf || 1, 0.3); // demo: pretend it was noisy
      handle(text, conf);
    };
    rec.onerror = (e) => {
      listening = false;
      if (e.error === "aborted") return;
      if (e.error === "no-speech") {
        // Chrome reports silence as an error, not as an empty onend. Treat it exactly like an
        // empty hearing: re-prompt (max twice), then fall back to idle — the call never freezes.
        nsHandled = true;
        if (active) { if (silent < 2) { silent++; dialog.input("", 0); } else setState("idle"); }
        return;
      }
      failed = true;
      warn(MIC_ERR[e.error] || "Mic mein dikkat: " + e.error + ". Keypad ya likhkar bhejiye.");
    };
    rec.onend = () => {
      if (nsHandled) return;   // no-speech was already handled above; onend always follows onerror
      const was = listening; listening = false;
      if (!active || failed) return setState("idle");
      if (was && silent < 2 && !rec._got) { silent++; dialog.input("", 0); }
      else setState("idle");
    };
    rec._got = false;
    try { rec.start(); } catch (err) { warn("Mic shuru nahi ho paya: " + err.message); }
  }
  function stopListening() { if (rec) { try { rec.abort(); } catch (_) {} } listening = false; }

  function handle(text, conf) {
    addMsg("me", text, conf != null && conf > 0 && conf < 0.5);
    dialog.input(text, conf);
  }

  /* ----- controls ----- */
  async function begin() {
    active = true; chat.innerHTML = "";
    if (!SR) warn("Is browser mein sunne wala mic nahi hai. Chrome use kijiye, ya keypad / likhkar bhejiye.");
    else if (!window.isSecureContext) warn("Ye page secure nahi hai, isliye mic band rahega. http://localhost:3000 ya HTTPS link kholiye.");
    else if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      // Ask for the mic now, while the user's tap is fresh, so the permission box appears before Milap starts talking.
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
      catch (err) { warn(err.name === "NotFoundError" ? MIC_ERR["audio-capture"] : MIC_ERR["not-allowed"]); }
    }
    dialog.start();
  }
  mic.onclick = () => {
    if (!active) return begin();
    if (listening) { stopListening(); setState("idle"); } else { if (synth) synth.cancel(); startListening(); }
  };
  document.querySelectorAll(".keypad [data-k]").forEach((b) => (b.onclick = () => { if (!active) begin(); else handle(b.dataset.k, 1); }));
  $("again").onclick = () => { if (!active) return begin(); handle("phir se", 1); };
  $("typed").onsubmit = (e) => {
    e.preventDefault();
    const v = $("typedIn").value.trim(); if (!v) return;
    $("typedIn").value = "";
    if (!active) { active = true; chat.innerHTML = ""; dialog.start(); }
    handle(v, $("noiseSim").checked ? 0.3 : 1);
  };
  let ringTimer = null;
  $("missed").onclick = async () => {
    await api("POST", "/api/missedcall", { phone: dialog.phone });
    refresh();
    statusEl.textContent = "Missed call gayi. Milap abhi wapas call karega…";
    clearTimeout(ringTimer);
    ringTimer = setTimeout(() => { $("ring").hidden = false; }, 2500);
  };
  $("answer").onclick = () => { $("ring").hidden = true; begin(); };
  $("checkin").onclick = () => { active = true; dialog.checkin(); };
  $("report").onclick = () => { active = true; dialog.report(); };
  $("reset").onclick = async () => { stopListening(); if (synth) synth.cancel(); await api("POST", "/api/reset"); active = false; chat.innerHTML = ""; dialog.reset(); showHeard(); $("caption").innerHTML = "Mic dabaiye aur boliye<br><em>\"Kaam chahiye\"</em> ya <em>\"Kaam lagana hai\"</em>"; $("you").textContent = ""; setState("idle"); refresh(); };

  const CHIPS = ["Kaam chahiye", "Painter", "Sector 62", "Aaj ke liye", "Haan", "Ek", "Nahi", "Kaam lagana hai", "saat sau", "do"];
  CHIPS.forEach((c) => { const b = document.createElement("button"); b.type = "button"; b.textContent = c; b.onclick = () => { $("typedIn").value = c; $("typed").requestSubmit(); }; $("chips").appendChild(b); });

  /* ----- outbox + board ----- */
  async function refresh() {
    const mine = !$("allSms").checked;
    const [sms, board, st] = await Promise.all([api("GET", "/api/sms" + (mine ? "?phone=" + encodeURIComponent(dialog.phone) : "")), api("GET", "/api/board"), api("GET", "/api/stats")]);
    $("sms").innerHTML = sms.length ? sms.map((m) => `<li><b>To ${esc(m.to_phone)}</b>${esc(m.body).replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')}</li>`).join("") : '<li class="empty">Is number par abhi koi SMS nahi aaya.</li>';
    $("board").innerHTML = board.length ? board.map((j) => {
      const trusted = j.verified || (j.pay_pct != null && j.pay_pct >= 80);
      const pay = j.pay_pct == null ? "" : `<span class="tag ${j.pay_pct >= 80 ? "ok" : "bad"}">💰 ${j.pay_pct}% ko paisa mila</span>`;
      return `<li class="${trusted ? "good" : ""}"><span class="ico">${ICON[j.skill] || "🔧"}</span><span class="t">${esc(j.skill)}<small>${esc(j.place_label)}</small></span><span class="w">₹${j.wage}<small>roz</small></span>` +
        `<span class="meta"><span>${esc(j.employer_name)}</span><span class="tag">★ ${Number(j.rating).toFixed(1)}</span>${j.verified ? '<span class="tag ok">✓ bharosemand</span>' : ""}${pay}<span class="tag">${j.filled}/${j.headcount} bhare</span></span></li>`;
    }).join("") : '<li class="empty">Abhi koi kaam nahi laga.<br>Ek tab mein <b>"Kaam lagana hai"</b> boliye, doosre tab mein <b>"Kaam chahiye"</b>.</li>';
    $("stats").innerHTML = [[st.jobs, "kaam lage"], [st.placed, "kaam pakke"], [st.workers_waiting, "worker intezaar mein"], [st.unpaid_flagged, "unpaid flag"]].map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join("");
  }
  refresh(); setInterval(refresh, 6000);
  setState("idle");
  showHeard();
  api("GET", "/api/health").then((h) => { if (h && h.persistent === false) { const w = $("dbWarn"); w.hidden = false; w.textContent = "Database jodi nahi gayi: is server par data reset ho sakta hai. DATABASE_URL set kijiye."; } }).catch(() => {});
})();