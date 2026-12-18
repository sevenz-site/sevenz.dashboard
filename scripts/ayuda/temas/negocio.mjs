import { go, click, shot, sleep, js, waitFor } from "../lib.mjs";
const S = "mi-negocio";
await go(`/dashboard`, 4000);
await click("Abrir menú", { wait: 1500 });
await shot(S, 1, "js:[...document.querySelectorAll('a')].find(a=>a.textContent.trim()==='Mi negocio')", { crop: 0 });
await go(`/profile`, 5000);
await shot(S, 2, "Subir logo");
await shot(S, 3, "js:[...document.querySelectorAll('label')].find(e=>e.textContent.trim()==='Nombre del negocio').parentElement");
// 2026-11-18: the catalogue's address box sits under the address, then «Personalizar
// catálogo». Shown as the demo has it and NEVER ticked here: a tick makes the form dirty,
// and its «leave without saving» prompt then hangs the next script's first navigation
// (it did on 2026-11-18, with personalizar.mjs).
const BOX = "[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Mostrar mi dirección en el catálogo'))";
await js(`(()=>{${BOX}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(400);
await shot(S, 4, `js:${BOX}.parentElement`, { pad: 4 });
// v0.20.1, 2026-12-18: «Decimales en dólares y euros». Shown as the demo has it and never pressed,
// for the same reason as the box above.
const DECIMALS = "[...document.querySelectorAll('h2')].find(h=>h.textContent.trim()==='Decimales en dólares y euros'&&h.getBoundingClientRect().height>0).closest('section')";
await js(`(()=>{${DECIMALS}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(400);
await shot(S, 14, `js:${DECIMALS}`, { pad: 6 });
const CARD = "[...document.querySelectorAll('h2')].find(h=>h.textContent.trim()==='Personalizar catálogo').closest('section')";
await js(`(()=>{${CARD}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(300);
await shot(S, 5, `js:${CARD}`, { pad: 4 });
await shot(S, 6, "Agregar método de pago");
const NOTICES = "js:[...document.querySelectorAll('*')].filter(e=>!e.children.length&&e.textContent.trim()==='Avisos por WhatsApp activados').pop().closest('button')";
// «Guardar cambios» is stuck to the bottom and the card can lie half under it: centre it first.
await js(`(()=>{${NOTICES.slice(3)}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
await sleep(400);
await shot(S, 7, NOTICES);
// v0.10.0: «Consejos de Sevenz», a second switch inside the same accordion. Opened for the
// picture only: nothing is switched, so the demo owner keeps both as the seed left them.
await click(NOTICES, { wait: 1200 });
// v0.19.0, 2026-12-13: «Avisos en este teléfono» (push) opens the accordion now, so «Consejos
// de Sevenz» ends lower, half under «Guardar cambios». Centred first, like the card above.
await js("document.getElementById('consejos-sevenz').scrollIntoView({block:'center',behavior:'instant'})");
await sleep(400);
await shot(S, 8, "js:document.getElementById('consejos-sevenz').closest('div').parentElement", { pad: 4 });
// v0.16.0 (CT-186): the third switch, «Notificaciones de apartado». Shown, never switched.
await waitFor("!!document.getElementById('avisos-apartado')", 30000);
await js("document.getElementById('avisos-apartado').closest('div.flex.flex-col').scrollIntoView({block:'center',behavior:'instant'})");
await sleep(400);
await shot(S, 13, "js:document.getElementById('avisos-apartado').closest('div.flex.flex-col')", { pad: 4 });
await click(NOTICES, { wait: 800 });
await sleep(400);
// Centred too: at rest the button lay under «Guardar cambios» and the ring landed on the bar.
await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cambiar contraseña').scrollIntoView({block:'center',behavior:'instant'})");
await sleep(400);
await shot(S, 9, "Cambiar contraseña");
// Since C1 of PL-22 (v0.4.0) the number and the second factor live here too.
await shot(S, 10, "js:[...document.querySelectorAll('p')].find(e=>e.textContent.trim()==='Verificación en dos pasos').closest('section')", { pad: 4 });
await shot(S, 11, "Guardar cambios", { crop: 0 });
