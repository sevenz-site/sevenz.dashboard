// Captures for the final documents of parts A-D of v0.19.0 (owner's requests of 2026-12-11):
//   A · layaway: success screen, «Otro porcentaje», Cashea, «Entregar sin completar pago», ⋮ menu
//   B · the next BCV rate applies by itself, «Venta al mayor» off, «Subir libreta» in Inicio
//   C · «Registrar pago» one screen per currency, «Cantidad en inventario» in the quick sheet,
//       the client's link opening the catalogue
//   D · cuota dates typed by hand
// Taken from the dev app through daemon.mjs with the demo account, at 375 px and, with `web`,
// at 1280 px (the daemon decides the width when it starts). Prepared on 2026-12-12; Release runs
// it on the day the branch is cut, from that branch, against the DEV database:
//   MSYS_NO_PATHCONV=1 AYUDA_BASE=http://localhost:3000 node v0190-abcd-capturas.mjs <A|B|C|D> [web]
//   B4 (sevenz.site's calculator) with the daemon's AYUDA_BASE at Web/'s dev server.
//
// WRITES NOTHING, except phase D, which saves ONE fiado for Julia Ramírez to show the manual dates
// in the owner's detail and the client's link, and deletes it BY ID before exiting, also when a
// capture fails (the sale, then its fiado, then the running balance is recalculated). Phase D
// refuses to run unless .env.local points at the DEV project.
import { readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { call, go, click, sleep, js, waitFor, openMenu, pick, DIALOG, clearPopups } from "./lib.mjs";
import { M } from "./temas/_m.mjs";

const FASE = process.argv[2] ?? "A";
const WEB = process.argv[3] === "web";
const OUT = fileURLToPath(new URL("./raw/v0190-abcd/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const JULIA = "c2c321e3-1b64-4ef0-8c7a-1cc1a0fa5ef8";
const LAYAWAY = "4987c984-a691-40bf-8abb-d2ada612a3ad"; // Gustavo Rondón, GTKU363, open
const SHEET = "[...document.querySelectorAll('[role=dialog]')].pop()";

const shot = async (n, scrollTo) => {
  if (scrollTo) { await js(`${scrollTo}?.scrollIntoView({block:'center'})`); await sleep(500); }
  await js("document.activeElement?.blur?.(); document.querySelectorAll('nextjs-portal,[data-sonner-toaster]').forEach(e=>e.remove()); 1");
  await call({ op: "shot", file: `${OUT}${WEB ? n + "-web" : n}.png`, target: null, crop: 0 });
  console.log(`  ✔ ${WEB ? n + "-web" : n}`);
};
const setInput = (sel, v) => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return el.value})()`);
const setById = (id, v) => setInput(`#${id}`, v);
const trig = (label) => `js:[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(label)}).parentElement.querySelector('[role=combobox],button')`;
const visibleButton = (re) => `js:[...document.querySelectorAll('button')].filter(b=>${re}.test(b.textContent.trim())&&b.getBoundingClientRect().height>0).pop()`;
const plus = (ymd, n) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10) + n, 12)).toISOString().slice(0, 10);
const dates = async () => JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('input[type=date]')].map(i=>[i.id,i.value]))`));

// Cart with `qty` units of rice (USD) and, optionally, the olive oil (EUR), up to «Registrar pago».
async function toPayment({ client = JULIA, qty = 1, euros = false } = {}) {
  await go(client ? `/ventas/nueva?cliente=${client}` : "/ventas/nueva", 8000);
  await waitFor("document.body.innerText.includes('Arroz blanco 1 kg')", 60000); await sleep(1200);
  await click("Ver Arroz blanco 1 kg", { wait: 1500 });
  for (let k = 1; k < qty; k++) await js(`[...${DIALOG}.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')&&/aumentar|más|sumar/i.test(b.getAttribute('aria-label')))?.click()`);
  await click("Agregar $", { scope: DIALOG, wait: 1200 });
  if (euros) { await click("Ver Aceite de oliva 500 ml", { wait: 1500 }); await click("Agregar €", { scope: DIALOG, wait: 1200 }); }
  await js("window.scrollTo(0,0)");
  await click("Ver carrito", { wait: 1800 });
  await click("Ir a pago", { wait: 2500 });
}
// With one currency the flow goes straight to «Registrar pago»; with two it stops at the cards.
const pagarFirstCard = async () => {
  if (await js("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Pagar'&&b.getBoundingClientRect().height>0)"))
    await click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Pagar'&&b.getBoundingClientRect().height>0)[0]", { wait: 2000 });
};

if (FASE === "A") {
  await go(`/ventas/apartado/${LAYAWAY}`, 9000); await sleep(1500);
  await shot("a1-exito");
  await toPayment();
  await pagarFirstCard();
  await click("js:[...document.querySelectorAll('button')].find(b=>/^(Apartado|Plan separe)$/.test(b.textContent.trim()))", { wait: 1500 });
  await openMenu("js:document.getElementById('apartado-retencion')"); await pick("Otro porcentaje"); await sleep(800);
  await setInput("#apartado-retencion-otro", "15"); await sleep(600);
  await shot("a2-otro-porcentaje", "document.getElementById('apartado-retencion')");
  await setInput("#apartado-abono", "500"); await sleep(900);
  await js("document.getElementById('apartado-metodo').scrollIntoView({block:'center'})"); await sleep(400);
  await openMenu("js:document.getElementById('apartado-metodo')"); await sleep(700);
  await shot("a3-cashea");
  await go(`/apartados/${LAYAWAY}`, 9000);
  await waitFor("!!document.querySelector('button[aria-label^=\"Más opciones\"]')", 60000); await sleep(800);
  await openMenu(`js:document.querySelector('button[aria-label^="Más opciones"]')`); await sleep(700);
  await shot("a5-menu-compartir");
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(600);
  await click(`js:[...document.querySelectorAll('main button')].filter(b=>b.textContent.trim()==='Entregar').pop()`, { wait: 1800 });
  await shot("a4-entregar-sin-completar");
}

if (FASE === "B") {
  await go(`/abonos/nuevo?cliente=${JULIA}`, 9000);
  await waitFor("document.body.innerText.includes('¿Cuánto abona?')", 60000); await sleep(1000);
  // The abono screen keeps its draft between visits: switch the currency only if it is not set.
  if (await js("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Dólares')")) {
    await openMenu("js:[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Dólares')"); await pick("Bolívares"); await sleep(900);
  }
  const campo = await js(`(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()==='¿Cuánto abona?'); const i=document.getElementById(l.htmlFor)||l.parentElement.querySelector('input'); return '#'+CSS.escape(i.id)})()`);
  await setInput(campo, "1000"); await sleep(1200);
  await shot("b1-abono-sin-casilla");
  await go("/productos/nuevo", 9000);
  await waitFor("document.body.innerText.includes('Nombre del producto')", 60000); await sleep(800);
  const nombre = await js(`(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()==='Nombre del producto'); return '#'+CSS.escape(document.getElementById(l.htmlFor).id)})()`);
  await setInput(nombre, "Harina PAN 1 kg"); await sleep(500);
  await click("Continuar", { wait: 2000 });
  await shot("b2-venta-al-mayor-apagada", "[...document.querySelectorAll('[role=switch]')].pop()");
  await go("/", 9000);
  await waitFor("document.body.innerText.includes('Subir libreta')", 60000); await sleep(3000);
  // The push-notification card («Recibe avisos en este teléfono») covers Inicio on a browser that
  // never answered it. «Ahora no» only declines it; never «Activar».
  if (await js("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Ahora no'&&b.getBoundingClientRect().height>0)"))
    await click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Ahora no'&&b.getBoundingClientRect().height>0).pop()", { wait: 1200 });
  await clearPopups();
  await js("window.scrollTo(0,0)");
  await shot("b3-inicio-subir-libreta");
  // B4, the public calculator, is a page of Web/: phase B4, with a daemon pointed at Web's server.
}

if (FASE === "B4") {
  await go("/calculadora-dolar-bcv", 9000);
  await waitFor("document.body.innerText.includes('Tasa del día')", 60000); await sleep(1500);
  await shot("b4-calculadora");
}

if (FASE === "C") {
  await go("/ventas/nueva", 8000);
  await waitFor("document.body.innerText.includes('Agregar producto')", 60000); await sleep(1200);
  await click("Agregar producto", { wait: 2500 });
  await waitFor("!!document.getElementById('qp-inventario')", 30000);
  await setById("qp-nombre", "Harina PAN 1 kg"); await setById("qp-precio", "1,50"); await sleep(600);
  await shot("c3-hoja-cantidad", "document.getElementById('qp-inventario')");
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(1200);
  await toPayment({ client: null, euros: true });
  await shot("c0-tarjetas-dos-monedas");
  await pagarFirstCard();
  await openMenu("js:document.querySelector('[id^=pago-metodo-]')"); await pick("Efectivo"); await sleep(600);
  await js("window.scrollTo(0,0)");
  await shot("c1-pago-1-de-2-dolares");
  await click(visibleButton("/^Pagar/"), { wait: 2500 });
  await js("window.scrollTo(0,0)");
  await shot("c2-vuelve-a-las-tarjetas");
  await pagarFirstCard();
  await js("window.scrollTo(0,0)");
  await shot("c2b-pago-2-de-2-euros");
  await go(`/s/${M.shareToken}`, 9000);
  await waitFor("[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Productos')", 60000); await sleep(1200);
  await clearPopups();
  await shot("c4-enlace-productos", "[...document.querySelectorAll('h2')].find(h=>h.textContent.trim()==='Productos')");
  // The card's own link, opened as a fresh page. clearPopups() above removes nodes React owns, and
  // a client-side navigation after it throws «removeChild … not a child of this node» (2026-12-12:
  // the capture showed «No pudimos cargar esta pantalla» while the catalogue worked).
  const href = await js(`[...document.querySelectorAll('h2')].find(h=>h.textContent.trim()==='Productos').closest('section').querySelectorAll('a')[1].getAttribute('href')`);
  console.log("  la tarjeta lleva a", href.replace(/[0-9a-f]{16,}/g, "…"));
  await go(href, 9000);
  await waitFor("/Todas \\(/.test(document.body.innerText)", 90000);
  await sleep(1200); await clearPopups();
  await shot("c5-catalogo");
}

if (FASE === "D") {
  const DASH = fileURLToPath(new URL("../../", import.meta.url));
  const env = Object.fromEntries(readFileSync(DASH + ".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("NO ES DEV: la fase D guarda un fiado de prueba");
  const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  // D1-D3 in the sale, nothing saved.
  await toPayment({ qty: 6 });
  await pagarFirstCard();
  await click("Fiado o crédito", { wait: 1200 });
  await openMenu(trig("Plazo de pago")); await pick("30 días");
  await openMenu(trig("Cuotas")); await pick("3 cuotas"); await sleep(900);
  const cuota1 = "document.getElementById('pago-USD-cuota-1')";
  await shot("d1-cuotas-automaticas", cuota1);
  const a = (await dates()).map(([, v]) => v);
  await setById("pago-USD-cuota-3", plus(a[2], 10)); await sleep(800);
  await shot("d2-plazo-queda-en-40", cuota1);
  await setById("pago-USD-cuota-2", plus(a[2], 20)); await sleep(800);
  await shot("d3-fuera-de-orden", cuota1);

  // D4 in the layaway delivery, nothing saved.
  await go(`/apartados/${LAYAWAY}`, 9000);
  await waitFor("[...document.querySelectorAll('main button')].some(b=>b.textContent.trim()==='Entregar')", 60000);
  await click(`js:[...document.querySelectorAll('main button')].filter(b=>b.textContent.trim()==='Entregar').pop()`, { wait: 1800 });
  await click(`js:[...${SHEET}.querySelectorAll('button')].filter(b=>/sin completar/i.test(b.textContent)).pop()`, { wait: 1800 });
  await openMenu(`js:[...${SHEET}.querySelectorAll('label')].find(l=>l.textContent.trim()==='Cuotas').parentElement.querySelector('[role=combobox],button')`);
  await pick("3 cuotas"); await sleep(900);
  const e = await dates();
  await setById(e[2][0], plus(e[2][1], 10)); await sleep(800);
  await shot("d4-entrega-3-cuotas", `document.getElementById(${JSON.stringify(e[0][0])})`);

  // D5: a real fiado with manual dates, seen by the owner and by the client, then deleted.
  const owner = M.ownerId;
  const since = new Date().toISOString();
  let saleId = null;
  let movId = null;
  try {
    await toPayment({ qty: 6 });
    await pagarFirstCard();
    await click("Fiado o crédito", { wait: 1200 });
    await openMenu(trig("Plazo de pago")); await pick("30 días");
    await openMenu(trig("Cuotas")); await pick("3 cuotas"); await sleep(800);
    const b = (await dates()).map(([, v]) => v);
    await setById("pago-USD-cuota-3", plus(b[2], 10)); await sleep(800);
    await click(visibleButton("/^(Finalizar|Pagar)/"), { wait: 2500 });
    for (let k = 0; k < 2; k++)
      if (await js(`[...document.querySelectorAll('button')].some(b=>/^(Finalizar|Continuar)/.test(b.textContent.trim())&&b.getBoundingClientRect().height>0)`))
        await click(visibleButton("/^(Finalizar|Continuar)/"), { wait: 2000 });
    await sleep(6000);
    const { data: sales } = await sb.from("sales").select("id").eq("owner_id", owner).gte("created_at", since).order("created_at", { ascending: false }).limit(1);
    saleId = sales?.[0]?.id ?? null;
    if (!saleId) throw new Error("la venta de prueba no aparece en la base");
    const { data: movs } = await sb.from("movements").select("id, type, cuota_days").eq("sale_id", saleId);
    movId = movs.find((m) => m.type === "charge")?.id ?? null;
    console.log("  fiado de prueba", movId, "cuota_days", JSON.stringify(movs[0]?.cuota_days));
    await go(`/transacciones/${movId}`, 9000);
    await waitFor("/cuotas/i.test(document.body.innerText)", 90000); await sleep(1500); await clearPopups();
    await shot("d5a-detalle-del-dueno", "[...document.querySelectorAll('h2,h3,p')].find(x=>/Próximas cuotas/.test(x.textContent))");
    await go(`/s/${M.shareToken}/t/${movId}`, 9000);
    await waitFor("/cuotas/i.test(document.body.innerText)", 90000); await sleep(1500); await clearPopups();
    await shot("d5b-vista-del-cliente", "[...document.querySelectorAll('h2,h3,p')].find(x=>/Próximas cuotas/.test(x.textContent))");
  } finally {
    // Deleting the sale only unlinks its fiado (measured 2026-12-12), so both go, by id.
    if (saleId) console.log("  venta", saleId, (await sb.from("sales").delete().eq("id", saleId).eq("owner_id", owner)).error?.message ?? "borrada");
    if (movId) console.log("  fiado", movId, (await sb.from("movements").delete().eq("id", movId)).error?.message ?? "borrado");
    console.log("  saldo", (await sb.rpc("recalc_client_running_balance", { p_client_id: JULIA })).error?.message ?? "recalculado");
  }
}
