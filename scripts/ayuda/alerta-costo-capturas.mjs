// Captures for the below-cost alert, the inventory stepper and the «Cantidad en inventario» label
// (commit d7a7dcc, 2026-12-11/12). Taken from the dev app through daemon.mjs with the demo
// account. Run with a daemon up on a port no other session uses (on 2026-12-12 another session
// was driving 9557 and moved the page mid-capture; 9611 was free):
//   MSYS_NO_PATHCONV=1 AYUDA_PORT=9611 node alerta-costo-capturas.mjs <hoja|catalogo|carrito|editar> [web]
// For the 1280 px captures, a second daemon with AYUDA_W=1280 AYUDA_H=800 and the `web` argument.
// The PDF is built from these captures by raw/alerta-costo-pdf.py (raw/ is not in git).
//
// WRITES NOTHING TO THE DATABASE: every alert is closed with «Cambiar precio», which keeps the
// form open and saves nothing, and every form is left without saving. «carrito» leaves the flour
// in the browser's cart, which is not a sale until it is registered.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FASE = process.argv[2] ?? "hoja";
const WEB = process.argv[3] === "web";
const OUT = fileURLToPath(new URL("./raw/alerta-costo/", import.meta.url));
mkdirSync(OUT, { recursive: true });
const PORT = process.env.AYUDA_PORT ?? 9555;
const BASE = process.env.AYUDA_BASE ?? "http://localhost:3000";

const call = async (q) => {
  const r = await (await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", body: JSON.stringify(q) })).json();
  if (!r.ok) throw new Error(`${q.op}: ${r.error}`);
  return r.out;
};
const go = (url, wait = 9000) => call({ op: "go", url, wait });
const ev = (expr) => call({ op: "eval", expr });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (n) => {
  await ev("document.activeElement?.blur?.(); document.querySelectorAll('nextjs-portal,[data-sonner-toaster]').forEach(e=>e.remove()); 1");
  await call({ op: "shot", file: `${OUT}${WEB ? n + "-web" : n}.png`, target: null, crop: 0 });
  console.log(`  ✔ ${WEB ? n + "-web" : n}`);
};
// The last visible button whose text starts with `t` (dialogs stack on top).
const boton = (t) =>
  ev(`(async()=>{const v=(e)=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
    const b=[...document.querySelectorAll('button')].filter(v).filter(b=>b.innerText.trim().startsWith(${JSON.stringify(t)})||b.getAttribute('aria-label')===${JSON.stringify(t)}).pop();
    if(!b) throw new Error('NO BOTÓN ${t}'); b.scrollIntoView({block:'center'}); b.click(); await new Promise(r=>setTimeout(r,1500)); return b.innerText.trim()||b.getAttribute('aria-label')})()`);
const escribir = (sel, valor) =>
  ev(`(async()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) throw new Error('NO ${sel}');
    el.focus(); const set=Object.getOwnPropertyDescriptor((el.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement).prototype,'value').set;
    set.call(el, ${JSON.stringify(valor)}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise(r=>setTimeout(r,500)); return el.value})()`);
const alVer = (sel) =>
  ev(`(async()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) throw new Error('NO ${sel}'); e.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,500)); return 1})()`);
const texto = (sel) => ev(`(document.querySelector(${JSON.stringify(sel)})||document.body).innerText.replace(/\\n+/g,' | ').slice(0,600)`);

if (FASE === "hoja") {
  await go(`${BASE}/ventas/nueva`, 12000);
  // «Agregar producto» stays disabled until the catalogue has loaded.
  await ev(`(async()=>{for(let i=0;i<240;i++){const b=[...document.querySelectorAll('button')].find(b=>/Agregar producto/.test(b.innerText)); if(b&&!b.disabled) return i; await new Promise(r=>setTimeout(r,500));} throw new Error('catálogo sin cargar')})()`);
  await boton("Agregar producto");
  await sleep(1500);
  await escribir("#qp-nombre", "Pasta corta 500 g");
  await escribir("#qp-costo", "2");
  await escribir("#qp-precio", "1,50");
  // A new product starts at 1; emptied, the field reads «Sin contar» and «−» is off.
  await escribir("#qp-inventario", "");
  await alVer("#qp-inventario");
  await shot("hoja-inventario-vacio");
  await boton("Agregar una al inventario");
  await boton("Agregar una al inventario");
  await boton("Agregar una al inventario");
  await alVer("#qp-inventario");
  await shot("hoja-inventario-3");
  // The sheet's own submit, «Agregar $…» (the last button in the DOM is the sheet's close X).
  await boton("Agregar $");
  await sleep(1000);
  console.log("  alerta:", await texto("[role=alertdialog]"));
  await shot("hoja-alerta");
  await boton("Cambiar precio");
  console.log("  tras cancelar, inventario =", await ev("document.querySelector('#qp-inventario')?.value"));
} else if (FASE === "catalogo") {
  // «Crear producto» from the catalogue: step 1 with «Cantidad en inventario», step 2 with a
  // wholesale price under the cost, then 4/4 and «Crear producto», which asks.
  const pantalla = () =>
    ev(`(()=>{const t=document.body.innerText.split('\\n').filter(Boolean).join(' | ').slice(0,700); const els=[...document.querySelectorAll('input,button,[role=switch]')].map(e=>(e.id||e.getAttribute('aria-label')||e.innerText.trim().slice(0,22))+(e.getAttribute('role')==='switch'?'['+e.getAttribute('aria-checked')+']':'')); return t+' ## '+els.join(',')})()`);
  await go(`${BASE}/productos/nuevo`, 15000);
  await escribir("#producto_nombre", "Pasta corta 500 g");
  await escribir("#producto_cantidad", "12");
  await alVer("#producto_cantidad");
  await shot("catalogo-paso1");
  await boton("Continuar");
  await sleep(1500);
  await escribir("#producto_costo", "2");
  await escribir("#precio_retail", "2,50");
  await ev(`(async()=>{document.querySelector('#venta_wholesale').click(); await new Promise(r=>setTimeout(r,1500)); return 1})()`);
  console.log("  2/4:", await pantalla());
  await escribir("#precio_wholesale", "1,80");
  await sleep(800);
  await alVer("#precio_wholesale");
  await shot("catalogo-paso2");
  for (let i = 0; i < 2; i++) {
    await boton("Continuar");
    await sleep(1500);
    console.log(`  paso ${i + 3}:`, (await pantalla()).slice(0, 300));
  }
  await shot("catalogo-paso4");
  await boton("Crear producto");
  await sleep(1500);
  console.log("  alerta:", await texto("[role=alertdialog]"));
  await shot("catalogo-alerta");
  await boton("Cambiar precio");
  await sleep(1500);
  console.log("  tras cancelar:", (await pantalla()).slice(0, 200));
} else if (FASE === "carrito") {
  // The quick sheet editing a catalogue product from the cart: «Harina de maíz 1 kg» of the
  // demo account, cost $1,15, price $1,60. The price goes down to $1,00 and «Guardar $1,00» asks.
  await go(`${BASE}/ventas/nueva`, 15000);
  await ev(`(async()=>{for(let i=0;i<240;i++){const b=[...document.querySelectorAll('button')].find(b=>/Agregar producto/.test(b.innerText)); if(b&&!b.disabled) return i; await new Promise(r=>setTimeout(r,500));} throw new Error('catálogo sin cargar')})()`);
  // The cart may survive from an earlier run; only add the flour when it is not there.
  const hayCarrito = await ev(`!![...document.querySelectorAll('button')].find(b=>b.innerText.includes('Ver carrito'))`);
  if (!hayCarrito) {
    await boton("Ver Harina de maíz 1 kg");
    await boton("Agregar $1,60");
  }
  await boton("Ver carrito");
  await boton("Editar");
  await sleep(1500);
  await escribir("#qp-precio", "1,00");
  await sleep(600);
  await alVer("#qp-precio");
  await shot("carrito-editar");
  await boton("Guardar $");
  await sleep(1000);
  console.log("  alerta:", await texto("[role=alertdialog]"));
  await shot("carrito-alerta");
  await boton("Cambiar precio");
  console.log("  tras cancelar, precio =", await ev("document.querySelector('#qp-precio')?.value"));
} else if (FASE === "editar") {
  // «Café molido 250 g» of the demo account: cost $2,30, retail $3,20. The retail price goes
  // down to $2,00 and «Guardar» asks; «Cambiar precio» leaves it unsaved.
  const id = process.argv[4] ?? "b6f9125b-e2d2-445b-9ee2-15573018f0a7";
  await go(`${BASE}/productos/${id}/editar`, 15000);
  const paso = () => ev(`document.body.innerText.split('\\n').filter(Boolean).slice(0,6).join(' | ')`);
  console.log("  entra en:", await paso());
  for (let i = 0; i < 3 && !(await paso()).includes("2/4"); i++) {
    if ((await paso()).includes("4/4")) await boton("Editar"); else await boton("Continuar");
    await sleep(1500);
  }
  console.log("  paso:", await paso());
  await escribir("#precio_retail", "2,00");
  await sleep(800);
  await alVer("#precio_retail");
  await shot("editar-paso2");
  for (let i = 0; i < 2; i++) { await boton("Continuar"); await sleep(1500); }
  console.log("  paso:", await paso());
  await boton("Guardar");
  await sleep(1500);
  console.log("  alerta:", await texto("[role=alertdialog]"));
  await shot("editar-alerta");
  await boton("Cambiar precio");
  await sleep(1200);
  console.log("  tras cancelar:", await paso());
}
