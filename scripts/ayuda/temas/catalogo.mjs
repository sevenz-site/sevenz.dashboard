import { go, js, shot, openMenu, escape, sleep, clearPopups } from "../lib.mjs";
import { M, NAV } from "./_m.mjs";
const S = "compartir-tu-catalogo";
await go(`/dashboard`, 4000);
await shot(S, 1, NAV("Catálogo"));
await go(`/productos`, 6000);
// Step 2 since 2026-12-22: the per-product switch is gone, publishing is the ⋮ menu's
// «Publicar en catálogo» with its «Oculto» / «Publicado» chip (2026-12-23). The ⋮ opens on a
// plain click, not on Radix's pointerdown, so `openMenu` cannot open it. The menu is shown on a
// HIDDEN product so the chip reads «Oculto», which is what the step asks to change: the demo has
// every product published, so the caller hides «Queso blanco 1 kg» first and restores it after.
const DOTS = `document.querySelector('button[aria-label="Más opciones de Queso blanco 1 kg"]')`;
await js(`(()=>{const b=${DOTS}; b.scrollIntoView({block:'center',behavior:'instant'}); b.click(); return 1})()`);
await sleep(900);
await shot(S, 2, "Publicar en catálogo", { pad: 4, blur: false });
await escape(); await sleep(400);
await js("scrollTo(0,0); 1"); await sleep(600);
await shot(S, 3, "js:[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Compartir'&&b.getBoundingClientRect().height>0&&b.getBoundingClientRect().top>=0)");
await openMenu("Más opciones");
await shot(S, 4, "Vista previa", { blur: false });
await escape(); await sleep(400);
await go(`/c/${M.catalogToken}`, 6000);
await clearPopups(); await sleep(500);
await shot(S, 5, null, { crop: 0 });
