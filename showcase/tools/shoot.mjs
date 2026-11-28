// Screenshots tools/call-mock.html (real HUD over the mock call) in real time via the Chrome DevTools Protocol.
// Usage (repo root served on :8011, see call-mock.html):
//   node showcase/tools/shoot.mjs [outPng] [waitMs]      env: SIZE=1280x760 DPR=2 URL=... CHROME=...
// Node 22+ (built-in fetch + WebSocket). No dependencies.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = process.argv[2] || "call-demo.png";
const waitMs = Number(process.argv[3] || 2600);
const chrome = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const url = process.env.URL || "http://127.0.0.1:8011/showcase/tools/call-mock.html";
const port = 9333;
const [W, H] = (process.env.SIZE || "1280x760").split("x").map(Number);
const DPR = Number(process.env.DPR || 2);

const proc = spawn(chrome, ["--headless=new", "--hide-scrollbars", `--remote-debugging-port=${port}`,
  `--user-data-dir=${join(tmpdir(), "cme-shoot-profile")}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
  await send("Page.navigate", { url });
  await sleep(waitMs);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(out, Buffer.from(data, "base64"));
  console.log("wrote", out);
  ws.close();
} finally {
  proc.kill();
}
