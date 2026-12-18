// SOLO LA RAMA DEV (vzqppwrwnmlbrxizskdh) — lee .env.local.
//
// The dates of a fiado's cuotas set by hand: migration 257, `movements.cuota_days`. IT WRITES
// to dev (test clients with their movements, one share link, one WhatsApp consent for an
// invented phone) and deletes every row it created, by id, in the `finally`, even when the
// script dies halfway. It sends no WhatsApp message: it only reads who WOULD receive one.
//
// The owner's request: «se debe poder editar de manera manual las fechas de la cuotas
// autogeneradas, también restablecer por defecto una vez editadas manualmente». And, for a date
// typed after the term, on 2026-12-11: «sí, y el plazo pasa a ser el día 40».
//
// WHAT IT GUARDS, and why each one:
//
//   0. That migration 257 is in dev. Without the column every check below would fail for the
//      wrong reason, so this one stops the suite with the sentence that says what to do.
//
//   1. That a fiado WITHOUT manual days is judged exactly as before: 30 days in 3 cuotas falls
//      due every 10, in 4 every 7,5, and with no cuotas on day 30. `null` is everything already
//      stored, in production too.
//
//   2. The owner's case, {10, 25, 40} with a term of 40, before and after each day. THE CASES
//      ARE CHOSEN SO THAT THE OLD FORMULA DISAGREES: 40 days in 3 cuotas would fall due on days
//      13,33 and 26,67, so a fiado of 11 days is overdue only if the manual day is read. Time is
//      simulated with the age of the fiado (`created_at` in the past), one client per age.
//
//   3. That HALF A CUOTA DOES NOT REFRESH the deadline (owner's decision of 2026-10-16): paying
//      29 of 30 leaves the deadline on day 10; the whole cuota moves it to day 25.
//
//   4. That the database REFUSES a list that makes no sense, with the same cases the TypeScript
//      copy of the rule is held to (`qa:manual-cuota-days`).
//
//   5. That the OWNER, with his own session and not the service key, can still write a plain
//      fiado (the CHECK calls a function, and a missing EXECUTE would refuse every insert), can
//      write one with manual days, and reads them back from `get_open_charges_for_client` and
//      from the per-book state.
//
//   6. That the client's page gets the days: `get_shared_balance` and `get_shared_open_charges`.
//
//   7. That WhatsApp counts from the manual day: `whatsapp_destinatarios_plazo` and the
//      candidates the notice planner reads.
//
//   8. That a COLOMBIAN business (currency null, one more book) is judged the same way.
//
// NOT COVERED HERE: `deliver_layaway` writing `cuota_days` from `p_charges`. It needs a whole
// layaway mounted; `qa:apartado-accion` is where that belongs once the screen sends the days.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { areValidCuotaDays } from "../lib/cuotas.ts";
import { CUOTA_DAYS_CASES } from "./manual-cuota-days-cases.mjs";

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
  console.error("Este script ESCRIBE. Nunca contra producción.");
  process.exit(1);
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});

// A client that speaks as the owner: his token, his grants, his RLS. No password is typed; the
// magic link is the pattern of `qa/pedidos.mjs`.
async function comoDueno(ownerId) {
  const { data: u, error: eU } = await admin.auth.admin.getUserById(ownerId);
  if (eU) throw new Error(`getUserById: ${eU.message}`);
  const { data: link, error: eL } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: u.user.email,
  });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const { data: s, error: eV } = await anon.auth.verifyOtp({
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
let saltadas = 0;
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}
function saltada(nombre, motivo) {
  saltadas++;
  console.log(`SALTADA  ${nombre}  — ${motivo}`);
}

const MARCA = "ZZ QA cuotas a mano";
const DAY = 86_400_000;
const MANUAL = [10, 25, 40];
const hace = (n) => new Date(Date.now() - n * DAY).toISOString();
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const clientes = []; // ids of the clients this run created
const consentimientos = []; // ids of the consent rows this run created

async function nuevoCliente(ownerId, nombre, extra = {}) {
  const { data, error } = await admin
    .from("clients")
    .insert({ owner_id: ownerId, name: `${MARCA} ${nombre}`, ...extra })
    .select("id")
    .single();
  if (error) throw new Error(`clients: ${error.message}`);
  clientes.push(data.id);
  return data.id;
}

// A fiado of `edad` days. Returns its id and its exact `created_at`.
async function fiado(clientId, edad, over = {}) {
  const createdAt = hace(edad);
  const { data, error } = await admin
    .from("movements")
    .insert({
      client_id: clientId, type: "charge", amount: 90, currency: "USD",
      plazo_dias: 40, cuotas: 3, cuota_days: MANUAL,
      created_at: createdAt, source: "manual", description: `${MARCA} fiado`,
      ...over,
    })
    .select("id")
    .single();
  if (error) throw new Error(`movements (fiado): ${error.message}`);
  await recalc(clientId);
  return { id: data.id, createdAt };
}

async function abono(clientId, amount, edad, over = {}) {
  const { error } = await admin.from("movements").insert({
    client_id: clientId, type: "payment", amount, currency: "USD",
    created_at: hace(edad), source: "manual", description: `${MARCA} abono`,
    ...over,
  });
  if (error) throw new Error(`movements (abono): ${error.message}`);
  await recalc(clientId);
}

async function recalc(clientId) {
  const { error } = await admin.rpc("recalc_client_running_balance", { p_client_id: clientId });
  if (error) throw new Error(`recalc_client_running_balance: ${error.message}`);
}

// What `client_summary` says of the oldest unpaid fiado: how many days after the charge it falls
// due, and whether that moment has passed.
async function vence(clientId, createdAt) {
  const { data, error } = await admin
    .from("client_summary")
    .select("oldest_unpaid_charge_due_at")
    .eq("client_id", clientId)
    .single();
  if (error) throw new Error(`client_summary: ${error.message}`);
  if (data.oldest_unpaid_charge_due_at == null) return { dias: null, vencido: null };
  const due = new Date(data.oldest_unpaid_charge_due_at).getTime();
  return { dias: (due - new Date(createdAt).getTime()) / DAY, vencido: due < Date.now() };
}

try {
  // ── 0. MIGRATION 257 IS IN DEV ───────────────────────────────────────
  {
    const { error } = await admin.from("movements").select("cuota_days").limit(1);
    if (error) {
      check("0. FALTA CORRER la migración 257 en DEV", false, `movements.cuota_days no existe: ${error.message}`);
      throw new Error("Sin la migración 257 no hay nada más que comprobar.");
    }
    const { data: d25, error: e25 } = await admin.rpc("cuota_due_days", {
      p_cuota_days: MANUAL, p_plazo_dias: 40, p_k: 2, p_n: 3,
    });
    const { data: d10 } = await admin.rpc("cuota_due_days", { p_cuota_days: null, p_plazo_dias: 30, p_k: 1, p_n: 3 });
    const { data: d35 } = await admin.rpc("cuota_due_days", { p_cuota_days: null, p_plazo_dias: 7, p_k: 1, p_n: 2 });
    check("0. la migración 257 está en dev: la columna existe y cuota_due_days responde",
      !e25 && Number(d25) === 25 && Number(d10) === 10 && Number(d35) === 3.5,
      e25 ? e25.message : `a mano ${d25} · fórmula ${d10} · sin redondear ${d35}`);
  }

  const { data: owners, error: eOwners } = await admin
    .from("owners")
    .select("id, country")
    .in("country", ["VE", "CO"]);
  if (eOwners) throw new Error(`owners: ${eOwners.message}`);

  // A Venezuelan owner whose account can write: the notice candidates leave a paused one out,
  // and a check that skips itself reads like one more PASS that is not there.
  let ve = null;
  for (const o of owners.filter((x) => x.country === "VE")) {
    const { data: ok } = await admin.rpc("owner_puede_escribir", { p_owner: o.id });
    if (ok === true) { ve = o; break; }
  }
  if (!ve) throw new Error("Hace falta un dueño venezolano en dev con la cuenta activa.");
  const co = owners.find((o) => o.country === "CO");
  const dueno = await comoDueno(ve.id);

  // State of the USD book as the OWNER sees it (function granted to `authenticated`).
  async function libroDelDueno(clientId, currency = "USD") {
    const { data, error } = await dueno.rpc("get_worst_unpaid_charge_by_ledger", { p_client_id: clientId });
    if (error) throw new Error(`get_worst_unpaid_charge_by_ledger (dueño): ${error.message}`);
    return (data ?? []).find((r) => r.currency === currency) ?? null;
  }

  // ── 1. WITHOUT MANUAL DAYS, EXACTLY AS BEFORE ────────────────────────
  {
    const a = await nuevoCliente(ve.id, "sin fechas, 3 cuotas");
    const fa = await fiado(a, 5, { plazo_dias: 30, cuota_days: null });
    const va = await vence(a, fa.createdAt);
    check("1a. sin fechas a mano, 3 cuotas en 30 días: la primera vence a los 10", va.dias === 10 && va.vencido === false, `${va.dias} días`);

    const b = await nuevoCliente(ve.id, "sin fechas, 4 cuotas");
    const fb = await fiado(b, 1, { plazo_dias: 30, cuotas: 4, cuota_days: null, amount: 100 });
    const vb = await vence(b, fb.createdAt);
    check("1b. sin fechas a mano, 4 cuotas en 30 días: 7,5 días, sin redondear", vb.dias === 7.5, `${vb.dias} días`);

    const c = await nuevoCliente(ve.id, "sin cuotas");
    const fc = await fiado(c, 10, { plazo_dias: 30, cuotas: null, cuota_days: null });
    const vc = await vence(c, fc.createdAt);
    check("1c. sin cuotas, el vencimiento es el final del plazo", vc.dias === 30, `${vc.dias} días`);

    const { data: abiertos, error } = await dueno.rpc("get_open_charges_for_client", { p_client_id: a });
    check("1d. como el DUEÑO: get_open_charges_for_client devuelve cuota_days y es null sin fechas a mano",
      !error && abiertos?.length === 1 && "cuota_days" in abiertos[0] && abiertos[0].cuota_days === null,
      error ? error.message : JSON.stringify(abiertos?.[0]?.cuota_days));
  }

  // ── 2 and 3. {10, 25, 40}, BEFORE AND AFTER EACH DAY ─────────────────
  let clienteDelEnlace = null;
  let fiadoDelEnlace = null;
  {
    // Day 9: before the first manual day.
    const antes = await nuevoCliente(ve.id, "día 9");
    const f9 = await fiado(antes, 9);
    const v9 = await vence(antes, f9.createdAt);
    check("2a. día 9: la primera cuota vence el día 10 y todavía no ha vencido", v9.dias === 10 && v9.vencido === false, `${v9.dias} días`);
    const l9 = await libroDelDueno(antes);
    check("2b. día 9, como el DUEÑO: el libro no tiene fiados vencidos", l9?.overdue_count === 0, `overdue_count ${l9?.overdue_count}`);

    // Day 11: after it. With the formula the first cuota would fall due on day 13,33.
    const a = await nuevoCliente(ve.id, "día 11");
    const f11 = await fiado(a, 11);
    let v = await vence(a, f11.createdAt);
    check("2c. día 11: vencido por la fecha a mano (día 10); con la fórmula vencería el 13,33",
      v.dias === 10 && v.vencido === true, `${v.dias} días`);
    let l = await libroDelDueno(a);
    check("2d. día 11, como el DUEÑO: el libro cuenta un fiado vencido y su vencimiento es el día 10",
      l?.overdue_count === 1 && (new Date(l.due_at).getTime() - new Date(f11.createdAt).getTime()) / DAY === 10,
      `overdue_count ${l?.overdue_count}`);

    // Half a cuota: 29 of 30.
    await abono(a, 29, 2);
    v = await vence(a, f11.createdAt);
    check("3a. media cuota NO refresca: pagar 29 de 30 deja el vencimiento en el día 10", v.dias === 10 && v.vencido === true, `${v.dias} días`);

    // The missing 1 completes the first cuota. Directed, so the fiado appears in `fiados_abonados`.
    await abono(a, 1, 1, { applies_to_movement_id: f11.id });
    v = await vence(a, f11.createdAt);
    check("3b. la cuota entera pasa el vencimiento al día 25 (no al 26,67) y deja de estar vencido",
      v.dias === 25 && v.vencido === false, `${v.dias} días`);
    l = await libroDelDueno(a);
    check("3c. como el DUEÑO: el libro ya no tiene fiados vencidos", l?.overdue_count === 0, `overdue_count ${l?.overdue_count}`);
    clienteDelEnlace = a;
    fiadoDelEnlace = f11.id;

    // Day 26, first cuota paid: after the second manual day. The formula would say day 26,67.
    const c = await nuevoCliente(ve.id, "día 26");
    const f26 = await fiado(c, 26);
    await abono(c, 30, 25);
    v = await vence(c, f26.createdAt);
    check("2e. día 26 con una cuota pagada: vencido por la fecha a mano (día 25); con la fórmula vencería el 26,67",
      v.dias === 25 && v.vencido === true, `${v.dias} días`);
    await abono(c, 30, 1);
    v = await vence(c, f26.createdAt);
    check("2f. con dos cuotas pagadas vence el día 40, que es el plazo, y todavía no ha vencido",
      v.dias === 40 && v.vencido === false, `${v.dias} días`);

    // Day 41: after the last one.
    const d = await nuevoCliente(ve.id, "día 41");
    const f41 = await fiado(d, 41);
    await abono(d, 60, 40);
    v = await vence(d, f41.createdAt);
    check("2g. día 41 con dos cuotas pagadas: vencido, pasado el día 40", v.dias === 40 && v.vencido === true, `${v.dias} días`);
  }

  // ── 4. WHAT THE DATABASE HAS TO REFUSE ───────────────────────────────
  {
    const id = await nuevoCliente(ve.id, "rechazos");
    for (const [days, cuotas, plazo, valid, nombre] of CUOTA_DAYS_CASES) {
      // The pure rule, asked of the database. A list PostgREST cannot even turn into int[] (half
      // a day) comes back as an error, which is a refusal too.
      const { data: sql, error: eSql } = await admin.rpc("cuota_days_are_valid", {
        p_days: days, p_cuotas: cuotas, p_plazo_dias: plazo,
      });
      const diceSql = eSql ? false : sql;
      const diceTs = areValidCuotaDays(days, cuotas, plazo);
      check(`4a. ${valid ? "vale" : "se rechaza"}: ${nombre} — la base y TypeScript contestan lo mismo`,
        diceSql === valid && diceTs === valid, `base ${diceSql} · TypeScript ${diceTs}`);
    }

    // And the CHECK itself, on real rows. Cuotas null is its own case in `movements_cuotas_check`.
    const intento = async (fila) => {
      const { error } = await admin.from("movements").insert({
        client_id: id, type: "charge", amount: 90, currency: "USD", source: "manual",
        created_at: hace(1), description: `${MARCA} rechazo`, ...fila,
      });
      return error;
    };
    check("4b. una fecha de menos, rechazado", Boolean(await intento({ plazo_dias: 25, cuotas: 3, cuota_days: [10, 25] })));
    check("4c. desordenadas, rechazado", Boolean(await intento({ plazo_dias: 40, cuotas: 3, cuota_days: [25, 10, 40] })));
    check("4d. dos cuotas el mismo día, rechazado", Boolean(await intento({ plazo_dias: 40, cuotas: 3, cuota_days: [10, 10, 40] })));
    check("4e. la última no es el plazo, rechazado", Boolean(await intento({ plazo_dias: 30, cuotas: 3, cuota_days: MANUAL })));
    check("4f. el día 0, rechazado", Boolean(await intento({ plazo_dias: 40, cuotas: 3, cuota_days: [0, 25, 40] })));
    check("4g. fechas a mano sin cuotas, rechazado", Boolean(await intento({ plazo_dias: 40, cuotas: null, cuota_days: MANUAL })));
    check("4h. fechas a mano en un abono, rechazado",
      Boolean(await intento({ type: "payment", plazo_dias: null, cuotas: null, cuota_days: MANUAL })));
    const eOk = await intento({ plazo_dias: 40, cuotas: 3, cuota_days: MANUAL });
    check("4i. {10, 25, 40} con plazo 40, aceptado", !eOk, eOk?.message);
  }

  // ── 5. AS THE OWNER, NOT WITH THE SERVICE KEY ────────────────────────
  {
    const id = await nuevoCliente(ve.id, "escribe el dueño");
    const base = {
      client_id: id, created_by: ve.id, type: "charge", amount: 90, currency: "USD",
      source: "manual", description: `${MARCA} fiado del dueño`,
    };
    // THE ONE THAT MATTERS MOST. The CHECK calls a function with the writer's rights: without
    // EXECUTE on it, the owner could not register ANY fiado, with or without manual dates.
    const { error: ePlano } = await dueno.from("movements").insert({ ...base, plazo_dias: 30, cuotas: 3 });
    check("5a. el DUEÑO sigue pudiendo registrar un fiado normal, sin fechas a mano", !ePlano, ePlano?.message);
    const { error: eManual } = await dueno.from("movements").insert({ ...base, plazo_dias: 40, cuotas: 3, cuota_days: MANUAL });
    check("5b. el DUEÑO registra un fiado con fechas a mano", !eManual, eManual?.message);
    const { error: eMalo } = await dueno.from("movements").insert({ ...base, plazo_dias: 30, cuotas: 3, cuota_days: MANUAL });
    check("5c. al DUEÑO también se le rechaza una lista cuya última fecha no es el plazo", Boolean(eMalo));

    const { data: abiertos, error } = await dueno.rpc("get_open_charges_for_client", { p_client_id: id });
    const conFechas = (abiertos ?? []).filter((c) => c.cuota_days !== null);
    check("5d. el DUEÑO lee sus fechas en get_open_charges_for_client: un fiado con {10, 25, 40} y otro con null",
      !error && abiertos?.length === 2 && conFechas.length === 1 && igual(conFechas[0].cuota_days, MANUAL),
      error ? error.message : JSON.stringify((abiertos ?? []).map((c) => c.cuota_days)));
    const { data: propios, error: eProp } = await dueno
      .from("movements").select("cuota_days").eq("client_id", id).not("cuota_days", "is", null);
    check("5e. el DUEÑO lee la columna directamente en movements", !eProp && propios?.length === 1 && igual(propios[0].cuota_days, MANUAL),
      eProp?.message);
  }

  // ── 6. THE CLIENT'S PAGE GETS THE SAME DAYS ──────────────────────────
  {
    const { data: enlace, error: eEnlace } = await admin
      .from("share_links").insert({ client_id: clienteDelEnlace }).select("token").single();
    if (eEnlace) throw new Error(`share_links: ${eEnlace.message}`);

    const { data: saldo, error: eSaldo } = await anon.rpc("get_shared_balance", { p_token: enlace.token });
    const mov = (saldo?.movements ?? []).find((m) => m.id === fiadoDelEnlace);
    check("6a. el enlace del cliente: el fiado del historial lleva cuota_days {10, 25, 40}",
      !eSaldo && igual(mov?.cuota_days, MANUAL), eSaldo ? eSaldo.message : JSON.stringify(mov?.cuota_days));
    const pagos = (saldo?.movements ?? []).filter((m) => m.type === "payment");
    check("6b. el enlace del cliente: un abono lleva la clave, en null",
      pagos.length === 2 && pagos.every((m) => "cuota_days" in m && m.cuota_days === null));
    const abonado = saldo?.fiados_abonados?.[fiadoDelEnlace];
    check("6c. el enlace del cliente: el fiado con abonos dirigidos también lleva sus fechas",
      igual(abonado?.cuota_days, MANUAL), JSON.stringify(abonado?.cuota_days));

    const { data: abiertos, error: eAb } = await anon.rpc("get_shared_open_charges", { p_token: enlace.token });
    check("6d. el enlace del cliente: get_shared_open_charges devuelve las fechas del fiado abierto",
      !eAb && abiertos?.length === 1 && igual(abiertos[0].cuota_days, MANUAL),
      eAb ? eAb.message : JSON.stringify(abiertos?.[0]?.cuota_days));
  }

  // ── 7. WHATSAPP COUNTS FROM THE MANUAL DAY ───────────────────────────
  //
  // A fiado of 7 days. 40 days in 3 cuotas warns round(13,33 × 0,25) = 3 days before, so TODAY is
  // the day of the reminder only if the first cuota falls due on day 10. With the formula it
  // would fall on day 13,33 and nothing would go out today.
  {
    const TELEFONO = "584120009957";
    const id = await nuevoCliente(ve.id, "whatsapp", { whatsapp: TELEFONO });
    // The permission goes by phone. `source` has a CHECK; the error is read, because a client
    // left without permission would fail these checks for the wrong reason.
    const { data: permiso, error: ePermiso } = await admin
      .from("client_whatsapp_consents")
      .insert({ phone: TELEFONO, event: "granted", consent_text: MARCA, source: "client_order" })
      .select("id")
      .single();
    if (ePermiso) throw new Error(`client_whatsapp_consents: ${ePermiso.message}`);
    consentimientos.push(permiso.id);
    const { data: acepta } = await admin.rpc("client_accepts_whatsapp", { p_client_id: id });
    check("7a. el cliente de prueba tiene permiso para recibir WhatsApp", acepta === true);

    const f = await fiado(id, 7);
    const venceEl = new Date(new Date(f.createdAt).getTime() + 10 * DAY);
    // Caracas is UTC−4 all year.
    const enCaracas = (d) => new Date(d.getTime() - 4 * 3_600_000).toISOString().slice(0, 10);

    const { data: dest, error: eDest } = await admin.rpc("whatsapp_destinatarios_plazo");
    const fila = (dest ?? []).find((d) => d.client_id === id);
    check("7b. whatsapp_destinatarios_plazo: el recordatorio sale HOY, por la cuota del día 10",
      !eDest && Boolean(fila), eDest ? eDest.message : fila ? `vence ${fila.due_date}` : "no aparece: la función sigue usando la fórmula");
    check("7c. y la fecha que viaja a la plantilla es la del día 10",
      fila?.due_date === enCaracas(venceEl), `${fila?.due_date} (esperada ${enCaracas(venceEl)})`);

    const { data: cand, error: eCand } = await admin.rpc("whatsapp_cuotas_candidatas");
    const candidata = (cand ?? []).find((c) => c.movement_id === f.id);
    check("7d. whatsapp_cuotas_candidatas entrega las fechas a mano del fiado",
      !eCand && igual(candidata?.cuota_days, MANUAL),
      eCand ? eCand.message : candidata ? JSON.stringify(candidata.cuota_days) : "el fiado no está entre los candidatos");
    if (candidata) {
      const { planInstallmentNotices } = await import("../lib/whatsapp/installment-notices.ts");
      const { notices } = planInstallmentNotices([{ ...candidata, ultimo_aviso: null }], new Date(), () => 2);
      check("7e. el planificador de avisos decide HOY el aviso previo de la cuota 1",
        notices.length === 1 && notices[0].kind === "soon" && notices[0].cuota === 1 && notices[0].dueDay === enCaracas(venceEl),
        notices.length ? `${notices[0].kind} cuota ${notices[0].cuota}, vence ${notices[0].dueDay}` : "ningún aviso");
      const sinFechas = planInstallmentNotices([{ ...candidata, ultimo_aviso: null, cuota_days: null }], new Date(), () => 2);
      check("7f. la misma fila sin sus fechas a mano no avisaría hoy: la prueba distingue los dos casos",
        sinFechas.notices.length === 0, `${sinFechas.notices.length} avisos`);
    } else {
      saltada("7e y 7f", "sin fila candidata no hay nada que planificar");
    }
  }

  // ── 8. COLOMBIA, WHOSE CURRENCY IS NULL ──────────────────────────────
  if (co) {
    const id = await nuevoCliente(co.id, "colombia");
    const f = await fiado(id, 11, { currency: null, amount: 90000 });
    const v = await vence(id, f.createdAt);
    check("8a. un negocio colombiano: el fiado de 11 días está vencido por la fecha a mano del día 10",
      v.dias === 10 && v.vencido === true, `${v.dias} días`);
    const { data: abiertos } = await admin.rpc("get_open_charges_for_client", { p_client_id: id });
    check("8b. y su libro (moneda null) devuelve las fechas",
      abiertos?.length === 1 && abiertos[0].currency === null && igual(abiertos[0].cuota_days, MANUAL));
  } else {
    saltada("8. Colombia", "no hay dueño colombiano en dev");
  }
} catch (e) {
  console.error("\nSE CAYÓ:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  for (const id of consentimientos) {
    await admin.from("client_whatsapp_consents").delete().eq("id", id);
  }
  for (const id of clientes) {
    await admin.from("movements").delete().eq("client_id", id);
    await admin.from("share_links").delete().eq("client_id", id);
    await admin.from("clients").delete().eq("id", id);
  }
  if (clientes.length > 0) {
    const { data: quedan } = await admin.from("clients").select("id").in("id", clientes);
    check("9. limpieza: no queda ningún cliente de la prueba en dev", (quedan ?? []).length === 0, `quedan ${(quedan ?? []).length}`);
  }
}

const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan${saltadas ? ` · ${saltadas} saltada(s)` : ""}.`);
if (fallos) process.exitCode = 1;
