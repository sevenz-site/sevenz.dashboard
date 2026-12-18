// THE CLOSES OF A WEEK, OF ANY MONTH AND OF ANY PAST DAY (v0.16.0, owner's request of
// 2026-12-07; frames in section 2510:1206).
//
// DEV ONLY (vzqppwrwnmlbrxizskdh).
//
// Part 1 is pure: the spans and their words. Weeks run Monday to Sunday, CLIPPED to the month
// inside a month («Recortada al mes»), and nothing after today is listed; the business's own
// midnight (Caracas, Bogotá) decides the day, not the server's.
//
// Part 2 builds a throw-away business in dev with sales, a return and an abono in last month,
// and reads it AS THE OWNER (CLAUDE.md: a suite over tables the owner reads reads as him once):
// the weeks of the month add up to the month card, a day of abonos only is not «Sin
// movimientos», an empty day is, and another business's id returns nothing. Removed at the end.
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

const C = await import("../lib/reports/cierre-del-mes.ts");
const T = await import("../lib/reports/cierres-por-tramo.ts");

// ── 1. PURE ───────────────────────────────────────────────────────────────
// Monday 7 December 2026, 3 p.m. in Caracas.
const lunes7 = new Date("2026-12-07T19:00:00Z");
const dic = T.semanasDelMes(2026, 12, lunes7, "VE");
check("1a. diciembre al lunes 7: dos semanas, la primera recortada al mes (martes 1 a domingo 6)",
  dic.length === 2 && dic[0].desde === "2026-12-01" && dic[0].hasta === "2026-12-06" && dic[0].subtitulo === "Del martes 1 al domingo 6 dic.",
  dic.map((s) => `${s.titulo}: ${s.subtitulo}`).join(" | "));
check("1b. la segunda llega solo hasta hoy y lo dice (frame 3)",
  dic[1].desde === "2026-12-07" && dic[1].hasta === "2026-12-07" && dic[1].subtitulo === "Lunes 7 dic. · hasta ahora" && dic[1].enCurso,
  dic[1].subtitulo);
const nov = T.semanasDelMes(2026, 11, lunes7, "VE");
check("1c. noviembre (empieza en domingo, termina en lunes): seis semanas, la primera de un día y la última de otro",
  nov.length === 6 && nov[0].desde === "2026-11-01" && nov[0].hasta === "2026-11-01" && nov[5].desde === "2026-11-30" && nov[5].hasta === "2026-11-30" && !nov.some((s) => s.enCurso),
  nov.map((s) => `${s.desde}..${s.hasta}`).join(" "));
check("1d. un mes cerrado no dice «hasta ahora»", !nov.some((s) => s.subtitulo.includes("hasta ahora")));
const semana = T.semanaEnCurso(lunes7, "VE");
check("1e. la tarjeta de la semana: lunes a hoy, y su subtítulo nombra la semana entera (frame 1)",
  semana.desde === "2026-12-07" && semana.hasta === "2026-12-07" && semana.subtitulo === "Del lunes 7 al domingo 13 dic. · hasta ahora",
  semana.subtitulo);
const miercoles2 = T.semanaEnCurso(new Date("2026-12-02T15:00:00Z"), "VE");
check("1f. una semana que cruza dos meses en su tarjeta no se recorta: «Del lunes 30 nov. al domingo 6 dic.»",
  miercoles2.desde === "2026-11-30" && miercoles2.hasta === "2026-12-02" && miercoles2.subtitulo === "Del lunes 30 nov. al domingo 6 dic. · hasta ahora",
  miercoles2.subtitulo);
// 10:30 p.m. of Sunday the 13th in Caracas is already Monday the 14th in UTC.
const domingoNoche = new Date("2026-12-14T02:30:00Z");
check("1g. el domingo a las 10:30 p. m. en Caracas sigue siendo domingo: la semana no salta",
  T.semanaEnCurso(domingoNoche, "VE").desde === "2026-12-07" && T.semanaEnCurso(domingoNoche, "VE").hasta === "2026-12-13");
check("1h. y en Bogotá también (9:30 p. m.)", T.semanaEnCurso(domingoNoche, "CO").hasta === "2026-12-13");
check("1i. la medianoche es la del negocio: Caracas 04:00Z, Bogotá 05:00Z",
  semana.desdeUtc === "2026-12-07T04:00:00.000Z" && T.semanaEnCurso(lunes7, "CO").desdeUtc === "2026-12-07T05:00:00.000Z",
  `${semana.desdeUtc} · ${T.semanaEnCurso(lunes7, "CO").desdeUtc}`);
check("1j. textos del mes: en curso «Del 1 al 7 dic. · hasta ahora», cerrado «El mes completo», el día 1 «1 dic.»",
  T.textoDelMes(2026, 12, lunes7, "VE") === "Del 1 al 7 dic. · hasta ahora"
    && T.textoDelMes(2026, 11, lunes7, "VE") === "El mes completo"
    && T.textoDelMes(2026, 12, new Date("2026-12-01T15:00:00Z"), "VE") === "1 dic. · hasta ahora",
  T.textoDelMes(2026, 12, lunes7, "VE"));
const diasDeLaSemana = T.diasDelTramo(T.diaDeIso("2026-12-07"), T.diaDeIso("2026-12-13"), lunes7, "VE");
check("1k. los días que todavía no llegan no salen (frame 6): de la semana entera, solo el lunes 7, «Hoy, hasta ahora»",
  diasDeLaSemana.length === 1 && diasDeLaSemana[0].titulo === "Lunes 7 dic." && diasDeLaSemana[0].subtitulo === "Hoy, hasta ahora",
  diasDeLaSemana.map((d) => d.titulo).join(", "));
const pasados = T.diasDelTramo(T.diaDeIso("2026-12-01"), T.diaDeIso("2026-12-06"), lunes7, "VE");
check("1l. una semana pasada: seis días, de martes 1 a domingo 6, «El día completo»",
  pasados.length === 6 && pasados[0].titulo === "Martes 1 dic." && pasados[5].titulo === "Domingo 6 dic." && pasados.every((d) => d.subtitulo === "El día completo"),
  pasados.map((d) => d.titulo).join(", "));
const meses = T.mesesDelSelector("2026-09-15T12:00:00Z", lunes7, "VE");
check("1m. el selector (frame 2): de diciembre hacia atrás hasta septiembre, solo diciembre «en curso»",
  meses.map((m) => m.etiqueta).join(",") === "Diciembre 2026,Noviembre 2026,Octubre 2026,Septiembre 2026"
    && meses[0].enCurso && !meses.slice(1).some((m) => m.enCurso) && meses[1].texto === "El mes completo",
  meses.map((m) => m.etiqueta).join(", "));
check("1n. sin ningún movimiento, solo el mes en curso", T.mesesDelSelector(null, lunes7, "VE").length === 1);
check("1o. cruza el año: de enero 2027 vuelve a diciembre 2026",
  T.mesesDelSelector("2026-12-20T12:00:00Z", new Date("2027-01-10T15:00:00Z"), "VE").map((m) => m.etiqueta).join(",") === "Enero 2027,Diciembre 2026");
check("1p. una fecha que llega del navegador y no es una fecha se rechaza",
  T.diaDeIso("2026-02-30") === null && T.diaDeIso("x") === null && T.diaDeIso(20261207) === null && T.diaDeIso("2026-12-07") !== null);
check("1q. el día del negocio con su nombre: «Lunes 7 dic.»", C.hoyDelNegocio(lunes7, "VE").nombre === "Lunes 7 dic.", C.hoyDelNegocio(lunes7, "VE").nombre);

// ── 2. AGAINST THE DATABASE, AS THE OWNER ─────────────────────────────────
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const tag = Math.random().toString(36).slice(2, 8);
let owner = null;
let client = null;
const ventas = [];
const devoluciones = [];
const movimientos = [];

async function comoDueno(ownerId) {
  const { data: u, error: eU } = await admin.auth.admin.getUserById(ownerId);
  if (eU) throw new Error(`getUserById: ${eU.message}`);
  const { data: link, error: eL } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const { data: s, error: eV } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}
async function venta(createdAt, lineas) {
  const { data: s, error } = await admin.from("sales").insert({ owner_id: owner, client_id: client, created_at: createdAt }).select("id").single();
  if (error) throw new Error(`sales: ${error.message}`);
  ventas.push(s.id);
  const ids = [];
  for (const [q, p, c, cost] of lineas) {
    const { data: l, error: e } = await admin.from("sale_lines")
      .insert({ sale_id: s.id, name: "ZZ QA tramo", quantity: q, unit_price: p, currency: c, unit_cost: cost }).select("id").single();
    if (e) throw new Error(`sale_lines: ${e.message}`);
    ids.push(l.id);
  }
  return { saleId: s.id, lineIds: ids };
}

try {
  const { data: u, error: eU } = await admin.auth.admin.createUser({
    email: `zz-cierres-tramo-${tag}@example.com`, email_confirm: true,
    user_metadata: { business_name: "ZZ QA tramo", first_name: "Rosa", last_name: "QA", country: "VE", whatsapp: "584140000002" },
  });
  if (eU) throw new Error(`createUser: ${eU.message}`);
  owner = u.user.id;
  await admin.from("owners").update({ country: "VE" }).eq("id", owner);
  const { data: c, error: eC } = await admin.from("clients").insert({ owner_id: owner, name: "ZZ QA tramo cliente" }).select("id").single();
  if (eC) throw new Error(`clients: ${eC.message}`);
  client = c.id;

  // Last month, whatever today is: its days are all in the past.
  const ahora = new Date();
  const mes = C.ultimoMesCerrado(ahora, "VE");
  const alas = (dia, hora) => new Date(Date.UTC(mes.year, mes.month - 1, dia, hora + 4)).toISOString(); // VE is UTC-4
  const a = await venta(alas(2, 10), [[2, 10, "USD", 6]]);
  await venta(alas(3, 11), [[1, 7, "EUR", 3]]);
  await venta(alas(3, 23), [[1, 5, "USD", null]]); // 11 p.m. in Caracas: still the 3rd
  await venta(alas(20, 9), [[4, 2, "USD", 1]]);
  const { data: dv, error: eD } = await admin.from("sale_returns").insert({
    owner_id: owner, client_id: client, sale_id: a.saleId, sale_line_id: a.lineIds[0], product_name: "ZZ QA tramo",
    quantity: 1, unit_price: 10, amount: 10, currency: "USD", to_cash: 10, created_at: alas(3, 12),
  }).select("id").single();
  if (eD) throw new Error(`sale_returns: ${eD.message}`);
  devoluciones.push(dv.id);
  // The 5th: a fiado written by hand and its abono, no sale. A day with movements, not «Sin movimientos».
  for (const [type, amount] of [["charge", 20], ["payment", 5]]) {
    const { data: m, error: eM } = await admin.from("movements").insert({
      client_id: client, created_by: owner, type, amount, currency: "USD", source: "manual", created_at: alas(5, type === "charge" ? 9 : 10),
    }).select("id").single();
    if (eM) throw new Error(`movements: ${eM.message}`);
    movimientos.push(m.id);
  }

  const dueno = await comoDueno(owner);
  const tarjeta = await C.cargarCierreDelMes(dueno, owner, "VE", mes, 3);
  const filasDelMes = await T.leerTramo(dueno, owner, mes.desdeUtc, mes.hastaExclusivoUtc);
  const semanas = T.filasDeTramos(filasDelMes, T.semanasDelMes(mes.year, mes.month, ahora, "VE"), "VE", 3);
  const suma = (l) => Math.round(semanas.reduce((s, f) => s + (f.libros.find((x) => x.libro === l)?.vendido ?? 0), 0) * 100) / 100;
  check("2a. COMO EL DUEÑO: la tarjeta del mes cuenta 3 ventas en $ y 1 en €; $ vendido 20 + 5 + 8 − 10 = 23",
    tarjeta.libros.USD?.ventas === 3 && tarjeta.libros.EUR?.ventas === 1 && tarjeta.libros.USD?.vendido === 23,
    JSON.stringify(tarjeta.libros));
  // A week's «$» is what was sold in it; the return of the 3rd sits in the week of the 2nd and 3rd.
  check("2b. las semanas del mes suman lo que dice la tarjeta del mes, libro por libro",
    suma("USD") === tarjeta.libros.USD?.vendido && suma("EUR") === tarjeta.libros.EUR?.vendido,
    `$ ${suma("USD")} vs ${tarjeta.libros.USD?.vendido} · € ${suma("EUR")} vs ${tarjeta.libros.EUR?.vendido}`);
  const semanaDel = (d) => semanas.find((f) => f.tramo.desde <= d && f.tramo.hasta >= d);
  const iso = (d) => `${mes.year}-${String(mes.month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const sDel3 = semanaDel(iso(3));
  const dias = T.filasDeTramos(
    await T.leerTramo(dueno, owner, sDel3.tramo.desdeUtc, sDel3.tramo.hastaExclusivoUtc),
    T.diasDelTramo(T.diaDeIso(sDel3.tramo.desde), T.diaDeIso(sDel3.tramo.hasta), ahora, "VE"),
    "VE", 3,
  );
  const delDia = (d) => dias.find((f) => f.tramo.desde === iso(d));
  check("2c. el día 3 cuenta la venta de las 11 p. m. (sigue siendo el 3 en Caracas): 1 en $ y 1 en €",
    delDia(3)?.libros.find((l) => l.libro === "USD")?.ventas === 1 && delDia(3)?.libros.find((l) => l.libro === "EUR")?.ventas === 1,
    JSON.stringify(delDia(3)?.libros));
  if (delDia(5)) {
    check("2d. el día 5, solo un fiado a mano y su abono: tiene movimientos y ninguna venta («Sin ventas», se abre)",
      delDia(5).actividad && delDia(5).libros.length === 0, JSON.stringify(delDia(5)));
  } else {
    const sDel5 = semanaDel(iso(5));
    const dias5 = T.filasDeTramos(
      await T.leerTramo(dueno, owner, sDel5.tramo.desdeUtc, sDel5.tramo.hastaExclusivoUtc),
      T.diasDelTramo(T.diaDeIso(sDel5.tramo.desde), T.diaDeIso(sDel5.tramo.hasta), ahora, "VE"),
      "VE", 3,
    );
    const d5 = dias5.find((f) => f.tramo.desde === iso(5));
    check("2d. el día 5, solo un fiado a mano y su abono: tiene movimientos y ninguna venta («Sin ventas», se abre)",
      d5?.actividad && d5.libros.length === 0, JSON.stringify(d5));
  }
  const vacio = T.filasDeTramos(filasDelMes, T.diasDelTramo(T.diaDeIso(iso(12)), T.diaDeIso(iso(12)), ahora, "VE"), "VE", 3)[0];
  check("2e. el día 12, sin nada: «Sin movimientos»", vacio && !vacio.actividad && vacio.libros.length === 0, JSON.stringify(vacio));
  const transacciones = await C.cargarVentasDelDia(dueno, owner, "VE", C.diaDelNegocio(mes.year, mes.month, 3, "VE"), 3);
  check("2f. las transacciones del día 3: dos ventas y la devolución, como «Ver todo» las lista hoy",
    transacciones.length === 3 && transacciones.filter((t) => t.tipo === "Devolución").length === 1,
    transacciones.map((t) => `${t.tipo} ${t.total}`).join(", "));
  const primero = await T.primerInstanteConMovimientos(dueno, owner);
  check("2g. el selector empieza en el mes de la primera venta", primero === alas(2, 10) || (primero && Date.parse(primero) === Date.parse(alas(2, 10))), primero ?? "null");
  const ajeno = await T.leerTramo(dueno, "00000000-0000-0000-0000-000000000000", mes.desdeUtc, mes.hastaExclusivoUtc);
  check("2h. y el negocio de otro no le devuelve nada", ajeno.lineas.length === 0 && ajeno.devoluciones.length === 0 && ajeno.movimientos.length === 0);
} catch (e) {
  check("la prueba corrió entera", false, e instanceof Error ? e.message : String(e));
} finally {
  if (movimientos.length) await admin.from("movements").delete().in("id", movimientos);
  if (devoluciones.length) await admin.from("sale_returns").delete().in("id", devoluciones);
  if (ventas.length) {
    await admin.from("sale_lines").delete().in("sale_id", ventas);
    await admin.from("sales").delete().in("id", ventas);
  }
  if (client) {
    await admin.from("movements").delete().eq("client_id", client);
    await admin.from("clients").delete().eq("id", client);
  }
  if (owner) await admin.auth.admin.deleteUser(owner);
  const { count } = owner ? await admin.from("sales").select("id", { count: "exact", head: true }).eq("owner_id", owner) : { count: 0 };
  check("3. limpieza: no queda nada de la prueba en dev", (count ?? 0) === 0, String(count));
}

const fallos = filas.filter((x) => !x).length;
console.log(`\n${fallos} FALLO(S) de ${filas.length}`);
process.exit(fallos ? 1 : 0);
