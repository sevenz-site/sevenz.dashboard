// Captures for the document «Decimales-por-negocio-final» (raw/decimales-1218-pdf.py): the option
// «Decimales en dólares y euros» of Mi negocio and what it changes (owner's request of 2026-12-18).
//
// Against a local build of that branch and the DEV database, through daemon.mjs:
//   MSYS_NO_PATHCONV=1 AYUDA_PORT=9561 node decimales-1218-capturas.mjs        (375 px)
//   MSYS_NO_PATHCONV=1 AYUDA_PORT=9562 node decimales-1218-capturas.mjs web    (1280 px)
//
// WRITES ONLY owners.usd_eur_decimals of the demo business, between 2 and 3, and leaves it at 2 in
// the `finally`. No sale is saved. It needs a product called «Caramelo de menta» at $0,125.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { call, go, click, sleep, js, waitFor, clearPopups } from "./lib.mjs";

const WEB = process.argv[2] === "web";
const OUT = fileURLToPath(new URL("./raw/decimales-1218/", import.meta.url));
mkdirSync(OUT, { recursive: true });
const DEMO = "1f66c270-15e7-4eeb-b528-c45deb095d1c";
const env = Object.fromEntries(
  readFileSync(fileURLToPath(new URL("../../.env.local", import.meta.url)), "utf8")
    .split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("solo en DEV (vzqppwrwnmlbrxizskdh)");
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
// Read, not written here: a link opens a page with no password, and this repository is public.
const linkOf = async (table, column, id) => {
  const { data, error } = await db.from(table).select("token").eq(column, id).limit(1).single();
  if (error) throw error;
  return data.token;
};
const CLIENT_LINK = await linkOf("share_links", "client_id", "3bfdf7d4-c7a9-4843-b259-8029e1b19e8b");
const CATALOG_LINK = await linkOf("catalog_share_links", "owner_id", DEMO);
const option = async (n) => {
  const { error } = await db.from("owners").update({ usd_eur_decimals: n }).eq("id", DEMO);
  if (error) throw error;
};
const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const shot = async (n) => {
  await js("document.activeElement?.blur?.(); document.querySelectorAll('[data-sonner-toaster]').forEach(e=>e.remove()); 1");
  await sleep(700);
  const name = WEB ? `w1280-${n}` : n;
  await call({ op: "shot", file: `${OUT}${name}.png`, target: null, crop: 0 });
  const t = await js("(document.querySelector('[role=dialog]')||document.body).innerText");
  writeFileSync(`${OUT}${name}.txt`, t);
  const wide = await js("document.documentElement.scrollWidth - innerWidth");
  console.log(`  ✔ ${name}  desborde ${wide}  ${[...new Set(t.match(/[$€][\d.]+,\d+/g) ?? [])].slice(0, 7).join(" ")}`);
};
const toOption = () => js(`(()=>{const h=[...document.querySelectorAll('h2')].find(e=>e.textContent==='Decimales en dólares y euros'); const y=h.getBoundingClientRect().top; let p=h; while(p&&!(p.scrollHeight>p.clientHeight+4&&/auto|scroll/.test(getComputedStyle(p).overflowY))) p=p.parentElement; (p??document.scrollingElement).scrollBy({top:y-${WEB ? 220 : 240},behavior:'instant'}); return 1})()`);
const cart = async () => {
  await go("/ventas/nueva", 2000);
  await waitFor(has("Caramelo de menta"), 30000);
  await click("Agregar Caramelo de menta", { wait: 1200 });
};

try {
  await option(2);
  await go("/profile", 2000);
  await waitFor(has("Decimales en dólares y euros"), 30000);
  await toOption();
  await shot("01-opcion-2");
  // Through the screen, the way the owner does it: choose 3, save, and read it back.
  await click("js:[...document.querySelectorAll('label')].find(e=>e.textContent.startsWith('3 decimales'))", { wait: 400 });
  await toOption();
  await shot("02-opcion-3");
  await click("Guardar cambios", { wait: 2500 });
  const { data } = await db.from("owners").select("usd_eur_decimals").eq("id", DEMO).single();
  console.log("  guardado desde la pantalla:", data.usd_eur_decimals);
  if (data.usd_eur_decimals !== 3) throw new Error("no se guardó");

  for (const n of [3, 2]) {
    await option(n);
    await go("/ventas/nueva", 2000);
    await waitFor(has("Caramelo de menta"), 30000);
    await shot(`03-lista-a-${n}`);
    await cart();
    await shot(`04-carrito-a-${n}`);
    if (WEB) continue;
    await go(`/s/${CLIENT_LINK}`, 2500);
    await clearPopups(); // the WhatsApp permission, out of the PICTURE only
    await shot(`05-enlace-a-${n}`);
    await go(`/c/${CATALOG_LINK}`, 2500);
    await shot(`06-catalogo-a-${n}`);
  }
  // A sale made yesterday at three decimals, seen today by a business at two.
  await go("/transacciones/fb3a29cc-cd6d-42b4-951b-587f9efb5d6a", 2500);
  await shot("07-venta-de-ayer");
  await go("/reportes?tab=facturacion", 2500);
  await shot("08-reportes");
} finally {
  await option(2);
  console.log("  negocio de prueba de vuelta en 2");
}
