// «Avisos en tu teléfono» (push notices, v0.20.0): the window that offers them on Inicio and the
// switch in Mi negocio › Notificaciones. Demo business, read only: NOTHING is switched.
//
// The window is closed with «Ahora no». «Activar» is never pressed: it makes the browser ask for
// its own permission, which a headless browser cannot answer, and a granted permission would
// subscribe the capture browser to the demo owner's notices. For the same reason the phone's own
// question («Permitir») has no picture.
//
// The window shows once per opening of the app (sessionStorage `sevenz:push-asked-this-session`),
// so the script clears that mark and loads Inicio again to bring it back.
import { go, js, sleep, shot, click, waitFor } from "../lib.mjs";

const S = "avisos-en-tu-telefono";
// The window is an alert dialog, not a dialog: lib.mjs's DIALOG does not find it.
const WINDOW = "[...document.querySelectorAll('[role=alertdialog]')].find(d=>d.textContent.includes('Recibe avisos en este teléfono'))";
const WINDOW_OPEN = `!!${WINDOW}`;

await go("/dashboard", 4000);
await js("(()=>{sessionStorage.removeItem('sevenz:push-asked-this-session'); return 1})()");
await go("/dashboard", 4000);
await waitFor(WINDOW_OPEN, 20000);
await sleep(800);
await shot(S, 1, "Activar", { scope: WINDOW, crop: 0, blur: false });
console.log("ventana:", await js(`${WINDOW}.innerText`));
await click("Ahora no", { scope: WINDOW, wait: 1200 });

await go("/profile", 5000);
// The card's own button, found by its heading inside the page: the header's bell is a button
// called «Notificaciones» too, and it was the one this script opened at first.
const NOTICES = "[...document.querySelectorAll('main button')].find(b=>[...b.querySelectorAll('*')].some(e=>!e.children.length&&e.textContent.trim()==='Notificaciones'))";
await waitFor(`!!${NOTICES}`);
// «Guardar cambios» is pinned to the bottom and the card can lie half under it: centre it first.
await js(`(()=>{${NOTICES}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(400);
await shot(S, 2, `js:${NOTICES}`);
await click(`js:${NOTICES}`, { wait: 1200 });
await waitFor("(()=>{const e=document.getElementById('avisos-telefono'); return !!e && e.getBoundingClientRect().height>0})()", 30000);
const ROW = "document.getElementById('avisos-telefono').closest('div.flex.flex-col') || document.getElementById('avisos-telefono').parentElement.parentElement";
await js(`(()=>{(${ROW}).scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(400);
await shot(S, 3, `js:(${ROW})`, { pad: 4 });
console.log("interruptor:", await js(`(${ROW}).innerText`), "| encendido:", await js("document.getElementById('avisos-telefono').getAttribute('aria-checked')"));
// Closed again, as it was found. Nothing was switched, so the form is not dirty.
await click(`js:${NOTICES}`, { wait: 600 });
