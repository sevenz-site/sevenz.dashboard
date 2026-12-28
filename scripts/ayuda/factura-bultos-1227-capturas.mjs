// Captures for the final document «Facturas-con-bultos», DOM snapshots for its editable Figma frames
// and the help topic «crear-productos-con-una-foto» (CT-198, commit a2e96a3e on dev). DEV ONLY, in a
// throwaway business that `clean` deletes, with an INVENTED invoice (raw/…/factura.py): the owner's
// real one carries a real distributor's data and the help pictures are public.
//   AYUDA_PORT=9557 node factura-bultos-1227-capturas.mjs setup|lee|doc|ayuda|clean [web]
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { call, go, click, sleep, js, waitFor, shot } from "./lib.mjs";

const WEB = process.argv.includes("web"), W = WEB ? 1280 : 375, H0 = WEB ? 800 : 812;
const R = (p) => fileURLToPath(new URL(p, import.meta.url));
const env = Object.fromEntries(readFileSync(R("../../.env.local"), "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("solo en DEV (vzqppwrwnmlbrxizskdh)");
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }, w) => { if (error) throw new Error(`${w}: ${error.message}`); return data; };
const OUT = R("./raw/factura-bultos-1227/"); mkdirSync(OUT, { recursive: true });
// One business for both widths: the invoice is read once, and the web captures show the same one.
const PEND = `${OUT}_negocio.json`;
const neg = () => JSON.parse(readFileSync(PEND, "utf8"));

// The PNG for the PDF, the text for checking copy, and the page's HTML for the Figma import.
// The toaster and the Next.js dev badge are hidden, not removed (removing the toaster's node
// crashed React on the next toast in an earlier capture script).
async function snap(n, h = H0, toasts = false) {
  if (h !== H0) { await call({ op: "size", h }); await sleep(700); }
  await js("document.activeElement?.blur?.(); if(!document.getElementById('zz-oculta')){const c=document.createElement('style'); c.id='zz-oculta'; document.head.appendChild(c)} document.getElementById('zz-oculta').textContent='nextjs-portal"+(toasts?"":",[data-sonner-toaster]")+"{display:none!important}'; 1");
  const name = `${WEB ? "w1280-" : ""}${n}`;
  await call({ op: "shot", file: `${OUT}${name}.png`, target: null, crop: 0 });
  writeFileSync(`${OUT}${name}.txt`, await js("document.body.innerText"));
  const html = await js(`(()=>{ for(const im of document.images) if(im.src.startsWith('blob:')){ const c=document.createElement('canvas'),k=Math.min(1,240/im.naturalWidth); c.width=im.naturalWidth*k; c.height=im.naturalHeight*k; c.getContext('2d').drawImage(im,0,0,c.width,c.height); im.dataset.o=im.src; im.setAttribute('src',c.toDataURL('image/jpeg',.85)); } document.querySelectorAll('input,textarea').forEach(i=>{ if(i.type==='checkbox'||i.type==='radio'){ if(i.checked) i.setAttribute('checked','') } else if(i.type!=='file') i.setAttribute('value', i.value); if(i.tagName==='TEXTAREA') i.textContent=i.value; }); return '<!DOCTYPE html>'+document.documentElement.outerHTML; })()`);
  writeFileSync(`${OUT}${name}.html`, html);
  const s = await js("({alto:document.documentElement.scrollHeight, ancho:document.documentElement.scrollWidth, ver:innerHeight})");
  console.log(`  ✔ ${name} ${JSON.stringify(s)}`);
  if (h !== H0) { await call({ op: "size", h: H0 }); await sleep(500); }
}

const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const CARD = (n) => `[...document.querySelectorAll('section > div')].find(d=>d.className.includes('rounded-lg')&&d.innerText.normalize('NFD').replace(/[^\\x00-\\x7f]/g,'').toUpperCase().includes(${JSON.stringify(n.toUpperCase())}))`;
const hit = async (n, t, w = 500) => { const r = await js(`(async()=>{const c=${CARD(n)}; const e=c&&[...c.querySelectorAll('label,button')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(t)})); if(!e) return null; (e.tagName==='LABEL'?e.querySelector('button')||e:e).click(); await new Promise(r=>setTimeout(r,${w})); return 1})()`); if (!r) throw new Error(`${n} / ${t}`); };
const moneda = async (t) => { await js(`[...document.querySelectorAll('[id^=moneda-] label')].find(x=>x.innerText.includes(${JSON.stringify(t)})).querySelector('button').click();1`); await sleep(500); };
const unidades = (n, v) => js(`(()=>{const el=[...${CARD(n)}.querySelectorAll('input')].find(i=>i.type!=='radio');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${v}');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
const entero = () => js("Math.max(innerHeight, document.querySelector('main')?.scrollHeight+(innerWidth<768?0:0)||0, document.documentElement.scrollHeight)");
const arriba = () => js("scrollTo(0,0);1");
async function lee(foto) {
  await go("/productos/crear-con-ai", 3500);
  await js("[...document.querySelectorAll('button')].find(x=>/^Saltar/.test(x.textContent.trim()))?.click();1");
  const b = readFileSync(`${OUT}${foto}`).toString("base64");
  await js(`(()=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob("${b}"),c=>c.charCodeAt(0))],"${foto}",{type:"image/png"}));const i=document.getElementById("ai-photos");i.files=d.files;i.dispatchEvent(new Event("change",{bubbles:true}));return 1})()`);
  await waitFor("/Ver resultados \\([1-9]/.test(document.body.innerText)&&!/Leyendo|En cola|Procesando/.test(document.body.innerText)", 70000); await sleep(500);
}
const pasos = {
  async lee() { await lee(process.argv[3]); await click("Ver resultados", { wait: 1500 }); console.log((await js("document.body.innerText")).slice(0, 2600)); },
  // Read only: the questions, at both widths.
  async doc1() {
    if (WEB && !process.argv.includes("sigue")) { await call({ op: "login-as", email: neg().email }); await lee("factura.png"); await click("Ver resultados", { wait: 1500 }); }
    await sleep(3500); await arriba(); await snap("01-sin-responder", await entero());
    await js(`${CARD("Pasta Larga")}.querySelector('button').click();1`); await sleep(700); await arriba(); await snap("02-falta-la-moneda", H0, true); await sleep(4500);
    await moneda("Dólares");
    await hit("Pasta Larga", "Por unidad"); await hit("Arroz Blanco", "Por unidad"); await hit("Azucar", "Por kilo"); await hit("Galleta", "Por blíster");
    await arriba(); await snap("03-respondida-dolares", await entero());
    await moneda("Bolívares"); await arriba(); await snap("04-bolivares", await entero()); await moneda("Dólares");
  },
  // WRITES: creates the pasta, adds the rice, reads the invoice again.
  async doc2() {
    await hit("Arroz Blanco", "Sumar 40", 3500);
    await hit("Pasta Larga", "Crear este", 2500); await waitFor(has("1/4"), 60000); await sleep(1500); await snap("05-formulario");
    const sigue = () => click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Continuar'&&b.getBoundingClientRect().height>30).pop()", { wait: 1800 });
    await sigue(); await snap("06-formulario-precio"); await sigue(); await sigue();
    await click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Crear producto'&&b.getBoundingClientRect().height>30).pop()", { wait: 2000 });
    await waitFor(has("Productos leídos"), 60000); await sleep(5000); await arriba(); await snap("07-creado-y-sumado", await entero());
    console.log(must(await db.from("products").select("name,stock_opening,cost,cost_currency").eq("owner_id", neg().owner), "p"));
  },
  async doc3() {
    await lee("factura-tasa.png"); await click("Ver resultados", { wait: 1500 }); await sleep(3500);
    await moneda("Dólares"); await hit("Sal Fina", "Por unidad").catch(() => hit("Sal fina", "Por unidad")); await arriba(); await snap("08-cambio-distinto", await entero());
  },
  async doc4() {
    if (WEB) await call({ op: "login-as", email: neg().email });
    const f = must(await db.from("supplier_records").select("id").eq("owner_id", neg().owner).eq("document_number", "00045127").single(), "factura");
    await go(`/proveedores/facturas/${f.id}`, 4500); await arriba(); await snap("09-factura-guardada", await entero());
  },
  async setup() {
    if (existsSync(PEND)) throw new Error("ya hay un negocio de prueba: corre clean");
    const email = `zz-bultos-${Date.now().toString(36)}@example.com`;
    const owner = must(await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "Bodega La Esquina", first_name: "Rosa", last_name: "Prueba", country: "VE" } }), "usuario").user.id;
    writeFileSync(PEND, JSON.stringify({ owner, email }));
    must(await db.from("owners").update({ country: "VE", welcome_completed_at: new Date().toISOString() }).eq("id", owner), "owners");
    must(await db.from("owner_exchange_settings").upsert({ owner_id: owner, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
    must(await db.from("products").insert({ owner_id: owner, name: "Arroz blanco 1 kg", base_currency: "USD", base_currency_retail: "USD", price_retail: 1.43, margin_retail_pct: 30, cost: 1.1, cost_currency: "USD", published_retail: true, published_wholesale: false, stock_opening: 20 }), "arroz");
    await call({ op: "login-as", email });
    await go("/productos", 4000);
    console.log((await js("document.body.innerText")).slice(0, 600));
  },
  async entrar() { await call({ op: "login-as", email: neg().email }); await go(process.argv[3] ?? "/proveedores", 3500); },
  async ver() { console.log(await js("location.pathname+location.search"), (await js("document.body.innerText")).slice(0, 2500)); },
  async snap() { await snap(process.argv[3], Number(process.argv[4]) || H0); },
  async clean() {
    const { owner } = neg();
    const files = (must(await db.from("supplier_records").select("photo_paths").eq("owner_id", owner), "facturas") ?? []).flatMap((r) => r.photo_paths ?? []);
    if (files.length) { const { error } = await db.storage.from("attachments").remove(files); if (error) console.log("fotos", error.message); }
    for (const t of ["stock_entries", "stock_receipts", "supplier_records", "products", "clients"]) { const { error } = await db.from(t).delete().eq("owner_id", owner); if (error) console.log(t, error.message); }
    const { error } = await db.auth.admin.deleteUser(owner);
    const q = []; for (const t of ["owners", "products", "supplier_records"]) { const { count } = await db.from(t).select("id", { count: "exact", head: true }).eq(t === "owners" ? "id" : "owner_id", owner); q.push(`${t}:${count}`); }
    console.log("limpieza", error?.message ?? "ok", files.length, "fotos", q.join(" ")); if (!error) rmSync(PEND);
  },
};
export { lee, moneda, hit, CARD, has };
const cmd = process.argv[2];
if (pasos[cmd]) await pasos[cmd]();
else if (process.argv[1].endsWith("factura-bultos-1227-capturas.mjs")) console.log("pasos:", Object.keys(pasos).join(" "));
