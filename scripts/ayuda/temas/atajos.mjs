// «Atajos: mantener presionado» (2026-12-12): the long-press menus on a client, a catalogue
// product and a promotion, on the demo business. Read only: every menu is opened and photographed,
// none of its options is chosen.
//
// Needs at least one promotion on the demo business, which `seed-demo.mjs` does not create: steps 4
// and 5 fail with «not found» on a demo without one. Create it by hand in dev and delete it by id
// afterwards.
//
// The press is simulated with `contextmenu`, which is what the web's right click sends and what
// `LongPressMenu` listens to. A real finger goes through `useLongPress` instead (500 ms), which this
// script cannot fire.
import { go, js, sleep, shot, MENU } from "../lib.mjs";

const S = "atajos-al-mantener-presionado";
const CLIENT = "Dayana Torres";
const PRODUCT = "Aceite de oliva 500 ml";
const PROMO = "Fin de semana de víveres";

// The smallest element whose own text is exactly `t`.
const LEAF = (t) => `[...document.querySelectorAll('*')].find(e=>e.children.length===0&&e.textContent.trim()===${JSON.stringify(t)})`;
async function press(t) {
  const r = await js(`(()=>{const e=${LEAF(t)}; if(!e) return null; e.scrollIntoView({block:'center',behavior:'instant'}); const b=e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:b.left+12,clientY:b.top+6})); return 1})()`);
  if (r === null) throw new Error(`press: not found «${t}»`);
  await sleep(1200);
}

// 1. The client in the list, before the press.
await go("/clients", 5000);
await shot(S, 1, `js:${LEAF(CLIENT)}.closest('button')`, { pad: 4 });

// 2. Its menu.
await press(CLIENT);
await shot(S, 2, MENU, { pad: 6 });

// 3. A product's menu in Catálogo.
await go("/productos", 5000);
await press(PRODUCT);
await shot(S, 3, MENU, { pad: 6 });

// 4. The promotion's ⋮ button, and 5. its menu.
await go("/productos/promociones", 5000);
const DOTS = `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(`Más opciones de ${PROMO}`)})`;
await shot(S, 4, `js:${DOTS}`, { pad: 6 });
await js(`(()=>{${DOTS}.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'})); return 1})()`);
await sleep(1200);
await shot(S, 5, MENU, { pad: 6 });
console.log("listo");
