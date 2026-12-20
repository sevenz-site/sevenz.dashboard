// Captures for «Eliminar-un-fiado-de-una-venta-final» (raw/eliminar-fiado-1219-pdf.py): deleting a
// fiado born in a sale deletes the whole sale (2026-12-19).
//
// Against a local build and the DEV database, through two daemon.mjs (375 and 1280 wide):
//   QA_EMAIL=<owner of a throwaway «ZZ …» business in DEV> node eliminar-fiado-1219-capturas.mjs sembrar
//   AYUDA_PORT=9571 QA_EMAIL=… node eliminar-fiado-1219-capturas.mjs telefono
//   AYUDA_PORT=9572 QA_EMAIL=… node eliminar-fiado-1219-capturas.mjs web
//
// WRITES IN DEV ONLY, and refuses a business whose name does not start with «ZZ ». It deletes nothing
// by itself: the business is thrown away whole afterwards. `telefono` deletes one sale THROUGH THE
// APP, which is what the last captures show.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { call, go, sleep, js, waitFor, click, openMenu } from "./lib.mjs";

const MODE = process.argv[2] ?? "telefono";
const EMAIL = process.env.QA_EMAIL;
if (!EMAIL) throw new Error("falta QA_EMAIL");
const OUT = fileURLToPath(new URL("./raw/eliminar-fiado-1219/", import.meta.url));
mkdirSync(OUT, { recursive: true });
const IDS = `${OUT}_ids.json`;
const env = Object.fromEntries(
  readFileSync(fileURLToPath(new URL("../../.env.local", import.meta.url)), "utf8")
    .split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("solo en DEV (vzqppwrwnmlbrxizskdh)");
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data; };

if (MODE === "sembrar") {
  const id = process.env.QA_OWNER;
  const o = must(await db.from("owners").select("id,business_name").eq("id", id).single(), "negocio");
  if (!o.business_name.startsWith("ZZ ")) throw new Error(`«${o.business_name}» no es un negocio de prueba`);
  const one = async (t, row) => must(await db.from(t).insert(row).select("id").single(), t).id;
  const product = (name, price, currency, cost) => one("products", { owner_id: id, name, price_retail: price, base_currency: currency, cost, cost_currency: currency, stock_opening: 10 });
  const arroz = await product("Arroz blanco 1 kg", 1.2, "USD", 0.8);
  const zapatos = await product("Zapatos de cuero", 30, "USD", 20);
  const aceite = await product("Aceite de oliva 500 ml", 3, "EUR", 2);
  const beto = await one("clients", { owner_id: id, name: "Beto Salas", document_id: "14222333" });
  const ana = await one("clients", { owner_id: id, name: "Ana Rivas", document_id: "15444555" });
  const sale = (client_id) => one("sales", { owner_id: id, client_id, created_by: id });
  const line = (sale_id, product_id, name, quantity, unit_price, currency, unit_cost) =>
    one("sale_lines", { sale_id, product_id, name, quantity, unit_price, currency, unit_cost });
  const mov = (row) => one("movements", { created_by: id, source: "manual", ...row });
  // One fiado, one currency. Then one with money paid on the spot, two books and a later abono.
  const s1 = await sale(beto); await line(s1, arroz, "Arroz blanco 1 kg", 2, 1.2, "USD", 0.8);
  const f1 = await mov({ client_id: beto, type: "charge", amount: 2.4, currency: "USD", sale_id: s1 });
  const s2 = await sale(ana);
  await line(s2, zapatos, "Zapatos de cuero", 1, 30, "USD", 20); await line(s2, aceite, "Aceite de oliva 500 ml", 1, 3, "EUR", 2);
  await one("sale_payments", { sale_id: s2, amount: 10, currency: "USD", payment_method: "cash" });
  const f2 = await mov({ client_id: ana, type: "charge", amount: 20, currency: "USD", sale_id: s2 });
  await mov({ client_id: ana, type: "charge", amount: 3, currency: "EUR", sale_id: s2 });
  await mov({ client_id: ana, type: "payment", amount: 6, currency: "USD", applies_to_movement_id: f2, payment_method: "cash" });
  writeFileSync(IDS, JSON.stringify({ beto, ana, f1, f2, s2 }, null, 1));
  console.log("sembrado en", o.business_name);
} else {
  const WEB = MODE === "web";
  const ids = JSON.parse(readFileSync(IDS, "utf8"));
  await call({ op: "login-as", email: EMAIL });
  const shot = async (n) => {
    await js("document.querySelectorAll('nextjs-portal,[data-sonner-toaster]').forEach(e=>e.remove()); 1");
    await sleep(700);
    const name = WEB ? `w1280-${n}` : n;
    await call({ op: "shot", file: `${OUT}${name}.png`, target: null, crop: 0 });
    const t = await js("(document.querySelector('[role=alertdialog]')||document.querySelector('[role=menu]')||document.querySelector('main')).innerText");
    writeFileSync(`${OUT}${name}.txt`, t);
    console.log(name, JSON.stringify({ ancho: await js("innerWidth"), desborda: await js("document.documentElement.scrollWidth>innerWidth"), texto: t.replace(/\s+/g, " ").slice(0, 330) }));
  };
  const open = async (movement) => {
    await go(`/transacciones/${movement}`, 2000);
    await waitFor("document.body.innerText.includes('Resumen de compra')", 60000);
    await openMenu("Más opciones");
    await waitFor("!!document.querySelector('[role=menuitem]')", 8000);
  };
  const dialog = async () => { await click("Eliminar venta"); await waitFor("!!document.querySelector('[role=alertdialog]')", 8000); };
  await go("/dashboard", 1500);
  const w = await js("innerWidth"); if (w !== (WEB ? 1280 : 375)) throw new Error(`ancho ${w}`);
  if (!WEB) { await open(ids.f1); await shot("01-menu"); await dialog(); await shot("02-una-moneda"); }
  await open(ids.f2); if (WEB) await shot("01-menu"); await dialog(); await shot("03-dos-monedas-con-abono");
  if (!WEB) {
    await open(ids.f1); await dialog();
    await js("[...document.querySelectorAll('[role=alertdialog] button')].find(b=>b.textContent.trim()==='Eliminar').click()");
    await waitFor("!document.querySelector('[role=alertdialog]')", 20000); await sleep(2500);
    console.log("después:", await js("location.pathname"));
    await go(`/clients/${ids.beto}`, 2500); await shot("04-cliente-despues");
    await go("/notificaciones", 3000); await shot("05-notificaciones");
  }
}
