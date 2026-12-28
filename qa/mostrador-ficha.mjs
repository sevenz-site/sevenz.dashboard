// THE MOSTRADOR'S FICHA HAS NOTHING TO EDIT, FLAG OR TRASH — owner, 2026-12-27: «Cliente Mostrador no
// debe poder marcarse como mala paga, mostrar puntaje de crédito, editar o mover a papelera (desaparece
// botón "more" en la parte superior derecha)».
//
// A throwaway VE business in DEV with a Mostrador and two named clients. At each width:
//   - the Mostrador's ficha has no «Más» button, no mala paga control, no credit score and no photo
//     button; a named client's ficha keeps all four;
//   - in Clientes, holding (right-click) the Mostrador's card opens no menu; a named client's does,
//     with «Editar» and «Mover a papelera»; at 1280 the score column says «—» for the Mostrador.
// Then the server: updateClient, flagClient, trashClient and setClientProfilePicture, called straight
// with the owner's session, refuse the Mostrador and leave it as it was; the same calls on a named
// client still work (which proves the calls themselves are well formed).
//
//   node qa/mostrador-ficha.mjs [--ancho=375] [--solo-servidor]
//
// NEEDS THE SERVER (QA_BASE_URL, localhost only) AND GOOGLE CHROME INSTALLED.
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cookieDeDueno, idDeLaAccion } from "./server-action.mjs";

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

const rows = [];
function check(name, pass, detail = "") {
  rows.push(!!pass);
  if (!pass && globalThis.__dump) globalThis.__dump();
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}
const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Chrome over CDP, with Node's own WebSocket: no dependency ──────────
const CHROME = process.env.QA_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
let chrome, ws;
let seq = 0;
const pending = new Map();
// With a ceiling: a lost answer hung this suite for ten minutes with nothing on screen (2026-12-27).
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  const timer = setTimeout(() => { pending.delete(id); rej(new Error(`Chrome no contestó ${method} en 45 s`)); }, 45000);
  pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
  ws.send(JSON.stringify({ id, method, params }));
});
async function openBrowser() {
  // PORT 0: Chrome picks a free one and writes it in DevToolsActivePort. A fixed port, as the other
  // suites use, can already belong to another session's Chrome, and then this suite drives THAT
  // browser: on 2026-12-27 it hung on Network.setCookie, twice, ten minutes each.
  const dir = join(tmpdir(), `sevenz-mostrador-${Date.now()}`);
  chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  let page;
  for (let i = 0; i < 240 && !page; i++) {
    try {
      const port = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
      page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
    } catch {}
    if (!page) await sleep(250);
  }
  if (!page) throw new Error("Chrome no abrió");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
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
  const shot = join(tmpdir(), "mostrador-fallo.png");
  writeFileSync(shot, Buffer.from((await send("Page.captureScreenshot")).data, "base64"));
  const seen = await evaluate("[...document.querySelectorAll('h1,h2,button,a,input,label,[role=option],[role=dialog] p')].filter(e=>e.getClientRects().length).map(e=>e.tagName.toLowerCase()+':'+(e.getAttribute('aria-label')||e.textContent||e.placeholder||e.name||'').trim().replace(/\\s+/g,' ').slice(0,60)).join(' | ').slice(0,2500)");
  throw new Error(`no llegó «${what}» en ${await where()}\n   captura: ${shot}\n   se ve: ${seen}`);
}
async function open(url) {
  await send("Page.navigate", { url: BASE + url });
  await sleep(500);
  // Not «readyState === complete»: on 2026-12-27 a ficha drawn in full stayed «interactive» past the
  // 25 s, with something still loading behind it. The path and a heading are what this suite needs.
  await until(`cargar ${url}`, `location.pathname === ${JSON.stringify(url.split("?")[0])} && !!document.querySelector('main h1, main h2, h1')`);
  await sleep(1200);
}
// What the ficha offers, read from the page: the «Más» trigger, the flag control, the score title and
// the photo button. The trigger's accessible name is its sr-only «Más opciones».
const fichaOffers = () => evaluate(`(() => {
  const vis = (e) => e.getClientRects().length > 0;
  const btns = [...document.querySelectorAll('button')].filter(vis);
  const text = document.body.innerText;
  return {
    mas: btns.some((b) => b.title === 'Más' || /Más opciones/.test(b.textContent)),
    malaPaga: /Marcar como mala paga|Desmarcar como mala paga/.test(text),
    puntaje: /Puntaje de crédito/.test(text),
    foto: btns.some((b) => /(Cambiar la|Agregar una) foto de/.test(b.getAttribute('aria-label') || '')),
    vacioMostrador: text.includes('Las ventas sin cliente aparecen aquí'),
    vacioNormal: text.includes('Para registrar una transacción selecciona'),
  };
})()`);
// Right-clicks (the web's «hold») the list card or row that holds `name`, and says whether a menu
// opened and what it offers. The gesture's listeners sit on the card's own element, so the event is
// fired on the innermost element whose text is the name, and bubbles up to it.
const holdMenu = (name) => evaluate(`(async () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise((r) => setTimeout(r, 300));
  const leaf = [...document.querySelectorAll('main *')].filter((e) => e.getClientRects().length && e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(name)})[0];
  if (!leaf) return { found: false };
  const r = leaf.getBoundingClientRect();
  leaf.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5, button: 2 }));
  // Up to 3 s for the menu, the same wait for both cards: a slow machine must not turn «no menu»
  // into a pass for the Mostrador (700 ms missed a named client's menu on 2026-12-27).
  let menu = null;
  for (let t = 0; t < 30 && !menu; t++) {
    await new Promise((res) => setTimeout(res, 100));
    menu = document.querySelector('[role=menu]');
  }
  const items = menu ? [...menu.querySelectorAll('[role=menuitem]')].map((i) => i.textContent.trim()) : [];
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return { found: true, open: !!menu, items };
})()`);

const tag = Date.now().toString(36);
const owners = [];
try {
  const email = `zz-mostrador-${tag}@example.com`;
  const u = must(await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ QA mostrador", first_name: "Rosa", last_name: "QA", country: "VE", whatsapp: "584140000004" } }), "createUser").user;
  owners.push(u.id);
  must(await admin.from("owners").update({ country: "VE", welcome_completed_at: new Date().toISOString() }).eq("id", u.id), "owners");
  must(await admin.from("owner_exchange_settings").upsert({ owner_id: u.id, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
  const [mostrador] = must(await admin.from("clients").insert({ owner_id: u.id, name: "Mostrador", is_walk_in: true }).select("id"), "mostrador");
  const named = must(await admin.from("clients").insert([
    { owner_id: u.id, name: "ZZ Pedro QA", document_id: "31000001", document_type: "V", whatsapp: "584121100001" },
    { owner_id: u.id, name: "ZZ Luis QA", document_id: "31000002", document_type: "V", whatsapp: "584121100002" },
  ]).select("id, name"), "clientes");
  // A normal client with no history, to check its empty history still names «Abonar» and «Vender».
  const [ana] = must(await admin.from("clients").insert({ owner_id: u.id, name: "ZZ Ana QA", document_id: "31000003", document_type: "V" }).select("id"), "cliente sin historial");
  const pedro = named.find((c) => c.name === "ZZ Pedro QA");
  const luis = named.find((c) => c.name === "ZZ Luis QA");
  const day = (d) => new Date(Date.now() - d * 86400000).toISOString();
  for (const c of named) {
    must(await admin.from("movements").insert({ client_id: c.id, created_by: u.id, type: "charge", amount: 40, currency: "USD", plazo_dias: 15, source: "manual", created_at: day(10) }), "fiado");
    await admin.rpc("recalc_client_running_balance", { p_client_id: c.id });
  }

  const cookie = await cookieDeDueno(env, u.id);
  await openBrowser();
  for (const part of cookie.split("; ")) {
    const i = part.indexOf("=");
    await send("Network.setCookie", { name: part.slice(0, i), value: part.slice(i + 1), url: BASE });
  }
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='nextjs-portal{display:none!important}';document.head.appendChild(s)})" });

  for (const width of process.argv.includes("--solo-servidor") ? [] : WIDTHS) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width < 768 ? 812 : 900, deviceScaleFactor: 1, mobile: width < 768 });
    await open(`/clients/${mostrador.id}`);
    await until("la ficha del Mostrador", "/Mostrador/.test(document.body.innerText)");
    const m = await fichaOffers();
    check(`${width}px · ficha del Mostrador · sin botón «Más»`, !m.mas);
    check(`${width}px · ficha del Mostrador · sin «Marcar como mala paga»`, !m.malaPaga);
    check(`${width}px · ficha del Mostrador · sin «Puntaje de crédito»`, !m.puntaje);
    check(`${width}px · ficha del Mostrador · la foto no se cambia`, !m.foto);
    await until("el historial vacío del Mostrador", "/Todavía no hay transacciones registradas/.test(document.body.innerText)");
    const mv = await fichaOffers();
    check(`${width}px · ficha del Mostrador · el historial vacío dice «Las ventas sin cliente aparecen aquí»`, mv.vacioMostrador && !mv.vacioNormal, JSON.stringify({ nuevo: mv.vacioMostrador, viejo: mv.vacioNormal }));

    await open(`/clients/${ana.id}`);
    await until("el historial vacío de Ana", "/Todavía no hay transacciones registradas/.test(document.body.innerText)");
    const a = await fichaOffers();
    check(`${width}px · ficha de un cliente normal sin historial · sigue nombrando «Abonar» y «Vender»`, a.vacioNormal && !a.vacioMostrador, JSON.stringify({ nuevo: a.vacioMostrador, viejo: a.vacioNormal }));

    await open(`/clients/${pedro.id}`);
    await until("la ficha de Pedro", "/Puntaje de crédito/.test(document.body.innerText)");
    const p = await fichaOffers();
    check(`${width}px · ficha de un cliente normal · conserva «Más», mala paga, puntaje y foto`, p.mas && p.malaPaga && p.puntaje && p.foto, JSON.stringify(p));

    await open("/clients");
    await until("la lista con el Mostrador", "/Mostrador/.test(document.querySelector('main')?.innerText ?? '') && /ZZ Pedro QA/.test(document.querySelector('main')?.innerText ?? '')");
    // PEDRO FIRST, retried until his menu opens. Before the page hydrates NO card has a menu, so
    // «the Mostrador opens none» would pass for the wrong reason; a named client's menu opening is
    // the proof that the list is live (on 2026-12-27, at 375 on a machine short of memory, it was not
    // yet after 3 s).
    let hp = { open: false };
    for (let t = 0; t < 8 && !hp.open; t++) {
      hp = await holdMenu("ZZ Pedro QA");
      if (!hp.open) await sleep(1500);
    }
    check(`${width}px · Clientes · un cliente normal sí abre su menú, con «Editar» y «Mover a papelera»`, hp.open && hp.items.includes("Editar") && hp.items.includes("Mover a papelera"), JSON.stringify(hp));
    const hm = await holdMenu("Mostrador");
    check(`${width}px · Clientes · mantener pulsado el Mostrador no abre menú`, hp.open && hm.found && !hm.open, hp.open ? JSON.stringify(hm) : "sin probar: la lista no abrió el menú de Pedro");
    if (width >= 1280) {
      const cells = await evaluate(`(() => {
        const row = (n) => [...document.querySelectorAll('tr')].find((r) => r.getClientRects().length && r.innerText.includes(n));
        const head = [...document.querySelectorAll('th')].findIndex((t) => /Puntaje/.test(t.textContent));
        const cell = (n) => { const r = row(n); return r && head >= 0 ? r.children[head]?.innerText.trim() : null; };
        return { head, mostrador: cell('Mostrador'), pedro: cell('ZZ Pedro QA') };
      })()`);
      check(`${width}px · Clientes · la columna del puntaje dice «—» en el Mostrador y una cifra en Pedro`, cells.mostrador === "—" && /\d/.test(cells.pedro ?? ""), JSON.stringify(cells));
    }
  }

  // ── The server refuses the Mostrador, and still serves a named client ──
  const page = `/clients/${pedro.id}`;
  const ids = {};
  for (const n of ["updateClient", "flagClient", "trashClient", "setClientProfilePicture"]) ids[n] = await idDeLaAccion(BASE, page, n, cookie);
  const callJson = async (n, args) => (await fetch(BASE + page, { method: "POST", headers: { "Next-Action": ids[n], "Content-Type": "text/plain;charset=UTF-8", Cookie: cookie }, body: JSON.stringify(args), signal: AbortSignal.timeout(90000) })).text();
  // A (prevState, formData) action, encoded the way React sends it: the FormData's fields carry the
  // reference's number as a prefix, «_1_» (react-server-dom processReply: formFieldPrefix + "_" + id + "_"),
  // and the root «0» goes LAST. The server reads the multipart as a stream and builds the FormData
  // the moment the root arrives: sent first, the action got an empty one («Cliente inválido.»).
  const callForm = async (n, fields) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(`_1_${k}`, v);
    fd.append("0", JSON.stringify([{ error: null, success: false }, "$K1"]));
    const res = await fetch(BASE + page, { method: "POST", headers: { "Next-Action": ids[n], Cookie: cookie }, body: fd, signal: AbortSignal.timeout(90000) });
    const t = await res.text();
    return t;
  };
  const LOCKED = "El cliente Mostrador no se puede editar, marcar ni mover a la papelera.";
  const answer = (t) => (t.split("\n").find((l) => /^1:/.test(l)) ?? t.slice(0, 120)).slice(0, 160);
  const row = async (id) => must(await admin.from("clients").select("name, is_flagged, trashed_at, profile_picture_path").eq("id", id).single(), "cliente");

  let r = await callForm("updateClient", { client_id: mostrador.id, name: "ZZ Hackeado", document_id: "12345678", document_type: "V", whatsapp: "", address: "" });
  let after = await row(mostrador.id);
  check("servidor · updateClient rechaza el Mostrador y no cambia su nombre", r.includes(LOCKED) && after.name === "Mostrador", `nombre: ${after.name}`);
  r = await callForm("flagClient", { client_id: mostrador.id, reason: "ZZ prueba" });
  after = await row(mostrador.id);
  const flags = must(await admin.from("client_flags").select("id").eq("client_id", mostrador.id), "flags");
  check("servidor · flagClient rechaza el Mostrador: ni marca ni fila en client_flags", r.includes(LOCKED) && !after.is_flagged && flags.length === 0);
  r = await callJson("trashClient", [mostrador.id]);
  after = await row(mostrador.id);
  check("servidor · trashClient rechaza el Mostrador y sigue fuera de la papelera", r.includes(LOCKED) && after.trashed_at === null);
  r = await callJson("setClientProfilePicture", [mostrador.id, `${u.id}/zz-foto.webp`]);
  after = await row(mostrador.id);
  check("servidor · setClientProfilePicture rechaza el Mostrador", r.includes(LOCKED) && after.profile_picture_path === null);

  r = await callForm("updateClient", { client_id: pedro.id, name: "ZZ Pedro QA editado", document_id: "31000001", document_type: "V", whatsapp: "584121100001", address: "" });
  check("servidor · updateClient sigue editando a un cliente normal", (await row(pedro.id)).name === "ZZ Pedro QA editado", answer(r));
  r = await callForm("flagClient", { client_id: pedro.id, reason: "ZZ prueba" });
  check("servidor · flagClient sigue marcando a un cliente normal", (await row(pedro.id)).is_flagged === true, answer(r));
  r = await callJson("trashClient", [luis.id]);
  check("servidor · trashClient sigue moviendo a la papelera a un cliente normal", (await row(luis.id)).trashed_at !== null, answer(r));

  // Another owner's client is refused as before, not let through by the new check.
  r = await callJson("trashClient", ["00000000-0000-0000-0000-000000000000"]);
  check("servidor · un id ajeno sigue rechazado", /Cliente inválido/.test(r), answer(r));
} catch (e) {
  check("la prueba terminó", false, e.message);
} finally {
  chrome?.kill();
  for (const id of owners) {
    const cids = (must(await admin.from("clients").select("id").eq("owner_id", id), "clients") ?? []).map((c) => c.id);
    if (cids.length) {
      await admin.from("movements").delete().in("client_id", cids);
      await admin.from("client_flags").delete().in("client_id", cids);
    }
    await admin.from("clients").delete().eq("owner_id", id);
    await admin.from("change_channels").delete().eq("owner_id", id);
    await admin.from("change_log").delete().eq("owner_id", id);
    const { error } = await admin.auth.admin.deleteUser(id);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", id);
    check("limpieza: el negocio de prueba ya no existe", !error && (count ?? 0) === 0, error?.message);
  }
  const bad = rows.filter((x) => !x).length;
  console.log(`\n${rows.length - bad}/${rows.length} pasan.`);
  process.exit(bad ? 1 : 0);
}
