// Captures and on-screen check of «Compras» and of the cost an invoice changes (CT-194 (b), migration
// 299). DEV ONLY: a throwaway business per country and width, invented invoices, deleted by `clean`.
//   AYUDA_PORT=9577 node compras-1227-capturas.mjs setup|run|clean ve|co [web]
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { call, go, click, sleep, js, waitFor } from "./lib.mjs";

const [, , cmd, country] = process.argv;
const WEB = process.argv.includes("web"), CO = country === "co", W = WEB ? 1280 : 375, H0 = WEB ? 800 : 812;
const R = (p) => fileURLToPath(new URL(p, import.meta.url));
const env = Object.fromEntries(readFileSync(R("../../.env.local"), "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("solo en DEV (vzqppwrwnmlbrxizskdh)");
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }, w) => { if (error) throw new Error(`${w}: ${error.message}`); return data; };
const OUT = R("./raw/compras-1227/"), PEND = `${OUT}_${country}-${W}.json`;
const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const text = () => js("document.body.innerText");
let bad = 0;
const check = (n, ok, d) => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${country} ${W} ${n}${ok ? "" : ` — ${JSON.stringify(d)?.slice(0, 700)}`}`); };
async function snap(n) {
  await js("scrollTo(0,0);if(!document.getElementById('zz')){const c=document.createElement('style');c.id='zz';c.textContent='nextjs-portal,[data-sonner-toaster]{display:none!important}';document.head.appendChild(c)};1");
  const h = await js("Math.max(innerHeight,document.documentElement.scrollHeight)");
  if (h > H0) { await call({ op: "size", h }); await sleep(600); }
  await call({ op: "shot", file: `${OUT}${country}-${W}-${n}.png`, target: null, crop: 0 });
  writeFileSync(`${OUT}${country}-${W}-${n}.txt`, await text());
  // The same screen without scripts, for the editable Figma frames.
  writeFileSync(`${OUT}${country}-${W}-${n}.html`, await js("(()=>{const c=document.documentElement.cloneNode(true);c.querySelectorAll('script,nextjs-portal,[data-sonner-toaster]').forEach(x=>x.remove());return '<!doctype html>'+c.outerHTML})()"));
  if (h > H0) { await call({ op: "size", h: H0 }); await sleep(400); }
  const w = await js("document.documentElement.scrollWidth");
  check(`${n}: sin desplazamiento lateral`, w <= W, w);
}
const C = CO ? { cur: "COP", cafe: [8000, 11000, 37.5], azucar: [3500, 4500, 28.57], old: 7500 } : { cur: "USD", cafe: [5, 6.5, 30], azucar: [1, 1.3, 30], old: 4.5 };

async function upload(email) {
  await call({ op: "login-as", email });
  await go("/productos/crear-con-ai", 4000);
  await js("[...document.querySelectorAll('button')].find(x=>/^Saltar/.test(x.textContent.trim()))?.click();1");
  const b = readFileSync(`${OUT}${country}.png`).toString("base64");
  await js(`(()=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob("${b}"),c=>c.charCodeAt(0))],"factura.png",{type:"image/png"}));const i=document.getElementById("ai-photos");i.files=d.files;i.dispatchEvent(new Event("change",{bubbles:true}));return 1})()`);
  await waitFor("/Ver resultados \\([1-9]/.test(document.body.innerText)&&!/Leyendo|En cola|Procesando/.test(document.body.innerText)", 70000);
  await click("Ver resultados", { wait: 4000 });
}

if (cmd === "setup") {
  if (existsSync(PEND)) throw new Error("corre clean antes");
  const email = `zz-compras-${country}${W}-${Date.now().toString(36)}@example.com`;
  const owner = must(await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "Bodega La Esquina", first_name: "Rosa", last_name: "Prueba", country: country.toUpperCase() } }), "usuario").user.id;
  writeFileSync(PEND, JSON.stringify({ owner, email }));
  must(await db.from("owners").update({ country: country.toUpperCase(), welcome_completed_at: new Date().toISOString() }).eq("id", owner), "owners");
  if (!CO) must(await db.from("owner_exchange_settings").upsert({ owner_id: owner, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");
  const prod = async (name, [cost, price, margin], stock) => must(await db.from("products").insert({ owner_id: owner, name, supplier: "Distribuidora El Cafetal", base_currency: C.cur, base_currency_retail: C.cur, price_retail: price, margin_retail_pct: margin, cost, cost_currency: C.cur, published_retail: true, published_wholesale: false, stock_opening: stock }).select("id").single(), name).id;
  const cafe = await prod("Café molido 500 g", C.cafe, 20), azucar = await prod("Azúcar blanca 1 kg", C.azucar, 15);
  for (const [n, day, cost, q] of [["000071", "2026-09-05", C.old, 15], ["000094", "2026-11-01", C.cafe[0], 20]]) {
    const f = must(await db.from("supplier_records").insert({ owner_id: owner, supplier_key: "distribuidora el cafetal", supplier_name: "Distribuidora El Cafetal", document_kind: "factura", document_number: n, document_key: String(Number(n)), document_date: day, document_currency: C.cur, document_total: cost * q, raw_text: [], lines: [], photo_paths: [] }).select("id, supplier_key").single(), "factura");
    must(await db.from("stock_entries").insert({ owner_id: owner, product_id: cafe, source: "invoice", quantity: q, kept_cost: cost, kept_currency: C.cur, unit_cost: cost, currency: C.cur, invoice_id: f.id, supplier_name: "Distribuidora El Cafetal", document_number: n, document_date: day }), "compra");
  }
  writeFileSync(PEND, JSON.stringify({ owner, email, cafe, azucar }));
  console.log("ok", country, W);
} else if (cmd === "variants") {
  // On a fresh setup: coffee with a price typed by hand (no margin), sugar whose cost passes its price, and panela
  // bought again after this invoice.
  const { owner, email, cafe, azucar } = JSON.parse(readFileSync(PEND, "utf8"));
  must(await db.from("products").update({ margin_retail_pct: null }).eq("id", cafe), "café");
  must(await db.from("products").update({ margin_retail_pct: null, cost: 0.7, price_retail: 0.9 }).eq("id", azucar), "azúcar");
  const panela = must(await db.from("products").insert({ owner_id: owner, name: "Panela redonda 1 kg", supplier: "Distribuidora El Cafetal", base_currency: "USD", base_currency_retail: "USD", price_retail: 2.08, margin_retail_pct: 30, cost: 1.6, cost_currency: "USD", stock_opening: 10 }).select("id").single(), "panela").id;
  must(await db.from("stock_entries").insert({ owner_id: owner, product_id: panela, source: "invoice", quantity: 10, kept_cost: 1.6, kept_currency: "USD", unit_cost: 1.6, currency: "USD", supplier_name: "Distribuidora El Cafetal", document_date: "2026-12-26" }), "compra");
  await upload(email);
  await js(`[...document.querySelectorAll('[id^=moneda-] label')].find(x=>x.innerText.includes('Dólares')).querySelector('button').click();1`); await waitFor(has("Costo: antes"), 30000);
  await snap("5-el-precio-no-sube");
  const t = await text();
  check("precio a mano, por debajo del costo y factura anterior", t.includes("porque lo escribiste a mano") && t.includes("por debajo del costo") && t.includes("Esta factura es anterior a tu última compra"), t);
} else if (cmd === "run") {
  const { owner, email, cafe, azucar } = JSON.parse(readFileSync(PEND, "utf8"));
  const prods = async () => Object.fromEntries(must(await db.from("products").select("name, cost, cost_currency, price_retail, stock_opening").eq("owner_id", owner), "p").map((p) => [p.name, [Number(p.cost), p.cost_currency, Number(p.price_retail), Number(p.stock_opening)]]));
  await upload(email);
  if (!CO) {
    await js(`[...document.querySelectorAll('button')].find(x=>x.textContent.trim().startsWith('Sumar 10')).click();1`); await sleep(1500);
    check("sin elegir la moneda no suma", (await prods())["Café molido 500 g"][3] === 20);
    await js(`[...document.querySelectorAll('[id^=moneda-] label')].find(x=>x.innerText.includes('Dólares')).querySelector('button').click();1`); await sleep(700);
  } else check("en Colombia no se pregunta la moneda ni sale el dólar", !(await js("!!document.querySelector('[id^=moneda-]')")) && !/USD|US\$|dólar/i.test(await text()), await text());
  await waitFor(has("Costo: antes"), 30000);
  await snap("1-antes-de-sumar");
  console.log((await text()).split("\n").filter((l) => /^(Costo|Precio)/.test(l)).join("\n"));
  for (const n of ["Sumar 10", "Sumar 12"]) { await js(`[...document.querySelectorAll('button')].find(x=>x.textContent.trim().startsWith('${n}')).click();1`); await waitFor(`![...document.querySelectorAll('button')].some(x=>x.textContent.trim().startsWith('${n}'))`, 40000); await sleep(1500); }
  await snap("2-sumado");
  const p = await prods();
  const want = CO ? { "Café molido 500 g": [9000, "COP", 12375, 30], "Azúcar blanca 1 kg": [3200, "COP", 4500, 27] } : { "Café molido 500 g": [6, "USD", 7.8, 30], "Azúcar blanca 1 kg": [0.95, "USD", 1.3, 27] };
  check("el café sube de costo y precio; el azúcar baja de costo y no de precio", Object.entries(want).every(([k, v]) => JSON.stringify(p[k]) === JSON.stringify(v)), p);
  // The new product, from the same invoice: its first purchase.
  await js(`[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Crear este producto').click();1`);
  await waitFor(has("1/4"), 40000); await sleep(1500);
  const last = (t) => click(`js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='${t}'&&b.getBoundingClientRect().height>30).pop()`, { wait: 1500 });
  await last("Continuar"); await last("Continuar"); await last("Continuar"); await last("Crear producto");
  await waitFor(has("Productos leídos"), 40000); await sleep(3500);
  const e = must(await db.from("stock_entries").select("quantity, kept_cost, kept_currency, invoice_id, products(name)").eq("owner_id", owner), "compras");
  const nuevo = e.filter((x) => /panela/i.test(x.products.name));
  check("el producto creado queda con su primera compra y su factura", nuevo.length === 1 && Number(nuevo[0].quantity) === 8 && nuevo[0].kept_currency === C.cur && nuevo[0].invoice_id, e);

  await go(`/productos/${cafe}?volver=p-reportes`, 5000);
  await snap("3-producto-compras");
  const t = await text();
  check("el producto enseña 3 compras con su variación", t.includes("Compras (3)") && (CO ? t.includes("+12,5 %") : t.includes("+20 %")) && t.includes("Distribuidora El Cafetal"), t);
  await js("[...document.querySelectorAll('a')].find(a=>/^Abrir la factura/.test(a.getAttribute('aria-label')||'')).click();1");
  await waitFor("location.pathname.startsWith('/proveedores/facturas/')&&"+has("000118"), 40000); await sleep(1500);
  const back = () => js("document.querySelector('a[aria-label=\"Volver al producto\"]')?.click();1");
  check("abre la factura, y su flecha dice volver al producto", (await js("location.pathname")).startsWith("/proveedores/facturas/") && await js("!!document.querySelector('a[aria-label=\"Volver al producto\"]')"), await js("[...document.querySelectorAll('a')].map(a=>a.getAttribute('aria-label')+'|'+a.getAttribute('href')).join(' ')"));
  await back(); await waitFor(`location.pathname==='/productos/${cafe}'`, 40000);
  check("vuelve al producto con su propio origen", (await js("location.search")) === "?volver=p-reportes", await js("location.href"));
  await go(`/productos/${azucar}`, 4500); check("el azúcar tiene su primera compra", (await text()).includes("Compras (1)"));

  await go("/proveedores", 4500);
  await js("[...document.querySelectorAll('a')].find(a=>a.textContent.includes('Distribuidora El Cafetal')).click();1"); await waitFor(has("Costos de sus productos"), 40000); await sleep(1500);
  await js("[...document.querySelectorAll('button[aria-expanded]')].find(b=>b.textContent.includes('Café')).click();1"); await sleep(600);
  await snap("4-proveedor-costos");
  const s = await text();
  check("el proveedor enseña sus tres productos y el café abierto", s.includes("3 compras") && /panela/i.test(s) && s.includes("Azúcar blanca 1 kg"), s);
  console.log(bad ? `${bad} FALLO(S)` : "TODO PASA");
} else if (cmd === "clean") {
  const { owner } = JSON.parse(readFileSync(PEND, "utf8"));
  const files = must(await db.from("supplier_records").select("photo_paths").eq("owner_id", owner), "f").flatMap((r) => r.photo_paths ?? []);
  if (files.length) await db.storage.from("attachments").remove(files);
  for (const t of ["stock_entries", "stock_receipts", "supplier_records", "products"]) must(await db.from(t).delete().eq("owner_id", owner), t);
  const { error } = await db.auth.admin.deleteUser(owner);
  console.log("limpieza", country, W, error?.message ?? "ok"); if (!error) rmSync(PEND);
}
process.exit(bad ? 1 : 0);
