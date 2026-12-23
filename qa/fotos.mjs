// qa:fotos -- how many photos a product may have, BY PLAN (migrations 234 and 235,
// 2026-12-03): Max up to 5, Pro, Free and the free trial 1. Before: 2 for everyone
// (migration 208, 2026-11-15), and 5 before that (CT-171, migration 204).
//
// WHAT IT GUARDS, in the order it can fail:
//   0. THE CATALOGUE (234): Max exists at US$29.50 with photos_per_product 5; Pro and Free
//      say 1.
//   C. THE CAP EACH ACCOUNT GETS, asked AS THE OWNER through `my_product_photo_cap`, the
//      function the form and the save action read: Max active 5; Pro active, Free, and
//      a trial (of Pro or of Max) 1. And nobody can ask it for another business.
//   1. The owner can read and write `product_photos` WITH HIS OWN SESSION. A table with a
//      correct policy and no grant fails every read with 42501 while a service-role suite
//      passes -- migration 108 did exactly that (CLAUDE.md). So the owner's checks run as
//      the owner, through a magic-link session, never through the service key. On Max he
//      fills positions 1 to 4; 0 and 5 are refused.
//   2. Nobody else can: anon and another owner see nothing and write nothing.
//   3. The customer gets the photos of a product only when the public page would show it.
//   4. The nightly cleanup does NOT treat an extra photo as an orphan.
//   D. GOING DOWN FROM MAX TO PRO KEEPS THE PHOTOS (owner, 2026-12-02: «las conservan»): the
//      rows stay, the owner can remove them, and cannot add one back. Not even the service
//      key can. And since 2026-12-09 (migration 245) the CUSTOMER NO LONGER GETS THEM: only
//      the cover, until the business is back on Max, when they come back by themselves.
//      What the customer gets is compared with `isPhotoHiddenFromCustomer`, the rule the
//      owner's form blurs by, so the two sides cannot drift apart.
//   5. PRO, IN THE DATABASE: a second photo is refused, by the owner and by the server.
//   6. THE CAP, IN THE RULE THE SERVER USES (`lib/products/photos.ts`), on the pure functions.
//   7. THE CAP, THROUGH THE REAL ACTION, over HTTP: needs `npm run dev`. Pro refuses a 2nd
//      photo on create and on edit; Max takes 5 and refuses a 6th; a Max product moved to
//      Pro keeps its 5 through an edit and cannot gain a new one.
//   8. NO SCREEN ASKS SUPABASE TO RESIZE A PHOTO, and every photo is drawn whole.
//
// IT CHANGES THE QA OWNER'S PLAN, and puts it back. The subscription row is copied to disk
// before the first change, and a run that finds that copy (because the last one was killed
// before its `finally`) restores it first. A `finally` is not enough on its own: a timeout
// skips it.
//
// Writes only in dev and cleans up after itself.
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BASE_PRODUCT_PHOTOS,
  isPhotoHiddenFromCustomer,
  LEGACY_MAX_PRODUCT_PHOTOS,
  MAX_PLAN_PRODUCT_PHOTOS,
  photoRowsToRemove,
  photosInOrder,
  photosWithinCap,
  sanePhotoCap,
} from "../lib/products/photos.ts";
import { cookieDeDueno, idDeLaAccion, llamarAccion } from "./server-action.mjs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);

const DEV_REF = "vzqppwrwnmlbrxizskdh";
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
if (ref !== DEV_REF) {
  console.error(`ME NIEGO A CORRER. .env.local apunta a "${ref}", no a la rama dev (${DEV_REF}).`);
  console.error("Este script ESCRIBE y le cambia el plan al dueño de QA. Nunca contra producción.");
  process.exit(1);
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});

// The sign-in goes through a throwaway client, never through `anon`: verifyOtp leaves the
// client it runs on signed in, even without persisting the session. Until 2026-12-03 it ran
// on `anon`, so every «anon» check below was really running as the last owner signed in.
async function comoDueno(email) {
  const { data: link, error: eL } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const paraEntrar = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const { data: s, error: eV } = await paraEntrar.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

const MARCA = "ZZ QA fotos";
const productos = [];
// Section 7 calls the server under test and uploads real files for it.
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const subidos = []; // paths in `product-photos`, removed at the end whatever happens

// ── The QA owner's subscription: copied, changed, put back ─────────────────
const RESPALDO = join(tmpdir(), "sevenz-qa-fotos-suscripcion.json");
const CAMPOS = [
  "plan_code",
  "estado",
  "limites",
  "demo_termina_el",
  "periodo_termina_el",
  "periodicidad",
  "precio_pactado_usd",
  "bloqueo_motivo",
];
let ownerId = null;

async function restaurar(fila) {
  const { error } = await admin.from("subscriptions").update(fila).eq("owner_id", ownerId);
  if (error) throw new Error(`restaurar la suscripción: ${error.message}`);
}

// What `admin_cambiar_plan` does, minus its history line: the plan, active, and the
// catalogue's limits copied into the subscription. The dates keep the account writable,
// so a refusal can only come from the photo cap and never from a block (migration 171).
async function ponPlan(plan, estado) {
  const { data: catalogo, error: eC } = await admin.from("plans").select("limites").eq("code", plan).single();
  if (eC) throw new Error(`el plan ${plan} no está en el catálogo: ${eC.message}`);
  const enUnMes = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const { error } = await admin
    .from("subscriptions")
    .update({
      plan_code: plan,
      estado,
      limites: catalogo.limites,
      demo_termina_el: estado === "demo" ? enUnMes : null,
      periodo_termina_el: estado === "activa" && plan !== "free" ? enUnMes : null,
      bloqueo_motivo: null,
    })
    .eq("owner_id", ownerId);
  if (error) throw new Error(`poner ${plan}/${estado}: ${error.message}`);
}

try {
  if (!env.QA_OWNER_EMAIL) throw new Error("falta QA_OWNER_EMAIL en .env.local");
  const { data: dueno } = await admin.from("owners").select("id").eq("email", env.QA_OWNER_EMAIL).single();
  ownerId = dueno.id;

  if (existsSync(RESPALDO)) {
    const previo = JSON.parse(readFileSync(RESPALDO, "utf8"));
    await restaurar(previo);
    console.log(`AVISO  la corrida anterior no terminó: suscripción restaurada desde ${RESPALDO}`);
  }
  const { data: suscripcion, error: eSus } = await admin
    .from("subscriptions")
    .select(CAMPOS.join(", "))
    .eq("owner_id", ownerId)
    .single();
  if (eSus) throw new Error(`leer la suscripción del dueño de QA: ${eSus.message}`);
  writeFileSync(RESPALDO, JSON.stringify(suscripcion));

  const { data: otro } = await admin
    .from("owners")
    .select("id, email")
    .neq("id", dueno.id)
    .not("email", "is", null)
    .limit(1)
    .single();
  const { data: enlace } = await admin
    .from("catalog_share_links")
    .select("token")
    .eq("owner_id", dueno.id)
    .single();

  const yo = await comoDueno(env.QA_OWNER_EMAIL);
  const ajeno = await comoDueno(otro.email);

  // ── 0. The catalogue (234) ────────────────────────────────────────────────
  const { data: planes } = await admin.from("plans").select("code, precio_usd, limites").in("code", ["free", "pro", "max"]);
  const plan = (code) => (planes ?? []).find((p) => p.code === code);
  check(
    "0a. Max está en el catálogo a US$29,50 con hasta 5 fotos",
    Number(plan("max")?.precio_usd) === 29.5 && plan("max")?.limites?.photos_per_product === 5,
    plan("max") ? JSON.stringify(plan("max")) : "NO EXISTE: falta correr la 234 en esta base",
  );
  check(
    "0b. Pro y Free dicen 1 foto",
    plan("pro")?.limites?.photos_per_product === 1 && plan("free")?.limites?.photos_per_product === 1,
    `pro ${plan("pro")?.limites?.photos_per_product}, free ${plan("free")?.limites?.photos_per_product}`,
  );
  if (!plan("max")) throw new Error("sin el plan Max no se puede seguir: corre la 234 en dev");

  // ── C. The cap each account gets, asked as the owner ─────────────────────
  const tope = async () => {
    const { data, error } = await yo.rpc("my_product_photo_cap");
    return error ? `${error.code} ${error.message}` : data;
  };
  const casos = [
    ["max", "activa", 5, "Max activo"],
    ["pro", "activa", 1, "Pro activo"],
    ["free", "activa", 1, "Free"],
    ["pro", "demo", 1, "la prueba gratis"],
    ["max", "demo", 1, "una prueba con el plan Max puesto"],
  ];
  for (const [i, [code, estado, espera, nombre]] of casos.entries()) {
    await ponPlan(code, estado);
    const t = await tope();
    check(`C${"abcde"[i]}. ${nombre}: el dueño, con su sesión, lee un tope de ${espera}`, t === espera, String(t));
  }
  const { error: eAnonTope } = await anon.rpc("my_product_photo_cap");
  check("Cf. anon no puede preguntarlo", eAnonTope?.code === "42501", eAnonTope ? eAnonTope.code : "RESPONDIÓ");
  const { error: eTopeAjeno } = await yo.rpc("product_photo_cap", { p_owner: otro.id });
  check(
    "Cg. ni un dueño puede preguntar el tope (o sea, el plan) de otro negocio",
    eTopeAjeno?.code === "42501",
    eTopeAjeno ? eTopeAjeno.code : "RESPONDIÓ",
  );

  const crear = async (extra = {}) => {
    const { data, error } = await admin
      .from("products")
      .insert({
        owner_id: dueno.id,
        name: `${MARCA} ${productos.length + 1}`,
        base_currency: "USD",
        base_currency_retail: "USD",
        base_currency_wholesale: "USD",
        price_retail: 5,
        published_retail: true,
        photo_path: `${dueno.id}/zz-qa-portada.jpg`,
        ...extra,
      })
      .select("id")
      .single();
    if (error) throw new Error(`crear producto: ${error.message}`);
    productos.push(data.id);
    return data.id;
  };

  // ── 1. Max: the owner fills the four extra positions with his own session ──
  await ponPlan("max", "activa");
  const p = await crear();
  const rutas = [1, 2, 3, 4].map((n) => `${dueno.id}/zz-qa-foto-${n}.jpg`);
  const { error: eIns } = await yo
    .from("product_photos")
    .insert(rutas.map((path, i) => ({ product_id: p, position: i + 1, path })));
  check(
    "1a. con Max, el dueño guarda las fotos 2 a 5 con SU sesión",
    !eIns,
    eIns ? `${eIns.code} ${eIns.message}${eIns.code === "23514" ? " — ¿falta correr la 235?" : ""}` : "4 filas",
  );

  const { data: leidas, error: eSel } = await yo
    .from("product_photos")
    .select("path, position")
    .eq("product_id", p)
    .order("position");
  check(
    "1b. y las lee con su sesión",
    !eSel && JSON.stringify((leidas ?? []).map((r) => r.path)) === JSON.stringify(rutas),
    eSel ? `${eSel.code} ${eSel.message}` : `${leidas?.length} filas`,
  );
  const { error: e5 } = await yo.from("product_photos").insert({ product_id: p, position: 5, path: `${dueno.id}/x.jpg` });
  check("1c. una 6.ª foto (posición 5) la rechaza la base, también en Max", e5?.code === "23514", e5 ? e5.code : "ENTRÓ");
  const { error: e0 } = await yo.from("product_photos").insert({ product_id: p, position: 0, path: `${dueno.id}/x.jpg` });
  check("1d. la posición 0 es la portada y no entra en esta tabla", e0?.code === "23514", e0 ? e0.code : "ENTRÓ");

  // ── 2. Nobody else (still on Max, so a refusal can only be the policy's) ──
  const { data: anonLee, error: eAnon } = await anon.from("product_photos").select("path").eq("product_id", p);
  check(
    "2a. anon no lee la tabla",
    eAnon?.code === "42501" || (anonLee ?? []).length === 0,
    eAnon ? eAnon.code : `${anonLee?.length} filas`,
  );
  const { data: ajenoLee } = await ajeno.from("product_photos").select("path").eq("product_id", p);
  check("2b. otro dueño no ve las fotos de este producto", (ajenoLee ?? []).length === 0, `${ajenoLee?.length ?? 0} filas`);
  // A second product with no photo row, and the business on Max: position 1 is free and
  // under the cap there, so the refusal can only come from the policy.
  const p2 = await crear();
  const { error: eAjenoIns } = await ajeno
    .from("product_photos")
    .insert({ product_id: p2, position: 1, path: `${otro.id}/intruso.jpg` });
  check("2c. otro dueño no puede añadirle fotos", eAjenoIns?.code === "42501", eAjenoIns ? eAjenoIns.code : "ENTRÓ");
  const { error: eAjenoDel, count: borradasAjeno } = await ajeno
    .from("product_photos")
    .delete({ count: "exact" })
    .eq("product_id", p);
  check("2d. ni borrárselas", !eAjenoDel && (borradasAjeno ?? 0) === 0, `${borradasAjeno ?? 0} borradas`);

  // ── 3. The customer's door ───────────────────────────────────────────────
  const { data: publicas } = await anon.rpc("get_shared_product_photos", { p_token: enlace.token, p_product_id: p });
  check("3a. el cliente recibe las fotos 2 a 5", JSON.stringify(publicas) === JSON.stringify(rutas), JSON.stringify(publicas));
  const { data: tokenMalo } = await anon.rpc("get_shared_product_photos", { p_token: "no-existe", p_product_id: p });
  check("3b. con un enlace que no existe, nada", JSON.stringify(tokenMalo) === "[]", JSON.stringify(tokenMalo));

  await admin.from("products").update({ published_retail: false }).eq("id", p);
  const { data: sinPublicar } = await anon.rpc("get_shared_product_photos", { p_token: enlace.token, p_product_id: p });
  check("3c. de un producto sin publicar, nada", JSON.stringify(sinPublicar) === "[]", JSON.stringify(sinPublicar));

  await admin.from("products").update({ published_retail: true, trashed_at: new Date().toISOString() }).eq("id", p);
  const { data: enPapelera } = await anon.rpc("get_shared_product_photos", { p_token: enlace.token, p_product_id: p });
  check("3d. de un producto en la papelera, nada", JSON.stringify(enPapelera) === "[]", JSON.stringify(enPapelera));
  await admin.from("products").update({ trashed_at: null }).eq("id", p);

  // ── 4. The nightly cleanup leaves them alone ─────────────────────────────
  const huerfana = `${dueno.id}/zz-qa-huerfana.jpg`;
  const { data: siguenSueltas, error: eRe } = await admin.rpc("storage_orphan_recheck", {
    p_bucket: "product-photos",
    p_names: [...rutas, huerfana],
  });
  const sueltas = (siguenSueltas ?? []).map((r) => (typeof r === "string" ? r : Object.values(r)[0]));
  check(
    "4a. la limpieza no da por abandonada ninguna de las fotos extra",
    !eRe && rutas.every((r) => !sueltas.includes(r)),
    eRe ? eRe.message : `abandonadas: ${JSON.stringify(sueltas)}`,
  );
  check("4b. control: una ruta que nadie usa sí sale como abandonada", sueltas.includes(huerfana));

  // ── D. Down from Max to Pro: the photos stay ─────────────────────────────
  await ponPlan("pro", "activa");
  const { count: trasBajar } = await admin
    .from("product_photos")
    .select("path", { count: "exact", head: true })
    .eq("product_id", p);
  check("Da. al bajar de Max a Pro el producto conserva sus 5 fotos", trasBajar === 4, `${trasBajar} filas extra`);
  // What the customer should get under a cap, by the owner's rule: the extras whose place
  // (the cover is 0) is not hidden.
  const visiblesCon = (lista, tope) => lista.filter((_, i) => !isPhotoHiddenFromCustomer(i + 1, tope));
  const { data: publicasPro } = await anon.rpc("get_shared_product_photos", { p_token: enlace.token, p_product_id: p });
  check(
    "Db. pero el cliente ya no las ve: sin Max, solo la portada (245)",
    JSON.stringify(publicasPro) === "[]" && JSON.stringify(publicasPro) === JSON.stringify(visiblesCon(rutas, 1)),
    JSON.stringify(publicasPro),
  );
  const { error: eQuita } = await yo.from("product_photos").delete().eq("product_id", p).eq("position", 4);
  const { count: trasQuitar } = await admin
    .from("product_photos")
    .select("path", { count: "exact", head: true })
    .eq("product_id", p);
  check("Dc. el dueño puede quitar una con su sesión", !eQuita && trasQuitar === 3, eQuita ? eQuita.code : `quedan ${trasQuitar}`);
  const { error: eDevuelve } = await yo.from("product_photos").insert({ product_id: p, position: 4, path: rutas[3] });
  check("Dd. pero no volver a ponerla: en Pro no se añaden fotos", eDevuelve?.code === "23514", eDevuelve ? eDevuelve.code : "ENTRÓ");
  const { error: eServidorPro } = await admin.from("product_photos").insert({ product_id: p, position: 4, path: rutas[3] });
  check("De. ni el servidor puede", eServidorPro?.code === "23514", eServidorPro ? eServidorPro.code : "ENTRÓ");
  // The owner has no UPDATE grant on this table (204 grants select, insert, delete), so his
  // move is refused before it reaches the trigger. The trigger's own update branch is only
  // reachable with the service key, so that is what tests it.
  const { error: eMueveDueno } = await yo.from("product_photos").update({ position: 4 }).eq("product_id", p).eq("position", 3);
  check(
    "Df. el dueño no puede mover una foto de posición",
    eMueveDueno?.code === "42501" || eMueveDueno?.code === "23514",
    eMueveDueno ? eMueveDueno.code : "SE MOVIÓ",
  );
  const { error: eMueve } = await admin.from("product_photos").update({ position: 4 }).eq("product_id", p).eq("position", 3);
  check(
    "Dg. ni el servidor la mueve por encima del tope (un update también pasa por el disparador)",
    eMueve?.code === "23514",
    eMueve ? eMueve.code : "SE MOVIÓ",
  );

  // Back on Max: nothing was deleted, so the three that are left come back to the customer.
  await ponPlan("max", "activa");
  const quedan = rutas.slice(0, 3);
  const { data: publicasDeVuelta } = await anon.rpc("get_shared_product_photos", { p_token: enlace.token, p_product_id: p });
  check(
    "Dh. de vuelta en Max, el cliente las vuelve a ver, sin que nadie las suba otra vez",
    JSON.stringify(publicasDeVuelta) === JSON.stringify(quedan) &&
      JSON.stringify(publicasDeVuelta) === JSON.stringify(visiblesCon(quedan, 5)),
    JSON.stringify(publicasDeVuelta),
  );
  await ponPlan("pro", "activa");

  // ── 5. Pro, on a product with no extra photos ─────────────────────────────
  const { error: eProDueno } = await yo
    .from("product_photos")
    .insert({ product_id: p2, position: 1, path: `${dueno.id}/zz-qa-pro-2.jpg` });
  check("5a. en Pro, una 2.ª foto la rechaza la base (con la sesión del dueño)", eProDueno?.code === "23514", eProDueno ? eProDueno.code : "ENTRÓ");
  const { error: eProAdmin } = await admin
    .from("product_photos")
    .insert({ product_id: p2, position: 1, path: `${dueno.id}/zz-qa-pro-2.jpg` });
  check("5b. y con la llave del servidor", eProAdmin?.code === "23514", eProAdmin ? eProAdmin.code : "ENTRÓ");
  await ponPlan("pro", "demo");
  const { error: eDemo } = await yo
    .from("product_photos")
    .insert({ product_id: p2, position: 1, path: `${dueno.id}/zz-qa-demo-2.jpg` });
  check("5c. en la prueba gratis, igual", eDemo?.code === "23514", eDemo ? eDemo.code : "ENTRÓ");
  const { data: publicasDemo } = await anon.rpc("get_shared_product_photos", { p_token: enlace.token, p_product_id: p });
  check("5e. y en la prueba gratis el cliente tampoco ve las de más (245)", JSON.stringify(publicasDemo) === "[]", JSON.stringify(publicasDemo));

  // Deleting the product takes its rows with it.
  await admin.from("products").delete().eq("id", p);
  const { count: trasBorrar } = await admin
    .from("product_photos")
    .select("path", { count: "exact", head: true })
    .eq("product_id", p);
  check("5d. borrar el producto se lleva sus fotos por cascada", trasBorrar === 0, `quedan ${trasBorrar}`);

  // ── 6. The cap, in the rule the server action uses ───────────────────────
  // Pure functions, no database. A to E are the five photos of a product saved while its
  // cap was five (Max, or before 2026-11-15); N is a photo uploaded now.
  const [A, B, C, D, E, N] = ["a", "b", "c", "d", "e", "n"].map((x) => `${dueno.id}/${x}.jpg`);
  const antes = [A, B, C, D, E];
  check(
    "6a. tope de Pro 1, de Max 5, y lo más que la tabla puede guardar 5",
    BASE_PRODUCT_PHOTOS === 1 && MAX_PLAN_PRODUCT_PHOTOS === 5 && LEGACY_MAX_PRODUCT_PHOTOS === 5,
    `${BASE_PRODUCT_PHOTOS}, ${MAX_PLAN_PRODUCT_PHOTOS} y ${LEGACY_MAX_PRODUCT_PHOTOS}`,
  );
  check("6b. Pro: un producto nuevo con 1 foto se guarda", photosWithinCap([A], [], 1));
  check("6c. Pro: uno nuevo con 2 se rechaza", !photosWithinCap([A, B], [], 1));
  check("6d. Max: uno nuevo con 5 se guarda", photosWithinCap(antes, [], 5));
  check("6e. Max: uno nuevo con 6 se rechaza", !photosWithinCap([A, B, C, D, E, N], [], 5));
  check("6f. bajado a Pro, uno de 5 las conserva al guardar sin tocarlas", photosWithinCap(antes, antes, 1));
  check("6g. y puede quitar una, la portada incluida, y quedarse con 4", photosWithinCap([B, C, D, E], antes, 1));
  check("6h. pero no ganar una nueva", !photosWithinCap([A, B, C, N], antes, 1));
  check("6i. ni cambiar una por otra nueva", !photosWithinCap([A, B, N], antes, 1));
  check("6j. ni reordenarlas", !photosWithinCap([B, A, C], antes, 1));
  check("6k. ni, ya con 2, subir otra nueva: en Pro solo cabe 1", !photosWithinCap([C, N], antes, 1));
  check("6l. al quedarse con 1, sí la puede cambiar por otra", photosWithinCap([N], antes, 1));
  const leidasDeAntes = photosInOrder(A, [B, C, D, E]);
  check("6m. al leer no se recorta: un producto de 5 fotos abre con las 5", leidasDeAntes.length === 5, `${leidasDeAntes.length} fotos`);
  const filasDeAntes = [B, C, D, E].map((path, i) => ({ path, position: i + 1 }));
  const sinTocar = photoRowsToRemove(filasDeAntes, [B, C, D, E]);
  check("6n. guardar uno de 5 sin tocar sus fotos no borra ninguna fila", sinTocar.length === 0, JSON.stringify(sinTocar));
  const sinPortada = photoRowsToRemove(filasDeAntes, [C, D, E]);
  check("6o. quitar la portada borra solo la fila de la que pasa a serlo", JSON.stringify(sinPortada) === "[1]", JSON.stringify(sinPortada));
  check(
    "6p. una respuesta rara de la base se lee como tope 1, y nunca más de 5",
    sanePhotoCap(null) === 1 && sanePhotoCap("5") === 1 && sanePhotoCap(0) === 1 && sanePhotoCap(9) === 5 && sanePhotoCap(5) === 5,
  );
  const ocultasCon = (tope) => [0, 1, 2, 3, 4].filter((i) => isPhotoHiddenFromCustomer(i, tope));
  check(
    "6q. qué fotos ve el cliente: sin Max solo la portada; con Max las 5 (2026-12-09)",
    JSON.stringify(ocultasCon(1)) === "[1,2,3,4]" && JSON.stringify(ocultasCon(5)) === "[]",
    `tope 1 oculta ${JSON.stringify(ocultasCon(1))}, tope 5 oculta ${JSON.stringify(ocultasCon(5))}`,
  );

  // ── 8. No screen asks Supabase to resize a photo ─────────────────────────
  // Read from the source, no database. v0.7.0 drew every grid through `/render/image/`,
  // which bills each distinct photo once per billing cycle, and the quota of 100 was gone
  // within hours. Since 2026-11-15 the thumbnail is a stored file (owner's option B).
  const fuentes = [];
  const recorrer = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const ruta = `${dir}/${e.name}`;
      if (e.isDirectory()) recorrer(ruta);
      else if (/\.(ts|tsx)$/.test(e.name)) fuentes.push(ruta);
    }
  };
  for (const dir of ["app", "components", "lib", "hooks"]) recorrer(dir);
  // Code only: a line that is a comment may name the endpoint to explain it.
  const codigo = (ruta) =>
    readFileSync(ruta, "utf8")
      .split(/\r?\n/)
      .filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l))
      .join("\n");
  const conTransformacion = fuentes.filter((f) => codigo(f).includes("/render/image/"));
  // THE BRAND CARD OF A SHARED LINK IS THE OTHER ONE, and it is allowed (2026-11-26): one
  // logo per business, at one size, so one transformation per business per billing cycle.
  check(
    "8a. solo las vistas previas de WhatsApp piden una transformación a Supabase",
    JSON.stringify(conTransformacion) ===
      JSON.stringify(["lib/catalog/brand-preview-image.tsx", "lib/supabase/storage.ts"]) &&
      codigo("lib/supabase/storage.ts").split("/render/image/").length === 2 &&
      codigo("lib/catalog/brand-preview-image.tsx").split("/render/image/").length === 2,
    conTransformacion.join(", ") || "ninguna",
  );
  const dibujanAMano = fuentes.filter(
    (f) => f !== "lib/supabase/storage.ts" && f !== "components/product-thumbnail.tsx" && codigo(f).includes("getProductThumbnailUrl"),
  );
  check(
    "8b. la miniatura solo la dibuja ProductThumbnail, que cae a la foto si no existe",
    dibujanAMano.length === 0,
    dibujanAMano.join(", ") || "ninguna pantalla la dibuja a mano",
  );
  // Whitespace removed first, so a call split across lines is still seen.
  const subenSolas = fuentes.filter(
    (f) => f !== "lib/products/upload-photo.ts" && codigo(f).replace(/\s+/g, "").includes('from("product-photos").upload('),
  );
  const usanLaPuerta = fuentes.filter((f) => codigo(f).includes("uploadProductPhoto(") && f !== "lib/products/upload-photo.ts");
  check(
    "8c. las fotos de producto se suben por una sola puerta, que sube también la miniatura",
    subenSolas.length === 0 &&
      usanLaPuerta.includes("components/dashboard/product-photos-input.tsx") &&
      usanLaPuerta.includes("components/dashboard/product-photo-input.tsx"),
    subenSolas.length ? `suben por su cuenta: ${subenSolas.join(", ")}` : `la usan: ${usanLaPuerta.join(", ")}`,
  );

  // The whole product, never a crop (owner, 2026-11-15: «Sí, siempre el producto entero,
  // también en web»).
  const conUrlDeFoto = fuentes.filter(
    (f) =>
      !["lib/supabase/storage.ts", "components/product-thumbnail.tsx", "components/product-photo.tsx"].includes(f) &&
      codigo(f).includes("getPublicProductPhotoUrl("),
  );
  const ajuste = codigo("components/product-photo.tsx").match(/PRODUCT_PHOTO_FIT = "([^"]*)"/)?.[1] ?? "";
  // The large photo always whole; the thumbnail whole unless a grid card asks for `fit="card"`
  // (2026-12-09). Both put their fit last, so no caller's `className` can override it.
  const miniatura = codigo("components/product-thumbnail.tsx").replace(/\s+/g, "");
  const alFinal =
    codigo("components/product-photo.tsx").replace(/\s+/g, "").includes("className={cn(className,PRODUCT_PHOTO_FIT)}") &&
    miniatura.includes("className={cn(className,fitClass)}") &&
    miniatura.includes('fitClass=fit==="card"?PRODUCT_CARD_FIT:fit==="list"?PRODUCT_LIST_FIT:PRODUCT_PHOTO_FIT') &&
    miniatura.includes('fit="whole"');
  check(
    "8d. toda foto de producto se ve entera fuera de las tarjetas: pasa por ProductPhoto o ProductThumbnail, con object-contain al final",
    conUrlDeFoto.length === 0 && /\bobject-contain\b/.test(ajuste) && !/\bobject-cover\b/.test(ajuste) && alFinal,
    conUrlDeFoto.length ? `la dibujan a mano: ${conUrlDeFoto.join(", ")}` : `ajuste «${ajuste}», al final: ${alFinal}`,
  );
  // The owner's 2026-12-09 decision, «Llena solo en tarjetas» and «Igual en las dos caras»: the
  // photo fills only the cards of these grids. A screen passing `fit="card"` that is not one of
  // them would crop a photo the owner chose to keep whole, so the list is exact, not a minimum.
  // Three since 2026-12-17: the sale's «1/4 Producto» became a list of rows (frame `2703:22670`)
  // and its photo moved to `fit="list"`, below. Two since 2026-12-22: the shopkeeper's catalogue
  // took the sale's rows (owner: «rediseña las cards para que sean las mismas del flujo de
  // ventas») and went to `fit="list"` with them.
  const tarjetas = [
    "app/c/[token]/page.tsx",
    "components/public/catalog-strip.tsx",
  ];
  const conTarjeta = fuentes.filter((f) => codigo(f).includes('fit="card"')).sort();
  const ajusteTarjeta = codigo("components/product-photo.tsx").match(/PRODUCT_CARD_FIT = "([^"]*)"/)?.[1] ?? "";
  check(
    "8e. la foto llena el cuadro solo en las tarjetas de las dos cuadrículas del cliente",
    JSON.stringify(conTarjeta) === JSON.stringify(tarjetas) && /\bobject-cover\b/.test(ajusteTarjeta),
    `con fit="card": ${conTarjeta.join(", ") || "ninguna"} · ajuste «${ajusteTarjeta}»`,
  );
  // The owner's 2026-12-13 decision, «Todas las miniaturas» and «Igual en las dos caras»: a
  // list's small square fills too. Exact, like 8e: a large photo passing `fit="list"` would crop
  // what must stay whole, and a list that drops it would show bands beside the others.
  const listas = [
    "components/barcode/scanner-provider.tsx",
    "components/dashboard/catalog-table.tsx",
    "components/dashboard/foto-de-la-linea.tsx",
    "components/dashboard/nueva-venta.tsx",
    "components/dashboard/order-product-card.tsx",
    "components/dashboard/order-product-sheet.tsx",
    "components/dashboard/paso-producto.tsx",
    "components/dashboard/promotion-wizard.tsx",
    "components/dashboard/reportes-aviso-sheet.tsx",
    "components/dashboard/reportes-productos-sheet.tsx",
    "components/public/cart-screen.tsx",
  ];
  const conLista = fuentes.filter((f) => codigo(f).includes('fit="list"')).sort();
  const ajusteLista = codigo("components/product-photo.tsx").match(/PRODUCT_LIST_FIT = "([^"]*)"/)?.[1] ?? "";
  check(
    "8f. la miniatura de una lista llena su cuadrito, en las dos caras",
    JSON.stringify(conLista) === JSON.stringify(listas) && /\bobject-cover\b/.test(ajusteLista),
    `con fit="list": ${conLista.join(", ") || "ninguna"} · ajuste «${ajusteLista}»`,
  );

  // ── 7. The cap, through the real server action ───────────────────────────
  // Over HTTP, the way the browser calls it, so this needs `npm run dev`. It is the one
  // section that proves the action itself reads the plan and refuses.
  await ponPlan("pro", "activa");
  const cookie = await cookieDeDueno(env, dueno.id);
  const accionCrear = await idDeLaAccion(BASE, "/productos/nuevo", "createProduct", cookie).catch(() => null);
  if (!accionCrear) throw new Error(`no encontré createProduct en ${BASE}: la sección 7 necesita \`npm run dev\``);
  const stamp = Date.now().toString().slice(-6);
  const archivo = async (n) => {
    const path = `${dueno.id}/zz-qa-fotos-accion-${n}-${stamp}.jpg`;
    const { error } = await admin.storage.from("product-photos").upload(path, JPG, { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`upload ${path}: ${error.message}`);
    subidos.push(path);
    return path;
  };
  const f = [];
  for (let n = 1; n <= 7; n += 1) f.push(await archivo(n));
  const [f1, f2, f3, f4, f5, f6, f7] = f;
  const entrada = (nombre, fotos, extra = {}) => ({
    name: nombre,
    unit: null,
    activeCurrenciesRetail: ["USD"],
    activeCurrenciesWholesale: ["USD"],
    priceRetail: "10",
    priceWholesale: "9",
    fixedRetail: {},
    fixedWholesale: {},
    cost: null,
    costCurrency: null,
    costCurrencyOther: null,
    marginRetailPct: null,
    marginWholesalePct: null,
    stockOpening: null,
    supplier: null,
    wholesaleMinQuantity: "5",
    publishedRetail: false,
    publishedWholesale: false,
    photoPath: fotos[0] ?? null,
    extraPhotoPaths: fotos.slice(1),
    description: null,
    ...extra,
  });
  const guardadas = async (id) => {
    const { data: prod } = await admin.from("products").select("photo_path, price_retail").eq("id", id).single();
    const { data: rows } = await admin.from("product_photos").select("position, path").eq("product_id", id).order("position");
    return { portada: prod.photo_path, precio: Number(prod.price_retail), filas: (rows ?? []).map((r) => `${r.position}:${r.path}`) };
  };
  const porNombre = async (nombre) => {
    const { data } = await admin.from("products").select("id").eq("owner_id", dueno.id).eq("name", nombre);
    for (const r of data ?? []) if (!productos.includes(r.id)) productos.push(r.id);
    return data ?? [];
  };
  const crearPorAccion = (nombre, fotos) =>
    llamarAccion(BASE, "/productos/nuevo", accionCrear, cookie, [entrada(nombre, fotos)], '{"error":');

  // Pro.
  const nombrePro2 = `${MARCA} pro dos ${stamp}`;
  const r7a = await crearPorAccion(nombrePro2, [f1, f2]);
  const creadosPro2 = await porNombre(nombrePro2);
  check(
    "7a. Pro: crear un producto con 2 fotos lo rechaza el servidor, y no se crea",
    /hasta 1 foto\b/.test(r7a.error ?? "") && creadosPro2.length === 0,
    r7a.error ?? "SE GUARDÓ",
  );
  const nombrePro1 = `${MARCA} pro una ${stamp}`;
  const r7b = await crearPorAccion(nombrePro1, [f1]);
  const [creadoPro] = await porNombre(nombrePro1);
  const tras7b = creadoPro ? await guardadas(creadoPro.id) : null;
  check(
    "7b. CONTROL: Pro con 1 foto se guarda, sin filas extra",
    !r7b.error && tras7b?.portada === f1 && tras7b.filas.length === 0,
    r7b.error ?? JSON.stringify(tras7b),
  );
  const accionEditarPro = await idDeLaAccion(BASE, `/productos/${creadoPro.id}/editar`, "updateProduct", cookie);
  if (!accionEditarPro) throw new Error("no encontré updateProduct en los chunks de la pantalla de editar");
  const r7c = await llamarAccion(
    BASE,
    `/productos/${creadoPro.id}/editar`,
    accionEditarPro,
    cookie,
    [creadoPro.id, entrada(nombrePro1, [f1, f2])],
    '{"error":',
  );
  const tras7c = await guardadas(creadoPro.id);
  check(
    "7c. Pro: editar para añadirle una 2.ª foto se rechaza, y el producto sigue con 1",
    /hasta 1 foto\b/.test(r7c.error ?? "") && tras7c.filas.length === 0,
    r7c.error ?? JSON.stringify(tras7c),
  );

  // Max.
  await ponPlan("max", "activa");
  const nombreMax6 = `${MARCA} max seis ${stamp}`;
  const r7d = await crearPorAccion(nombreMax6, [f1, f2, f3, f4, f5, f6]);
  const creadosMax6 = await porNombre(nombreMax6);
  check(
    "7d. Max: crear con 6 fotos lo rechaza el servidor, y no se crea",
    /hasta 5 fotos/.test(r7d.error ?? "") && creadosMax6.length === 0,
    r7d.error ?? "SE GUARDÓ",
  );
  const nombreMax = `${MARCA} max cinco ${stamp}`;
  const r7e = await crearPorAccion(nombreMax, [f1, f2, f3, f4, f5]);
  const [creadoMax] = await porNombre(nombreMax);
  const cinco = [`1:${f2}`, `2:${f3}`, `3:${f4}`, `4:${f5}`];
  const tras7e = creadoMax ? await guardadas(creadoMax.id) : null;
  check(
    "7e. Max: con 5 fotos se guarda, la portada y las otras 4 en las posiciones 1 a 4",
    !r7e.error && tras7e?.portada === f1 && JSON.stringify(tras7e.filas) === JSON.stringify(cinco),
    r7e.error ?? JSON.stringify(tras7e),
  );

  // Max product, account moved down to Pro.
  if (creadoMax) {
    await ponPlan("pro", "activa");
    const accionEditar = await idDeLaAccion(BASE, `/productos/${creadoMax.id}/editar`, "updateProduct", cookie);
    const editar = (fotos, extra) =>
      llamarAccion(BASE, `/productos/${creadoMax.id}/editar`, accionEditar, cookie, [creadoMax.id, entrada(nombreMax, fotos, extra)], '{"error":');
    const r7f = await editar([f1, f2, f3, f4, f5], { priceRetail: "12" });
    const tras7f = await guardadas(creadoMax.id);
    check(
      "7f. bajado a Pro, cambia de precio y conserva sus 5 fotos",
      !r7f.error && tras7f.precio === 12 && tras7f.portada === f1 && JSON.stringify(tras7f.filas) === JSON.stringify(cinco),
      r7f.error ?? JSON.stringify(tras7f),
    );
    const r7g = await editar([f1, f2, f3, f4, f7]);
    const tras7g = await guardadas(creadoMax.id);
    check(
      "7g. cambiarle una foto por otra nueva se rechaza, y no pierde ninguna",
      /hasta 1 foto\b/.test(r7g.error ?? "") && JSON.stringify(tras7g.filas) === JSON.stringify(cinco),
      r7g.error ?? JSON.stringify(tras7g),
    );
    const r7h = await editar([f2, f3, f4, f5]);
    const tras7h = await guardadas(creadoMax.id);
    check(
      "7h. quitarle la portada asciende a la segunda y deja las otras tres filas como estaban",
      !r7h.error && tras7h.portada === f2 && JSON.stringify(tras7h.filas) === JSON.stringify([`2:${f3}`, `3:${f4}`, `4:${f5}`]),
      r7h.error ?? JSON.stringify(tras7h),
    );
    const r7i = await editar([f2, f7]);
    const tras7i = await guardadas(creadoMax.id);
    check(
      "7i. y aunque baje a 2, no admite una nueva: en Pro solo cabe 1",
      /hasta 1 foto\b/.test(r7i.error ?? "") && tras7i.filas.length === 3,
      r7i.error ?? JSON.stringify(tras7i),
    );
    const r7j = await editar([f2]);
    const tras7j = await guardadas(creadoMax.id);
    check(
      "7j. quedarse con 1 se guarda y borra las filas que quitó",
      !r7j.error && tras7j.portada === f2 && tras7j.filas.length === 0,
      r7j.error ?? JSON.stringify(tras7j),
    );
  } else {
    console.log("SIN PROBAR  7f-7j. bajar de Max a Pro contra la acción  — 7e no creó el producto");
  }
} catch (error) {
  check("la suite corrió entera", false, error instanceof Error ? error.message : String(error));
} finally {
  if (productos.length) await admin.from("products").delete().in("id", productos);
  if (subidos.length) await admin.storage.from("product-photos").remove(subidos).catch(() => null);
  const { count } = await admin
    .from("products")
    .select("id", { count: "exact", head: true })
    .like("name", `${MARCA}%`);
  check("limpieza: no queda nada de la prueba en dev", count === 0, `quedan ${count}`);
  if (ownerId && existsSync(RESPALDO)) {
    const original = JSON.parse(readFileSync(RESPALDO, "utf8"));
    try {
      await restaurar(original);
      const { data: ahora } = await admin.from("subscriptions").select(CAMPOS.join(", ")).eq("owner_id", ownerId).single();
      const igual = CAMPOS.every((c) => JSON.stringify(ahora?.[c]) === JSON.stringify(original[c]));
      check("limpieza: la suscripción del dueño de QA quedó como estaba", igual, `${original.plan_code}/${original.estado}`);
      if (igual) unlinkSync(RESPALDO);
    } catch (e) {
      check("limpieza: la suscripción del dueño de QA quedó como estaba", false, `${e.message}; copia en ${RESPALDO}`);
    }
  }
}

const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
if (fallos) process.exitCode = 1;
