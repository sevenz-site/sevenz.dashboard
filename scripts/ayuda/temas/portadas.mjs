// One clean screen per help topic (no ring), for the topic's cover in the
// /ayuda index. `componer-portadas.py` puts each one inside a phone.
// The bin cover moves Carmen Linares (demo, no debt) to the bin and RESTORES
// her, leaving the demo business as it was.
import { go, click, type, js, sleep, waitFor, call, openMenu, pick, clearPopups, DIALOG } from "../lib.mjs";
import { M } from "./_m.mjs";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const RAW = fileURLToPath(new URL("../raw-portadas", import.meta.url)).split(String.fromCharCode(92)).join("/");
const top = (expr, margin = 70) => js(`(()=>{const e=${expr}; if(!e) return false; scrollTo(0, e.getBoundingClientRect().top + scrollY - ${margin}); return true})()`);
const snap = async (slug) => {
  await js("document.activeElement?.blur?.()"); await sleep(600);
  await call({ op: "shot", file: `${RAW}/${slug}.png`, target: null, crop: 0 });
  console.log(`  ✔ ${slug}`);
};
const only = process.argv.slice(2);
const want = (s) => !only.length || only.includes(s);

if (want("registrar-un-fiado")) { await go("/ventas/nueva", 7000); await snap("registrar-un-fiado"); }
// v0.13.0. Read only: the amount step, before anything is saved.
if (want("vender-sin-producto")) {
  await go("/ventas/nueva", 7000);
  // «Omitir» until v0.20.0.
  await click("Continuar sin producto", { wait: 2500 });
  await type("js:document.querySelector('#venta-monto-USD')", "5", { wait: 800 });
  await type("js:document.querySelector('#venta-descripcion')", "Recarga de teléfono", { wait: 800 });
  await snap("vender-sin-producto");
}
// v0.13.0. The viewer needs the demo's switch on: turned on here and put back as it was. The
// camera is a drawing (headless Chrome has none), the same one `escaner.mjs` uses.
if (want("escanear-codigos-de-barras")) {
  const { admin } = await import("./_admin.mjs");
  const { data: antes } = await admin.from("owners").select("barcodes_enabled").eq("id", M.ownerId).single();
  await admin.from("owners").update({ barcodes_enabled: true }).eq("id", M.ownerId);
  try {
    const { CAMERA } = await import("./_camera.mjs");
    await go("/dashboard", 6000);
    await js(CAMERA);
    await click("js:document.querySelector('[aria-label=\"Escanear código\"]')", { wait: 3500 });
    await snap("escanear-codigos-de-barras");
  } finally {
    await admin.from("owners").update({ barcodes_enabled: antes.barcodes_enabled }).eq("id", M.ownerId);
  }
}
if (want("registrar-un-abono")) {
  await go(`/abonos/nuevo?cliente=${M.clientes.julia}&desde=cliente`, 6000);
  // $4 since v0.10.0: Julia owes less than the $20 this typed, and the screen refuses more.
  await type("js:document.querySelector('input[placeholder=\"00\"]')", "4", { wait: 1500 });
  await snap("registrar-un-abono");
}
// v0.20.0. Read only: the window that offers the phone notices, on Inicio. Closed with «Ahora
// no»; «Activar» is never pressed (it would ask the browser for the permission).
if (want("avisos-en-tu-telefono")) {
  await go("/dashboard", 5000);
  await js("sessionStorage.removeItem('sevenz:push-asked-this-session')");
  await go("/dashboard", 5000);
  for (let i = 0; i < 40 && !(await js("Boolean(document.querySelector('[role=alertdialog]'))")); i++) await sleep(500);
  await sleep(1200);
  await snap("avisos-en-tu-telefono");
  await js("(()=>{[...document.querySelectorAll('[role=alertdialog] button')].find(b=>b.textContent.trim()==='Ahora no')?.click(); return 1})()");
  await sleep(1000);
}
if (want("atender-un-pedido")) { await go("/productos/ordenes", 5000); await snap("atender-un-pedido"); }
if (want("compartir-el-link-del-cliente")) { await go(`/s/${M.shareToken}`, 5000); await clearPopups(); await snap("compartir-el-link-del-cliente"); }
if (want("marcar-una-mala-paga")) { await go("/malas-pagas", 5000); await snap("marcar-una-mala-paga"); }
if (want("ver-el-puntaje-del-cliente")) {
  await go(`/clients/${M.clientes.julia}`, 5000);
  await top("[...document.querySelectorAll('h2')].find(h=>h.textContent.includes('Puntaje de crédito'))", 120);
  await snap("ver-el-puntaje-del-cliente");
}
if (want("calculadora-de-tasa")) {
  await go("/dashboard", 4000); await click("Calcular", { wait: 2000 });
  await type("js:document.querySelector('[role=dialog] input')", "2000", { wait: 1000 });
  await snap("calculadora-de-tasa");
}
if (want("ver-tus-reportes")) { await go("/reportes", 8000); await snap("ver-tus-reportes"); }
// By NAME: the manifest's id for the harina went stale when the product was
// rebuilt, and the cover came out white with no error (2026-12-18).
if (want("crear-un-producto")) {
  const env = Object.fromEntries(readFileSync("../../.env.local", "utf8").split(/\r?\n/).filter((x) => /^[A-Z_]+=/.test(x)).map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
  if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("no es dev");
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: harina, error } = await admin.from("products").select("id").eq("owner_id", M.ownerId).eq("name", "Harina de maíz 1 kg").single();
  if (error) throw new Error(`harina: ${error.message}`);
  await go(`/productos/${harina.id}`, 5000);
  await waitFor("document.body.innerText.includes('Harina de maíz')");
  await snap("crear-un-producto");
}
if (want("compartir-tu-catalogo")) { await go(`/c/${M.catalogToken}`, 6000); await clearPopups(); await snap("compartir-tu-catalogo"); }
// Its cover needs the branding saved and then undone, so `temas/personalizar.mjs
// --finalizar` takes it along with the steps.
if (only.includes("personalizar-tu-catalogo")) console.log("  → personalizar-tu-catalogo: node temas/personalizar.mjs --finalizar");
if (want("importar-tu-libreta")) { await go("/import", 5000); await snap("importar-tu-libreta"); }
if (want("la-papelera")) {
  await go(`/clients/${M.clientes.carmen}`, 5000);
  await openMenu("Más opciones"); await pick("Mover a papelera", { wait: 1500 });
  await click("Mover a papelera", { scope: DIALOG, wait: 1000 });
  await sleep(4000);
  await go("/papelera", 5000);
  await snap("la-papelera");
  await click("Restaurar", { wait: 3000 });
  console.log("  papelera tras restaurar:", (await js("document.body.innerText")).includes("Tu papelera está vacía") ? "vacía ✓" : "¡CARMEN SIGUE EN LA PAPELERA!");
}
if (want("mi-negocio")) { await go("/profile", 5000); await snap("mi-negocio"); }
// Since dashboard fa582a26 (2026-12-28) both cards live on «Seguridad de la cuenta», a screen of its own.
if (want("verificacion-en-dos-pasos")) {
  await go("/profile/seguridad", 5000);
  await top("[...document.querySelectorAll('h2,h3,p')].find(e=>e.textContent.trim()==='Verificación en dos pasos')", 110);
  await snap("verificacion-en-dos-pasos");
}
if (want("instalar-la-app-en-tu-telefono")) {
  // The app itself, as it opens from the home screen: the install steps
  // happen in the browser's own menus, which no app screen shows.
  await go("/dashboard", 5000);
  await snap("instalar-la-app-en-tu-telefono");
}
// v0.15.0. Read only: step 2/3 of the wizard with a percent typed, never saved.
if (want("hacer-una-promocion")) {
  await go("/productos/promociones/nueva", 6000);
  for (let i = 0; i < 60 && !(await js("Boolean(document.querySelector(\"input[placeholder='Ej. Black Friday']\"))")); i++) await sleep(500);
  await sleep(2500);
  await type("js:document.querySelector(\"input[placeholder='Ej. Black Friday']\")", "Semana del ahorro");
  await click("Siguiente", { wait: 1500 });
  await type("js:document.querySelector(\"input[aria-label='Porcentaje de descuento']\")", "10");
  await snap("hacer-una-promocion");
}
// 2026-12-12. Read only: the client's long-press menu, opened with the right click's
// `contextmenu`; none of its options is chosen.
if (want("atajos-al-mantener-presionado")) {
  await go("/clients", 5000);
  await js(`(()=>{const e=[...document.querySelectorAll('*')].find(e=>e.children.length===0&&e.textContent.trim()==='Dayana Torres'); const b=e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:b.left+12,clientY:b.top+6})); return 1})()`);
  await sleep(1200);
  await snap("atajos-al-mantener-presionado");
}
// v0.15.0. Read only: the card in Mi negocio, on the demo business. Nothing is pressed.
// The screen is short and does not scroll, so its last card never reaches the cover: the cover is
// the confirmation window instead, opened and closed again. «Enviar código» is never pressed.
if (want("eliminar-tu-cuenta")) {
  await go("/profile/seguridad", 5000);
  await click("js:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Eliminar'&&b.getBoundingClientRect().height>0).pop()", { wait: 1500 });
  await snap("eliminar-tu-cuenta");
  await js("(()=>{[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Cancelar')?.click(); return 1})()");
}
// v0.16.0 (CT-186). Read only: the list, and the detail of its first layaway.
if (want("abonar-entregar-o-cancelar-un-apartado")) {
  await go("/apartados", 6000);
  // The layaway made at three decimals, out of the picture only: see apartado-gestion.mjs.
  await js("[...document.querySelectorAll('main a')].filter(a=>/[$€][\\d.]+,\\d{3}(?!\\d)/.test(a.textContent)).forEach(a=>(a.parentElement.style.display='none')); 1");
  await snap("abonar-entregar-o-cancelar-un-apartado");
}
if (want("apartar-un-producto")) {
  await go("/apartados", 6000);
  await js("(()=>{const a=document.querySelector('main a[href^=\"/apartados/\"]'); if(a) location.href=a.getAttribute('href'); return 1})()");
  await sleep(6000);
  await snap("apartar-un-producto");
}
