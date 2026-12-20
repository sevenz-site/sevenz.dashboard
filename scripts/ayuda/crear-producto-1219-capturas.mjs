// Captures for the final document «Crear-producto-foto-y-excel» and DOM snapshots for its editable
// Figma frames: «Crear producto» with its three ways, «Crear desde foto (AI)» and «Importar excel»
// (commit f7f54c8a on dev). DEV ONLY, in a throwaway business deleted by `clean`.
//   AYUDA_PORT=9557 node crear-producto-1219-capturas.mjs setup|menu|foto|excel|clean [web]
// Needs the dev server without sends, and daemon.mjs (its `size` op).
// The DOM snapshots go to a local receiver on :3199; without it only the PNG is saved.
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { call, go, click, type, sleep, js, waitFor, openMenu } from "./lib.mjs";
const WEB = process.argv.includes("web"), W = WEB ? 1280 : 375, H0 = WEB ? 800 : 812;
const R = (p) => fileURLToPath(new URL(p, import.meta.url));
const env = Object.fromEntries(readFileSync(R("../../.env.local"), "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("solo en DEV (vzqppwrwnmlbrxizskdh)");
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }, w) => { if (error) throw new Error(`${w}: ${error.message}`); return data; };
const OUT = R("./raw/crear-producto-1219/"), IN = process.env.MUESTRAS ?? R("../../../ai-docs/in"); mkdirSync(OUT, { recursive: true });
const PEND = `${OUT}_negocio-${W}.json`;
const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const size = (h) => call({ op: "size", h }).then(() => sleep(700));
// HIDDEN, NOT REMOVED: taking the toaster's node out of the page made React crash on the next toast.
async function foto(n, h = H0) {
  if (h !== H0) await size(h);
  await js("document.activeElement?.blur?.(); if(!document.getElementById('zz-oculta')){const c=document.createElement('style'); c.id='zz-oculta'; c.textContent='nextjs-portal,[data-sonner-toaster]{display:none!important}'; document.head.appendChild(c);} 1"); await sleep(500);
  const name = `${WEB ? "w1280-" : ""}${n}`;
  await call({ op: "shot", file: `${OUT}${name}.png`, target: null, crop: 0 });
  writeFileSync(`${OUT}${name}.txt`, await js("document.body.innerText"));
  // blob: photos and typed values do not survive outerHTML: both are written into the markup first.
  const r = await js(`(async()=>{ document.querySelectorAll('input,textarea').forEach(i=>{ if(i.type!=='file'){ if(i.type==='checkbox'||i.type==='radio'){ if(i.checked) i.setAttribute('checked',''); } else i.setAttribute('value', i.value); } });
    const old=[]; for(const im of document.images){ if(im.src.startsWith('blob:')){ const c=document.createElement('canvas'); const k=Math.min(1,320/im.naturalWidth); c.width=im.naturalWidth*k; c.height=im.naturalHeight*k; c.getContext('2d').drawImage(im,0,0,c.width,c.height); old.push([im,im.src]); im.setAttribute('src',c.toDataURL('image/jpeg',.85)); } }
    const html='<!DOCTYPE html>'+document.documentElement.outerHTML; old.forEach(([im,s])=>im.setAttribute('src',s));
    const res=await fetch('http://localhost:3199/zz/save?n=cp-${name}',{method:'POST',body:html}); return res.text(); })()`).catch(() => "sin copia del DOM");
  const s = await js("({alto:document.documentElement.scrollHeight, ancho:document.documentElement.scrollWidth, ver:innerHeight})");
  console.log(`  ✔ ${name} (${r}) ${JSON.stringify(s)}`);
  if (h !== H0) await size(H0);
}
const sube = async (id, files) => {
  const data = files.map((f) => [f, readFileSync(`${IN}/${f}`).toString("base64"), f.endsWith(".png") ? "image/png" : ""]);
  await js(`(()=>{const dt=new DataTransfer(); for(const [n,b,t] of ${JSON.stringify(data)}) dt.items.add(new File([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],n,{type:t})); const i=document.getElementById('${id}'); i.files=dt.files; i.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
};
const cmd = process.argv[2];
const neg = () => JSON.parse(readFileSync(PEND, "utf8"));
const pasos = {
  async setup() {
    if (existsSync(PEND)) throw new Error("ya hay un negocio de prueba: corre clean");
    const email = `zz-crear-${W}-${Date.now().toString(36)}@example.com`;
    const owner = must(await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "Bodega La Esquina", first_name: "Rosa", last_name: "Prueba", country: "VE", whatsapp: "584140000001" } }), "createUser").user.id;
    writeFileSync(PEND, JSON.stringify({ owner, email }));
    must(await db.from("owners").update({ country: "VE" }).eq("id", owner), "owners");
    must(await db.from("owner_exchange_settings").upsert({ owner_id: owner, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
    for (const [name, price, cost, stock] of [["Arroz blanco 1 kg", 1.5, 1.2, 20], ["Aceite vegetal 1 L", 3.8, 2.9, 12], ["Atún en lata 140 g", 2.1, 1.5, 36]])
      must(await db.from("products").insert({ owner_id: owner, name, base_currency: "USD", base_currency_retail: "USD", price_retail: price, cost, cost_currency: "USD", published_retail: true, published_wholesale: false, stock_opening: stock }).select("id").single(), name);
    await call({ op: "login-as", email });
    await go("/productos", 4000); console.log((await js("document.body.innerText")).slice(0, 900)); await foto("_explora");
  },
  async entrar() { await call({ op: "login-as", email: neg().email }); await go(process.argv[3] ?? "/productos", 3500); },
  async ver() { console.log(await js("location.pathname+location.search"), (await js("document.body.innerText")).slice(0, 2500)); },
  async clean() {
    const { owner } = neg();
    for (const t of ["stock_entries", "stock_receipts", "products", "clients"]) { const { error } = await db.from(t).delete().eq("owner_id", owner); if (error) console.log(t, error.message); }
    const { error } = await db.auth.admin.deleteUser(owner);
    const q = []; for (const t of ["owners", "products", "stock_entries", "stock_receipts"]) { const { count } = await db.from(t).select("id", { count: "exact", head: true }).eq(t === "owners" ? "id" : "owner_id", owner); q.push(`${t}:${count}`); }
    console.log("limpieza", error?.message ?? "ok", q.join(" ")); if (!error) rmSync(PEND);
  },
};
export { pasos, foto, sube, has, size, WEB, W, db, neg, must };
if (pasos[cmd]) await pasos[cmd]();
else if (process.argv[1].endsWith("crear-producto-1219-capturas.mjs")) console.log("pasos:", Object.keys(pasos).join(" "));
