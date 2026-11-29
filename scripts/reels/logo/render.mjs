// The Sevenz logo writing itself, rendered frame by frame to an MP4.
//
//   node scripts/reels/logo/render.mjs [primary|secondary]   (both when omitted)
//
// Layout, colours and glyphs come from glyphs.json (read off the Figma frames «Logo
// primary» 2385:27567 and «Logo secondary» 2385:27563). Each glyph is revealed through a
// mask: its hand-drawn centreline, stroked wide enough to cover it, grows along the path
// the way a pen would write it. Time is set by the script for every frame, never by the
// page's own clock, so the video has no dropped or doubled frames whatever the machine.
// Output: output/reels/logo-<variant>.mp4 (git-ignored).
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const HERE = dirname(fileURLToPath(import.meta.url));
const DASH = join(HERE, "..", "..", "..");
const J = JSON.parse(readFileSync(join(HERE, "glyphs.json"), "utf8"));
const variants = process.argv[2] ? [process.argv[2]] : Object.keys(J.variants);

function page(v) {
  const F = J.frame, T = J.timeline, S = J.strokes;
  const letters = T.writeOrder.concat("swoosh");
  const masks = letters.map((k) => `<mask id="m-${k}" maskUnits="userSpaceOnUse" x="-20" y="-20" width="563" height="229">
      <path id="s-${k}" d="${S[k].d}" fill="none" stroke="#fff" stroke-width="${S[k].width}" stroke-linecap="round" stroke-linejoin="round"/></mask>`).join("");
  const glyphs = letters.map((k) => `<path id="g-${k}" d="${J.glyphs[k]}" fill="${v.ink}" mask="url(#m-${k})"/>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400&display=block" rel="stylesheet">
<style>html,body{margin:0;width:${F.width}px;height:${F.height}px;overflow:hidden;background:${v.background}}
#url{position:absolute;left:0;right:0;top:${F.urlY}px;height:${F.urlHeight}px;line-height:${F.urlHeight}px;text-align:center;
font-family:'${F.urlFont}',sans-serif;font-weight:${F.urlWeight};font-size:${F.urlSize}px;color:${v.ink};opacity:0}</style></head><body>
<svg width="${F.width}" height="${F.height}" style="position:absolute;left:0;top:0"><g transform="translate(${F.logoX} ${F.logoY}) scale(${F.logoScale})">
<defs>${masks}</defs>${glyphs}
<g id="dot" style="transform-box:fill-box;transform-origin:center"><path d="${J.glyphs.dot}" fill="${v.dot}"/></g></g></svg>
<div id="url">${F.urlText}</div>
<script>
const T = ${JSON.stringify(T)}, ORDER = T.writeOrder;
const clamp = (x) => Math.max(0, Math.min(1, x));
const span = (t, [a, b]) => clamp((t - a) / (b - a));
const inOutSine = (x) => -(Math.cos(Math.PI * x) - 1) / 2;
const inOutCubic = (x) => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const outCubic = (x) => 1 - Math.pow(1 - x, 3);
const outBack = (x) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const len = {}; for (const k of ORDER.concat('swoosh')) { const p = document.getElementById('s-' + k); len[k] = p.getTotalLength(); p.style.strokeDasharray = len[k] + ' ' + (len[k] + 50); }
const total = ORDER.reduce((s, k) => s + len[k], 0);
// How much of glyph k is written: 0 hides it (a zero-length dash still paints its round
// cap), 1 drops the mask so the glyph shows exactly as drawn in Figma.
function set(k, p) {
  const g = document.getElementById('g-' + k), s = document.getElementById('s-' + k);
  g.style.display = p <= 0 ? 'none' : '';
  if (p >= 1) { g.removeAttribute('mask'); return; }
  g.setAttribute('mask', 'url(#m-' + k + ')');
  s.style.strokeDashoffset = len[k] * (1 - p);
}
window.render = (t) => {
  let pen = inOutSine(span(t, T.write)) * total;
  for (const k of ORDER) { set(k, clamp(pen / len[k])); pen -= len[k]; }
  set('swoosh', inOutCubic(span(t, T.swoosh)));
  const d = span(t, T.dot), dot = document.getElementById('dot');
  dot.style.transform = 'scale(' + (d <= 0 ? 0 : outBack(d)) + ')';
  const u = outCubic(span(t, T.url)), url = document.getElementById('url');
  url.style.opacity = u; url.style.transform = 'translateY(' + (14 * (1 - u)) + 'px)';
  return true;
};
window.ready = document.fonts.ready.then(() => document.fonts.check('400 48px Inter'));
</script></body></html>`;
}

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9471;
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(tmpdir(), `sevenz-reel-logo-${Date.now()}`)}`,
  "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let list;
  for (let i = 0; i < 120; i++) { try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (list.find((t) => t.type === "page")) break; } catch {} await sleep(250); }
  const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0; const pending = new Map(); const events = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } else if (m.method) events.push(m.method); };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++n; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: J.frame.width, height: J.frame.height, deviceScaleFactor: 1, mobile: false });

  for (const name of variants) {
    const v = J.variants[name];
    const work = join(DASH, "output", "reels", "work", "logo", name);
    rmSync(work, { recursive: true, force: true });
    mkdirSync(join(work, "frames"), { recursive: true });
    const html = join(work, "logo.html");
    writeFileSync(html, page(v));
    events.length = 0;
    await send("Page.navigate", { url: pathToFileURL(html).href });
    for (let i = 0; i < 80 && !events.includes("Page.loadEventFired"); i++) await sleep(100);
    if (!(await evaluate("window.ready"))) throw new Error("Inter did not load: the URL line would be drawn in a fallback font.");
    const { fps, duration } = J.timeline;
    const frames = Math.round(fps * duration);
    for (let i = 0; i < frames; i++) {
      await evaluate(`render(${i / fps})`);
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(work, "frames", `f${String(i).padStart(4, "0")}.png`), Buffer.from(data, "base64"));
    }
    const out = join(DASH, "output", "reels", `logo-${name}.mp4`);
    const ff = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-framerate", String(fps), "-i", join(work, "frames", "f%04d.png"),
      "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { encoding: "utf8" });
    if (ff.status !== 0) throw new Error(ff.stderr);
    console.log(`ok ${out} (${frames} cuadros, ${duration} s)`);
  }
  ws.close();
} finally {
  chrome.kill();
}
process.exit(0);
