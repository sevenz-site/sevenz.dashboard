// The step on price changes of «Ver las facturas de tus proveedores» (CT-194 (b)). READ ONLY, in the throwaway business of
//   node ../compras-1227-capturas.mjs setup ve ; ... run ve ; node compras.mjs ; ... clean ve
import { go, js, sleep, waitFor, shot } from "../lib.mjs";
await go("/proveedores", 4500);
await js("[...document.querySelectorAll('a')].find(a=>a.textContent.includes('Distribuidora El Cafetal')).click();1");
await waitFor("document.body.innerText.includes('Costos de sus productos')", 40000); await sleep(1500);
await js("[...document.querySelectorAll('button[aria-expanded]')].find(b=>b.textContent.includes('Café')).click();1"); await sleep(600);
await js("scrollBy(0,330);1"); await sleep(500);
await shot("ver-las-facturas-de-tus-proveedores", 10, "js:[...document.querySelectorAll('button[aria-expanded]')].find(b=>b.textContent.includes('Café')).parentElement", { crop: 0 });
process.exit(0);
