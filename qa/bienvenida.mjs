// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) -- reads .env.local. IT WRITES: throwaway accounts of its
// own, deleted at the end even if a check throws.
//
// NEEDS THE SERVER (`npm run dev`, or QA_BASE_URL), GOOGLE CHROME, AND MIGRATION 290 IN DEV.
//
// THE WAY IN (owner's request of 2026-12-20): the signup in three steps, and the welcome carousel
// the first time a new owner signs in.
//   · signup: an incomplete step does not advance, going back loses nothing, an e-mail that already
//     has an account stays on step 3, and the three steps travel together;
//   · carousel: every line fits on one line and nothing scrolls, from a 320px phone to the web; it is
//     remembered ON THE SERVER, so it does not come back; Colombia reads «plan separe»; whoever
//     finished the tour never sees it.
// No account is created through the form: that would send a real e-mail.
//
//   npm run qa:bienvenida            npm run qa:bienvenida -- --ancho=375
import { createClient } from "@supabase/supabase-js";
import { mkdtempSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
  }),
);
const REF = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
if (REF !== "vzqppwrwnmlbrxizskdh") {
  console.error(`ME NIEGO A CORRER. .env.local apunta a "${REF}", no a la rama dev.`);
  process.exit(1);
}
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) {
  console.error(`ME NIEGO A CORRER contra ${BASE}: solo un servidor local.`);
  process.exit(1);
}
const ONLY = Number(process.argv.find((a) => a.startsWith("--ancho="))?.split("=")[1]) || null;
const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0, total = 0;
const check = (name, pass, detail = "") => {
  total += 1;
  if (!pass) failed += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : `  — ${String(detail).slice(0, 300)}`}`);
};

const column = await admin.from("owners").select("welcome_completed_at").limit(1);
if (column.error) {
  console.error(`FALTA LA MIGRACIÓN 290 en dev: ${column.error.message}`);
  process.exit(1);
}

const owners = [];
async function owner(country) {
  const email = `zz-bienvenida-${Date.now().toString(36)}-${owners.length}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: "ZZ Bienvenida", first_name: "Rosa", last_name: "Prueba", country, whatsapp: country === "CO" ? "573000000001" : "584140000001" },
  });
  if (error) throw error;
  owners.push({ id: data.user.id, email });
  return owners.at(-1);
}

async function browser(width, height) {
  const port = 9100 + Math.floor(Math.random() * 300);
  const proc = spawn(process.env.QA_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "zz-bienvenida-"))}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {}
    if (!page) await sleep(250);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0;
  const pending = new Map(), posts = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); }
    else if (m.method === "Network.requestWillBeSent" && m.params.request.method === "POST") posts.push(m.params.request);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  for (const d of ["Page", "Network", "Runtime"]) await send(`${d}.enable`);
  const size = (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  await size(width, height);
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expr, ms = 60000) => {
    for (let t = 0; t < ms; t += 200) { if (await js(expr).catch(() => false)) return true; await sleep(200); }
    return false;
  };
  return {
    size, js, until, posts,
    text: () => js("document.body.innerText"),
    go: async (path) => { await send("Page.navigate", { url: BASE + path }); await sleep(400); await until("document.readyState==='complete'"); await sleep(1500); },
    click: async (label) => {
      const hit = await js(`(()=>{const e=[...document.querySelectorAll('button,a')].find(x=>x.getBoundingClientRect().height&&(x.getAttribute('aria-label')||x.textContent).trim()===${JSON.stringify(label)});if(!e)return false;e.click();return true})()`);
      if (!hit) throw new Error(`no está «${label}»`);
      await sleep(500);
    },
    type: (id, value) => js(`(()=>{const e=document.getElementById(${JSON.stringify(id)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`),
    login: async (email) => {
      const { data } = await admin.auth.admin.generateLink({ type: "magiclink", email });
      const { data: s, error } = await createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts).auth.verifyOtp({ type: "magiclink", token_hash: data.properties.hashed_token });
      if (error) throw error;
      const v = "base64-" + Buffer.from(JSON.stringify(s.session)).toString("base64url");
      const parts = v.length <= 3180 ? [v] : v.match(/.{1,3180}/g);
      for (let i = 0; i < parts.length; i++) await send("Network.setCookie", { name: `sb-${REF}-auth-token${parts.length > 1 ? `.${i}` : ""}`, value: parts[i], url: BASE });
    },
    close: async () => { await send("Browser.close").catch(() => {}); proc.kill(); },
  };
}

const step = "document.body.innerText.match(/\\d\\/[35] [^\\n]+/)?.[0]";

async function signup(width) {
  const known = await owner("VE");
  const b = await browser(width, 812);
  // Made up for this run and never printed.
  const password = `${randomBytes(6).toString("hex")}Aa1!`;
  try {
    await b.go("/signup");
    check(`${width} registro: «Iniciar sesión» arriba y el botón pegado abajo`, await b.js(`(()=>{const r=(t)=>[...document.querySelectorAll('a,button')].find(e=>e.textContent.trim()===t&&e.getBoundingClientRect().height)?.getBoundingClientRect();const l=r('Iniciar sesión'),c=r('Continuar');return l.bottom<70&&innerHeight-c.bottom<=48&&!/Ya tienes cuenta/.test(document.body.innerText)})()`));
    await b.click("Continuar");
    check(`${width} registro: el paso 1 vacío no avanza`, (await b.js(step)) === "1/3 Tu negocio", await b.js(step));
    await b.type("business_name", "Bodega ZZ");
    await b.type("whatsapp", "4145550101");
    await b.click("Continuar");
    check(`${width} registro: paso 2`, (await b.js(step)) === "2/3 Tus datos", await b.js(step));
    await b.type("first_name", "Rosa");
    await b.type("last_name", "Prueba");
    await b.click("Continuar");
    check(`${width} registro: sin «¿Cómo conociste Sevenz?» no avanza`, (await b.js(step)) === "2/3 Tus datos", await b.js(step));
    await b.js("document.getElementById('referral_source').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))");
    await sleep(500);
    await b.js("(()=>{const i=document.querySelector('[role=option]');for(const t of ['pointerdown','pointerup'])i.dispatchEvent(new PointerEvent(t,{bubbles:true}));i.click()})()");
    await sleep(400);
    await b.click("Continuar");
    check(`${width} registro: paso 3`, (await b.js(step)) === "3/3 Tu acceso", await b.js(step));
    await b.type("email", known.email);
    await b.type("password", password);
    await b.type("confirm_password", password);
    await b.js("history.back()");
    await sleep(600);
    check(`${width} registro: el atrás del teléfono vuelve un paso`, (await b.js(step)) === "2/3 Tus datos", await b.js(step));
    await b.click("Volver al paso anterior");
    const kept = await b.js("document.getElementById('business_name').value");
    check(`${width} registro: la flecha vuelve al 1 con lo escrito`, (await b.js(step)) === "1/3 Tu negocio" && kept === "Bodega ZZ", kept);
    await b.click("Continuar");
    await b.click("Continuar");
    await b.js("document.querySelector('form button[role=checkbox]').click()");
    await sleep(300);
    b.posts.length = 0;
    await b.click("Crear cuenta");
    await b.until("/ya tiene una cuenta/.test(document.body.innerText)", 20000);
    check(`${width} registro: un correo ya usado se queda en el 3`, (await b.js(step)) === "3/3 Tu acceso" && /Ir a iniciar sesión/.test(await b.text()), await b.js(step));
    const sent = b.posts.find((r) => r.url.endsWith("/signup"))?.postData ?? "";
    const missing = ["business_name", "country", "whatsapp", "first_name", "last_name", "referral_source", "email", "password"].filter((f) => !sent.includes(`${f}"`));
    check(`${width} registro: viajan los tres pasos`, sent && !missing.length, missing.join(", "));
  } finally {
    await b.close();
  }
}

const FITS = `(()=>{const lines=[...document.querySelectorAll('[data-linea],h1')].filter(e=>{const r=document.createRange();r.selectNodeContents(e);return new Set([...r.getClientRects()].map(x=>Math.round(x.top))).size>1}).map(e=>e.textContent);const d=document.documentElement;const out=[...document.querySelectorAll('main button')].filter(e=>e.getBoundingClientRect().bottom>innerHeight).map(e=>e.textContent);const img=[...document.querySelectorAll('main img')].find(i=>getComputedStyle(i).visibility!=='hidden');return [...lines,...out,d.scrollHeight>innerHeight||d.scrollWidth>innerWidth?'se desplaza':'',img?.naturalWidth?'':'sin ilustración'].filter(Boolean).join(' | ')})()`;

async function carousel(country, sizes) {
  const o = await owner(country);
  const b = await browser(...sizes[0]);
  try {
    await b.login(o.email);
    await b.go("/dashboard");
    check(`${country} carrusel: sale al entrar por primera vez, sin el menú detrás`, (await b.js(step)) === "1/5 Avisos de cobro" && (await b.js("document.querySelectorAll('nav').length")) === 0, await b.text());
    const said = [];
    for (let i = 1; i <= 5; i++) {
      said.push(await b.text());
      for (const [w, h] of sizes) {
        await b.size(w, h);
        await b.until("[...document.querySelectorAll('main img')].every(i=>i.complete)", 15000);
        await sleep(150);
        const bad = await b.js(FITS);
        check(`${country} ${w}x${h} pantalla ${i}: cada línea en un renglón y sin desplazar`, !bad, bad);
      }
      // The first screen asks for the notices: here they are left for later.
      if (i < 5) await b.click(i === 1 ? "Dejar para luego" : "Continuar");
    }
    check(`${country} carrusel: la palabra de su país`, country === "CO" ? /planes separe/.test(said[3]) && !/apartad/i.test(said[3]) : /apartados/.test(said[3]), said[3]);
    await b.js("history.back()");
    await sleep(600);
    check(`${country} carrusel: el atrás del teléfono vuelve una pantalla`, (await b.js(step))?.startsWith("4/5"), await b.js(step));
    await b.click("Continuar");
    await b.click("Empezar");
    let saved = null;
    for (let i = 0; i < 20 && !saved; i++) {
      await sleep(500);
      saved = (await admin.from("owners").select("welcome_completed_at").eq("id", o.id).single()).data?.welcome_completed_at;
    }
    check(`${country} carrusel: queda guardado en el servidor`, saved, "sin fecha");
    check(`${country} carrusel: entra a la app`, (await b.js("document.querySelectorAll('nav').length")) > 0 && !/5\/5/.test(await b.text()), await b.text());
    await b.go("/dashboard");
    check(`${country} carrusel: no vuelve a salir`, !/1\/5/.test(await b.text()), await b.text());
    await admin.from("owners").update({ welcome_completed_at: null, onboarding_completed_at: new Date().toISOString() }).eq("id", o.id);
    await b.go("/dashboard");
    check(`${country} carrusel: quien ya hizo el tour no lo ve`, !/1\/5/.test(await b.text()), await b.text());
  } finally {
    await b.close();
  }
}

try {
  for (const w of ONLY ? [ONLY] : [375, 1280]) await signup(w);
  if (!ONLY || ONLY < 768) await carousel("VE", ONLY ? [[ONLY, 812]] : [[375, 812], [320, 568], [768, 1024], [1280, 800]]);
  if (!ONLY || ONLY >= 768) await carousel("CO", ONLY ? [[ONLY, 800]] : [[375, 812], [1280, 800]]);
} catch (e) {
  check("la suite llegó al final", false, e.message);
} finally {
  for (const o of owners) {
    const { error } = await admin.auth.admin.deleteUser(o.id);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", o.id);
    check("limpieza", !error && count === 0, error?.message ?? `quedan ${count}`);
  }
}
console.log(`\n${total - failed}/${total} ${failed ? "— HAY FALLOS" : "— todo pasa"}`);
process.exit(failed ? 1 : 0);
