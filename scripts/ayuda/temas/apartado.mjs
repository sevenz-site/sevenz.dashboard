// «Apartar un producto» (CT-186, v0.16.0): the sale wizard with «Apartado» in the payment sheet,
// for Gustavo Rondón (demo business). Read-only unless `--finalizar`, which WRITES a real layaway
// in dev and prints its id: the second topic («abonar-entregar-o-cancelar-un-apartado») captures
// its screens on that layaway. Run from scripts/ayuda.
//
// No WhatsApp leaves: `WHATSAPP_CLIENT_NOTICES` is not set in the dashboard's `.env.local`, and
// the layaway's T1 is gated on it (lib/whatsapp/layaway-notices.ts).
import { go, click, type, shot, sleep, DIALOG, js, waitFor, openMenu, escape, pick } from "../lib.mjs";
const S = "apartar-un-producto";
const SHEET_BTN = (t) => `js:[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()===${JSON.stringify(t)}).pop()`;
const FIELD = (id) => `js:document.getElementById(${JSON.stringify(id)})?.parentElement`;

await go("/dashboard", 4000);
await click("Registrar", { wait: 1200 });
await click("Fiado o venta", { wait: 3000 });
await waitFor("[...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')==='Ver Harina de maíz 1 kg'||b.textContent.trim()==='Ver Harina de maíz 1 kg')");
await click("Ver Harina de maíz 1 kg", { wait: 1500 });
await click("Agregar $", { scope: DIALOG, wait: 1200 });
await click("Ver Arroz blanco 1 kg", { wait: 1500 });
await click("Agregar $", { scope: DIALOG, wait: 1200 });
await click("Ver carrito", { wait: 1500 });
await click("Ir a pago", { wait: 3000 });
await shot(S, 1, "Pagar");
await click("Pagar", { wait: 1800 });
await click("Apartado", { scope: DIALOG, wait: 1500 });
await shot(S, 2, SHEET_BTN("Apartado"), { scope: DIALOG });
// The amount the client hands over today, in bolívares as most do: 1.000 Bs. is about a dollar,
// so «Equivalencia» shows what stays saved. 2 Bs. rounded to $0,00 and said nothing.
await type("js:document.getElementById('apartado-abono')", "1000", { scope: DIALOG });
await shot(S, 3, FIELD("apartado-abono") + ".parentElement", { scope: DIALOG, pad: 6 });
// Something is paid now, so «Método de pago» is required (v0.14.0).
await openMenu("js:document.getElementById('apartado-metodo')");
await pick("Pago móvil");
await shot(S, 4, FIELD("apartado-plazo"), { scope: DIALOG, pad: 6 });
await shot(S, 5, FIELD("apartado-cuotas"), { scope: DIALOG, pad: 6 });
// «Si el cliente cancela»: open it so the options show, ring on the open list.
await openMenu("js:document.getElementById('apartado-retencion')");
await shot(S, 6, "js:document.querySelector('[data-slot=select-content]')", { blur: false });
await pick("Retener el 10 %");
await shot(S, 7, FIELD("apartado-retencion"), { scope: DIALOG, pad: 6 });
// The shopkeeper's own switch for the three notices (frames 1d-1g). Read after mount by a server
// action, so it shows some seconds after the sheet on the dev server.
const BOX = "[...document.querySelectorAll('[role=dialog] label')].find(l=>/notificaciones|avisos/i.test(l.textContent))";
await waitFor(`!!${BOX}`, 30000);
await shot(S, 8, `js:${BOX}.closest('[class*=rounded]')`, { scope: DIALOG, pad: 6 });
console.log("casilla:", await js(`${BOX}.closest('[class*=rounded]').innerText`));
await js("[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Apartar').pop().scrollIntoView({block:'center'})");
await shot(S, 9, SHEET_BTN("Apartar"), { scope: DIALOG });
await js("[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Apartar').pop().click()");
await sleep(1800);
console.log("tras apartar:", (await js("document.body.innerText")).slice(0, 600));
await shot(S, 10, "Continuar", { crop: 0 });
await click("Continuar", { wait: 2000 });
await type("Buscar cliente", "Gustavo", { wait: 1500 });
await shot(S, 11, "Gustavo Rondón", { blur: false });
await click("Gustavo Rondón", { wait: 1500 });
console.log("cliente:", (await js("document.body.innerText")).slice(0, 900));
await shot(S, 12, "js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim().startsWith('Finalizar')).pop()", { crop: 0 });
if (process.argv.includes("--finalizar")) {
  await js("[...document.querySelectorAll('button')].filter(b=>b.textContent.trim().startsWith('Finalizar')).pop().click()");
  await waitFor("document.body.innerText.includes('registrado con éxito')");
  await sleep(1500);
  await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Compartir')?.scrollIntoView({block:'center',behavior:'instant'})");
  await sleep(500);
  await shot(S, 13, "Compartir", { crop: 0 });
  console.log("url final:", await js("location.pathname + location.search"));
} else {
  await escape();
}
