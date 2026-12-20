// «Subir tus productos desde un Excel»: WRITES in a test business, with an invented file (MUESTRAS).
//   node ../crear-producto-1219-capturas.mjs setup   then   node producto-excel.mjs a b c   then   ... clean
import { sube, has } from "../crear-producto-1219-capturas.mjs";
import { go, click, js, sleep, waitFor, shot, call, RAW } from "../lib.mjs";
const S = "importar-productos-desde-excel";
const BTN = (t, n = 0) => `js:[...document.querySelectorAll('button,a')].filter(b=>b.getBoundingClientRect().height>0&&b.textContent.trim().startsWith(${JSON.stringify(t)}))[${n}]`;
const see = async (w, n = 1500) => console.log(`--- ${w}:`, await js("location.pathname+location.search"), (await js("document.body.innerText")).slice(0, n));
const p = {
  async a() {
    await go("/productos", 2500); await waitFor(has("Crear producto"), 60000); await sleep(1200);
    await click("Crear producto", { wait: 1500 });
    await shot("crear-un-producto", 17, BTN("Crear producto manual"), { crop: 0, blur: false });
    await shot(S, 1, BTN("Importar excel"), { crop: 0, blur: false });
    await click(BTN("Importar excel"), { wait: 2000 }); await waitFor(has("Toca para elegir tu archivo"), 60000); await see("subida");
    await go("/productos/importar-excel", 2000); await waitFor(has("Toca para elegir tu archivo"), 60000); await sleep(800);
    await shot(S, 2, "js:document.getElementById('sheet-file')?.closest('label')??document.querySelector('label[for=sheet-file]')", { crop: 0 });
    await sube("sheet-file", ["inventario-bodega.xlsx"]); await waitFor(has("Revisa las columnas"), 30000); await sleep(1500); await see("columnas", 2500);
  },
  async b() {
    await shot(S, 3, "js:[...document.querySelectorAll('[role=combobox],select')][1]", { crop: 0 });
    await shot(S, 4, "js:[...document.querySelectorAll('[role=combobox],select')].slice(-2)[0]", { crop: 0 });
    await click(BTN("Continuar"), { wait: 2500 }); await waitFor(has("Productos del archivo"), 30000); await sleep(1000); await see("lista", 5000);
    await call({ op: "shot", file: `${RAW}/../raw-portadas/${S}.png`, target: null, crop: 0 });
    await shot(S, 5, BTN("Poner precio"), { crop: 0 });
    await click(BTN("Poner precio"), { wait: 4500 });
  },
  async c() {
    await shot(S, 6, BTN("Actualizar precio"), { crop: 0 });
    await click(BTN("Actualizar precio"), { wait: 6000 });
    await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Está bien así').scrollIntoView({block:'center'})"); await sleep(1200);
    await shot(S, 7, BTN("Está bien así"), { crop: 0 });
    await click(BTN("Está bien así"), { wait: 1200 });
    const crear = await js("[...document.querySelectorAll('button')].map(b=>b.textContent.trim()).find(t=>/^Crear \\d+ producto/.test(t))"); console.log(crear);
    await shot(S, 8, BTN(crear), { crop: 0 });
    await click(BTN(crear), { wait: 1500 }); await see("pregunta", 200); console.log(await js("document.querySelector('[role=alertdialog],[role=dialog]')?.innerText"));
    await shot(S, 9, "js:[...document.querySelectorAll('[role=alertdialog] button,[role=dialog] button')].find(b=>/^Crear/.test(b.textContent.trim()))", { crop: 0, blur: false });
    await click("js:[...document.querySelectorAll('[role=alertdialog] button,[role=dialog] button')].find(b=>/^Crear/.test(b.textContent.trim()))", { wait: 5000 }); await see("creados", 900);
    await sleep(4000); await shot(S, 10, null, { crop: 0 });
  },
};
for (const a of process.argv.slice(2)) await p[a]();
