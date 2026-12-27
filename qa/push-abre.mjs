// A TAPPED NOTICE OPENS ITS OWN SCREEN, not the sign-in screen and not Inicio (MS-5).
//
// The failure it exists for, found by the owner on his phone on 2026-12-27: Android opens the page
// of a notification without the Strict session cookie, the proxy answered /login, and the sign-in
// screen then sent him to Inicio because only /reportes was a destination it could remember.
//
// DEV ONLY (vzqppwrwnmlbrxizskdh). Reads only: it signs in as the demo owner and looks at screens.
// Needs a server: QA_BASE_URL (default http://localhost:3000).
//
// WHAT IT CANNOT PROVE: that a given Android leaves the cookie out, or sends it, on each step. It
// imitates the phone by loading the first pages with no session cookie. The real tap is checked on
// a phone.
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { createClient } from "@supabase/supabase-js";
import { safeReturnPath } from "../lib/auth/return-after-login.ts";

const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const REF = "vzqppwrwnmlbrxizskdh";
const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(REF) || !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(BASE)) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev, o la URL no es local.");
  process.exit(1);
}
const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(Boolean(pasa));
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UUID = "758fc864-3c84-4cce-afb7-a02e0c73589d";

// ── 1. Every screen a push opens survives the sign-in ─────────────────────
const urls = new Set();
for (const f of readdirSync("lib/push")) {
  for (const m of readFileSync(join("lib/push", f), "utf8").matchAll(/["`](\/(?:dashboard|productos|notificaciones|reportes|clientes|clients|apartados|profile|transacciones)[^"`\s]*)["`]/g)) {
    urls.add(m[1].replace(/\$\{[^}]+\}/g, UUID));
  }
}
check("1a. encuentra los destinos de los avisos", urls.size >= 6, [...urls].join(" · "));
for (const u of urls) check(`1b. ${u.replace(UUID, "<id>")} se recuerda al iniciar sesión`, u === "/dashboard" || safeReturnPath(u) === u);
for (const malo of [`//malo.example/productos/${UUID}`, "/productos", `/productos/${UUID}/editar`, `/productos/${UUID}?x=1`, `/productos/${UUID}/../../admin`, "/productos/ordenes/x", "/notificaciones/x", `/productos/${UUID}\n`]) {
  check(`1c. rechaza ${JSON.stringify(malo).replace(UUID, "<id>")}`, safeReturnPath(malo) === null);
}

// ── 2. The worker ─────────────────────────────────────────────────────────
async function tap(url, windows) {
  const handlers = {};
  const calls = [];
  const wins = windows.map((w) => ({ url: "https://app.sevenz.site/dashboard", focus: async () => { calls.push("focus"); }, navigate: async (t) => { calls.push(w === "ajena" ? "rechaza" : `navigate ${t}`); if (w === "ajena") throw new TypeError("not controlled"); } }));
  const self = {
    addEventListener: (n, f) => { handlers[n] = f; }, registration: {}, skipWaiting() {}, location: { origin: "https://app.sevenz.site" },
    clients: { matchAll: async () => wins, claim() {}, openWindow: async (t) => { calls.push(`openWindow ${t}`); } },
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, caches: {}, URL, fetch: async () => {}, Response, console });
  let waited;
  handlers.notificationclick({ notification: { close() {}, data: { url, sendId: "x" } }, waitUntil: (p) => { waited = p; } });
  await waited;
  return calls.join(" | ");
}
const via = `https://app.sevenz.site/open.html#/productos/${UUID}`;
let c = await tap(`/productos/${UUID}`, []);
check("2a. app cerrada: abre el producto pasando por /open.html", c === `openWindow ${via}`, c);
c = await tap(`/productos/${UUID}`, ["propia"]);
check("2b. app abierta: usa esa ventana", c === `focus | navigate ${via}`, c);
c = await tap(`/productos/${UUID}`, ["ajena"]);
check("2c. una ventana que se niega a moverse: abre otra", c === `focus | rechaza | openWindow ${via}`, c);
c = await tap("https://malo.example", []);
check("2d. una dirección de fuera: Inicio", c === "openWindow https://app.sevenz.site/open.html#/dashboard", c);

// ── 3. In a browser ───────────────────────────────────────────────────────
const M = JSON.parse(readFileSync("scripts/ayuda/demo-manifest.json", "utf8"));
const o = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, o);
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, o);
const profile = join(tmpdir(), `sevenz-push-abre-${Date.now()}`);
let chrome;
try {
  const { data: prod } = await admin.from("products").select("id, name").eq("owner_id", M.ownerId).is("trashed_at", null).not("stock_opening", "is", null).limit(1).single();
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: M.email });
  const { data: s, error } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (error) throw new Error(`verifyOtp: ${error.message}`);
  const v = `base64-${Buffer.from(JSON.stringify(s.session)).toString("base64url")}`;
  const n = `sb-${REF}-auth-token`;
  const cookies = v.length <= 3180 ? [[n, v]] : Array.from({ length: Math.ceil(v.length / 3180) }, (_, i) => [`${n}.${i}`, v.slice(i * 3180, (i + 1) * 3180)]);

  chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--remote-debugging-port=9573", `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  let l;
  for (let i = 0; i < 80; i++) { try { l = await (await fetch("http://127.0.0.1:9573/json/list")).json(); if (l[0]) break; } catch {} await sleep(250); }
  const ws = new WebSocket(l.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0, docs = [], giveSessionAt = null;
  const p = new Map();
  const send = (method, params = {}) => new Promise((r) => { p.set(++id, (d) => r(d.result ?? d)); ws.send(JSON.stringify({ id, method, params })); });
  const signIn = async () => { for (const [name, value] of cookies) await send("Network.setCookie", { name, value, url: BASE, httpOnly: true, sameSite: "Strict" }); };
  ws.onmessage = async (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { p.get(d.id)?.(d); p.delete(d.id); return; }
    if (d.method !== "Fetch.requestPaused") return;
    const path = new URL(d.params.request.url).pathname;
    docs.push(path);
    // From here on the browser has the cookie: what a phone does once a page of ours is open.
    if (giveSessionAt === path) { giveSessionAt = null; await signIn(); }
    await send("Fetch.continueRequest", { requestId: d.params.requestId });
  };
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
  await send("Page.enable"); await send("Network.enable");
  // The worker answers navigations from the second visit on, out of sight of this interceptor.
  await send("Network.setBypassServiceWorker", { bypass: true });
  await send("Fetch.enable", { patterns: [{ resourceType: "Document", requestStage: "Response" }] });
  // `until`: the path expected at the end. Waits for it to hold, so a page still moving is not read.
  async function visit(url, sessionAt, until) {
    // Each visit is a new tap: SessionResume asks at most once per 30 s per tab.
    await ev("try { sessionStorage.removeItem('sz_resume_at') } catch {}");
    await send("Network.clearBrowserCookies");
    await send("Page.navigate", { url: "about:blank" });
    docs = []; giveSessionAt = sessionAt;
    await send("Page.navigate", { url: BASE + url });
    const t0 = Date.now(); let at = "";
    while (Date.now() - t0 < 12000) { await sleep(300); at = await ev("location.pathname"); if (at === until && (await ev("document.readyState")) === "complete") break; }
    await sleep(700);
    return { at: await ev("location.pathname"), docs: docs.join(" → "), text: (await ev("document.body.innerText")) ?? "" };
  }
  const target = `/productos/${prod.id}`;
  for (const [w, h] of [[375, 812], [1280, 900]]) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
    const a = await visit(`/open.html#${target}`, "/open.html", target);
    check(`3a. ${w}px: tocar el aviso llega al producto sin pasar por el login`, a.at === target && !a.docs.includes("/login") && a.text.includes(prod.name), a.docs);
    const b = await visit(target, "/login", target);
    check(`3b. ${w}px: si el teléfono enseña el login con la sesión viva, sigue al producto y no a Inicio`, b.at === target && b.docs.includes("/login"), b.docs);
  }
  const f = await visit(`/open.html#${target}`, null, "/login");
  const { cookies: jar } = await send("Network.getCookies", { urls: [BASE] });
  check("3c. sin sesión de verdad: pide iniciar sesión y recuerda el producto", f.at === "/login" && decodeURIComponent(jar.find((x) => x.name === "sz_return")?.value ?? "") === target, f.docs);
  for (const malo of ["//malo.example", "https://malo.example", "/\\malo.example", "/.//malo.example", "javascript:alert(1)", "", "/open.html"]) {
    const g = await visit(`/open.html#${malo}`, "/open.html", "/dashboard");
    check(`3d. /open.html#${malo} va a Inicio`, g.at === "/dashboard" && (await ev("location.origin")) === BASE, g.docs);
  }
  // The worker of this server, installed for real: the bridge has to be on the phone already.
  await send("Network.setBypassServiceWorker", { bypass: false });
  await visit(`/open.html#${target}`, "/open.html", target);
  const stored = await ev(`navigator.serviceWorker.ready.then(async () => { const r = await caches.match("/open.html"); return r ? (r.redirected ? "redirigida" : (await r.text()).includes("location.replace") ? "bien" : "otra página") : "no está"; })`);
  check("3e. el teléfono guarda /open.html, y es ella y no el login", stored === "bien", String(stored));
} catch (err) {
  check("sin excepción", false, err instanceof Error ? err.message : String(err));
} finally {
  chrome?.kill();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold it */ }
}
const fallos = filas.filter((x) => !x).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan`);
process.exit(fallos ? 1 : 0);
