// «Mi negocio: tus datos» (topic 18), rewritten on 2026-12-28 for dashboard commits fa582a26 and
// 3c15ac67: Mi negocio is a menu of rows, each opening its own screen. Demo business, READ ONLY:
// nothing is typed, ticked, switched or saved. A tick or a typed letter makes «Datos del negocio»
// dirty, and its «leave without saving» prompt then hangs the next navigation (it did on
// 2026-11-18, with personalizar.mjs).
import { go, click, shot, sleep, js, waitFor } from "../lib.mjs";

const S = "mi-negocio";
// The menu's rows are links; the visible one, by its title.
const ROW = (title) =>
  `[...document.querySelectorAll('main a')].find(a=>a.getBoundingClientRect().height>0&&[...a.querySelectorAll('span')].some(s=>s.textContent.trim()===${JSON.stringify(title)}))`;
const centre = async (expr) => {
  await js(`(()=>{(${expr}).scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
  await sleep(400);
};
const SECTION_BY_H2 = (title) =>
  `[...document.querySelectorAll('h2')].find(h=>h.textContent.trim()===${JSON.stringify(title)}&&h.getBoundingClientRect().height>0).closest('section')`;

// 1. The side menu's link.
await go(`/dashboard`, 4000);
await click("Abrir menú", { wait: 1500 });
await shot(S, 1, "js:[...document.querySelectorAll('a')].find(a=>a.textContent.trim()==='Mi negocio')", { crop: 0 });

// 2. The menu: three groups of rows. The whole screen, the ring on the first row.
await go(`/profile`, 5000);
await waitFor(`!!${ROW("Datos del negocio")}`, 30000);
await shot(S, 2, `js:${ROW("Datos del negocio")}`, { crop: 0 });

// 3-6. «Datos del negocio».
await go(`/profile/datos`, 5000);
await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Subir logo'))", 30000);
await shot(S, 3, "Subir logo");
await shot(S, 4, "js:[...document.querySelectorAll('label')].find(e=>e.textContent.trim()==='Nombre del negocio').parentElement");
const BOX = "[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Mostrar mi dirección en el catálogo'))";
await centre(BOX);
await shot(S, 5, `js:${BOX}.parentElement`, { pad: 4 });
await shot(S, 6, "Guardar cambios", { crop: 0 });

// 7. «Personalizar catálogo», a row of the menu.
await go(`/profile`, 5000);
await waitFor(`!!${ROW("Personalizar catálogo")}`, 30000);
await shot(S, 7, `js:${ROW("Personalizar catálogo")}`);

// 8. «Métodos de pago». The demo has none, so the button reads «Agregar método de pago».
await go(`/profile/metodos-de-pago`, 5000);
await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Agregar método de pago')", 30000);
await shot(S, 8, "Agregar método de pago");

// 9-10. «Tasa y decimales» (Venezuela only). Shown as the demo has it, never pressed.
await go(`/profile/tasa-y-decimales`, 5000);
await waitFor(`!!${SECTION_BY_H2("Decimales en dólares y euros")}`, 30000);
await shot(S, 9, `js:${SECTION_BY_H2("Tasa de cambio")}`, { pad: 6 });
await centre(SECTION_BY_H2("Decimales en dólares y euros"));
await shot(S, 10, `js:${SECTION_BY_H2("Decimales en dólares y euros")}`, { pad: 6 });

// 11-13. «Notificaciones»: the three switches, shown and never switched. «Avisos en este
// teléfono», first on the screen, is avisos.mjs's picture.
await go(`/profile/notificaciones`, 5000);
await waitFor("!!document.getElementById('consejos-sevenz')", 30000);
const WHATSAPP = "[...document.querySelectorAll('label')].find(l=>l.textContent.trim()==='Avisos por WhatsApp'&&l.getBoundingClientRect().height>0).parentElement";
await centre(WHATSAPP);
await shot(S, 11, `js:${WHATSAPP}`, { pad: 4 });
await centre("document.getElementById('consejos-sevenz')");
await shot(S, 12, "js:document.getElementById('consejos-sevenz').closest('div').parentElement", { pad: 4 });
await waitFor("!!document.getElementById('avisos-apartado')", 30000);
await centre("document.getElementById('avisos-apartado').closest('div.flex.flex-col')");
await shot(S, 13, "js:document.getElementById('avisos-apartado').closest('div.flex.flex-col')", { pad: 4 });

// 14. «Códigos de barras». The switch alone is escaner.mjs's step 1.
await go(`/profile/codigos-de-barras`, 5000);
const SWITCH = "js:[...document.querySelectorAll('#codigos-de-barras')].find(b=>b.getBoundingClientRect().height>0)";
await waitFor(`!!${SWITCH.slice(3)}`, 30000);
await shot(S, 14, `js:${SWITCH.slice(3)}.closest('section') || ${SWITCH.slice(3)}.parentElement.parentElement`, { pad: 6 });

// 15-16. «Seguridad de la cuenta».
await go(`/profile/seguridad`, 5000);
await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Cambiar contraseña')", 30000);
await shot(S, 15, "Cambiar contraseña");
const TWO_STEP = "[...document.querySelectorAll('p')].find(e=>e.textContent.trim()==='Verificación en dos pasos').closest('section')";
await centre(TWO_STEP);
await shot(S, 16, `js:${TWO_STEP}`, { pad: 4 });
console.log("listo: mi-negocio 1-16");
