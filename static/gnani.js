/* Gnani voice through the Milap server: record -> /api/stt, /api/tts -> play. */
(function () {
  let player = null, session = null;

  async function speak(text, onStart, language) {
    const r = await fetch("/api/tts", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, language })
    });
    if (!r.ok) throw new Error("tts " + r.status);
    const url = URL.createObjectURL(await r.blob());
    stopSpeaking();
    player = new Audio(url);
    await new Promise((resolve, reject) => {
      player.onplay = onStart;
      player.onended = player.onpause = resolve;
      player.onerror = reject;
      player.play().catch(reject);
    }).finally(() => URL.revokeObjectURL(url));
  }

  function stopSpeaking() {
    if (player) { player.pause(); player = null; }
  }

  function wav(chunks, rate) {
    // downsample to 16 kHz, 16-bit mono
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    const step = rate / 16000, n = Math.floor(all.length / step);
    const v = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const s = Math.max(-1, Math.min(1, all[Math.floor(i * step)]));
      v.setInt16(44 + i * 2, s * 32767, true);
    }
    return new Blob([v], { type: "audio/wav" });
  }

  /* Records until 1.2 s of silence after speech. Calls exactly one of onText / onSilence / onError,
     or none if stop() was called. */
  async function listen({ onStart, onText, onSilence, onError }) {
    stop();
    const me = session = { dead: false, close: () => {} };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (me.dead) return stream.getTracks().forEach(t => t.stop());
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const source = ctx.createMediaStreamSource(stream);
      const node = ctx.createScriptProcessor(4096, 1, 1);
      const chunks = [];
      let heard = false, quiet = 0, total = 0;
      me.close = () => {
        node.onaudioprocess = null;
        node.disconnect(); source.disconnect();
        stream.getTracks().forEach(t => t.stop());
        ctx.close();
        me.close = () => {};
      };
      node.onaudioprocess = async (e) => {
        const buf = e.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(buf));
        const secs = buf.length / ctx.sampleRate;
        const loud = Math.sqrt(buf.reduce((s, x) => s + x * x, 0) / buf.length) > 0.02;
        total += secs;
        quiet = loud ? 0 : quiet + secs;
        heard = heard || loud;
        if (!((heard && quiet > 1.2) || (!heard && total > 6) || total > 20)) return;
        const rate = ctx.sampleRate;
        me.close();
        if (!heard) return onSilence();
        try {
          const form = new FormData();
          form.append("audio", wav(chunks, rate), "speech.wav");
          const r = await fetch("/api/stt", { method: "POST", body: form });
          if (!r.ok) throw new Error("stt " + r.status);
          const { text } = await r.json();
          if (!me.dead) text ? onText(text) : onSilence();
        } catch (err) {
          if (!me.dead) onError(err);
        }
      };
      source.connect(node);
      node.connect(ctx.destination);
      onStart();
    } catch (err) {
      me.close();
      if (!me.dead) onError(err);
    }
  }

  function stop() {
    if (session) { session.dead = true; session.close(); session = null; }
  }

  window.GnaniVoice = { speak, stopSpeaking, listen, stop };
})();
