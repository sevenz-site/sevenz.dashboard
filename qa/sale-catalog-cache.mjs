// THE SALE'S PRODUCTS ARE SEARCHED ON THE PHONE — owner's rule of 2026-12-22 (CLAUDE.md, «LA BÚSQUEDA
// DE PRODUCTOS SE HACE EN EL TELÉFONO, NUNCA EN EL SERVIDOR»).
//
// What it walks, in a real headless Chrome against the local server (`QA_BASE_URL`) and the DEV
// branch, with a throwaway business «ZZ QA caché» deleted at the end:
//   1. Opening the app on another screen loads the catalogue into the phone (no sale opened).
//   2. In the sale, typing, a typo, the pages and a category chip send NO server action.
//   3. A price changed on another device reaches the cart and is SAID, and a trashed product too.
//   4. A shared phone keeps one business's copy; signing out leaves none.
//
//   npm run qa:catalogo-en-el-telefono [-- --ancho=375] [--esperar-caducidad] [--latencia=300]   (caducidad adds 5½ minutes per width)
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
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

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
async function open(url) {
  await send("Page.navigate", { url: BASE + url });
  await sleep(500);
  await until(`cargar ${url}`, "document.readyState === 'complete' && !!document.querySelector('main,h1,h2,button')");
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


const FLOW = /^\/ventas\/nueva/;
let actions = [];
let saleRenders = 0;
function onRequest(p) {
  const h = p.request?.headers ?? {};
  const action = h["Next-Action"] ?? h["next-action"];
  if (action && p.request.method === "POST") actions.push({ at: Date.now(), url: p.request.url });
  // A render of the sale asked by the router (prefetch or navigation), not its static files.
  if (/\/ventas\/nueva(\?|$)/.test(p.request.url) && (h.RSC ?? h.rsc)) saleRenders += 1;
}
const KEY = (owner) => `sevenz:catalogo-venta:v1:${owner}`;
const stored = (owner) => evaluate(`(() => { try { const v = JSON.parse(localStorage.getItem(${JSON.stringify(KEY(owner))}) || "null"); return v ? { bytes: localStorage.getItem(${JSON.stringify(KEY(owner))}).length, n: v.productos.length, names: v.productos.map((p) => p.name), price: Object.fromEntries(v.productos.map((p) => [p.name, p.producto.retail?.base ?? null])) } : null; } catch { return null; } })()`);
const rowsOnScreen = () => evaluate(`[...document.querySelectorAll('button[aria-label^="Agregar "]')].filter((e) => e.getClientRects().length).map((e) => e.getAttribute('aria-label').slice(8))`);
const searchBox = 'input[placeholder="Buscar producto"]';
// Taps into the sale and watches it frame by frame: was a loading screen drawn after the tap, and
// when did the first product row land.
async function enterSale() {
  await evaluate(`(() => {
    document.querySelectorAll('[aria-busy="true"]').forEach((e) => e.setAttribute('data-qa-antes', '1'));
    window.__qa = { skeleton: false, t0: performance.now(), rows: null };
    const look = () => {
      if (document.querySelector('[aria-busy="true"]:not([data-qa-antes])')) window.__qa.skeleton = true;
      if (location.pathname === '/ventas/nueva' && document.querySelector('button[aria-label^="Agregar "]')) window.__qa.rows = Math.round(performance.now() - window.__qa.t0);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    return true;
  })()`);
  await visit("/ventas/nueva");
  await until("las filas de productos", `document.querySelectorAll('button[aria-label^="Agregar "]').length > 0`, 15000);
  await sleep(300);
  return evaluate("window.__qa");
}

// A STATIC CHECK FIRST: no server action searches products for the sale any more.
{
  const actionsFile = readFileSync("app/(app)/ventas/actions.ts", "utf8");
  const step = readFileSync("components/dashboard/paso-producto.tsx", "utf8");
  check("ninguna acción de servidor busca productos para la venta", !/export async function buscarProductosParaVenta/.test(actionsFile) && !/buscarProductosParaVenta\(/.test(step));
}

const tag = Date.now().toString(36);
const owners = [];
try {
  const email = `zz-cache-${tag}@example.com`;
  const u = must(await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ QA caché", first_name: "Rosa", last_name: "QA", country: "VE", whatsapp: "584140000002" } }), "createUser").user;
  owners.push(u.id);
  // The welcome carousel (b1c88f0c) covers every screen of a new owner until it is seen.
  must(await admin.from("owners").update({ country: "VE", welcome_completed_at: new Date().toISOString() }).eq("id", u.id), "owners");
  must(await admin.from("owner_exchange_settings").upsert({ owner_id: u.id, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
  const cat = must(await admin.from("product_categories").insert({ owner_id: u.id, name: "ZZ Víveres" }).select("id").single(), "categoría").id;
  const base = { owner_id: u.id, base_currency: "USD", base_currency_retail: "USD", cost: 1, cost_currency: "USD", published_retail: true, published_wholesale: false, stock_opening: 500 };
  const fillers = Array.from({ length: 22 }, (_, i) => ({ ...base, name: `ZZ jabón ${String(i + 1).padStart(2, "0")}`, price_retail: 3 }));
  must(await admin.from("products").insert(fillers), "productos de relleno");
  const flour = must(await admin.from("products").insert({ ...base, name: "ZZ Harina PAN", price_retail: 2, category_id: cat }).select("id").single(), "harina").id;
  const rice = must(await admin.from("products").insert({ ...base, name: "ZZ Arroz Mary", price_retail: 1.5, category_id: cat }).select("id").single(), "arroz").id;
  must(await admin.from("products").insert({ ...base, name: "ZZ Pasta Primor", price_retail: 1.2, category_id: cat }), "pasta");
  must(await admin.from("clients").insert({ owner_id: u.id, name: "ZZ Pedro", document_id: "12345679", document_type: "V", whatsapp: "584121110001" }), "cliente");

  const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email }), "generateLink");
  const { session } = must(await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }), "verifyOtp");
  const value = "base64-" + Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const name = `sb-${ref}-auth-token`;
  const cookies = value.length <= 3180 ? [[name, value]] : Array.from({ length: Math.ceil(value.length / 3180) }, (_, i) => [`${name}.${i}`, value.slice(i * 3180, (i + 1) * 3180)]);

  await openBrowser();
  for (const [n, v] of cookies) await send("Network.setCookie", { name: n, value: v, url: BASE });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='nextjs-portal{display:none!important}';document.head.appendChild(s)})" });

  for (const width of WIDTHS) {
    const phone = width < 768;
    await send("Emulation.setDeviceMetricsOverride", { width, height: phone ? 812 : 800, deviceScaleFactor: 1, mobile: phone });
    // Restore the prices a previous width changed.
    must(await admin.from("products").update({ price_retail: 2, trashed_at: null }).in("id", [flour, rice]), "precios de vuelta");
    // What the catalogue holds now: a previous width created its own «ZZ Café».
    const { count: TOTAL } = await admin.from("products").select("id", { count: "exact", head: true }).eq("owner_id", u.id).is("trashed_at", null);
    try {
      // ── 1. Preloaded without opening the sale. A foreign business's copy is planted first. ──
      await open("/clients");
      await evaluate(`(localStorage.clear(), localStorage.setItem(${JSON.stringify(KEY("00000000-0000-0000-0000-000000000000"))}, '{"completo":true,"productos":[],"monedasDelLibro":[]}'), true)`);
      await open("/clients");
      await until("la copia del catálogo en el teléfono", `!!localStorage.getItem(${JSON.stringify(KEY(u.id))})`, 30000);
      const first = await stored(u.id);
      check(`${width}px · al abrir la app en Clientes, el catálogo queda en el teléfono sin abrir la venta`, first?.n === TOTAL, `${first?.n} de ${TOTAL} productos, ${first?.bytes} caracteres guardados`);
      const foreign = await evaluate(`localStorage.getItem(${JSON.stringify(KEY("00000000-0000-0000-0000-000000000000"))})`);
      check(`${width}px · un teléfono compartido no guarda la copia de otro negocio`, foreign === null);

      // ── 2. The sale draws at once and searches on the phone ──
      // The sale opens WHOLE, with no loading screen (owner, 2026-12-22: «debes cargar el flujo
      // completo al abrir la aplicación y mantenerlo hasta cerrarla»). A frame-by-frame watcher
      // notes any loading screen that appears after the tap, and when the first row lands.
      await sleep(4000);
      const entrada = await enterSale();
      check(`${width}px · la venta dibuja sus productos al entrar`, entrada?.rows != null, `${entrada?.rows} ms desde el toque hasta la primera fila`);
      check(`${width}px · la venta abre sin pantalla de carga`, entrada && !entrada.skeleton, entrada?.skeleton ? "salió el esqueleto de carga" : "directa");
      await sleep(3000);
      actions = [];
      const page1 = await rowsOnScreen();
      check(`${width}px · la lista va de 10 en 10`, page1.length === 10, `${page1.length} filas`);
      await click("Siguiente");
      await click("Siguiente");
      const page3 = await rowsOnScreen();
      check(`${width}px · la tercera página trae los ${TOTAL - 20} que quedan`, page3.length === TOTAL - 20, page3.join(", "));
      await type(searchBox, "harrina");
      await sleep(400);
      const typo = await rowsOnScreen();
      check(`${width}px · «harrina» encuentra la harina (búsqueda tolerante)`, typo[0] === "ZZ Harina PAN", typo.join(", "));
      await type(searchBox, "");
      await sleep(300);
      await click("ZZ Víveres");
      await sleep(300);
      const chip = await rowsOnScreen();
      check(`${width}px · el chip de categoría filtra en el teléfono`, chip.length === 3 && chip.every((n) => /Harina|Arroz|Pasta/.test(n)), chip.join(", "));
      await click("Todas");
      await sleep(300);
      check(`${width}px · buscar, paginar y filtrar no llaman al servidor`, actions.length === 0, `${actions.length} acciones de servidor`);

      // ── 3. A price changed elsewhere reaches the cart and is said ──
      await tap(`document.querySelector('button[aria-label="Agregar ZZ Harina PAN"]')`, "agregar harina");
      await until("el carrito", `/Ir a pago/.test(document.body.innerText)`);
      await type(searchBox, "arroz");
      await sleep(400);
      await tap(`document.querySelector('button[aria-label="Agregar ZZ Arroz Mary"]')`, "agregar arroz");
      await until("el carrito con dos", `/Ir a pago/.test(document.body.innerText) && /ZZ Arroz Mary/.test(document.body.innerText)`);
      // A product created from the sale goes into the phone's copy at once (`addToSaleCatalog`).
      const nuevo = `ZZ Café ${width}`;
      await click("Crear");
      await type("#qp-nombre", nuevo);
      await type("#qp-precio", "4");
      await tap(FIND("Agregar $"), "Agregar del producto rápido");
      await until("el producto nuevo en el carrito", `/Ir a pago/.test(document.body.innerText) && document.body.innerText.includes(${JSON.stringify(nuevo)})`, 20000);
      await until("el producto nuevo en la copia", `(JSON.parse(localStorage.getItem(${JSON.stringify(KEY(u.id))}) || "{}").productos ?? []).some((p) => p.name === ${JSON.stringify(nuevo)})`, 15000)
        .then(() => check(`${width}px · un producto creado en la venta entra en la copia del teléfono`, true, nuevo))
        .catch((e) => check(`${width}px · un producto creado en la venta entra en la copia del teléfono`, false, e.message));
      await type(searchBox, "cafe");
      await sleep(400);
      const found = await rowsOnScreen();
      check(`${width}px · y se encuentra buscándolo`, found.includes(nuevo), found.join(", "));
      await type(searchBox, "");
      await sleep(300);
      must(await admin.from("products").update({ price_retail: 2.5 }).eq("id", flour), "sube la harina");
      must(await admin.from("products").update({ trashed_at: new Date().toISOString() }).eq("id", rice), "arroz a la papelera");
      // Two ways the phone learns of it: the change channel of migration 294, within seconds; or,
      // without it, on returning to the app, at most once a minute. The warnings last 8 s, so they
      // are watched from the moment of the change, not looked for after the minute (which is how this
      // read «sin aviso» on 2026-12-27, the day 294 reached DEV and the warning came in 3 s).
      const tCambio = Date.now();
      let toast = null, gone = "", nudged = false;
      while (Date.now() - tCambio < 85000 && !(toast && gone)) {
        const all = await evaluate(`[...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText).join(' | ')`);
        toast ??= all.match(/El precio de ZZ Harina PAN cambió a [^|]*/)?.[0] ?? null;
        if (/ZZ Arroz Mary ya no está en tu catálogo/.test(all)) gone = all;
        if (!nudged && Date.now() - tCambio > 61000) {
          nudged = true;
          await evaluate("document.dispatchEvent(new Event('visibilitychange')), true");
        }
        await sleep(250);
      }
      check(`${width}px · un precio cambiado en otro aparato se avisa`, !!toast && /2,50/.test(toast), toast ? `${toast} (a los ${Math.round((Date.now() - tCambio) / 1000)} s)` : "sin aviso");
      check(`${width}px · un producto que salió del catálogo se avisa`, /ZZ Arroz Mary ya no está en tu catálogo/.test(gone), gone.slice(0, 200));
      const cart = await evaluate("document.querySelector('main')?.innerText ?? ''");
      check(`${width}px · la línea del carrito ya enseña el precio nuevo`, /2,50/.test(cart), (cart.match(/ZZ Harina PAN[\s\S]{0,80}/) ?? [""])[0].replace(/\s+/g, " "));

      // ── KEPT WHILE THE APP IS OPEN: leaving the sale and coming back is still direct, and with
      // `--esperar-caducidad` also after the five minutes a full prefetch lives (staleTimes.static).
      for (const [cuando, espera] of [["al volver a entrar", 4000], ...(process.argv.includes("--esperar-caducidad") ? [["pasados los 5 minutos de la precarga", 330000]] : [])]) {
        await visit("/clients");
        await sleep(1500);
        saleRenders = 0;
        await sleep(espera);
        const asked = saleRenders;
        const otra = await enterSale();
        check(`${width}px · la venta abre sin pantalla de carga ${cuando}`, otra && !otra.skeleton && otra.rows != null, `${otra?.skeleton ? "salió el esqueleto de carga" : `${otra?.rows} ms hasta la primera fila`}; la venta se pidió ${asked} ${asked === 1 ? "vez" : "veces"} al servidor durante la espera`);
        // Keeping it alive must not cost a render every 30 seconds: one per 5 minutes is the price.
        if (espera > 60000) check(`${width}px · mantenerla viva no la pide al servidor de más`, asked <= 3, `${asked} en ${Math.round(espera / 1000)} s`);
      }

      // ── AND AFTER SAVING A SALE: the save calls `revalidatePath`, which drops the prefetched
      // sale; the next one has to open direct too, because that is when the next customer is waiting.
      await tap(`document.querySelector('button[aria-label="Agregar ZZ Harina PAN"]')`, "agregar harina");
      await until("el carrito", `/Ir a pago/.test(document.body.innerText)`);
      await click("Ir a pago");
      await click("De contado");
      await tap(`document.querySelector("#pago-metodo-USD")`, "método de pago");
      await sleep(300);
      await click("Efectivo");
      await sleep(300);
      await click("Continuar");
      await until("el cliente", `document.body.innerText.includes("Información del cliente")`);
      await type("input[placeholder^='Buscar']", "ZZ Pedro");
      await click("ZZ Pedro");
      await click("Finalizar");
      await until("la venta guardada", `/^\\/ventas\\/[0-9a-f-]{36}/.test(location.pathname)`, 25000);
      await sleep(4000);
      const tras = await enterSale();
      check(`${width}px · después de guardar una venta, la siguiente abre sin pantalla de carga`, tras && !tras.skeleton && tras.rows != null, tras?.skeleton ? "salió el esqueleto de carga" : `${tras?.rows} ms hasta la primera fila`);
    } catch (e) {
      check(`${width}px · se pudo recorrer`, false, e.message);
    }
  }

  // ── 4. Signing out leaves no copy (the sidebar's «Cerrar sesión», on the web) ──
  try {
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await open("/clients");
    await until("la copia", `!!localStorage.getItem(${JSON.stringify(KEY(u.id))})`, 30000);
    await click("Cerrar sesión");
    await click("Solo en este dispositivo");
    await until("la página de entrada", "location.pathname.startsWith('/login')", 20000);
    const left = await evaluate("Object.keys(localStorage).filter((k) => k.startsWith('sevenz:catalogo-venta:'))");
    check("1280px · cerrar sesión no deja productos guardados en el teléfono", left.length === 0, left.join(", "));
  } catch (e) {
    check("1280px · cerrar sesión se pudo recorrer", false, e.message);
  }
} catch (e) {
  check("la suite corrió entera", false, e.message);
} finally {
  chrome?.kill();
  for (const id of owners) {
    const cids = (must(await admin.from("clients").select("id").eq("owner_id", id), "clients") ?? []).map((c) => c.id);
    if (cids.length) await admin.from("movements").delete().in("client_id", cids);
    await admin.from("sales").delete().eq("owner_id", id);
    await admin.from("products").delete().eq("owner_id", id);
    await admin.from("product_categories").delete().eq("owner_id", id);
    await admin.from("clients").delete().eq("owner_id", id);
    const { error } = await admin.auth.admin.deleteUser(id);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", id);
    check("limpieza: el negocio de prueba ya no existe", !error && (count ?? 0) === 0, error?.message);
  }
  const bad = rows.filter((r) => !r).length;
  console.log(`\n${rows.length - bad}/${rows.length} pasan.`);
  process.exit(bad ? 1 : 0);
}
