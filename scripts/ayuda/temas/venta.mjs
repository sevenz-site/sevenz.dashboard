// «Registrar una venta o un fiado»: the sale wizard, end to end, as a fiado to
// Julia Ramírez (demo business). Finishing it WRITES a real sale in dev.
//
// v0.20.0, 2026-12-17: «Fiado o venta» is «Venta», the product step is a list whose rows add to
// the cart at a tap, and the ways of paying start with none chosen. Still 18 pictures: 4 is the
// line's stepper and 5 the search from the cart (they were the quantity sheet and «Ver carrito»).
//
// v0.19.0, 2026-12-13: the payment step became a PAGE. A sale in one currency no longer shows a
// card with «Pagar» that opens a sheet: «3/4 Registrar pago» is the form itself, it ends in
// «Continuar», and the screen that summed up what was left owing is gone. The topic went from 19
// pictures to 18, and one of them is new: the table of cuotas, whose dates can be moved by hand.
import { go, click, type, shot, sleep, DIALOG, js, waitFor, openMenu, pick } from "../lib.mjs";
const S = "registrar-un-fiado";
// The select that follows a label with no `for` («Plazo de pago», «Cuotas»).
const SELECT_OF = (label) => `js:[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(label)})?.parentElement.querySelector('button')`;
// The block a field lives in: its label, the control and the line under it.
const FIELD_OF = (label) => `js:[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(label)})?.parentElement`;
const HAS_BUTTON = (t) => `[...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label')||b.textContent).trim()===${JSON.stringify(t)})`;

await go("/dashboard", 4000);
await shot(S, 1, "Registrar");
await click("Registrar", { wait: 1200 });
await shot(S, 2, "Venta", { scope: DIALOG });
await click("Venta", { wait: 2000 });
// A cold route takes its time on the dev server: wait for the products, not for a clock.
await waitFor(HAS_BUTTON("Agregar Harina de maíz 1 kg"));
await sleep(800);
// v0.20.0, 2026-12-17: the product step is a list of rows under a header with the back arrow,
// «Buscar producto» and «Crear». Tapping a row ADDS the product and lands on «2/4 Carrito»: the
// quantity sheet with «Agregar» and the «Ver carrito» step are gone from this walk, and
// «Agregar más productos» does not exist any more (the header's search works from the cart).
// Brought to the middle first: at rest the row lies under «Continuar sin producto», which is
// pinned to the bottom, and the ring landed on that bar.
await js(`(()=>{[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Agregar Harina de maíz 1 kg').scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(500);
await shot(S, 3, "Agregar Harina de maíz 1 kg", { pad: 4 });
await click("Agregar Harina de maíz 1 kg", { wait: 1500 });
await waitFor("document.body.innerText.includes('2/4 Carrito')");
await sleep(600);
// The line's stepper: the bin (or «Quitar uno»), the quantity and «Agregar uno».
await shot(S, 4, "js:document.querySelector('[aria-label=\"Agregar uno\"]').parentElement", { pad: 6 });
// The second product comes from the header's search, typed with a slip on purpose: «arros»
// finds «Arroz blanco 1 kg» (lib/search/forgiving.ts). The list takes a moment to filter.
await type("js:document.querySelector('input[placeholder=\"Buscar producto\"]')", "arros", { wait: 500 });
await waitFor(`${HAS_BUTTON("Agregar Arroz blanco 1 kg")} && !${HAS_BUTTON("Agregar Aceite vegetal 1 L")}`);
await sleep(600);
// 480 and not 440: the window starts at the top of the screen, so the search shows whole.
await shot(S, 5, "Agregar Arroz blanco 1 kg", { pad: 4, blur: false, crop: 480 });
await click("Agregar Arroz blanco 1 kg", { wait: 1500 });
await waitFor("document.body.innerText.includes('2/4 Carrito')");
await sleep(600);
await shot(S, 6, "Ir a pago", { crop: 0 });
await click("Ir a pago", { wait: 1000 });
await waitFor("!!document.getElementById('pago-monto')");
await sleep(800);
// «3/4 Registrar pago», the page. v0.20.0: the three chips of «¿Cómo paga?» start with NONE
// chosen and one is required («Selecciona cómo paga.»); the amount is already written.
await shot(S, 7, "De contado");
await click("De contado", { wait: 1200 });
await waitFor("!!document.getElementById('pago-metodo-USD')");
// v0.10.0 (migration 214): «Método de pago» under the amount, whenever something is paid now.
// Since v0.14.0 it opens empty on «Seleccionar opción» and is required; the fiado this script
// registers hands nothing over, so no method is asked for when it goes on.
// Brought to the middle first: at rest the field sits under «Continuar», which is pinned to the
// bottom of the page, and the ring landed on the button.
await js("document.getElementById('pago-metodo-USD').scrollIntoView({block:'center',behavior:'instant'})");
await sleep(400);
await shot(S, 8, "js:document.getElementById('pago-metodo-USD').parentElement", { pad: 6 });
await click("Fiado o crédito", { wait: 1200 });
await shot(S, 9, "Fiado o crédito");
await shot(S, 10, "js:document.getElementById('pago-monto').closest('div.flex, div')");
// 30 days in 3 cuotas, so the table of cuotas shows: with «Pago único» there is none.
await openMenu(SELECT_OF("Plazo de pago"));
await pick("30 días");
await openMenu(SELECT_OF("Cuotas"));
await pick("3 cuotas");
await sleep(600);
await shot(S, 11, FIELD_OF("Plazo de pago"), { pad: 6 });
// v0.19.0: each cuota's date is an input the shopkeeper can move. Nothing is moved here: the
// ring goes on the table, with the dates the app worked out.
await shot(S, 12, "js:document.getElementById('pago-USD-cuota-1').closest('.rounded-\\\\[10px\\\\]')", { pad: 6 });
await js("document.getElementById('pago-nota').scrollIntoView({block:'center',behavior:'instant'})");
await sleep(400);
await shot(S, 13, "Continuar", { crop: 0 });
await click("Continuar", { wait: 1000 });
await waitFor("document.body.innerText.includes('Información del cliente')");
await sleep(800);
await shot(S, 14, "Buscar cliente");
await type("Buscar cliente", "Julia", { wait: 1500 });
await shot(S, 15, "Julia Ramírez", { blur: false });
await click("Julia Ramírez", { wait: 1500 });
// The chosen client's card can take longer than the click's wait on a busy dev server.
await waitFor("[...document.querySelectorAll('label')].some(l=>l.textContent.includes('acepta recibir avisos'))");
await sleep(500);
await shot(S, 16, "acepta recibir avisos");
await shot(S, 17, "Finalizar", { crop: 0 });
if (process.argv.includes("--finalizar")) {
  await click("Finalizar", { wait: 1000 });
  await waitFor("document.body.innerText.includes('registrada con éxito')"); await sleep(1500);
  // The bottom bar is back on the success screens (2026-10-24) and, at rest, sits on top of
  // «Compartir»: the ring landed on the bar. Bring the button to the middle first.
  await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Compartir')?.scrollIntoView({block:'center',behavior:'instant'})");
  await sleep(500);
  await shot(S, 18, "Compartir", { crop: 0 });
  // Printed for the clean-up: the sale is removed BY ID afterwards.
  console.log("url final:", await js("location.pathname + location.search"));
}
