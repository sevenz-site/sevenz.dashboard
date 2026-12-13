// «Apartar un producto» (CT-186, v0.16.0): the sale wizard with «Apartado» chosen on the payment
// step, for Gustavo Rondón (demo business). Read-only unless `--finalizar`, which WRITES a real
// layaway in dev and prints its id: the second topic («abonar-entregar-o-cancelar-un-apartado»)
// captures its screens on that layaway. Run from scripts/ayuda.
//
// No WhatsApp leaves: `WHATSAPP_CLIENT_NOTICES` is not set in the dashboard's `.env.local`, and
// the layaway's T1 is gated on it (lib/whatsapp/layaway-notices.ts).
//
// v0.19.0, 2026-12-13: the payment step became a PAGE. There is no card with «Pagar» and no
// sheet: «3/4 Registrar pago» holds the layaway's fields, its button reads «Continuar» (it was
// «Apartar») and the screen that summed up the first payment is gone. The topic went from 13
// pictures to 12.
import { go, click, type, shot, sleep, DIALOG, js, waitFor, openMenu, escape, pick } from "../lib.mjs";
const S = "apartar-un-producto";
const FIELD = (id) => `js:document.getElementById(${JSON.stringify(id)})?.parentElement`;
const CENTER = (id) => js(`document.getElementById(${JSON.stringify(id)}).scrollIntoView({block:'center',behavior:'instant'})`);
const LAST_BTN = (starts) => `js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim().startsWith(${JSON.stringify(starts)})).pop()`;

await go("/dashboard", 4000);
await click("Registrar", { wait: 1200 });
await click("Fiado o venta", { wait: 3000 });
await waitFor("[...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')==='Ver Harina de maíz 1 kg'||b.textContent.trim()==='Ver Harina de maíz 1 kg')");
await click("Ver Harina de maíz 1 kg", { wait: 1500 });
await click("Agregar $", { scope: DIALOG, wait: 1200 });
await click("Ver Arroz blanco 1 kg", { wait: 1500 });
await click("Agregar $", { scope: DIALOG, wait: 1200 });
await click("Ver carrito", { wait: 1500 });
await shot(S, 1, "Ir a pago", { crop: 0 });
await click("Ir a pago", { wait: 1000 });
await waitFor("!!document.getElementById('pago-monto')");
await sleep(800);
await click("Apartado", { wait: 1500 });
await shot(S, 2, "Apartado");
// The amount the client hands over today, in bolívares as most do: 1.000 Bs. is about a dollar,
// so «Equivalencia» shows what stays saved. 2 Bs. rounded to $0,00 and said nothing.
await type("js:document.getElementById('apartado-abono')", "1000");
await shot(S, 3, FIELD("apartado-abono") + ".parentElement", { pad: 6 });
// Something is paid now, so «Método de pago» is required (v0.14.0).
await openMenu("js:document.getElementById('apartado-metodo')");
await pick("Pago móvil");
// Each field is brought to the middle first: at rest the lower ones sit under «Continuar»,
// which is pinned to the bottom of the page.
await CENTER("apartado-plazo");
await shot(S, 4, FIELD("apartado-plazo"), { pad: 6 });
await CENTER("apartado-cuotas");
await shot(S, 5, FIELD("apartado-cuotas"), { pad: 6 });
// «Si el cliente cancela»: open it so the options show, ring on the open list.
await CENTER("apartado-retencion");
await openMenu("js:document.getElementById('apartado-retencion')");
await shot(S, 6, "js:document.querySelector('[data-slot=select-content]')", { blur: false });
await pick("Retener el 10 %");
await CENTER("apartado-retencion");
await shot(S, 7, FIELD("apartado-retencion"), { pad: 6 });
// The shopkeeper's own switch for the three notices (frames 1d-1g). Read after mount by a server
// action, so it shows some seconds after the page on the dev server.
const BOX = "[...document.querySelectorAll('label')].find(l=>/notificaciones|avisos/i.test(l.textContent))";
await waitFor(`!!${BOX}`, 30000);
await js(`${BOX}.scrollIntoView({block:'center',behavior:'instant'})`);
await sleep(400);
await shot(S, 8, `js:${BOX}.closest('[class*=rounded]')`, { pad: 6 });
console.log("casilla:", await js(`${BOX}.closest('[class*=rounded]').innerText`));
await CENTER("apartado-nota");
await sleep(400);
await shot(S, 9, LAST_BTN("Continuar"), { crop: 0 });
await click(LAST_BTN("Continuar"), { wait: 1000 });
await waitFor("document.body.innerText.includes('Información del cliente')");
await sleep(800);
await type("Buscar cliente", "Gustavo", { wait: 1500 });
await shot(S, 10, "Gustavo Rondón", { blur: false });
await click("Gustavo Rondón", { wait: 1500 });
console.log("cliente:", (await js("document.body.innerText")).slice(0, 900));
await shot(S, 11, LAST_BTN("Finalizar"), { crop: 0 });
if (process.argv.includes("--finalizar")) {
  await click(LAST_BTN("Finalizar"), { wait: 1000 });
  await waitFor("document.body.innerText.includes('registrado con éxito')");
  await sleep(1500);
  await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Compartir')?.scrollIntoView({block:'center',behavior:'instant'})");
  await sleep(500);
  await shot(S, 12, "Compartir", { crop: 0 });
  console.log("url final:", await js("location.pathname + location.search"));
  console.log("exito:", (await js("document.body.innerText")).slice(0, 700));
} else {
  await escape();
}
