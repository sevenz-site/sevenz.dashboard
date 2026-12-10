// Captures for the Drive document of the close cards (owner's request of 2026-12-09, frame
// 2560:21828): the three cards under «Cierres», and the sheet each one opens. Taken from the dev
// app through daemon.mjs with the demo account. Run with the daemon up:
//   MSYS_NO_PATHCONV=1 node cierres-tarjetas-capturas.mjs [phone|web]
//
// READ-ONLY: sheets are opened and closed and a month is picked; nothing is written. The eye is
// toggled back to how it was found.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB = (process.argv[2] ?? "phone") === "web";
const OUT = fileURLToPath(new URL("./raw/cierres-tarjetas/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const call = async (q) => {
  const r = await (await fetch("http://127.0.0.1:9555", { method: "POST", body: JSON.stringify(q) })).json();
  if (!r.ok) throw new Error(`${q.op}: ${r.error}`);
  return r.out;
};
const go = (url, wait = 9000) => call({ op: "go", url, wait });
const ev = (expr) => call({ op: "eval", expr });
const name = (n) => (WEB ? `${n}-web` : n);
const shot = async (n) => {
  await ev("document.activeElement?.blur?.(); document.querySelectorAll('nextjs-portal,[data-sonner-toaster]').forEach(e=>e.remove()); 1");
  await call({ op: "shot", file: `${OUT}${name(n)}.png`, target: null, crop: 0 });
  console.log(`  ✔ ${name(n)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escape = () => ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); new Promise(r=>setTimeout(r,900))");
const CIERRES = `[...document.querySelectorAll('h2')].find(h=>h.textContent.trim()==='Cierres')`;
const MARGEN = WEB ? 300 : 130;
const bajoCabecera = (sel) =>
  ev(`(async()=>{const e=${sel}; if(!e) throw new Error('NOT FOUND');
    scrollTo(0, e.getBoundingClientRect().top + scrollY - ${MARGEN}); await new Promise(r=>setTimeout(r,500));
    const fijo=[...document.querySelectorAll('body *')].filter(x=>{const c=getComputedStyle(x);return (c.position==='sticky'||c.position==='fixed')&&x.getBoundingClientRect().top<=1&&x.getBoundingClientRect().height>60&&x.getBoundingClientRect().height<innerHeight/2&&x.getBoundingClientRect().width>200;});
    const tope=Math.max(0,...fijo.map(x=>x.getBoundingClientRect().bottom));
    scrollBy(0, e.getBoundingClientRect().top - tope - 12); await new Promise(r=>setTimeout(r,500)); return tope})()`);
const abrir = async (id, ms = 3500) => {
  await ev(`(()=>{document.querySelector('#${id} button').click(); return 1})()`);
  await sleep(ms);
};
// Clicks a button or link inside the open sheet by the start of its text.
const enHoja = async (texto, ms = 3500) => {
  await ev(`(()=>{const b=[...document.querySelectorAll('[role=dialog] button, [role=dialog] a')].find(b=>b.innerText.trim().startsWith(${JSON.stringify(texto)})); if(!b) throw new Error('NO ${texto}'); b.click(); return 1})()`);
  await sleep(ms);
};
const scrollHoja = (pos) => ev(`(async()=>{const s=document.querySelector('[role=dialog] .overflow-y-auto'); s.scrollTo(0, ${pos}); await new Promise(r=>setTimeout(r,600)); return 1})()`);
// Scrolls the sheet so the given heading text sits near its top.
const hojaHasta = (texto) => ev(`(async()=>{const s=document.querySelector('[role=dialog] .overflow-y-auto'); const e=[...s.querySelectorAll('p,h3,span,div')].find(x=>x.children.length===0&&x.textContent.trim()===${JSON.stringify(texto)}); if(!e) throw new Error('NO ${texto}'); s.scrollBy(0, e.getBoundingClientRect().top - s.getBoundingClientRect().top - 24); await new Promise(r=>setTimeout(r,600)); return 1})()`);

const BASE = process.env.AYUDA_BASE ?? "http://localhost:3000";
// `solo-whatsapp` retakes only the last picture.
const SOLO_WA = process.argv[3] === "solo-whatsapp";
await go(`${BASE}/dashboard`, 4000);
if (!SOLO_WA) {
await go(`${BASE}/reportes?tab=facturacion`, 12000);

// 1 · the cards, and the eye.
await bajoCabecera(CIERRES);
await shot("tarjetas");
await ev(`(async()=>{${CIERRES}.parentElement.querySelector('button').click(); await new Promise(r=>setTimeout(r,700)); return 1})()`);
await shot("tarjetas-ocultas");
await ev(`(async()=>{${CIERRES}.parentElement.querySelector('button').click(); await new Promise(r=>setTimeout(r,700)); return 1})()`);

// 2 · the day: figures, then today's transactions.
await abrir("cierre-del-dia", 2500);
await shot("hoja-dia");
if (!WEB) { await hojaHasta("Transacciones"); await shot("hoja-dia-transacciones"); }
await escape();

// 3 · the week: figures, then its days; a day opens its transactions.
await abrir("cierre-de-la-semana");
await shot("hoja-semana");
if (!WEB) {
  await hojaHasta("Días"); await shot("hoja-semana-dias");
  await enHoja("Martes 8 dic."); await shot("hoja-semana-martes");
}
await escape();

// 4 · the month: the selector, figures, weeks; the selector open; another month.
await abrir("cierre-del-mes");
await scrollHoja(0);
await shot("hoja-mes");
if (!WEB) {
  await hojaHasta("Semanas"); await shot("hoja-mes-semanas");
  await scrollHoja(0);
  await enHoja("Diciembre 2026", 900); await shot("hoja-mes-selector");
  await enHoja("Noviembre 2026", 5000); await scrollHoja(0); await shot("hoja-mes-noviembre");
}
await escape();
await sleep(800);
// The card went back to the month in course on closing.
await bajoCabecera(CIERRES);
await shot("tarjetas-al-cerrar");
}

// 5 · from the cierre_mensual WhatsApp («Ver mi margen»): the sheet already open on the last closed month.
await go(`${BASE}/reportes?tab=inventario&seccion=margen`, 14000);
// The month's figures load after the sheet opens; wait for the skeleton to go.
for (let t = 0; t < 40; t++) {
  if (await ev(`!!document.querySelector('[role=dialog]') && !document.querySelector('[role=dialog] .animate-pulse, [role=dialog] [data-slot=skeleton]')`)) break;
  await sleep(500);
}
await sleep(800);
await shot("desde-whatsapp");
await escape();
console.log("listo");
