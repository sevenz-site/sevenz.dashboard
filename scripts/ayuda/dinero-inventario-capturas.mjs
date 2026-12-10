// Captures for the Reportes adjustments of 2026-12-09: «Dinero en inventario» as the first card
// of Métricas, its sheet, the «Productos disponibles» sheet without «Capital en inventario», and
// «Métodos de pago» above «Abonos a apartados» in Facturación. Taken from the dev app through
// daemon.mjs with the demo account. Run with the daemon up:
//   MSYS_NO_PATHCONV=1 node dinero-inventario-capturas.mjs [phone|web] [bordes]
// `bordes` takes only the edge-case sheet, after the temporary products (one with cost and no
// margin, one with no cost) were created in dev.
//
// READ-ONLY: sheets are opened and closed, nothing is written.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB = (process.argv[2] ?? "phone") === "web";
const BORDES = process.argv[3] === "bordes";
const OUT = fileURLToPath(new URL("./raw/dinero-inventario/", import.meta.url));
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
const MARGEN = WEB ? 300 : 130;
// Scrolls an element to just under the sticky header, measured after the scroll.
const bajoCabecera = (sel) =>
  ev(`(async()=>{const e=${sel}; if(!e) throw new Error('NOT FOUND');
    scrollTo(0, e.getBoundingClientRect().top + scrollY - ${MARGEN}); await new Promise(r=>setTimeout(r,500));
    const fijo=[...document.querySelectorAll('body *')].filter(x=>{const c=getComputedStyle(x);return (c.position==='sticky'||c.position==='fixed')&&x.getBoundingClientRect().top<=1&&x.getBoundingClientRect().height>60&&x.getBoundingClientRect().height<innerHeight/2&&x.getBoundingClientRect().width>200;});
    const tope=Math.max(0,...fijo.map(x=>x.getBoundingClientRect().bottom));
    scrollBy(0, e.getBoundingClientRect().top - tope - 12); await new Promise(r=>setTimeout(r,500)); return tope})()`);
const escape = () => ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); new Promise(r=>setTimeout(r,800))");
const abrir = (texto) =>
  ev(`(async()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim().startsWith(${JSON.stringify(texto)})); if(!b) throw new Error('NO ${texto}'); b.click(); await new Promise(r=>setTimeout(r,1800)); return 1})()`);
const metricas = `[...document.querySelectorAll('h2,h3')].find(h=>/Métricas del inventario/.test(h.textContent))`;

// AYUDA_BASE is the same variable daemon.mjs reads: the release server (:3100) on 2026-12-09.
const BASE = process.env.AYUDA_BASE ?? "http://localhost:3000";
await go(`${BASE}/reportes?tab=inventario`, 12000);

if (BORDES) {
  await abrir("Dinero en inventario");
  await shot("hoja-dinero-bordes-arriba");
  // The last rows: the product without margin and the one without cost, at the end.
  await ev(`(async()=>{const d=document.querySelector('[role=dialog]'); const s=[...d.querySelectorAll('*')].find(x=>x.scrollHeight>x.clientHeight+20&&getComputedStyle(x).overflowY!=='visible'); (s||d).scrollTop=1e6; await new Promise(r=>setTimeout(r,600)); return 1})()`);
  await shot("hoja-dinero-bordes-abajo");
  // The product with cost and no margin, found with the sheet's own search box.
  await ev(`(async()=>{const i=document.querySelector('[role=dialog] input'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(i,'Café'); i.dispatchEvent(new Event('input',{bubbles:true})); i.blur(); await new Promise(r=>setTimeout(r,900)); return 1})()`);
  await shot("hoja-dinero-sin-margen");
  await escape();
} else {
  await bajoCabecera(metricas);
  await shot("metricas");
  await abrir("Dinero en inventario");
  await shot("hoja-dinero");
  await escape();
  await abrir("Productos disponibles");
  await shot("hoja-disponibles");
  await escape();

  await go(`${BASE}/reportes?tab=facturacion`, 12000);
  await bajoCabecera(`document.getElementById('metodos-de-pago')`);
  await shot("metodos-de-pago");
  // release/v0.17.0 shipped without layaways (CT-186 went to v0.18.0), so that block is not
  // there and «Transacciones» follows. Two pictures then show the order instead: the end of
  // «Ventas de contado» over the title, and the end of the block over «Transacciones».
  if (await ev(`!!document.getElementById('abonos-a-apartados')`)) {
    await bajoCabecera(`document.getElementById('abonos-a-apartados')`);
    await shot("abonos-a-apartados");
  } else {
    const aMedias = (id) =>
      ev(`(async()=>{const e=document.getElementById(${JSON.stringify(id)}); scrollBy(0, e.getBoundingClientRect().top - innerHeight*0.55); await new Promise(r=>setTimeout(r,600)); return 1})()`);
    await aMedias("metodos-de-pago");
    await shot("contado-y-metodos");
    await aMedias("transacciones");
    await shot("metodos-y-transacciones");
  }
}
