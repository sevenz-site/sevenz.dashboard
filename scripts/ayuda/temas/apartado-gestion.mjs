// «Abonar, entregar o cancelar un apartado» (CT-186, v0.16.0). Read only: it opens every sheet of
// a layaway's detail and closes it without saving. Needs a layaway «En curso» with part paid, the
// one `temas/apartado.mjs --finalizar` leaves: pass its id. Run from scripts/ayuda.
//
//   node temas/apartado-gestion.mjs <layawayId>
import { go, click, shot, sleep, js, waitFor, openMenu, pick, escape } from "../lib.mjs";
const S = "abonar-entregar-o-cancelar-un-apartado";
const ID = process.argv[2];
if (!ID) throw new Error("falta el id del apartado");
const DETALLE = `/apartados/${ID}`;
const BTN = (t) => `js:[...document.querySelectorAll('main button')].filter(b=>b.textContent.trim()===${JSON.stringify(t)}).pop()`;
// The LAST dialog: a sheet that just closed can still be in the page while it animates out.
const SHEET = "[...document.querySelectorAll('[role=dialog]')].pop()";
const SHEET_P = (t) => `js:[...${SHEET}.querySelectorAll('p,span,h3')].find(p=>p.textContent.trim().startsWith(${JSON.stringify(t)}))?.parentElement`;
const MAS = "js:document.querySelector('button[aria-label=\"Más opciones del apartado\"]')";
const closeSheet = async () => { await escape(); await sleep(900); };

await go("/dashboard", 5000);
await shot(S, 1, "js:[...document.querySelectorAll('a')].find(a=>a.textContent.trim().startsWith('Apartados'))", { pad: 4 });

await go("/apartados", 5000);
await waitFor("document.body.innerText.includes('Gustavo Rondón')");
// v0.20.1: a layaway keeps the decimals it was made with, and the demo has one made at three
// («$1,987»). Out of the PICTURE only: the guide shows a business at two.
await js("[...document.querySelectorAll('main a')].filter(a=>/[$€][\\d.]+,\\d{3}(?!\\d)/.test(a.textContent)).forEach(a=>(a.parentElement.style.display='none')); 1");
await sleep(300);
await shot(S, 2, "js:[...document.querySelectorAll('main a')].find(a=>a.textContent.includes('Gustavo Rondón'))", { pad: 4 });

await go(DETALLE, 5000);
await waitFor("document.body.innerText.includes('Detalle del apartado')");
await js("window.scrollTo(0, document.documentElement.scrollHeight)");
await sleep(500);
await shot(S, 3, BTN("Abonar"), { crop: 0 });

await click(BTN("Abonar"), { wait: 1500 });
await shot(S, 4, "js:document.getElementById('apartado-abono-monto')?.closest('div.flex.flex-col')?.parentElement", { pad: 6 });
console.log("abonar:", (await js(`${SHEET}?.innerText`))?.slice(0, 500));
await closeSheet();

await click(BTN("Entregar"), { wait: 1500 });
await shot(S, 5, `js:[...${SHEET}.querySelectorAll('button')].find(b=>b.textContent.startsWith('Arroz blanco 1 kg'))`, { pad: 6, blur: false });
// «… sin completar el pago» until 2026-12-11, when the owner had the label shortened to
// «Entregar sin completar pago» (with several uncovered products, each button keeps its
// product's name in the middle). The script stopped here until v0.19.0, 2026-12-13.
await shot(S, 6, `js:[...${SHEET}.querySelectorAll('button')].find(b=>b.textContent.includes('sin completar pago'))`, { pad: 6, blur: false });
await closeSheet();

await openMenu(MAS);
await shot(S, 7, "js:document.querySelector('[role=menu]')", { blur: false });
await pick("Cambiar fecha límite");
await sleep(1500);
await shot(S, 8, "js:document.getElementById('apartado-nueva-fecha')?.closest('div.flex.flex-col')", { pad: 6, blur: false });
console.log("fecha:", (await js(`${SHEET}?.innerText`))?.slice(0, 500));
await closeSheet();

await openMenu(MAS);
await pick("Cancelar apartado");
await sleep(1500);
await shot(S, 9, SHEET_P("¿Quién cancela?"), { pad: 6, blur: false });
await shot(S, 10, SHEET_P("¿Qué pasa con lo abonado?"), { pad: 6, blur: false });
await closeSheet();

// «Compartir» was the last button of the detail until 2026-12-11, when the owner had it moved
// into the three-dot menu, first of the list. Opened and not chosen: choosing it shares.
await openMenu(MAS);
await shot(S, 11, "js:[...document.querySelectorAll('[role=menuitem]')].find(i=>i.textContent.trim()==='Compartir')", { pad: 4, blur: false });
await escape();
