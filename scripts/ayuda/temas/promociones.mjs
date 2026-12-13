// «Hacer una promoción» (CT-184, v0.15.0), on the demo business, end to end: the catalogue's
// «Promociones» card, the three steps of the wizard, the customer's catalogue with the discount, and the
// detail with «Finalizar promoción».
//
// WRITES in dev: step 6 activates a real campaign on the demo business, because steps 7 and 8
// can only be photographed with one running. The `finally` deletes it BY ID, so the demo ends
// with no campaign, as `seed-demo.mjs` left it. It refuses to start if the demo already has
// one: only one can run at a time, and it would not be this script's to delete.
import { go, click, type, shot, js, sleep, clearPopups, waitFor } from "../lib.mjs";
import { M } from "./_m.mjs";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const S = "hacer-una-promocion";
const NAME = "Semana del ahorro";
const env = Object.fromEntries(readFileSync("../../.env.local", "utf8").split(/\r?\n/).filter((x) => x.includes("=") && !x.startsWith("#")).map((x) => { const i = x.indexOf("="); return [x.slice(0, i).trim(), x.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) throw new Error("no es dev");
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const { data: before, error: eBefore } = await admin.from("promotions").select("id, name").eq("owner_id", M.ownerId);
if (eBefore) throw new Error(eBefore.message);
if (before.length > 0) throw new Error(`el demo ya tiene promociones (${before.map((p) => p.name).join(", ")}): no se toca`);

const NAME_INPUT = "document.querySelector(\"input[placeholder='Ej. Black Friday']\")";
const PERCENT_INPUT = "document.querySelector(\"input[aria-label='Porcentaje de descuento']\")";
let created = null;
try {
  // 1. The way in: the purple «Promociones» card next to «Pedidos». It was an item of the
  // catalogue's ⋮ menu until 2026-12-11, when the owner moved it to a card (frame 2607:22169).
  await go("/productos", 6000);
  await shot(S, 1, `js:document.querySelector('a[href="/productos/promociones"]')`, { pad: 6 });

  // 2. The list, empty.
  await go("/productos/promociones", 6000);
  await shot(S, 2, "Crear promoción");

  // 3 and 4. Step 1/3. Typed before hydration ends, React resets the field.
  await go("/productos/promociones/nueva", 6000);
  await waitFor(`Boolean(${NAME_INPUT})`);
  await sleep(2500);
  await type(`js:${NAME_INPUT}`, NAME);
  await shot(S, 3, `js:${NAME_INPUT}`);
  const WHERE = "[...document.querySelectorAll('*')].filter(e=>!e.children.length&&e.textContent.trim()==='¿Dónde aplica el descuento?').pop()";
  await js(`(()=>{${WHERE}.scrollIntoView({block:'center',behavior:'instant'}); return 1})()`);
  await sleep(400);
  await shot(S, 4, `js:${WHERE}.parentElement`, { pad: 6 });
  await click("Siguiente", { wait: 1500 });

  // 5. Step 2/3: the percent, for every product.
  await type(`js:${PERCENT_INPUT}`, "10");
  await shot(S, 5, `js:${PERCENT_INPUT}`, { pad: 8 });
  await click("Siguiente", { wait: 1500 });

  // 6. Step 3/3: the summary, and the button that starts it today.
  await shot(S, 6, "Activar promoción", { crop: 0 });
  await click("Activar promoción", { wait: 7000 });
  const { data: mine } = await admin.from("promotions").select("id").eq("owner_id", M.ownerId).eq("name", NAME).maybeSingle();
  if (!mine) throw new Error("la promoción no se guardó");
  created = mine.id;
  console.log("activada:", created, "·", await js("location.pathname"));

  // 7. What the customer sees.
  await go(`/c/${M.catalogToken}`, 7000);
  await clearPopups();
  await sleep(500);
  await shot(S, 7, null, { crop: 0 });

  // 8. The detail, and ending it early. Never pressed.
  await go(`/productos/promociones/${created}`, 6000);
  await shot(S, 8, "Finalizar promoción", { crop: 0 });
  console.log("detalle:", await js("document.body.innerText.replace(/\\s+/g,' ').slice(0,400)"));
} finally {
  if (created) {
    const { error } = await admin.from("promotions").delete().eq("id", created);
    const { count } = await admin.from("promotions").select("id", { count: "exact", head: true }).eq("owner_id", M.ownerId);
    console.log(`limpieza: ${error?.message ?? "promoción borrada por id"} · quedan ${count} en el demo`);
  }
}
