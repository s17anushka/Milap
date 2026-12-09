(function () {
  const $ = (id) => document.getElementById(id);
  const chat = $("chat");
  const mic = $("mic");
  const micLabel = $("micLabel");
  const statusEl = $("status");

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);

  let active = false;
  let listening = false;
  let rec = null;
  let silent = 0;

  // Gnani voice is used when the server has a key; any failure switches back to the browser's speech.
  let useGnani = false;
  fetch("/api/voice").then(r => r.json()).then(r => {
    useGnani = !!r.gnani;
    if (useGnani) pickVoice();
  }).catch(() => {});

  async function api(method, url, body) {
    const r = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    return r.json();
  }

  let hiVoice = null;
  let enVoice = null;

  function pickVoice() {
    if (!synth) return;

    const voices = synth.getVoices();

    hiVoice = voices.find(v => /hi[-_]IN/i.test(v.lang)) ||
              voices.find(v => /^hi/i.test(v.lang)) || null;

    enVoice = voices.find(v => /en[-_]IN/i.test(v.lang)) ||
              voices.find(v => /^en/i.test(v.lang)) ||
              voices[0] || null;

    const note = $("voiceNote");
    if (!note) return;
    if (useGnani) {
      note.textContent = "Awaaz: Gnani";
      return;
    }

    note.textContent = !voices.length
      ? "Is browser mein koi voice nahi mili. Screen par likha dikhega."
      : hiVoice
        ? "Awaaz: " + hiVoice.name
        : "Hindi voice nahi mili. Roman Hindi English voice mein bolenge.";
  }

  if (synth) {
    pickVoice();
    synth.onvoiceschanged = pickVoice;
  }

  let turn = 0; // a newer prompt or a hush makes older callbacks do nothing

  function hush() {
    turn++;
    if (synth) synth.cancel();
    GnaniVoice.stopSpeaking();
  }

  function speak(msg, english, onDone) {
    hush();
    if (!useGnani) return browserSpeak(msg, english, onDone);

    const mine = turn;
    GnaniVoice.speak(msg.text || (english ? msg.en : msg.hi), () => setState("speaking"), msg.language)
      .then(() => { if (mine === turn) onDone(true); })
      .catch(() => { if (mine === turn) browserSpeak(msg, english, onDone); });
  }

  function browserSpeak(msg, english, onDone) {
    if (!synth) return onDone(false);

    pickVoice();

    let text;
    let voice;
    let lang;

    if (english) {
      text = msg.en;
      voice = enVoice;
      lang = "en-IN";
    } else if (hiVoice) {
      text = msg.hi;
      voice = hiVoice;
      lang = "hi-IN";
    } else {
      text = msg.rom;
      voice = enVoice;
      lang = "en-IN";
    }

    let started = false;
    let finished = false;

    const finish = (ok) => {
      if (finished) return;
      finished = true;
      clearTimeout(watch);
      clearInterval(keep);
      onDone(ok);
    };

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    if (voice) utterance.voice = voice;
    utterance.rate = english ? 0.95 : 0.85;
    utterance.volume = 1;

    utterance.onstart = () => {
      started = true;
      setState("speaking");
    };

    utterance.onend = () => finish(true);
    utterance.onerror = () => finish(started);

    const watch = setTimeout(() => {
      if (!started) {
        synth.cancel();
        finish(false);
      }
    }, 2500);

    const keep = setInterval(() => {
      if (synth.speaking) {
        synth.pause();
        synth.resume();
      }
    }, 10000);

    synth.cancel();
    setTimeout(() => synth.speak(utterance), 80);
  }

  function setState(state, text) {
    mic.classList.toggle("listening", state === "listening");
    mic.classList.toggle("speaking", state === "speaking");

    micLabel.textContent =
      state === "listening" ? "Sun raha hoon…" :
      state === "speaking" ? "Bol raha hoon…" :
      active ? "Boliye" : "Shuru karein";

    statusEl.textContent = text || ({
      listening: "Boliye, main sun raha hoon",
      speaking: "Milap bol raha hai",
      idle: active
        ? "Mic dabaiye aur boliye"
        : "Call shuru karne ke liye mic dabaiye"
    })[state];
  }

  function addMsg(who, text, low) {
    const d = document.createElement("div");
    d.className = "msg " + who + (low ? " low" : "");
    d.textContent = text;
    chat.appendChild(d);
    chat.scrollTop = chat.scrollHeight;

    if (who === "bot") {
      $("caption").textContent = text;
      $("you").textContent = "";
    } else {
      const y = $("you");
      y.className = "you" + (low ? " low" : "");
      y.innerHTML = "Aapne kaha: <b>" + esc(text) + "</b>";
    }
  }

  const ICON = {
    painter: "🎨",
    electrician: "💡",
    loader: "📦",
    driver: "🚚",
    mali: "🌿",
    mason: "🧱",
    helper: "👷",
    domestic: "🏠"
  };

  function showHeard() {
    const d = dialog.d || {};
    const L = MilapDialog.lab;

    const slots = [
      ["Kaam", d.skill && (ICON[d.skill] || "🔧"),
        d.skill && L.skill(d.skill).rom],
      ["Jagah", d.place && "📍",
        d.place && L.place(d.place).rom],
      ["Din", d.days && "📅",
        d.days && L.days(d.days).rom],
      ["Mazdoori", d.wage && "₹",
        d.wage && d.wage + " / din"]
    ];

    if (d.count) slots.push(["Log", "👥", String(d.count)]);

    $("heard").innerHTML = slots.map(([key, icon, value]) =>
      `<div class="slot${value ? " on" : ""}">
        <i>${value ? icon : "·"}</i>
        <span>${value ? esc(value) : "—"}</span>
        <small>${key}</small>
      </div>`
    ).join("");
  }

  function say(msg, lang) {
    const english = lang === "en";

    setTimeout(showHeard, 0);
    addMsg("bot", msg.text || (english ? msg.en : msg.rom));
    stopListening();

    speak(msg, english, (ok) => {
      setState("idle");

      if (!ok) {
        statusEl.textContent =
          "Awaaz nahi chali. Upar 'Awaaz test' dabaiye.";
      }

      if (active) startListening();
    });
  }

  // Har browser tab ka alag phone number.
  // Do tabs kholkar employer aur worker ka flow test kar sakte hain.
  let myPhone = sessionStorage.getItem("milapPhone");

  if (!myPhone) {
    myPhone = "9" + String(
      Math.floor(Math.random() * 1e9)
    ).padStart(9, "0");

    sessionStorage.setItem("milapPhone", myPhone);
  }

  $("phone").value = myPhone;

  const dialog = new MilapDialog.Dialog({
    say,
    api,
    understand: (text, step, mode) => useGnani ? api("POST", "/api/understand", { text, step, mode }) : null,
    render: (message, sample, language) => useGnani ? api("POST", "/api/say", { message, sample }) : null,
    phone: myPhone,
    onChange: refresh
  });

  $("phone").onchange = () => {
    const value = $("phone").value.replace(/\D/g, "").slice(0, 10);

    if (value.length === 10) {
      dialog.phone = value;
      sessionStorage.setItem("milapPhone", value);
    } else {
      $("phone").value = dialog.phone;
    }

    refresh();
  };

  // ROLE SELECTION
  let selectedRole = "";

  const roleMeta = {
    employer: {
      title: "Employer workspace",
      subtitle: "Apne kaam post karein aur worker confirmations dekhein",
      prompt: "Kaam lagana hai"
    },
    worker: {
      title: "Worker workspace",
      subtitle: "Apne area mein available kaam dhoondhein",
      prompt: "Kaam chahiye"
    }
  };

  function chooseRole(role) {
    if (active) {
      stopListening();
      hush();
      active = false;
      dialog.reset();
      chat.innerHTML = "";
    }

    selectedRole = role;
    $("employerRole").setAttribute("aria-pressed", role === "employer");
    $("workerRole").setAttribute("aria-pressed", role === "worker");
    sessionStorage.setItem("milapRole", role);
    document.body.dataset.role = role;

    $("rolePicker").hidden = true;
    $("workspace").hidden = false;
    $("workspaceBar").hidden = false;

    const meta = roleMeta[role];
    const icon = role === "employer" ? "🏗️" : "👷";

    $("workspaceLabel").innerHTML = `
      <span>${icon}</span>
      <div>
        <b>${meta.title}</b>
        <small>${meta.subtitle}</small>
      </div>
    `;

    $("activeRole").innerHTML = `
      <span>${icon}</span>
      <div>
        <b>${meta.title}</b>
        <small>${meta.subtitle}</small>
      </div>
    `;

    $("boardTitle").innerHTML = role === "employer"
      ? 'Mere lagaye kaam <small>sirf aapki jobs aur unka status</small>'
      : 'Aapke liye kaam <small>available jobs in the marketplace</small>';

    $("roleHint").textContent = role === "employer"
      ? "Aap bol sakte hain: 'Mujhe painter chahiye'."
      : "Aap bol sakte hain: 'Mujhe kaam chahiye'.";

    $("caption").innerHTML =
      `Mic dabaiye aur boliye<br><em>"${meta.prompt}"</em>`;

    $("status").textContent =
      "Role set hai. Mic dabakar baat shuru karein.";

    micLabel.textContent = "Baat shuru karein";

    refresh();
  }

  function backToRoles() {
    if (active) {
      stopListening();
      hush();
      active = false;
      dialog.reset();
    }

    selectedRole = "";
    delete document.body.dataset.role;

    $("workspace").hidden = true;
    $("workspaceBar").hidden = true;
    $("rolePicker").hidden = false;

    chat.innerHTML = "";
    setState("idle");
  }

  $("employerRole").onclick = () => chooseRole("employer");
  $("workerRole").onclick = () => chooseRole("worker");
  $("changeRole").onclick = backToRoles;

  // MIC TEST
  $("mtest").onclick = async () => {
    if (
      !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) ||
      !window.isSecureContext
    ) {
      return warn(
        "Mic ke liye page localhost ya HTTPS par kholiye."
      );
    }

    let stream;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      return warn(
        err.name === "NotFoundError"
          ? MIC_ERR["audio-capture"]
          : MIC_ERR["not-allowed"]
      );
    }

    warn("");
    statusEl.textContent = "Kuch boliye… (5 second)";

    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;

    ctx.createMediaStreamSource(stream).connect(analyser);

    const buffer = new Uint8Array(analyser.fftSize);
    const box = $("levelBox");
    const bar = $("level");
    const start = performance.now();

    let peak = 0;
    box.hidden = false;

    (function tick() {
      analyser.getByteTimeDomainData(buffer);

      let max = 0;
      for (const value of buffer) {
        max = Math.max(max, Math.abs(value - 128));
      }

      const level = max / 128;
      peak = Math.max(peak, level);
      bar.style.width = Math.min(100, level * 300) + "%";

      if (performance.now() - start < 5000) {
        return requestAnimationFrame(tick);
      }

      stream.getTracks().forEach(track => track.stop());
      ctx.close();
      box.hidden = true;

      statusEl.textContent = peak > 0.04
        ? "Mic theek hai, aapki awaaz aa rahi hai ✅"
        : "Mic chal raha hai par koi awaaz nahi pakdi";

      if (peak <= 0.04) {
        warn(
          "Koi awaaz nahi pakdi. Windows Sound settings mein input mic check karein."
        );
      }
    })();
  };

  $("vtest").onclick = () => {
    if (!synth && !useGnani) {
      statusEl.textContent =
        "Is browser mein text-to-speech nahi hai. Chrome use kijiye.";
      return;
    }

    speak({
      hi: "नमस्ते, मैं मिलाप हूँ। क्या आप मुझे सुन पा रहे हैं?",
      rom: "Namaste, main Milap hoon. Kya aap mujhe sun pa rahe hain?",
      en: "Hello, I am Milap."
    }, false, (ok) => {
      statusEl.textContent = ok
        ? "Awaaz theek chal rahi hai"
        : "Awaaz nahi aayi. Volume aur browser voices check kijiye.";
    });
  };

  // SPEECH RECOGNITION
  const MIC_ERR = {
    "not-allowed":
      "Mic ki permission band hai. Address bar par click karke Microphone Allow karein.",
    "service-not-allowed":
      "Browser ne mic rok diya. HTTPS ya localhost par kholiye.",
    "audio-capture":
      "Mic nahi mila, ya koi aur app mic use kar raha hai.",
    "network":
      "Speech service tak internet nahi pahunch raha. Keypad ya typing use karein.",
    "language-not-supported":
      "Is browser mein Hindi speech recognition supported nahi hai. Chrome use karein."
  };

  function warn(text) {
    const el = $("micWarn");
    el.hidden = !text;
    el.textContent = text || "";
  }

  function gnaniListen() {
    listening = true;
    GnaniVoice.listen({
      onStart: () => { warn(""); setState("listening"); },
      onText: (text) => { listening = false; silent = 0; handle(text, 1); },
      onSilence: () => {
        listening = false;
        if (active && silent < 2) { silent++; dialog.input("", 0); }
        else setState("idle");
      },
      onError: (err) => {
        listening = false;
        if (err.name === "NotAllowedError") return warn(MIC_ERR["not-allowed"]);
        if (err.name === "NotFoundError") return warn(MIC_ERR["audio-capture"]);
        useGnani = false;
        pickVoice();
        startListening();
      }
    });
  }

  function startListening() {
    if (listening || !active) return;
    if (useGnani) return gnaniListen();
    if (!SR) return;

    rec = new SR();
    rec.lang = "hi-IN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let failed = false;
    let noSpeechHandled = false;

    rec.onstart = () => {
      listening = true;
      failed = false;
      noSpeechHandled = false;
      warn("");
      setState("listening");
    };

    rec.onresult = (event) => {
      rec._got = true;
      silent = 0;

      const result = event.results[event.results.length - 1];
      const text = result[0].transcript;

      if (!result.isFinal) {
        const y = $("you");
        y.className = "you";
        y.innerHTML = "Sun raha hoon: <b>" + esc(text) + "…</b>";
        return;
      }

      handle(text, result[0].confidence);
    };

    rec.onerror = (event) => {
      listening = false;

      if (event.error === "aborted") return;

      if (event.error === "no-speech") {
        noSpeechHandled = true;

        if (active) {
          if (silent < 2) {
            silent++;
            dialog.input("", 0);
          } else {
            setState("idle");
          }
        }
        return;
      }

      failed = true;
      warn(
        MIC_ERR[event.error] ||
        "Mic mein dikkat: " + event.error + ". Keypad ya typing use karein."
      );
    };

    rec.onend = () => {
      if (noSpeechHandled) return;

      const wasListening = listening;
      listening = false;

      if (!active || failed) {
        return setState("idle");
      }

      if (wasListening && silent < 2 && !rec._got) {
        silent++;
        dialog.input("", 0);
      } else {
        setState("idle");
      }
    };

    rec._got = false;

    try {
      rec.start();
    } catch (err) {
      warn("Mic shuru nahi ho paya: " + err.message);
    }
  }

  function stopListening() {
    GnaniVoice.stop();
    if (rec) {
      try {
        rec.abort();
      } catch (_) {}
    }
    listening = false;
  }

  function handle(text, confidence) {
    addMsg(
      "me",
      text,
      confidence != null && confidence > 0 && confidence < 0.5
    );

    dialog.input(text, confidence);
  }

  // START CONVERSATION
  async function begin() {
    if (!selectedRole) {
      statusEl.textContent = "Pehle Employer ya Worker chuniye.";
      return;
    }

    active = true;
    chat.innerHTML = "";

    if (!SR && !useGnani) {
      warn(
        "Is browser mein speech recognition nahi hai. Chrome use karein, ya keypad/typing use karein."
      );
    } else if (!window.isSecureContext) {
      warn(
        "Mic ke liye localhost ya HTTPS link kholiye."
      );
    } else if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(track => track.stop());
      } catch (err) {
        warn(
          err.name === "NotFoundError"
            ? MIC_ERR["audio-capture"]
            : MIC_ERR["not-allowed"]
        );
      }
    }

    dialog.startAs(selectedRole);
  }

  mic.onclick = () => {
    if (!selectedRole) {
      statusEl.textContent = "Pehle upar apna role chuniye.";
      return;
    }

    if (!active) return begin();

    if (listening) {
      stopListening();
      setState("idle");
    } else {
      hush();
      startListening();
    }
  };

  document.querySelectorAll(".keypad [data-k]").forEach(button => {
    button.onclick = () => {
      if (!active) begin();
      else handle(button.dataset.k, 1);
    };
  });

  $("again").onclick = () => {
    if (!active) return begin();
    handle("phir se", 1);
  };

  $("typed").onsubmit = (event) => {
    event.preventDefault();

    const value = $("typedIn").value.trim();
    if (!value) return;

    $("typedIn").value = "";

    if (!selectedRole) {
      statusEl.textContent = "Pehle upar apna role chuniye.";
      return;
    }

    if (!active) {
      active = true;
      chat.innerHTML = "";
      dialog.startAs(selectedRole);
    }

    handle(value, 1);
  };

  $("checkin").onclick = () => {
    if (selectedRole !== "worker") return;
    active = true;
    dialog.checkin();
  };

  $("report").onclick = () => {
    if (selectedRole !== "worker") return;
    active = true;
    dialog.report();
  };

  const CHIPS = [
    "Kaam chahiye",
    "Painter",
    "Sector 62",
    "Aaj ke liye",
    "Haan",
    "Ek",
    "Nahi",
    "Kaam lagana hai",
    "saat sau",
    "do"
  ];

  CHIPS.forEach(value => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = value;

    button.onclick = () => {
      $("typedIn").value = value;
      $("typed").requestSubmit();
    };

    $("chips").appendChild(button);
  });

  // ROLE-SPECIFIC MARKETPLACE BOARD
  async function refresh() {
    try {
      const [allJobs, stats] = await Promise.all([
        api("GET", "/api/board"),
        api("GET", "/api/stats")
      ]);

      const jobs = selectedRole === "employer"
        ? allJobs.filter(job => job.employer_phone === dialog.phone)
        : allJobs.filter(job => job.filled < job.headcount);

      $("board").innerHTML = jobs.length
        ? jobs.map(job => {
            const trusted =
              job.verified ||
              (job.pay_pct != null && job.pay_pct >= 80);

            const pay = job.pay_pct == null
              ? ""
              : `<span class="tag ${job.pay_pct >= 80 ? "ok" : "bad"}">
                   💰 ${job.pay_pct}% ko paisa mila
                 </span>`;

            const employerLine = selectedRole === "worker"
              ? `<span>${esc(job.employer_name)}</span>`
              : `<span>Job #${job.id}</span>`;

            const progress = selectedRole === "employer"
              ? `<span class="tag">${job.filled}/${job.headcount} worker confirmed</span>`
              : `<span class="tag">${job.headcount - job.filled} jagah baaki</span>`;

            return `
              <li class="${trusted ? "good" : ""}">
                <span class="ico">${ICON[job.skill] || "🔧"}</span>
                <span class="t">
                  ${esc(job.skill)}
                  <small>${esc(job.place_label)}</small>
                </span>
                <span class="w">
                  ₹${job.wage}
                  <small>roz</small>
                </span>
                <span class="meta">
                  ${employerLine}
                  <span class="tag">★ ${Number(job.rating).toFixed(1)}</span>
                  ${job.verified ? '<span class="tag ok">✓ bharosemand</span>' : ""}
                  ${pay}
                  ${progress}
                </span>
              </li>
            `;
          }).join("")
        : selectedRole === "employer"
          ? '<li class="empty">Abhi aapne koi kaam post nahi kiya.<br>Mic dabakar boliye: <b>"Kaam lagana hai"</b>.</li>'
          : '<li class="empty">Abhi koi available kaam nahi hai.<br>Thodi der baad dobara check karein.</li>';

      if (selectedRole === "employer") {
        const mine = allJobs.filter(
          job => job.employer_phone === dialog.phone
        );

        const confirmed = mine.reduce(
          (total, job) => total + job.filled, 0
        );

        const vacancies = mine.reduce(
          (total, job) =>
            total + Math.max(0, job.headcount - job.filled), 0
        );

        $("stats").innerHTML = [
          [mine.length, "aapke posted kaam"],
          [confirmed, "worker confirmed"],
          [vacancies, "jagah baaki"],
          [stats.unpaid_flagged, "payment flags"]
        ].map(([number, label]) => `
          <div><b>${number}</b><span>${label}</span></div>
        `).join("");

      } else if (selectedRole === "worker") {
        $("stats").innerHTML = [
          [jobs.length, "available kaam"],
          [stats.placed, "kaam pakke"],
          [stats.workers_waiting, "worker intezaar mein"],
          [stats.unpaid_flagged, "payment flags"]
        ].map(([number, label]) => `
          <div><b>${number}</b><span>${label}</span></div>
        `).join("");

      } else {
        $("stats").innerHTML = "";
      }

    } catch (error) {
      console.error("Marketplace refresh failed:", error);
    }
  }

  refresh();
  setInterval(refresh, 6000);

  setState("idle");
  statusEl.textContent =
    "Pehle chuniye: kaam lagana hai ya kaam chahiye?";

  showHeard();

  api("GET", "/api/health")
    .then(result => {
      if (result && result.persistent === false) {
        const warning = $("dbWarn");
        warning.hidden = false;
        warning.textContent =
          "Database jodi nahi gayi: is server par data reset ho sakta hai. DATABASE_URL set kijiye.";
      }
    })
    .catch(() => {});
})();