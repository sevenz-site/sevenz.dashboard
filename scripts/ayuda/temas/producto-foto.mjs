// «Crear productos con una foto»: needs the AI and an invented invoice (MUESTRAS). WRITES in a test business.
//   node ../crear-producto-1219-capturas.mjs setup   then   node producto-foto.mjs a b c   then   ... clean
import { sube, has } from "../crear-producto-1219-capturas.mjs";
import { go, click, js, sleep, waitFor, shot } from "../lib.mjs";
const S = "crear-productos-con-una-foto";
const BTN = (t, n = 0) => `js:[...document.querySelectorAll('button,a')].filter(b=>b.getBoundingClientRect().height>0&&b.textContent.trim().startsWith(${JSON.stringify(t)}))[${n}]`;
const see = async (w) => console.log(`--- ${w}:`, await js("location.pathname"), (await js("document.body.innerText")).slice(0, 1800));
const p = {
  async a() {
    await go("/productos", 3500); await waitFor(has("Crear producto"), 60000); await sleep(1500);
    await shot(S, 1, "Crear producto");
    await click("Crear producto", { wait: 1500 }); await see("hoja");
    await shot(S, 2, BTN("Crear desde foto (AI)"), { crop: 0, blur: false });
    await click(BTN("Crear desde foto (AI)"), { wait: 2500 }); await waitFor(has("Toca para elegir fotos"), 60000); await see("subida");
    await shot(S, 3, "js:document.getElementById('ai-photos')?.closest('label')??document.querySelector('label[for=ai-photos]')", { crop: 0 });
    await sube("ai-photos", ["factura.png"]); await waitFor(has("Ver resultados"), 60000); await see("leyendo");
  },
  async b() {
    await waitFor("!/Leyendo|En cola/.test(document.body.innerText)", 60000); await sleep(600); await see("leída");
    await shot(S, 4, BTN("Ver resultados"), { crop: 0 });
    await click(BTN("Ver resultados"), { wait: 1800 }); await see("lista"); console.log((await js("document.body.innerText")).slice(1800, 5000));
  },
  async c() {
    await sleep(3500);
    await shot(S, 5, BTN("Crear este producto"), { crop: 300 });
    await shot(S, 7, BTN("Sumar 20"), { crop: 440 });
    await click(BTN("Sumar 20"), { wait: 3500 }); await see("sumado");
    await click(BTN("Crear este producto"), { wait: 2500 }); await waitFor(has("1/4"), 60000); await sleep(1500); await see("formulario");
    await shot(S, 6, null, { crop: 0 });
    for (let i = 0; i < 3; i++) { await click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Continuar'&&b.getBoundingClientRect().height>30).pop()", { wait: 1800 }); }
    await see("verifica");
    await click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Crear producto'&&b.getBoundingClientRect().height>30).pop()", { wait: 2000 });
    await waitFor(has("Productos leídos"), 30000); await sleep(4000); await see("de vuelta");
    await shot(S, 8, "js:[...document.querySelectorAll('div.rounded-lg.border')].find(d=>/Creado/.test(d.textContent))", { crop: 300 });
  },
};
for (const a of process.argv.slice(2)) await p[a]();
