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

  function pickVoice() {
    if (!synth) return;
    const vs = synth.getVoices();
    voice = vs.find((v) => /hi[-_]IN/i.test(v.lang)) || vs.find((v) => /^hi/i.test(v.lang)) || null;
  }
  if (synth) { pickVoice(); synth.onvoiceschanged = pickVoice; }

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
  }

  /* ----- Text to speech: slow, Hindi voice; then auto-listen (hands-free) ----- */
  const ICON = { painter: "🎨", electrician: "💡", loader: "📦", driver: "🚚", mali: "🌿", mason: "🧱", helper: "👷", domestic: "🏠" };
  function showHeard() {
    const d = dialog.d || {}, out = [];
    if (d.skill) out.push((ICON[d.skill] || "") + " " + MilapDialog.lab.skill(d.skill).rom);
    if (d.place) out.push("📍 " + MilapDialog.lab.place(d.place).rom);
    if (d.days) out.push("📅 " + MilapDialog.lab.days(d.days).rom);
    if (d.wage) out.push("₹" + d.wage);
    if (d.count) out.push("👥 " + d.count);
    $("heard").innerHTML = out.map((t) => `<span>${esc(t)}</span>`).join("");
  }

  function say(msg, lang) {
    const en = lang === "en";
    setTimeout(showHeard, 0);
    addMsg("bot", en ? msg.en : msg.rom);
    stopListening();
    if (!synth) { setState("idle"); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(en ? msg.en : msg.hi);
    u.lang = en ? "en-IN" : "hi-IN";
    if (!en && voice) u.voice = voice;
    u.rate = 0.82; // slow, clear
    u.onstart = () => setState("speaking");
    const done = () => { setState("idle"); if (active) startListening(); };
    u.onend = done; u.onerror = done;
    synth.speak(u);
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

  /* ----- Speech to text ----- */
  function startListening() {
    if (!SR || listening || !active) return;
    rec = new SR();
    rec.lang = "hi-IN"; // handles Hindi + English code-switching + regional words
    rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onstart = () => { listening = true; setState("listening"); };
    rec.onresult = (e) => {
      silent = 0;
      let conf = e.results[0][0].confidence;
      const text = e.results[0][0].transcript;
      if ($("noiseSim").checked) conf = Math.min(conf || 1, 0.3); // demo: pretend it was noisy
      handle(text, conf);
    };
    rec.onerror = (e) => { listening = false; if (e.error === "no-speech" || e.error === "aborted") return; setState("idle", "Mic nahi chal raha – keypad ya likhkar bhejiye"); };
    rec.onend = () => {
      const was = listening; listening = false;
      if (!active) return setState("idle");
      if (was && silent < 2 && !rec._got) { silent++; dialog.input("", 0); }
      else setState("idle");
    };
    rec._got = false;
    const origResult = rec.onresult; rec.onresult = (e) => { rec._got = true; origResult(e); };
    try { rec.start(); } catch (_) {}
  }
  function stopListening() { if (rec) { try { rec.abort(); } catch (_) {} } listening = false; }

  function handle(text, conf) {
    addMsg("me", text, conf != null && conf > 0 && conf < 0.5);
    dialog.input(text, conf);
  }

  /* ----- controls ----- */
  function begin() {
    active = true; chat.innerHTML = "";
    dialog.start();
    if (!SR) statusEl.textContent = "Is browser mein mic nahi – keypad ya likhkar bhejiye (Chrome mein mic chalega)";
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
  $("reset").onclick = async () => { stopListening(); if (synth) synth.cancel(); await api("POST", "/api/reset"); active = false; chat.innerHTML = ""; $("heard").innerHTML = ""; dialog.reset(); setState("idle"); refresh(); };

  const CHIPS = ["Kaam chahiye", "Painter", "Sector 62", "Aaj ke liye", "Haan", "Ek", "Nahi", "Kaam lagana hai", "saat sau", "do"];
  CHIPS.forEach((c) => { const b = document.createElement("button"); b.type = "button"; b.textContent = c; b.onclick = () => { $("typedIn").value = c; $("typed").requestSubmit(); }; $("chips").appendChild(b); });

  /* ----- outbox + board ----- */
  async function refresh() {
    const mine = !$("allSms").checked;
    const [sms, board, st] = await Promise.all([api("GET", "/api/sms" + (mine ? "?phone=" + encodeURIComponent(dialog.phone) : "")), api("GET", "/api/board"), api("GET", "/api/stats")]);
    $("sms").innerHTML = sms.length ? sms.map((m) => `<li><b>To ${esc(m.to_phone)}</b>${esc(m.body)}</li>`).join("") : '<li class="empty">Is number par abhi koi SMS nahi aaya.</li>';
    $("board").innerHTML = board.length ? board.map((j) => `<li><span>${ICON[j.skill] || ""} ${esc(j.skill)} · ${esc(j.place_label)}</span><span class="w">₹${j.wage}</span><span class="meta">${esc(j.employer_name)} ${j.verified ? '<span class="tick">✓ bharosemand</span>' : ""} · ★${j.rating}${j.pay_pct != null ? " · 💰 " + j.pay_pct + "% paisa mila" : ""} · ${j.filled}/${j.headcount} bhare</span></li>`).join("") : '<li class="empty">Abhi koi kaam nahi laga. Ek tab mein "Kaam lagana hai" bolkar kaam lagaiye, doosre tab mein "Kaam chahiye" bolkar dhoondhiye.</li>';
    $("stats").innerHTML = [[st.jobs, "kaam lage"], [st.placed, "kaam pakke"], [st.workers_waiting, "worker intezaar mein"], [st.unpaid_flagged, "unpaid flag"]].map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join("");
  }
  refresh(); setInterval(refresh, 6000);
  setState("idle");
})();
