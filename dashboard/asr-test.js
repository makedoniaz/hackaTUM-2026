"use strict";
// Speech test view (#/asr-test, T-31): talk into the mic (or play an audio file) and watch the live
// transcript, per-chunk ASR latency, model/device and keyword hits. Talks to ws://<host>/ws/asr-test,
// which runs the same streaming + keyword code as a live call. Audio and text stay in RAM (browser and
// backend); leaving the page or reloading discards everything.
// Uses h(), toast() and pageHeader() from app.js (called only after both scripts have loaded).

const asrTest = { ws: null, ctx: null, stream: null, audioEl: null, node: null, t0: 0, statusEl: null };

function stopAsrTest() {
  if (asrTest.ws) { asrTest.ws.onclose = null; asrTest.ws.close(); }
  stopAsrAudio();
  asrTest.ws = null;
}

function stopAsrAudio() {
  if (asrTest.stream) asrTest.stream.getTracks().forEach((t) => t.stop());
  if (asrTest.audioEl) { asrTest.audioEl.pause(); URL.revokeObjectURL(asrTest.audioEl.src); }
  if (asrTest.ctx) asrTest.ctx.close();
  Object.assign(asrTest, { stream: null, audioEl: null, ctx: null, node: null });
}

addEventListener("hashchange", () => { if (!location.hash.startsWith("#/asr-test")) stopAsrTest(); });

function int16ToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Same rule as the backend: case-insensitive whole word/phrase, optional plural or 's.
function keywordRegex(keywords) {
  const parts = keywords
    .map((k) => k.toLowerCase().trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  return parts.length ? new RegExp(`(?<![\\w'])(?:${parts.join("|")})(?:'s|s|es)?(?![\\w'])`, "gi") : null;
}

function highlighted(text, re) {
  if (!re || !text) return [text];
  const out = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    out.push(text.slice(last, m.index), h("mark", {}, m[0]));
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

async function renderAsrTest() {
  stopAsrTest();
  let keywordsRe = null;
  let committed = "";
  let partial = "";
  const lats = [];
  const recentHits = [];

  const modelSel = h("select", { onchange: () => {
    send({ type: "set_model", model: modelSel.value });
    committed = partial = ""; lats.length = 0; recentHits.length = 0; draw();
  } });
  const deviceEl = h("span", { class: "tag" }, "–");
  const stateEl = h("span", { class: "muted small" }, "connecting…");
  const keywordsEl = h("div", { class: "chips" });
  const transcriptEl = h("div", { class: "asr-transcript", "aria-live": "polite" });
  const hitsEl = h("div");
  const latEl = h("div", { class: "muted" });
  const chunksBody = h("tbody");
  const level = h("div", { class: "asr-level" }, h("div"));

  const micBtn = h("button", { type: "button", class: "btn primary", onclick: () => startAudio("mic") }, "Start microphone");
  const fileName = h("span", { class: "muted small" }, "");
  const fileIn = h("input", { type: "file", accept: "audio/*", class: "sr-only",
    onchange: () => { fileName.textContent = fileIn.files[0] ? fileIn.files[0].name : ""; } });
  const fileBtn = h("button", { type: "button", class: "btn", onclick: () => startAudio("file") }, "Play file");
  const stopBtn = h("button", { type: "button", class: "btn", onclick: () => { stopAsrAudio(); setRunning(false); }, disabled: true }, "Stop");
  const clearBtn = h("button", { type: "button", class: "btn ghost", onclick: () => {
    send({ type: "reset" }); committed = partial = ""; lats.length = 0; recentHits.length = 0;
    chunksBody.replaceChildren(); draw();
  } }, "Clear");

  function send(msg) {
    if (asrTest.ws && asrTest.ws.readyState === WebSocket.OPEN) asrTest.ws.send(JSON.stringify(msg));
  }

  function setRunning(on) {
    micBtn.disabled = fileBtn.disabled = on;
    stopBtn.disabled = !on;
    if (!on) level.firstChild.style.width = "0";
  }

  function draw() {
    transcriptEl.replaceChildren(...[
      ...highlighted(committed, keywordsRe),
      partial ? h("span", { class: "asr-partial" }, committed ? " " : "", ...highlighted(partial, keywordsRe)) : null,
      committed || partial ? null : h("span", { class: "muted" }, "Say something…")].filter((x) => x != null));
    const sorted = lats.filter((x) => x != null).sort((a, b) => a - b);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    latEl.textContent = sorted.length
      ? `ASR latency per chunk: last ${lats[lats.length - 1] ?? "–"} ms · median ${pct(0.5)} ms · p95 ${pct(0.95)} ms · ${sorted.length} chunks`
      : "ASR latency per chunk: –";
    hitsEl.replaceChildren(...(recentHits.length
      ? recentHits.map((x) => h("div", { class: "asr-hit" },
          h("div", {}, h("mark", {}, x.keyword), " → ", x.display_text, h("span", { class: "muted" }, ` · ${x.profile_name}`)),
          h("span", { class: "muted" }, x.time)))
      : [h("p", { class: "muted small" }, "No keyword heard yet.")]));
  }

  function onStatus(s) {
    modelSel.replaceChildren(...s.available_models.map((m) => h("option", { value: m, selected: m === s.model }, m)));
    modelSel.disabled = s.loading;
    deviceEl.textContent = s.device;
    stateEl.textContent = s.loading ? "loading model… (first use may download it)" : "ready";
    keywordsRe = keywordRegex(s.keywords);
    keywordsEl.replaceChildren(...(s.keywords.length
      ? s.keywords.map((k) => h("span", { class: "tag" }, k))
      : [h("span", { class: "muted small" }, "No enrolled keywords yet (add facts to a person).")]));
    if (s.error) toast(s.error, true);
    draw();
  }

  function onResult(r) {
    committed = r.committed;
    partial = r.partial;
    lats.push(r.latency_ms);
    deviceEl.textContent = r.device;
    const time = new Date().toLocaleTimeString();
    for (const hit of r.keyword_hits) {
      const i = recentHits.findIndex((x) => x.fact_id === hit.fact_id);
      if (i >= 0) recentHits.splice(i, 1);
      recentHits.unshift({ ...hit, time });
    }
    recentHits.length = Math.min(recentHits.length, 6);
    chunksBody.prepend(h("tr", {},
      h("td", {}, time), h("td", {}, (r.audio_ms / 1000).toFixed(1) + " s"),
      h("td", {}, r.latency_ms == null ? "reused" : r.latency_ms + " ms"),
      h("td", {}, r.final ? "final" : "partial"), h("td", {}, r.model)));
    while (chunksBody.children.length > 12) chunksBody.lastChild.remove();
    draw();
  }

  function connect() {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/asr-test`);
    asrTest.ws = ws;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "asr_status") onStatus(m);
      else if (m.type === "asr_result") onResult(m);
      else if (m.type === "error") toast(m.message, true);
    };
    ws.onclose = () => { stateEl.textContent = "disconnected – is the backend running?"; stopAsrAudio(); setRunning(false); };
  }

  async function startAudio(kind) {
    if (!asrTest.ws || asrTest.ws.readyState !== WebSocket.OPEN) return toast("Not connected to the backend", true);
    if (kind === "file" && !fileIn.files[0]) return toast("Choose an audio file first", true);
    if (kind === "mic" && !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia))
      return toast("Microphone not available. Open this page via http://localhost:8000/caregiver", true);
    stopAsrAudio();
    try {
      // Ask for a 16 kHz context so the browser resamples with proper filtering; the worklet handles any rate.
      let ctx = new AudioContext({ sampleRate: 16000 });
      asrTest.ctx = ctx;
      let src;
      if (kind === "mic") {
        asrTest.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        try {
          src = ctx.createMediaStreamSource(asrTest.stream);
        } catch {   // some browsers refuse a mic stream at a different rate
          ctx.close();
          ctx = asrTest.ctx = new AudioContext();
          src = ctx.createMediaStreamSource(asrTest.stream);
        }
      }
      await ctx.audioWorklet.addModule("asr-test-worklet.js");
      const node = new AudioWorkletNode(ctx, "pcm16-chunker");
      if (kind === "file") {
        asrTest.audioEl = new Audio(URL.createObjectURL(fileIn.files[0]));
        asrTest.audioEl.onended = () => { stopAsrAudio(); setRunning(false); };
        src = ctx.createMediaElementSource(asrTest.audioEl);
        src.connect(ctx.destination);          // hear the file while it is transcribed
      }
      const mute = ctx.createGain();
      mute.gain.value = 0;                     // keeps the worklet pulled without echoing the mic
      src.connect(node).connect(mute).connect(ctx.destination);
      asrTest.t0 = performance.now();
      node.port.onmessage = (e) => {
        const pcm = new Int16Array(e.data);
        let sum = 0;
        for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
        level.firstChild.style.width = Math.min(100, Math.sqrt(sum / pcm.length) / 50) + "%";
        send({ type: "audio_chunk", timestamp_ms: Math.round(performance.now() - asrTest.t0),
               sample_rate: 16000, data_b64: int16ToBase64(e.data) });
      };
      asrTest.node = node;
      if (asrTest.audioEl) await asrTest.audioEl.play();
      setRunning(true);
    } catch (e) {
      stopAsrAudio();
      toast(e.name === "NotAllowedError" ? "Microphone permission was denied" : "Could not start audio: " + e.message, true);
    }
  }

  view.replaceChildren(
    pageHeader("Speech test", "Talk into the microphone or play an audio file to check live speech recognition. " +
      "Same pipeline as a live call. Nothing is recorded or saved."),
    h("div", { class: "asr-stack" },
      h("section", { class: "card" },
        h("div", { class: "row-actions asr-controls" },
          h("label", { class: "muted small" }, "Model", modelSel), deviceEl, stateEl),
        h("div", { class: "row-actions" }, micBtn, stopBtn, clearBtn),
        h("div", { class: "row-actions" }, h("label", { class: "btn ghost" }, "Choose audio file", fileIn), fileName, fileBtn),
        level),
      h("section", { class: "card" }, h("h2", {}, "Live transcript"), transcriptEl, latEl),
      h("div", { class: "asr-cols" },
        h("div", { class: "asr-stack" },
          h("section", { class: "card" }, h("h2", {}, "Keyword hits"), hitsEl),
          h("section", { class: "card" }, h("h2", {}, "Enrolled keywords"), keywordsEl)),
        h("section", { class: "card" }, h("h2", {}, "Recent chunks"),
          h("table", { class: "asr-chunks" },
            h("thead", {}, h("tr", {}, ["Time", "Audio", "ASR latency", "Kind", "Model"].map((t) => h("th", {}, t)))),
            chunksBody)))));
  draw();
  connect();
}
