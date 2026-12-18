// Shared by the capture scripts that walk the sale wizard (v0.20.0, 2026-12-17).
//
// Tapping a product's row adds it and lands on the cart. A product priced in more than one
// currency opens the «Selecciona moneda» sheet first: its first option (dollars) comes chosen, so
// pressing the sheet's «Continuar» is enough. The demo's «Harina de maíz 1 kg» gained a euro
// price on 2026-12-18, mid-run, and the scripts that tapped it stopped on that sheet.
import { click, js, sleep, waitFor } from "../lib.mjs";

export const HAS_ROW = (name) => `[...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')===${JSON.stringify(`Agregar ${name}`)})`;
const SHEET_OPEN = "[...document.querySelectorAll('[role=dialog]')].some(d=>d.querySelector('h2')?.textContent.trim()==='Selecciona moneda')";
const IN_CART = "/\\d\\/\\d Carrito/.test(document.body.innerText)";

// Types in the header's «Buscar producto», which also works from the cart.
export async function searchProduct(term) {
  await js(`(()=>{const el=document.querySelector('input[placeholder="Buscar producto"]'); el.focus(); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el, ${JSON.stringify(term)}); el.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
}

// Adds a product that is on screen and waits for the cart.
export async function addToCart(name) {
  await waitFor(HAS_ROW(name));
  // The rows are in the page before they answer a tap on a cold dev server.
  await sleep(1200);
  await click(`Agregar ${name}`, { wait: 1500 });
  await waitFor(`${SHEET_OPEN} || ${IN_CART}`);
  if (await js(SHEET_OPEN)) {
    await js("(()=>{const d=[...document.querySelectorAll('[role=dialog]')].find(d=>d.querySelector('h2')?.textContent.trim()==='Selecciona moneda'); [...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Continuar').click(); return 1})()");
    await sleep(1200);
  }
  await waitFor(IN_CART);
  await sleep(600);
}
