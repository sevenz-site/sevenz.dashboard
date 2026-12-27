// THE APP KEEPS ITS SCREENS FOR THE SESSION AND HEARS WHAT ANOTHER DEVICE SAVES — owner, 2026-12-27:
// «el resto del app es lenta (…) los elementos dinámicos como montos, usuarios y sus datos deben
// cargarse al abrir el app y mantenerse durante la sesión sin reiniciarse al salir de la página»;
// «las cifras que cambian desde otro aparato deberían verse de inmediato sin sacrificar velocidad»;
// and for Reportes' assistant, «Nota guardada en el teléfono».
//
// A throwaway business in DEV with 40 clients, 120 movements and 30 products. Three parts:
//   1. THE TABS. The app opens on Inicio; then Reportes → Catálogo → Clientes → Inicio → … Each tap
//      is timed until no loading screen is left and the main area has text; a loading screen at
//      all is a failure.
//   2. THE ASSISTANT'S NOTE. Today's note is drawn on the second visit with no request.
//   3. ANOTHER DEVICE (migration 294). A write made straight in the database plays the other
//      device: it fires the same trigger a save from the tablet fires. The checks: it shows on the
//      open screen without a reload; the writer's own echo renders nothing; a forged «changed»
//      renders nothing; inside the sale nothing is refreshed but the products; a kept tab is
//      brought up to date when opened; and with the socket blocked (iOS in the background) the
//      minute check still finds it.
//
//   node qa/datos-en-sesion.mjs [--ancho=375] [--latencia=300] [--sin-socket]
//
// --sin-socket adds the blocked-socket case, which waits up to 70 s.
// NEEDS THE SERVER (QA_BASE_URL, localhost only) AND GOOGLE CHROME INSTALLED.
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cookieDeDueno, idDeLaAccion, llamarAccion } from "./server-action.mjs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
  }),
);
const DEV_REF = "vzqppwrwnmlbrxizskdh";
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
if (ref !== DEV_REF) {
  console.error(`ME NIEGO A CORRER. .env.local apunta a "${ref}", no a la rama dev (${DEV_REF}).`);
  process.exit(1);
}
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error(`ME NIEGO A CORRER contra ${BASE}: solo un servidor local.`);
  process.exit(1);
}
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const WIDTHS = arg("ancho") ? [Number(arg("ancho"))] : [375, 1280];
const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts);
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);

const rows = [];
function check(name, pass, detail = "") {
  rows.push(!!pass);
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}
const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Chrome over CDP, with Node's own WebSocket: no dependency ──────────
const CDP_PORT = Number(process.env.QA_CDP_PORT ?? 9470 + (process.pid % 400));
const CHROME = process.env.QA_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
let chrome, ws;
let seq = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
async function openBrowser() {
  chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${join(tmpdir(), `sevenz-cache-${Date.now()}`)}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  let page;
  for (let i = 0; i < 240 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()).find((t) => t.type === "page"); } catch {}
    if (!page) await sleep(250);
  }
  if (!page) throw new Error("Chrome no abrió");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Network.requestWillBeSent") onRequest(m.params);
    if (m.method === "Network.loadingFinished" && reqs.has(m.params.requestId)) { const q = reqs.get(m.params.requestId); sizes.push({ ...q, kb: Math.round(m.params.encodedDataLength / 1024), ms: Date.now() - q.at }); }
    // The browser's own «¿Salir del sitio?» (unsaved changes) freezes the page until it is answered.
    if (m.method === "Page.javascriptDialogOpening") return void send("Page.handleJavaScriptDialog", { accept: true });
    const p = m.id && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message));
    else p.res(m.result);
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  // --latencia=<ms>: every request waits this long each way, like a 4 Mbps line with a slow round trip to
  // Vercel. Without it, localhost answers in a few ms and a slow screen looks fast.
  if (arg("latencia")) await send("Network.emulateNetworkConditions", { offline: false, latency: Number(arg("latencia")), downloadThroughput: 4e6 / 8, uploadThroughput: 1e6 / 8 });
}
const evaluate = async (expr, retries = 5) => {
  for (let tries = 0; ; tries++) {
    try {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    } catch (e) {
      // A navigation under way throws the context away; the page it lands on answers.
      if (tries < retries && /context|navigated|Inspected/i.test(String(e.message))) { await sleep(400); continue; }
      throw e;
    }
  }
};
const where = () => evaluate("location.pathname + location.search");
async function until(what, expr, ms = 25000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await evaluate(expr);
    if (v) return v;
    await sleep(200);
  }
  const shot = join(tmpdir(), "cache-fallo.png");
  writeFileSync(shot, Buffer.from((await send("Page.captureScreenshot")).data, "base64"));
  const seen = await evaluate("[...document.querySelectorAll('h1,h2,button,a,input,label,[role=option],[role=dialog] p')].filter(e=>e.getClientRects().length).map(e=>e.tagName.toLowerCase()+':'+(e.getAttribute('aria-label')||e.textContent||e.placeholder||e.name||'').trim().replace(/\\s+/g,' ').slice(0,60)).join(' | ').slice(0,2500)");
  throw new Error(`no llegó «${what}» en ${await where()}\n   captura: ${shot}\n   se ve: ${seen}`);
}
async function open(url) {
  await send("Page.navigate", { url: BASE + url });
  await sleep(500);
  await until(`cargar ${url}`, "document.readyState === 'complete' && !!document.querySelector('main,h1,h2,button')");
  await sleep(1200);
}
// EVERY REQUEST THE PAGE MAKES THAT MATTERS HERE, with the moment it left.
//   rsc: a render of a screen (prefetch: whether it was a prefetch, not a refresh)
//   nota: the assistant's GET · marca: change_marker() · accion: a server action
const log = [];
const reqs = new Map();
const sizes = [];
function onRequest(p) {
  const h = Object.fromEntries(Object.entries(p.request?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const url = new URL(p.request.url);
  const at = Date.now();
  if (h.rsc) {
    const prefetch = !!h["next-router-prefetch"] || url.searchParams.has("_rsc") && !!h["next-router-segment-prefetch"];
    log.push({ kind: "rsc", path: url.pathname, prefetch, at });
    reqs.set(p.requestId, { url: url.pathname, at });
  }
  if (url.pathname === "/api/reportes/asistente") log.push({ kind: "nota", at });
  if (url.pathname.endsWith("/rpc/change_marker")) log.push({ kind: "marca", at });
  if (h["next-action"]) log.push({ kind: "accion", path: url.pathname, at });
}
const since = (t0, kind, extra = () => true) => log.filter((e) => e.at >= t0 && e.kind === kind && extra(e));
const refreshesOf = (t0, path) => since(t0, "rsc", (e) => !e.prefetch && e.path === path);

const TABS = ["/reportes", "/productos", "/clients", "/dashboard", "/reportes", "/productos", "/clients"];
async function tapTab(href) {
  await evaluate(`(() => {
    document.querySelectorAll('[aria-busy="true"]').forEach((e) => e.setAttribute('data-qa-antes', '1'));
    window.__qa = { skeleton: false, t0: performance.now(), done: null, want: ${JSON.stringify(href)} };
    const look = () => {
      const busy = document.querySelector('[aria-busy="true"]:not([data-qa-antes])');
      if (busy) window.__qa.skeleton = true;
      const text = (document.querySelector('main')?.innerText ?? '').trim();
      if (location.pathname === window.__qa.want && !busy && !document.querySelector('[aria-busy="true"]') && text.length > 40) window.__qa.done = Math.round(performance.now() - window.__qa.t0);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    window.next.router.push(${JSON.stringify(href)});
    return true;
  })()`);
  await until(`pestaña ${href}`, "window.__qa && window.__qa.done != null", 30000);
  return evaluate("window.__qa");
}
// Client-side navigation, without timing.
async function go(href) {
  await evaluate(`window.next.router.push(${JSON.stringify(href)})`);
  await until(`ir a ${href}`, `location.pathname === ${JSON.stringify(href)} && !document.querySelector('[aria-busy="true"]') && (document.querySelector('main')?.innerText ?? '').trim().length > 40`);
  await sleep(800);
}
// A client the list is showing right now. The list's order ties on «days since payment» and then
// on the uuid, so which 40 clients come first is random: a check on a client off screen proves nothing.
async function visibleClient(clients, { usd = false } = {}) {
  const names = await evaluate("[...(document.querySelector('main')?.innerText ?? '').matchAll(/ZZ Cliente (\\d\\d)/g)].map((m) => m[1])");
  const n = names.map(Number).find((k) => !usd || (k - 1) % 3 !== 0);
  if (!n) throw new Error("la lista no enseña ningún cliente de prueba");
  return { i: n - 1, ...clients[n - 1] };
}
const mainHas = (text) => `(document.querySelector('main')?.innerText ?? '').includes(${JSON.stringify(text)})`;
// A full page load replaces window: the mark set before must survive for «without reloading».
const markWindow = () => evaluate("window.__qaSameWindow = true");
const sameWindow = () => evaluate("window.__qaSameWindow === true");

const REQUIRED = ["clients", "movements", "sales", "sale_lines", "sale_payments", "products", "catalog_orders", "layaways", "layaway_payments", "bcv_exchange_rate_fetches"];
const tag = Date.now().toString(36);
const owners = [];
let otherDevice = null;
try {
  const email = `zz-sesion-${tag}@example.com`;
  const u = must(await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ QA sesión", first_name: "Rosa", last_name: "QA", country: "VE", whatsapp: "584140000003" } }), "createUser").user;
  owners.push(u.id);
  must(await admin.from("owners").update({ country: "VE", welcome_completed_at: new Date().toISOString() }).eq("id", u.id), "owners");
  must(await admin.from("owner_exchange_settings").upsert({ owner_id: u.id, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
  const base = { owner_id: u.id, base_currency: "USD", base_currency_retail: "USD", cost: 1, cost_currency: "USD", published_retail: true, published_wholesale: false, stock_opening: 50 };
  must(await admin.from("products").insert(Array.from({ length: 30 }, (_, i) => ({ ...base, name: `ZZ producto ${String(i + 1).padStart(2, "0")}`, price_retail: 2 + i / 10 }))), "productos");
  const clients = must(await admin.from("clients").insert(Array.from({ length: 40 }, (_, i) => ({ owner_id: u.id, name: `ZZ Cliente ${String(i + 1).padStart(2, "0")}`, document_id: String(30000000 + i), document_type: "V", whatsapp: `5841211${String(10000 + i)}` }))).select("id, name"), "clientes");
  for (const [i, c] of clients.entries()) {
    const day = (d) => new Date(Date.now() - d * 86400000).toISOString();
    must(await admin.from("movements").insert({ client_id: c.id, created_by: u.id, type: "charge", amount: 50 + i, currency: i % 3 ? "USD" : "EUR", plazo_dias: 15, source: "manual", created_at: day(40 - (i % 30)) }), "fiado");
    must(await admin.from("movements").insert({ client_id: c.id, created_by: u.id, type: "charge", amount: 20, currency: i % 3 ? "USD" : "EUR", source: "manual", created_at: day(20 - (i % 15)) }), "fiado 2");
    must(await admin.from("movements").insert({ client_id: c.id, created_by: u.id, type: "payment", amount: 15, currency: i % 3 ? "USD" : "EUR", source: "manual", created_at: day(5) }), "abono");
    await admin.rpc("recalc_client_running_balance", { p_client_id: c.id });
  }
  // Today's assistant note, as the server would have written it (no AI call, no attempt spent).
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const NOTE = `ZZ nota del día ${tag}`;
  must(await admin.rpc("upsert_report_assistant_note", { p_owner_id: u.id, p_day: hoy, p_summary: NOTE, p_recommendations: ["ZZ cobra a quien más debe."], p_recommendation_links: [null], p_degraded: false, p_model: null, p_failure_reason: null }), "nota");

  const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email }), "generateLink");
  const { session } = must(await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }), "verifyOtp");
  const value = "base64-" + Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const name = `sb-${ref}-auth-token`;
  const cookies = value.length <= 3180 ? [[name, value]] : Array.from({ length: Math.ceil(value.length / 3180) }, (_, i) => [`${name}.${i}`, value.slice(i * 3180, (i + 1) * 3180)]);

  await openBrowser();
  for (const [n, v] of cookies) await send("Network.setCookie", { name: n, value: v, url: BASE });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='nextjs-portal{display:none!important}';document.head.appendChild(s)})" });

  // ── 0. The migration is there ─────────────────────────────────────────
  const cov = await admin.rpc("change_log_coverage");
  const covered = new Set((cov.data ?? []).map((r) => r.table_name));
  const live = !cov.error;
  check("DEV · la migración 294 está corrida", live, cov.error?.message ?? `${covered.size} tablas con el aviso`);
  if (live) {
    const missing = REQUIRED.filter((t) => !covered.has(t));
    check("DEV · las tablas del dinero avisan de sus cambios", !missing.length, missing.length ? `faltan: ${missing.join(", ")}` : REQUIRED.join(", "));
    const bogus = await anon.rpc("change_marker", { p_token: "zz-no-existe-" + tag });
    check("DEV · un nombre de canal inventado no devuelve nada", !bogus.error && bogus.data === null, bogus.error?.message ?? String(bogus.data));
  }

  for (const width of WIDTHS) {
    const phone = width < 768;
    await send("Emulation.setDeviceMetricsOverride", { width, height: phone ? 812 : 800, deviceScaleFactor: 1, mobile: phone });

    // ── 1. The tabs ─────────────────────────────────────────────────────
    await open("/dashboard");
    await sleep(10000);
    for (const z of sizes.splice(0)) console.log(`      al abrir: ${z.url} ${z.kb} KB en ${z.ms} ms`);
    const seen = new Set();
    for (const href of TABS) {
      const r = await tapTab(href);
      const vez = seen.has(href) ? "al volver" : "primera vez";
      seen.add(href);
      check(`${width}px · ${href} ${vez}, sin pantalla de carga`, r.done != null && !r.skeleton, `${r.done} ms${r.skeleton ? ", con pantalla de carga" : ""}`);
      await sleep(1500);
    }

    // ── 2. The assistant's note ─────────────────────────────────────────
    await go("/dashboard");
    await evaluate("Object.keys(localStorage).filter(k => k.startsWith('sevenz:asistente:')).forEach(k => localStorage.removeItem(k))");
    await open("/reportes");
    let t0 = Date.now() - 8000;
    await until("la nota en Reportes", mainHas(NOTE));
    check(`${width}px · Reportes · primera visita del día: la nota llega del servidor`, since(t0, "nota").length === 1, `${since(t0, "nota").length} petición(es)`);
    await go("/dashboard");
    t0 = Date.now();
    await go("/reportes");
    await until("la nota al volver", mainHas(NOTE));
    check(`${width}px · Reportes · al volver: la nota sale del teléfono, sin pedirla`, since(t0, "nota").length === 0, `${since(t0, "nota").length} petición(es)`);
    // Taken BEFORE the reload: «now − 8 s» reached back to the first visit's request whenever the
    // two visits fit in 8 s, and failed a correct screen (2026-12-27, once at 1280 px).
    t0 = Date.now();
    await open("/reportes");
    await until("la nota tras recargar", mainHas(NOTE));
    check(`${width}px · Reportes · tras recargar la app: sigue saliendo del teléfono`, since(t0, "nota").length === 0, `${since(t0, "nota").length} petición(es)`);

    if (!live) continue;
    const { data: ch } = await admin.from("change_channels").select("token").eq("owner_id", u.id).maybeSingle();
    check(`${width}px · la app pidió el canal de su negocio`, !!ch?.token);
    if (!ch?.token) continue;

    // ── 3. Another device ───────────────────────────────────────────────
    // 3a. A new client, saved elsewhere, shows on the open list.
    await open("/clients");
    await sleep(2500);
    await markWindow();
    const visto = await visibleClient(clients);
    // «ZZ A…» sorts before every «ZZ Cliente»: the list is sorted by name and shows the first page.
    const nuevo = `ZZ A renombrado ${width} ${tag}`;
    const tWrite = Date.now();
    must(await admin.from("clients").update({ name: nuevo }).eq("id", visto.id), "renombrar");
    let ok = true;
    try { await until("el cliente de otro aparato", mainHas(nuevo), 8000); } catch { ok = false; }
    check(`${width}px · Clientes · un cliente cambiado en otro aparato se ve cambiado solo`, ok && (await sameWindow()), ok ? `${Date.now() - tWrite} ms, sin recargar la página` : `no apareció en 8 s (${refreshesOf(tWrite, "/clients").length} refresco(s), ${since(tWrite, "marca").length} comprobación(es))`);

    // 3b. The writer's own echo renders nothing.
    const origin = await evaluate("document.cookie.split('; ').find(c => c.startsWith('sz_origin='))?.slice(10) ?? null");
    check(`${width}px · el navegador lleva su marca de origen`, !!origin, String(origin));
    const writer = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { ...opts, global: { headers: { "x-sz-origin": origin ?? "" } } });
    t0 = Date.now();
    must(await writer.from("clients").insert({ owner_id: u.id, name: `ZZ Eco ${width} ${tag}`, document_id: String(32000000 + width), document_type: "V" }), "cliente eco");
    await sleep(4000);
    check(`${width}px · Clientes · el aviso de un guardado PROPIO no vuelve a pintar la pantalla`, refreshesOf(t0, "/clients").length === 0 && since(t0, "marca").length === 0, `${refreshesOf(t0, "/clients").length} refresco(s), ${since(t0, "marca").length} comprobación(es)`);

    // 3c. A forged «changed» on the channel costs one check and no render.
    t0 = Date.now();
    otherDevice ??= createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
    const fake = otherDevice.channel(`sz:${ch.token}`);
    await new Promise((r) => fake.subscribe((st) => st === "SUBSCRIBED" && r()));
    await fake.send({ type: "broadcast", event: "changed", payload: { id: 999999999 } });
    await sleep(4000);
    await otherDevice.removeChannel(fake);
    check(`${width}px · un «cambió» falso no pinta nada: la app lo comprueba antes`, refreshesOf(t0, "/clients").length === 0 && since(t0, "marca").length >= 1, `${refreshesOf(t0, "/clients").length} refresco(s), ${since(t0, "marca").length} comprobación(es)`);

    // 3d. Inside the sale: the screen is not refreshed, the products are.
    const tEntra = Date.now();
    await go("/ventas/nueva");
    // Entering a sale that is behind refreshes it once, on arrival (measured 1,8–2,2 s at 300 ms
    // latency): let that settle, the check is about a change arriving while the owner sells.
    await sleep(4500);
    t0 = Date.now();
    must(await admin.from("products").update({ price_retail: 9.99 }).eq("owner_id", u.id).eq("name", "ZZ producto 01"), "precio");
    await sleep(5000);
    check(`${width}px · Venta · un cambio de otro aparato NO refresca la pantalla de la venta`, refreshesOf(t0, "/ventas/nueva").length === 0, `${refreshesOf(t0, "/ventas/nueva").length} refresco(s)${refreshesOf(t0 - 4000, "/ventas/nueva").map((e) => ` a ${e.at - t0} ms`).join("")}; al entrar: ${refreshesOf(tEntra, "/ventas/nueva").map((e) => `${e.at - tEntra} ms`).join(", ") || "ninguno"}`);
    check(`${width}px · Venta · pero sí vuelve a leer los productos`, since(t0, "accion").length >= 1, `${since(t0, "accion").length} lectura(s)`);

    // 3e. A kept tab, changed while it was not on screen, is brought up to date when opened.
    await go("/dashboard");
    await sleep(1500);
    await go("/clients");
    const victima = await visibleClient(clients, { usd: true });
    await go("/dashboard");
    await sleep(1500);
    must(await admin.from("movements").insert({ client_id: victima.id, created_by: u.id, type: "charge", amount: 777, currency: "USD", source: "manual" }), "fiado 777");
    await admin.rpc("recalc_client_running_balance", { p_client_id: victima.id });
    await sleep(3000);
    t0 = Date.now();
    await go("/clients");
    ok = true;
    try { await until("el saldo nuevo en Clientes", mainHas(String(832 + victima.i)), 8000); } catch { ok = false; }
    check(`${width}px · Clientes · una pestaña guardada se pone al día al abrirla`, ok, ok ? `${Date.now() - t0} ms; ${refreshesOf(t0, "/clients").length} refresco(s)` : "seguía el saldo viejo a los 8 s");
  }

  // 4. A REAL SAVE through a server action carries the browser's tag into the broadcast: the
  // cookie → header → trigger path the echo check of 3b only simulated with the service key.
  if (live) {
    const { data: ch } = await admin.from("change_channels").select("token").eq("owner_id", u.id).maybeSingle();
    const cliente = clients[5];
    must(await admin.from("clients").update({ is_flagged: true }).eq("id", cliente.id), "marcar mala paga");
    const ORIGEN = "qaorigen" + tag;
    const cookie = (await cookieDeDueno(env, u.id)) + `; sz_origin=${ORIGEN}`;
    const oido = [];
    otherDevice ??= createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
    const escucha = otherDevice.channel(`sz:${ch.token}`).on("broadcast", { event: "changed" }, ({ payload }) => oido.push(payload));
    await new Promise((r) => escucha.subscribe((st) => st === "SUBSCRIBED" && r()));
    const accion = await idDeLaAccion(BASE, `/clients/${cliente.id}`, "unflagClient", cookie);
    const r = accion ? await llamarAccion(BASE, `/clients/${cliente.id}`, accion, cookie, [cliente.id], '{"error":') : null;
    await sleep(4000);
    await otherDevice.removeChannel(escucha);
    check("DEV · un guardado real de la app lleva la marca de su navegador en el aviso", !!r && r.error === null && oido.length > 0 && oido.every((p) => p.o === ORIGEN),
      `acción ${accion ? "encontrada" : "NO encontrada"}, ${oido.length} aviso(s), marcas: ${[...new Set(oido.map((p) => p.o))].join(", ") || "—"}`);
  }

  // 3f. The socket blocked, as iOS leaves it in the background: the minute check finds the change.
  if (live && process.argv.includes("--sin-socket")) {
    // No WebSocket at all, as a phone whose socket iOS killed: blocking the URL is not enough,
    // Chrome lets an upgrade through (measured 2026-12-27: the change still arrived in 3 s).
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} addEventListener() {} removeEventListener() {} }" });
    await open("/clients");
    await sleep(2500);
    const lejos = await visibleClient(clients);
    const tarde = `ZZ A sin socket ${tag}`;
    const tW = Date.now();
    must(await admin.from("clients").update({ name: tarde }).eq("id", lejos.id), "renombrar sin socket");
    let ok = true;
    try { await until("el cliente sin socket", mainHas(tarde), 75000); } catch { ok = false; }
    check(`${WIDTHS.at(-1)}px · sin conexión en vivo, la comprobación de cada minuto lo encuentra`, ok, ok ? `${Math.round((Date.now() - tW) / 1000)} s` : "no apareció en 75 s");
    check(`${WIDTHS.at(-1)}px · y la encontró la comprobación, no un aviso en vivo`, ok && Date.now() - tW > 5000, `${Math.round((Date.now() - tW) / 1000)} s`);
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
} catch (e) {
  check("la prueba terminó", false, e.message);
} finally {
  chrome?.kill();
  for (const id of owners) {
    const cids = (must(await admin.from("clients").select("id").eq("owner_id", id), "clients") ?? []).map((c) => c.id);
    if (cids.length) await admin.from("movements").delete().in("client_id", cids);
    await admin.from("products").delete().eq("owner_id", id);
    await admin.from("clients").delete().eq("owner_id", id);
    await admin.from("change_channels").delete().eq("owner_id", id);
    await admin.from("change_log").delete().eq("owner_id", id);
    const { error } = await admin.auth.admin.deleteUser(id);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", id);
    check("limpieza: el negocio de prueba ya no existe", !error && (count ?? 0) === 0, error?.message);
  }
  const bad = rows.filter((r) => !r).length;
  console.log(`\n${rows.length - bad}/${rows.length} pasan.`);
  process.exit(bad ? 1 : 0);
}
