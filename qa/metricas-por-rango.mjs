// REPORTES' «STATE» METRICS FOLLOW THE DATE FILTER (v0.16.0, owner's request of 2026-12-08:
// «El resto de métricas de reportes (las que no son cierres) deben mostrarse según el margen
// de fecha seleccionado en filtros»; «En filtros por defecto pon el filtro vacío, sin fecha
// para que el rango sea un total»).
//
// DEV ONLY (vzqppwrwnmlbrxizskdh). Needs migration 240 in dev.
//
// Part 1 is pure: the default range is the whole history, the legacy `?periodo=` still cuts.
//
// Part 2 builds a throw-away business and reads it AS THE OWNER:
//   Pedro: a $50 fiado 40 days ago (7-day term), a $30 fiado 3 days ago (15-day term), and a
//   $20 abono 2 days ago that pays the oldest first. He owes $60; $30 of each fiado.
//   Ana: a $10 fiado 30 days ago, paid whole 25 days ago, on time.
// Then each metric, with no date and with three ranges. Removed at the end.
//
// Part 3 compares a whole-history range against no date on the QA owner's real dev data:
// the same clients in each Plazos sheet, which is what says migration 240 ranks like
// `client_summary`.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};

const R = await import("../lib/reports/rango.ts");
const { cargarFacturacion } = await import("../lib/reports/facturacion.ts");
const { urlDelBoton } = await import("../lib/whatsapp/destinos.ts");

const DIA = 24 * 60 * 60 * 1000;

// ── 1. PURE ───────────────────────────────────────────────────────────────
const ahora = new Date(2026, 11, 8, 15, 0);
const total = R.rangoDe({}, ahora, new Date(2026, 7, 20, 18, 30).toISOString());
check("1a. sin fecha: el rango es el total, desde el día de la primera venta hasta hoy",
  total.total === true && R.aISO(total.desde) === "2026-08-20" && R.aISO(total.hasta) === "2026-12-08",
  `${R.aISO(total.desde)}..${R.aISO(total.hasta)}`);
check("1b. el chip dice «Fecha» y el subtítulo «desde que empezaste»",
  R.etiquetaDelRango(total, ahora) === "Fecha" && R.textoDelRango(total, ahora) === "desde que empezaste");
check("1c. un negocio sin nada: el total empieza hoy", R.aISO(R.rangoDe({}, ahora, null).desde) === "2026-12-08");
const siete = R.rangoDe({ periodo: "7d" }, ahora, "2026-08-20T00:00:00Z");
check("1d. el `?periodo=7d` de los botones de WhatsApp sigue siendo 7 días, no el total",
  !siete.total && R.diasDelRango(siete) === 7, `${R.aISO(siete.desde)}..${R.aISO(siete.hasta)}`);
const elegido = R.rangoDe({ desde: "2026-11-01", hasta: "2026-11-30" }, ahora, "2026-08-20T00:00:00Z");
check("1e. una fecha elegida no es el total", !elegido.total && R.etiquetaDelRango(elegido, ahora) === "del 1 nov al 30 nov");
check("1f. una fecha ilegible cae en el total, no en una pantalla vacía", R.rangoDe({ desde: "x" }, ahora, null).total === true);
check("1g. el botón de negocio_resumen sigue llevando `periodo=7d` (sus cifras de estado no se recortan)",
  urlDelBoton("negocio_resumen")?.includes("periodo=7d"));

// ── 2. AGAINST THE DATABASE, AS THE OWNER ─────────────────────────────────
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const tag = Math.random().toString(36).slice(2, 8);
let owner = null;
const clientes = [];

async function comoDueno(email) {
  const { data: link, error: eL } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  // A throwaway client for the sign-in: verifyOtp keeps the session in the client that makes
  // the call, and doing it on `anon` turned check 2l into a test of the owner's own session.
  const signIn = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { data: s, error: eV } = await signIn.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
  return { db, id: s.session.user.id };
}
async function cliente(nombre) {
  const { data, error } = await admin.from("clients").insert({ owner_id: owner, name: nombre }).select("id").single();
  if (error) throw new Error(`clients: ${error.message}`);
  clientes.push(data.id);
  return data.id;
}
async function mov(clientId, type, amount, diasAtras, plazo = null) {
  const { error } = await admin.from("movements").insert({
    client_id: clientId, created_by: owner, type, amount, currency: "USD", source: "manual",
    created_at: new Date(Date.now() - diasAtras * DIA).toISOString(), plazo_dias: plazo,
  });
  if (error) throw new Error(`movements: ${error.message}`);
}
// The range the screen builds from two dates, in days back from now.
const entre = (desdeDias, hastaDias) => ({ desde: new Date(Date.now() - desdeDias * DIA), hasta: new Date(Date.now() - hastaDias * DIA) });

try {
  const { data: u, error: eU } = await admin.auth.admin.createUser({
    email: `zz-metricas-rango-${tag}@example.com`, email_confirm: true,
    user_metadata: { business_name: "ZZ QA rango", first_name: "Rosa", last_name: "QA", country: "VE", whatsapp: "584140000003" },
  });
  if (eU) throw new Error(`createUser: ${eU.message}`);
  owner = u.user.id;
  await admin.from("owners").update({ country: "VE" }).eq("id", owner);
  const pedro = await cliente("ZZ Pedro rango");
  const ana = await cliente("ZZ Ana rango");
  // In date order, and recalculated after: inserting backwards in time breaks the chain (CLAUDE.md).
  await mov(pedro, "charge", 50, 40, 7);
  await mov(ana, "charge", 10, 30, 30);
  await mov(ana, "payment", 10, 25);
  await mov(pedro, "charge", 30, 3, 15);
  await mov(pedro, "payment", 20, 2);
  for (const c of clientes) {
    const { error } = await admin.rpc("recalc_client_running_balance", { p_client_id: c });
    if (error) throw new Error(`recalc: ${error.message}`);
  }

  const { db: dueno } = await comoDueno(`zz-metricas-rango-${tag}@example.com`);
  const leer = (rango, estadoEnRango) =>
    cargarFacturacion({ supabase: dueno, ownerId: owner, rango, dosLibros: true, effectiveRate: null, estadoEnRango });
  const fila = (f, clave, id) => f.clientesPorPlazo[clave].find((x) => x.clientId === id);

  // No date: exactly the screen of before.
  const sinFecha = await leer({ ...entre(45, 0), total: true }, false);
  check("2a. SIN FECHA: Por cobrar $60, lo de hoy", sinFecha.porCobrar.USD === 60, JSON.stringify(sinFecha.porCobrar));
  check("2b. SIN FECHA: Pedro en «Plazo vencido» por $60, el saldo del libro (el fiado de hace 40 días venció)",
    fila(sinFecha, "vencido", pedro)?.monto === 60 && sinFecha.plazos.porVencer === 0,
    JSON.stringify(sinFecha.plazos));
  check("2c. SIN FECHA: Ana entre los mejores pagadores (cerró un fiado a tiempo)",
    sinFecha.mejoresPagadores.some((m) => m.clientId === ana), sinFecha.mejoresPagadores.map((m) => m.nombre).join(", "));

  // Last 10 days: only the $30 fiado of 3 days ago is in it.
  const diez = await leer(entre(10, 0), true);
  check("2d. ÚLTIMOS 10 DÍAS: Pedro «Por vencer» por $30, lo que debe del fiado de hace 3 días; ya no «vencido»",
    fila(diez, "porVencer", pedro)?.monto === 30 && diez.plazos.vencido === 0,
    JSON.stringify(diez.plazos) + " " + JSON.stringify(fila(diez, "porVencer", pedro)));
  check("2e. ÚLTIMOS 10 DÍAS: Por cobrar termina hoy, así que es el saldo de hoy ($60), no la deuda nacida en el rango",
    diez.porCobrar.USD === 60, JSON.stringify(diez.porCobrar));
  check("2f. ÚLTIMOS 10 DÍAS: Ana no está entre los mejores pagadores (su fiado cerró hace 25 días)",
    !diez.mejoresPagadores.some((m) => m.clientId === ana), diez.mejoresPagadores.map((m) => m.nombre).join(", "));

  // From 50 to 20 days ago: only the $50 fiado; Pedro's abono came after.
  const viejo = await leer(entre(50, 20), true);
  check("2g. DE HACE 50 A HACE 20 DÍAS: Pedro «Plazo vencido» por $30, lo que todavía debe de ese fiado",
    fila(viejo, "vencido", pedro)?.monto === 30, JSON.stringify(fila(viejo, "vencido", pedro)));
  check("2h. DE HACE 50 A HACE 20 DÍAS: Por cobrar al final del rango = $50 (el abono y el fiado nuevo vinieron después; Ana ya había pagado)",
    viejo.porCobrar.USD === 50, JSON.stringify(viejo.porCobrar));
  check("2i. DE HACE 50 A HACE 20 DÍAS: Ana sí está entre los mejores pagadores (cerró dentro)",
    viejo.mejoresPagadores.some((m) => m.clientId === ana), viejo.mejoresPagadores.map((m) => m.nombre).join(", "));

  // A range with nothing in it.
  const vacio = await leer(entre(20, 15), true);
  check("2j. UN RANGO SIN FIADOS: ningún cliente en ninguna hoja de Plazos",
    Object.values(vacio.plazos).every((n) => n === 0), JSON.stringify(vacio.plazos));
  check("2k. el mismo rango: ningún pedido llegado en él", vacio.pedidosPorAtender === 0 && vacio.dineroPorAtender === null);

  // The function is the owner's: the anonymous key cannot call it.
  const { data: ajeno, error: eA } = await anon.rpc("get_open_charge_states_between", {
    p_owner_id: owner, p_from: null, p_to: null,
  });
  check("2l. sin sesión, la función no devuelve nada del negocio", Boolean(eA) || (ajeno ?? []).length === 0, eA?.message ?? `${(ajeno ?? []).length} filas`);

  // Another owner's session asking for this business by its id: RLS on `clients` leaves nothing.
  if (env.QA_OWNER_EMAIL) {
    const { db: otro } = await comoDueno(env.QA_OWNER_EMAIL);
    const { data: deOtro, error: eO } = await otro.rpc("get_open_charge_states_between", {
      p_owner_id: owner, p_from: null, p_to: null,
    });
    check("2m. la sesión de OTRO dueño, con este id, no ve nada del negocio", !eO && (deOtro ?? []).length === 0, eO?.message ?? `${(deOtro ?? []).length} filas`);
  }
} catch (e) {
  check("la prueba corrió entera", false, e instanceof Error ? e.message : String(e));
} finally {
  if (clientes.length) {
    await admin.from("movements").delete().in("client_id", clientes);
    await admin.from("clients").delete().in("id", clientes);
  }
  if (owner) await admin.auth.admin.deleteUser(owner);
  const { count } = clientes.length
    ? await admin.from("clients").select("id", { count: "exact", head: true }).in("id", clientes)
    : { count: 0 };
  check("2z. limpieza: no queda nada de la prueba en dev", (count ?? 0) === 0, String(count));
}

// ── 2-CO. THE SAME, FOR A COLOMBIAN BUSINESS: ONE LEDGER, `currency` NULL ──
// Added by the v0.16.0 checklist (2026-12-08): everything above runs on a Venezuelan owner,
// and the Colombian ledger is the one whose rows carry no currency at all. A range metric
// that keyed on 'USD'/'EUR' would read zero there and nothing would look wrong.
//   Luis: an 80.000 fiado 40 days ago (7-day term), a 30.000 fiado 3 days ago (15-day term),
//   and a 20.000 abono 2 days ago. He owes 90.000.
let ownerCo = null;
const clientesCo = [];
try {
  const correo = `zz-metricas-rango-co-${tag}@example.com`;
  const { data: u, error: eU } = await admin.auth.admin.createUser({
    email: correo, email_confirm: true,
    user_metadata: { business_name: "ZZ QA rango CO", first_name: "Luz", last_name: "QA", country: "CO", whatsapp: "573000000003" },
  });
  if (eU) throw new Error(`createUser: ${eU.message}`);
  ownerCo = u.user.id;
  await admin.from("owners").update({ country: "CO" }).eq("id", ownerCo);
  const { data: c, error: eC } = await admin.from("clients").insert({ owner_id: ownerCo, name: "ZZ Luis rango" }).select("id").single();
  if (eC) throw new Error(`clients: ${eC.message}`);
  const luis = c.id;
  clientesCo.push(luis);
  const movCo = async (type, amount, diasAtras, plazo = null) => {
    const { error } = await admin.from("movements").insert({
      client_id: luis, created_by: ownerCo, type, amount, currency: null, source: "manual",
      created_at: new Date(Date.now() - diasAtras * DIA).toISOString(), plazo_dias: plazo,
    });
    if (error) throw new Error(`movements: ${error.message}`);
  };
  await movCo("charge", 80000, 40, 7);
  await movCo("charge", 30000, 3, 15);
  await movCo("payment", 20000, 2);
  const { error: eR } = await admin.rpc("recalc_client_running_balance", { p_client_id: luis });
  if (eR) throw new Error(`recalc: ${eR.message}`);

  const { db: dueno } = await comoDueno(correo);
  const leer = (rango, estadoEnRango) =>
    cargarFacturacion({ supabase: dueno, ownerId: ownerCo, rango, dosLibros: false, effectiveRate: null, estadoEnRango });
  const fila = (f, clave) => f.clientesPorPlazo[clave].find((x) => x.clientId === luis);

  const sinFecha = await leer({ ...entre(45, 0), total: true }, false);
  check("2-CO a. SIN FECHA: Por cobrar 90.000 en pesos, y ningún libro de dólares ni euros",
    sinFecha.porCobrar.COP === 90000 && !sinFecha.porCobrar.USD && !sinFecha.porCobrar.EUR, JSON.stringify(sinFecha.porCobrar));
  check("2-CO b. SIN FECHA: Luis en «Plazo vencido» por 90.000", fila(sinFecha, "vencido")?.monto === 90000,
    JSON.stringify(sinFecha.plazos) + " " + JSON.stringify(fila(sinFecha, "vencido")));

  const viejo = await leer(entre(50, 20), true);
  check("2-CO c. DE HACE 50 A HACE 20 DÍAS: Por cobrar al final del rango = 80.000 (el abono y el fiado nuevo vinieron después)",
    viejo.porCobrar.COP === 80000 && !viejo.porCobrar.USD && !viejo.porCobrar.EUR, JSON.stringify(viejo.porCobrar));
  check("2-CO d. DE HACE 50 A HACE 20 DÍAS: Luis «Plazo vencido» por 60.000, lo que todavía debe de ese fiado",
    fila(viejo, "vencido")?.monto === 60000, JSON.stringify(viejo.plazos) + " " + JSON.stringify(fila(viejo, "vencido")));

  const diez = await leer(entre(10, 0), true);
  check("2-CO e. ÚLTIMOS 10 DÍAS: Luis «Por vencer» por 30.000; ya no «vencido»",
    fila(diez, "porVencer")?.monto === 30000 && diez.plazos.vencido === 0,
    JSON.stringify(diez.plazos) + " " + JSON.stringify(fila(diez, "porVencer")));
  check("2-CO f. ÚLTIMOS 10 DÍAS: Por cobrar termina hoy, así que es el saldo de hoy (90.000)",
    diez.porCobrar.COP === 90000, JSON.stringify(diez.porCobrar));

  const vacio = await leer(entre(20, 15), true);
  check("2-CO g. UN RANGO SIN FIADOS: ningún cliente en Plazos, y Por cobrar sigue siendo lo que se debía ese día (80.000)",
    Object.values(vacio.plazos).every((n) => n === 0) && vacio.porCobrar.COP === 80000,
    JSON.stringify(vacio.plazos) + " " + JSON.stringify(vacio.porCobrar));
} catch (e) {
  check("2-CO. la prueba colombiana corrió entera", false, e instanceof Error ? e.message : String(e));
} finally {
  if (clientesCo.length) {
    await admin.from("movements").delete().in("client_id", clientesCo);
    await admin.from("clients").delete().in("id", clientesCo);
  }
  if (ownerCo) await admin.auth.admin.deleteUser(ownerCo);
  const { count } = clientesCo.length
    ? await admin.from("clients").select("id", { count: "exact", head: true }).in("id", clientesCo)
    : { count: 0 };
  check("2-CO z. limpieza: no queda nada de la prueba colombiana en dev", (count ?? 0) === 0, String(count));
}

// ── 3. A WHOLE-HISTORY RANGE RANKS LIKE NO DATE, ON REAL DEV DATA ─────────
try {
  const email = env.QA_OWNER_EMAIL;
  if (!email) throw new Error("falta QA_OWNER_EMAIL en .env.local");
  const { db: dueno, id } = await comoDueno(email);
  const { data: o } = await admin.from("owners").select("id, country").eq("id", id).single();
  const dosLibros = o.country !== "CO";
  const largo = { desde: new Date("2000-01-01T00:00:00Z"), hasta: new Date(Date.now() + 60_000) };
  const [a, b] = await Promise.all([
    cargarFacturacion({ supabase: dueno, ownerId: o.id, rango: { ...largo, total: true }, dosLibros, estadoEnRango: false }),
    cargarFacturacion({ supabase: dueno, ownerId: o.id, rango: largo, dosLibros, estadoEnRango: true }),
  ]);
  const ids = (f, k) => f.clientesPorPlazo[k].map((x) => x.clientId).sort().join(",");
  for (const k of ["porVencer", "vencido", "criticos", "sinPlazo"]) {
    check(`3. «${k}»: un rango de toda la historia lista los mismos clientes que sin fecha`,
      ids(a, k) === ids(b, k), `${a.clientesPorPlazo[k].length} vs ${b.clientesPorPlazo[k].length}`);
  }
  check("3. Por cobrar: igual con un rango que termina hoy", JSON.stringify(a.porCobrar) === JSON.stringify(b.porCobrar),
    `${JSON.stringify(a.porCobrar)} vs ${JSON.stringify(b.porCobrar)}`);
  check("3. Pedidos: igual con un rango de toda la historia", a.pedidosPorAtender === b.pedidosPorAtender, `${a.pedidosPorAtender} vs ${b.pedidosPorAtender}`);
} catch (e) {
  check("3. la comparación con datos reales corrió", false, e instanceof Error ? e.message : String(e));
}

const fallos = filas.filter((x) => !x).length;
console.log(`\n${fallos} FALLO(S) de ${filas.length}`);
process.exit(fallos ? 1 : 0);
