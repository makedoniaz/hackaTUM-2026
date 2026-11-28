// Captures just the HUD widget (tools/widget.html) as transparent PNGs, cropped to the card plus its shadow.
// Usage (repo root served on :8011, see call-mock.html):
//   node showcase/tools/shoot-widget.mjs <outDir> <scenario>[:pill|:full] ...   (default pill = name card only)    env: DPR=3 CHROME=...
// Node 22+ (built-in fetch + WebSocket). No dependencies.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [outDir, ...jobs] = process.argv.slice(2);
const chrome = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const base = process.env.BASE || "http://127.0.0.1:8011/showcase/tools/widget.html";
const DPR = Number(process.env.DPR || 3);
const port = 9334;
const PAD = { top: 36, side: 48, bottom: 84 };   // room for the cards' drop shadow

const proc = spawn(chrome, ["--headless=new", "--hide-scrollbars", `--remote-debugging-port=${port}`,
  `--user-data-dir=${join(tmpdir(), "cme-shoot-widget-profile")}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Union of the visible pill and fact cards inside the HUD's shadow root, in CSS px.
const measure = `(() => {
  const root = document.getElementById("cme-liquid-glass-host").shadowRoot;
  const els = [...root.querySelectorAll(".face-anchor .person-pill, .face-anchor .fact-card")];
  const rs = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
  return JSON.stringify({ x: Math.min(...rs.map((r) => r.left)), y: Math.min(...rs.map((r) => r.top)),
    r: Math.max(...rs.map((r) => r.right)), b: Math.max(...rs.map((r) => r.bottom)) });
})()`;

try {
  let tabs = [];
  for (let i = 0; i < 40 && !tabs.length; i++) {
    try { tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page"); } catch {}
    if (!tabs.length) await sleep(250);
  }
  const ws = new WebSocket(tabs[0].webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m.result); pending.delete(m.id); };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });

  await send("Emulation.setDeviceMetricsOverride", { width: 960, height: 570, deviceScaleFactor: DPR, mobile: false });
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const job of jobs) {
    const [name, part = "pill"] = job.split(":");
    await send("Page.navigate", { url: `${base}?s=${name}&part=${part}` });
    await sleep(2600);   // entrance animation done; the pill auto-hides after 7 s
    const box = JSON.parse((await send("Runtime.evaluate", { expression: measure })).result.value);
    const x = Math.max(0, box.x - PAD.side), y = Math.max(0, box.y - PAD.top);
    const clip = { x, y, width: box.r + PAD.side - x, height: box.b + PAD.bottom - y, scale: 1 };
    const { data } = await send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: false });
    const out = join(outDir, `widget-${name}${part === "full" ? "-facts" : ""}.png`);
    writeFileSync(out, Buffer.from(data, "base64"));
    console.log("wrote", out);
  }
  ws.close();
} finally {
  proc.kill();
}
