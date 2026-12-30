// «Crear productos con una foto»: needs the AI and an invented invoice (raw/factura-bultos-1227/factura.py).
// WRITES in a test business. Since CT-198 (2026-12-27) the invoice comes in packs: steps 5 and 6 are the
// currency and pack questions.
//   node ../factura-bultos-1227-capturas.mjs setup   then   node producto-foto.mjs a b c   then   ... clean
import { lee, moneda, hit, CARD, has } from "../factura-bultos-1227-capturas.mjs";
import { go, click, js, sleep, waitFor, shot } from "../lib.mjs";
const S = "crear-productos-con-una-foto";
const BTN = (t, n = 0) => `js:[...document.querySelectorAll('button,a')].filter(b=>b.getBoundingClientRect().height>0&&b.textContent.trim().startsWith(${JSON.stringify(t)}))[${n}]`;
const EN = (card, t) => `js:[...${CARD(card)}.querySelectorAll('label,button')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(t)}))`;
const last = (t) => `js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()===${JSON.stringify(t)}&&b.getBoundingClientRect().height>30).pop()`;
const p = {
  async a() {
    await go("/productos", 3500); await waitFor(has("Crear producto"), 60000); await sleep(1500);
    await shot(S, 1, "Crear producto");
    await click("Crear producto", { wait: 1500 });
    await shot(S, 2, BTN("Crear desde foto (AI)"), { crop: 0, blur: false });
    await click(BTN("Crear desde foto (AI)"), { wait: 2500 }); await waitFor(has("Toca para elegir fotos"), 60000);
    await js("[...document.querySelectorAll('button')].find(x=>/^Saltar/.test(x.textContent.trim()))?.click();1"); await sleep(600);
    await shot(S, 3, "js:document.getElementById('ai-photos')?.closest('label')??document.querySelector('label[for=ai-photos]')", { crop: 0 });
  },
  async b() {
    await lee("factura.png");
    await shot(S, 4, BTN("Ver resultados"), { crop: 0 });
    await click(BTN("Ver resultados"), { wait: 1800 }); await sleep(3500);
    await moneda("Dólares"); await shot(S, 5, "js:document.querySelector('[id^=moneda-]')", { crop: 440 });
    await hit("Pasta Larga", "Por unidad"); await shot(S, 6, EN("Pasta Larga", "Por unidad"), { crop: 440 });
    await shot(S, 7, EN("Pasta Larga", "Crear este"), { crop: 300 });
    await hit("Arroz Blanco", "Por unidad"); await shot(S, 9, EN("Arroz Blanco", "Sumar 40"), { crop: 520 });
  },
  async c() {
    await hit("Arroz Blanco", "Sumar 40", 3500);
    await hit("Pasta Larga", "Crear este", 2500); await waitFor(has("1/4"), 60000); await sleep(1500);
    await shot(S, 8, null, { crop: 0 });
    for (let i = 0; i < 3; i++) await click(last("Continuar"), { wait: 1800 });
    await click(last("Crear producto"), { wait: 2000 });
    await waitFor(has("Productos leídos"), 60000); await sleep(5000);
    await shot(S, 10, `js:${CARD("Pasta Larga")}`, { crop: 440 });
    // «Finalizar» is pinned to the bottom of the list since 2026-12-30: step 11 rings it.
    await js("scrollTo(0,0);1"); await sleep(800);
    await shot(S, 11, last("Finalizar"), { crop: 440 });
  },
};
for (const a of process.argv.slice(2)) await p[a]();
