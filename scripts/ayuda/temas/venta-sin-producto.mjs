// «Vender sin elegir producto» (v0.13.0, CT-183: «Omitir»). Demo business. READ ONLY: it stops
// on the payment step, before anything is saved. The steps before «Omitir» reuse the pictures of
// «Registrar una venta o un fiado» (1 and 2), which show the same two taps.
//
// v0.19.0, 2026-12-13: the payment step became a PAGE. «3/4 Registrar pago» is the form itself,
// with no card and no «Pagar» to open it, so the last picture rings the two ways of paying. A
// sale with no product offers «De contado» and «Fiado o crédito», not «Apartado».
import { go, click, type, shot, sleep, waitFor } from "../lib.mjs";

const S = "vender-sin-producto";
await go("/ventas/nueva", 6000);
// v0.20.0, 2026-12-17: «Omitir» is «Continuar sin producto», at the bottom of the product step,
// and shows only while the cart is empty. The list is waited for too: the button is there before
// the products, and a picture taken then shows an empty screen.
await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Continuar sin producto')");
await waitFor("[...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label')||'').startsWith('Agregar '))");
await sleep(800);
await shot(S, 1, "Continuar sin producto", { pad: 6, crop: 0 });
await click("Continuar sin producto", { wait: 1500 });
await waitFor("!!document.querySelector('#venta-monto-USD')");
await sleep(800);
await type("js:document.querySelector('#venta-monto-USD')", "5", { wait: 1200 });
await shot(S, 2, "js:document.querySelector('#venta-monto-USD')", { pad: 6 });
await shot(S, 3, "Agregar monto en Euro", { pad: 6 });
await type("js:document.querySelector('#venta-descripcion')", "Recarga de teléfono", { wait: 800 });
await shot(S, 4, "js:document.querySelector('#venta-descripcion')", { pad: 6 });
await click("Continuar", { wait: 1000 });
await waitFor("!!document.getElementById('pago-monto')");
await sleep(1200);
// The group of chips under «¿Cómo paga?» (v0.20.0: none of them starts chosen): the closest ancestor of «De contado» that also
// holds «Fiado o crédito».
await shot(S, 5, "js:(()=>{let e=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='De contado');while(e&&!e.textContent.includes('Fiado o crédito'))e=e.parentElement;return e})()", { pad: 6 });
