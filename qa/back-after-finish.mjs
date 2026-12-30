// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) -- reads .env.local. IT WRITES: a throwaway business of
// its own, deleted at the end even if a check throws.
//
// NEEDS THE SERVER (`npm run dev`, or QA_BASE_URL) AND GOOGLE CHROME INSTALLED.
//
// A FINISHED REGISTRATION IS NEVER REOPENED BY THE PHONE'S «<» (owner's rule of 2026-12-19: «nunca
// debe reabrirse un flujo de registro o creación al regresar con el botón "<" del widget nativo»).
//
// It walks every flow on its real screens, in a real browser, finishes it, and then presses back
// until the history runs out. Reading the code cannot prove this: what comes back depends on the
// history entries the browser really holds. At the phone's width and at the web's.
//
//   npm run qa:atras-tras-registrar
//   npm run qa:atras-tras-registrar -- --solo=venta --ancho=375
import { createClient } from "@supabase/supabase-js";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import FLOWS, { edges, steps } from "./back-after-finish-flows.mjs";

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
const ONLY = arg("solo");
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
  chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${join(tmpdir(), `sevenz-atras-${Date.now()}`)}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank"], { stdio: "ignore" });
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
    // The browser's own «¿Salir del sitio?» (unsaved changes) freezes the page until it is answered.
    if (m.method === "Page.javascriptDialogOpening") return void send("Page.handleJavaScriptDialog", { accept: true });
    if (m.method === "Fetch.requestPaused") return void answerPaused(m.params);
    const p = m.id && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message));
    else p.res(m.result);
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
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
  const shot = join(tmpdir(), "atras-fallo.png");
  writeFileSync(shot, Buffer.from((await send("Page.captureScreenshot")).data, "base64"));
  const seen = await evaluate("[...document.querySelectorAll('h1,h2,button,a,input,label,[role=option],[role=dialog] p')].filter(e=>e.getClientRects().length).map(e=>e.tagName.toLowerCase()+':'+(e.getAttribute('aria-label')||e.textContent||e.placeholder||e.name||'').trim().replace(/\\s+/g,' ').slice(0,60)).join(' | ').slice(0,2500)");
  throw new Error(`no llegó «${what}» en ${await where()}\n   captura: ${shot}\n   se ve: ${seen}`);
}
const FIND = (text, scope = "button,a,[role=option],[role=menuitem],[role=radio],[role=checkbox],[role=combobox],label") => `(() => {
  const want = ${JSON.stringify(text)};
  const label = (e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\\s+/g, ' ').trim();
  const modal = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=listbox]')].filter((e) => e.getClientRects().length).pop();
  const els = [...(modal ?? document).querySelectorAll(${JSON.stringify(scope)})].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.disabled);
  return els.find((e) => label(e) === want) || els.find((e) => label(e).startsWith(want)) || els.find((e) => label(e).includes(want)) || null;
})()`;
// A REAL MOUSE, through the browser's own input: Radix menus ignore half of the invented events, and
// the history rules of a browser depend on the visitor having touched the page.
async function tap(expr, what) {
  await until(what, `!!${expr}`);
  await sleep(250);
  await learn();
  const p = await evaluate(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const t of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type: t, x: p.x, y: p.y, button: t === "mouseMoved" ? "none" : "left", clickCount: t === "mouseMoved" ? 0 : 1 });
  await sleep(350);
}
// WHAT THE FLOW LOOKS LIKE, learned while walking it: the first words of every one of its screens.
// The address alone does not tell: on the way out it passes over the closed ones with nothing
// drawn, and the question is what the shopkeeper SEES.
const SCREEN = "(document.querySelector('main')?.innerText ?? '').trim().replace(/\\s+/g, ' ').slice(0, 60)";
let flowScreens = new Set();
async function learn() {
  const s = await evaluate(`({ path: location.pathname, text: ${SCREEN} })`);
  if (FLOW.test(s.path) && s.text) flowScreens.add(s.text);
}
const click = (text) => tap(FIND(text), `botón ${text}`);
async function type(selector, value) {
  await until(`campo ${selector}`, `!!document.querySelector(${JSON.stringify(selector)})`);
  await evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getClientRects().length) ?? document.querySelector(${JSON.stringify(selector)});
    e.focus();
    Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)});
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(250);
}
async function upload(selector, name, text) {
  const file = join(mkdtempSync(join(tmpdir(), "atras-")), name);
  writeFileSync(file, text);
  await until(`campo ${selector}`, `!!document.querySelector(${JSON.stringify(selector)})`);
  const { root } = await send("DOM.getDocument");
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
  await send("DOM.setFileInputFiles", { nodeId, files: [file] });
  await sleep(500);
}
const path = (re) => until(`dirección ${re}`, `${re}.test(location.pathname + location.search)`);
async function open(url) {
  await send("Page.navigate", { url: BASE + url });
  await sleep(500);
  await until(`cargar ${url}`, "document.readyState === 'complete' && !!document.querySelector('main,h1,h2,button')");
  await sleep(1200);
}
async function reload() {
  await send("Page.reload");
  await sleep(500);
  await until("recargar", "document.readyState === 'complete' && !!document.querySelector('main')");
  await sleep(1200);
}
// Inside the app, like a tap on a link: a full page load would start another document and hide
// what the history of one visit does.
async function visit(href) {
  await evaluate(`window.next.router.push(${JSON.stringify(href)})`);
  const p = href.split("?")[0];
  await until(`ir a ${href}`, `location.pathname === ${JSON.stringify(p)}`);
  await sleep(900);
}

// A REQUEST ANSWERED BY THE SUITE, NOT BY THE SERVER: «Crear desde foto (AI)» sends each photo to the
// model, which is slow (one reading took 39 s and timed out on 2026-12-30) and spends the business's
// AI quota. What this suite checks is the history after «Finalizar», not the reading, so the walk
// answers /api/extract-productos with a fixed reading. `fake(null)` turns it off.
let faked = null;
async function fake(urlPattern, body) {
  faked = body == null ? null : { body: Buffer.from(JSON.stringify(body), "utf8").toString("base64") };
  if (faked) await send("Fetch.enable", { patterns: [{ urlPattern, requestStage: "Request" }] });
  else await send("Fetch.disable");
}
function answerPaused({ requestId }) {
  if (!faked) return void send("Fetch.continueRequest", { requestId });
  send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: faked.body });
}

const helpers = { evaluate, until, tap, click, type, upload, path, open, reload, visit, where, sleep, check, must, admin, fake };

// ── The screens that belong to a registration ──────────────────────────
const FLOW = /^\/(ventas\/nueva|abonos\/nuevo|clients\/nuevo|productos\/nuevo|productos\/importar-excel|productos\/crear-con-ai|productos\/[0-9a-f-]{36}\/editar|productos\/ordenes\/[^/]+\/registrar|productos\/promociones\/(nueva|[^/]+\/editar)|c\/[^/]+\/carrito|profile\/equipo\/nuevo)/;

// PRESS BACK UNTIL THE VISIT RUNS OUT, sampling the screen all the way: not only where each press
// lands, but anything of the flow that was painted on the way there.
async function backToTheStart(presses) {
  const trail = [];
  for (let i = 0; i < presses; i++) {
    const before = await where();
    // NEVER RETRIED: a press that leaves to another document loses its answer, and asking again
    // would press back twice.
    const seen = await evaluate(`new Promise((done) => {
      const seen = new Set(); const t0 = performance.now();
      const look = () => {
        seen.add(${SCREEN});
        if (performance.now() - t0 < 2200) requestAnimationFrame(look); else done([...seen]);
      };
      history.back(); requestAnimationFrame(look);
    })`, 0).catch(() => []);
    if (seen.length === 0) await sleep(2000);
    const after = await where();
    trail.push({ before, after, seen });
    if (after === before && i > 0) break;
    if (/^\/dashboard/.test(after)) break;
  }
  return trail;
}

// EVERY KIND OF FLOW CLOSES ITS SCREENS SOMEWHERE. A kind with no call is a flow that reopens, and
// no walk here would notice if nobody wrote its walk.
{
  const kinds = [...readFileSync("lib/navigation/finished-flows.ts", "utf8").split("FLOW_ROUTES: Record")[1].split("};")[0].matchAll(/^ {2}(\w+): \//gm)].map((m) => m[1]);
  const code = readdirSync("components", { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".tsx"))
    .map((d) => readFileSync(join(d.parentPath, d.name), "utf8"))
    .join("\n");
  const missing = kinds.filter((k) => !code.includes(`finishFlow("${k}"`));
  check("cada tipo de registro cierra sus pantallas al guardar", kinds.length >= 9 && missing.length === 0, missing.length ? `falta: ${missing.join(", ")}` : kinds.join(", "));
}

const tag = Date.now().toString(36);
const owners = [];
try {
  // ── Fixture ──────────────────────────────────────────────────────────
  const email = `zz-atras-${tag}@example.com`;
  const u = must(await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ QA atrás", first_name: "Rosa", last_name: "QA", country: "VE", whatsapp: "584140000001" } }), "createUser").user;
  owners.push(u.id);
  // The welcome carousel (migration 290) covers the app on a new owner's first visit: this
  // business has already seen it, or no flow could be walked.
  must(await admin.from("owners").update({ country: "VE", welcome_completed_at: new Date().toISOString() }).eq("id", u.id), "owners");
  must(await admin.from("owner_exchange_settings").upsert({ owner_id: u.id, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
  const product = must(await admin.from("products").insert({ owner_id: u.id, name: "ZZ harina", base_currency: "USD", base_currency_retail: "USD", price_retail: 2, cost: 1, cost_currency: "USD", published_retail: true, published_wholesale: false, stock_opening: 500 }).select("id").single(), "producto").id;
  const client = must(await admin.from("clients").insert({ owner_id: u.id, name: "ZZ Pedro", document_id: "12345678", document_type: "V", whatsapp: "584121110000" }).select("id").single(), "cliente").id;
  const debt = must(await admin.from("movements").insert({ client_id: client, type: "charge", amount: 500, currency: "USD", description: "ZZ nevera" }).select("id").single(), "fiado").id;
  // Two open fiados, so the payment offers to split by hand.
  must(await admin.from("movements").insert({ client_id: client, type: "charge", amount: 300, currency: "USD", description: "ZZ cocina" }), "segundo fiado");
  const catalog = must(await admin.from("catalog_share_links").insert({ owner_id: u.id }).select("token").single(), "enlace del catálogo").token;
  const order = async () => {
    const id = must(await admin.from("catalog_orders").insert({ owner_id: u.id, customer_name: "ZZ Carmen", customer_document: "7654321", customer_whatsapp: "584121119999", customer_whatsapp_raw: "04121119999" }).select("id").single(), "pedido").id;
    must(await admin.from("catalog_order_items").insert({ order_id: id, product_id: product, product_name: "ZZ harina", quantity: 2, unit_price: 2, currency: "USD", tier: "retail" }), "línea del pedido");
    return id;
  };

  const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email }), "generateLink");
  const { session } = must(await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }), "verifyOtp");
  const value = "base64-" + Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const name = `sb-${ref}-auth-token`;
  const cookies = value.length <= 3180 ? [[name, value]] : Array.from({ length: Math.ceil(value.length / 3180) }, (_, i) => [`${name}.${i}`, value.slice(i * 3180, (i + 1) * 3180)]);

  await openBrowser();
  for (const [n, v] of cookies) await send("Network.setCookie", { name: n, value: v, url: BASE });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='nextjs-portal{display:none!important}';document.head.appendChild(s)})" });

  const ctx = { ...helpers, owner: u.id, product, client, debt, order, catalog, tag };

  for (const width of WIDTHS) {
    const phone = width < 768;
    await send("Emulation.setDeviceMetricsOverride", { width, height: phone ? 812 : 800, deviceScaleFactor: 1, mobile: phone });
    for (const f of FLOWS) {
      if (ONLY && !ONLY.split(',').includes(f.key)) continue;
      try {
        flowScreens = new Set();
        await open("/dashboard");
        const from = await f.run({ ...ctx, width, phone });
        await sleep(1500);
        const done = await where();
        const trail = await backToTheStart(10);
        const reopened = trail.map((t) => t.after).find((p) => FLOW.test(p)) ?? trail.flatMap((t) => t.seen).find((s) => flowScreens.has(s));
        if (flowScreens.size === 0) throw new Error("no se aprendió ninguna pantalla del flujo: la comprobación no miraría nada");
        const route = [done, ...trail.map((t) => t.after)].map((p) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "…")).join(" ← ");
        check(`${width}px · ${f.name}: «<» no reabre el registro`, !reopened, reopened ? `REABRE ${reopened}\n      ${route}` : route);
        if (from) check(`${width}px · ${f.name}: el primer «<» lleva a donde se entró`, trail[0] && trail[0].after.split("?")[0] === from.split("?")[0], trail[0]?.after);
      } catch (e) {
        check(`${width}px · ${f.name}: se pudo recorrer`, false, e.message);
      }
    }
    for (const [key, walk, name] of [["bordes", edges, "los bordes"], ["pasos", steps, "los pasos"]]) {
      if (ONLY && !ONLY.split(",").includes(key)) continue;
      try {
        for (const [what, pass, detail] of await walk({ ...ctx, width, phone })) check(`${width}px · ${what}`, pass, detail);
      } catch (e) {
        check(`${width}px · ${name} se pudieron recorrer`, false, e.message);
      }
    }
  }
} catch (e) {
  check("la suite corrió entera", false, e.message);
} finally {
  chrome?.kill();
  // Everything hangs from this business, created by this run: by id, children first.
  for (const id of owners) {
    const cids = (must(await admin.from("clients").select("id").eq("owner_id", id), "clients") ?? []).map((c) => c.id);
    const oids = (must(await admin.from("catalog_orders").select("id").eq("owner_id", id), "orders") ?? []).map((c) => c.id);
    for (const t of ["layaways", "sale_returns", "promotions"]) await admin.from(t).delete().eq("owner_id", id);
    if (cids.length) await admin.from("movements").delete().in("client_id", cids);
    if (oids.length) await admin.from("catalog_order_items").delete().in("order_id", oids);
    await admin.from("sales").delete().eq("owner_id", id);
    if (oids.length) await admin.from("catalog_orders").delete().in("id", oids);
    await admin.from("products").delete().eq("owner_id", id);
    await admin.from("clients").delete().eq("owner_id", id);
    const { error } = await admin.auth.admin.deleteUser(id);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", id);
    check("limpieza: el negocio de prueba ya no existe", !error && (count ?? 0) === 0, error?.message);
  }
  const bad = rows.filter((r) => !r).length;
  console.log(`\n${rows.length - bad}/${rows.length} pasan.`);
  process.exit(bad ? 1 : 0);
}
