// THE APP USES THE LATEST RATE THE BCV HAS PUBLISHED, and the rule is written twice.
//
// Owner's decision of 2026-12-11 (the «Aplicar tasa BCV prevista» checkbox is gone; the next
// rate applies by itself). The rule lives in `lib/exchange-rate/latest-published.ts` and in
// `public.latest_published_rate` (migration 256), which `get_current_bcv_rate()` calls. Two
// copies of a money rule drift apart in silence (CT-124), so this suite gives both the same
// invented cases and compares the answers, and then reads the REAL current row.
//
// DEV only. Read-only: it writes nothing, and the cases never touch the table of rates.
// If migration 256 has not run in dev, the database half FAILS and says so: a release that
// ships the code without the migration leaves the client's link on the old rate.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { latestPublishedRate } from "../lib/exchange-rate/latest-published.ts";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const filas = [];
function check(nombre, pasa, detalle = "") {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

// [name, in force, next, expected]
const HOY = { usd: 938.4037, eur: 1021.4524, rateDate: "2026-12-10" };
const CASES = [
  ["1. sin tasa siguiente: la vigente", HOY, null, { usd: 938.4037, eur: 1021.4524, rateDate: "2026-12-10", fromNext: false }],
  ["2. el caso del dueño: jueves, ya está la del viernes → la del viernes", HOY, { fecha: "2026-12-11", usd: 943.1, eur: 1026.3 }, { usd: 943.1, eur: 1026.3, rateDate: "2026-12-11", fromNext: true }],
  ["3. viernes con la del lunes → la del lunes", { ...HOY, rateDate: "2026-12-11" }, { fecha: "2026-12-14", usd: 945, eur: 1030 }, { usd: 945, eur: 1030, rateDate: "2026-12-14", fromNext: true }],
  ["4. la siguiente con la misma fecha que la vigente: no es más nueva", HOY, { fecha: "2026-12-10", usd: 943.1, eur: 1026.3 }, { ...HOY, fromNext: false }],
  ["5. la siguiente con fecha anterior: se ignora", HOY, { fecha: "2026-12-09", usd: 930, eur: 1010 }, { ...HOY, fromNext: false }],
  ["6. la siguiente BAJA: también se aplica (es la última publicada)", HOY, { fecha: "2026-12-11", usd: 936, eur: 1019 }, { usd: 936, eur: 1019, rateDate: "2026-12-11", fromNext: true }],
  ["7. lectura rota (euro 1,006 por 1.006): se queda la vigente", HOY, { fecha: "2026-12-11", usd: 943.1, eur: 1.006 }, { ...HOY, fromNext: false }],
  // NO CAP since the owner's decision of 2026-12-12 («sin tope»): cases 8 and 9c used to hold
  // the rate in force; they now apply the next one. A broken reading is still refused (7, 7b, 7c).
  ["7b. dólar roto (1,002 por 1.002, el punto leído como decimal): se queda la vigente", HOY, { fecha: "2026-12-11", usd: 1.002, eur: 1.12 }, { ...HOY, fromNext: false }],
  ["7c. euro que no cuadra con el dólar (2,5 dólares por euro): se queda la vigente", HOY, { fecha: "2026-12-11", usd: 943.1, eur: 2400 }, { ...HOY, fromNext: false }],
  ["8. dólar a 5,5 % de la vigente: SE APLICA, sin tope", HOY, { fecha: "2026-12-11", usd: 990, eur: 1026.3 }, { usd: 990, eur: 1026.3, rateDate: "2026-12-11", fromNext: true }],
  ["8b. devaluación del 20 % de un día a otro: se aplica", HOY, { fecha: "2026-12-11", usd: 1126.08, eur: 1225.74 }, { usd: 1126.08, eur: 1225.74, rateDate: "2026-12-11", fromNext: true }],
  ["9. justo dentro del 5 %: se aplica", { usd: 1000, eur: 1100, rateDate: "2026-12-10" }, { fecha: "2026-12-11", usd: 1049, eur: 1154 }, { usd: 1049, eur: 1154, rateDate: "2026-12-11", fromNext: true }],
  ["9b. EXACTAMENTE 5 %: se aplica, y la base tiene que decir lo mismo", { usd: 100, eur: 100, rateDate: "2026-12-10" }, { fecha: "2026-12-11", usd: 105, eur: 95 }, { usd: 105, eur: 95, rateDate: "2026-12-11", fromNext: true }],
  ["9c. 5,1 %: se aplica, sin tope", { usd: 100, eur: 100, rateDate: "2026-12-10" }, { fecha: "2026-12-11", usd: 105.1, eur: 100 }, { usd: 105.1, eur: 100, rateDate: "2026-12-11", fromNext: true }],
  ["10. siguiente en cero: se queda la vigente", HOY, { fecha: "2026-12-11", usd: 0, eur: 1026.3 }, { ...HOY, fromNext: false }],
  ["11. vigente sin fecha (proveedor de respaldo): la siguiente fechada es más nueva", { usd: 938.4037, eur: 1021.4524, rateDate: null }, { fecha: "2026-12-11", usd: 943.1, eur: 1026.3 }, { usd: 943.1, eur: 1026.3, rateDate: "2026-12-11", fromNext: true }],
  ["12. la siguiente ya entró en vigor y la fila no se ha refrescado: sigue siendo la siguiente", { ...HOY, rateDate: "2026-12-04" }, { fecha: "2026-12-07", usd: 940, eur: 1023 }, { usd: 940, eur: 1023, rateDate: "2026-12-07", fromNext: true }],
];
const same = (a, b) =>
  Math.abs(Number(a.usd) - Number(b.usd)) < 1e-9 && Math.abs(Number(a.eur) - Number(b.eur)) < 1e-9
  && (a.rateDate ?? null) === (b.rateDate ?? null) && a.fromNext === b.fromNext;

console.log("── La regla en el servidor (TypeScript)");
for (const [nombre, inForce, next, esperado] of CASES) {
  const r = latestPublishedRate(inForce, next);
  check(nombre, same(r, esperado), JSON.stringify(r));
}

console.log("\n── La misma regla en la base (migración 256), con los mismos casos");
let enLaBase = true;
for (const [nombre, inForce, next] of CASES) {
  const { data, error } = await db.rpc("latest_published_rate", {
    p_usd: inForce.usd, p_eur: inForce.eur, p_rate_date: inForce.rateDate,
    p_next_usd: next?.usd ?? null, p_next_eur: next?.eur ?? null, p_next_date: next?.fecha ?? null,
  }).maybeSingle();
  if (error) {
    enLaBase = false;
    check(`${nombre} (base)`, false, /Could not find|PGRST202|does not exist/.test(error.message)
      ? "FALTA CORRER la migración 256 en DEV (vzqppwrwnmlbrxizskdh)" : error.message);
    if (/Could not find|PGRST202|does not exist/.test(error.message)) break;
    continue;
  }
  const sql = { usd: Number(data.usd), eur: Number(data.eur), rateDate: data.rate_date ?? null, fromNext: data.from_next === true };
  check(`${nombre} (base)`, same(sql, latestPublishedRate(inForce, next)), JSON.stringify(sql));
}

console.log("\n── La fila real de dev, leída sin escribir");
const { data: raw, error: rawError } = await db
  .from("bcv_exchange_rate_fetches")
  .select("usd, eur, rate_date, prevista_usd, prevista_eur, prevista_date, fetched_at")
  .eq("needs_review", false).order("fetched_at", { ascending: false }).limit(1).maybeSingle();
check("14. hay una tasa guardada en dev", !rawError && raw != null, rawError?.message ?? `vigente ${raw?.usd} del ${raw?.rate_date}; siguiente ${raw?.prevista_usd ?? "—"} del ${raw?.prevista_date ?? "—"}`);
if (raw) {
  const esperado = latestPublishedRate(
    { usd: Number(raw.usd), eur: Number(raw.eur), rateDate: raw.rate_date },
    raw.prevista_date && raw.prevista_usd != null && raw.prevista_eur != null
      ? { fecha: raw.prevista_date, usd: Number(raw.prevista_usd), eur: Number(raw.prevista_eur) } : null,
  );
  console.log(`   la app usa: $1 = Bs. ${esperado.usd} · €1 = Bs. ${esperado.eur} · del ${esperado.rateDate}${esperado.fromNext ? " (la siguiente publicada)" : " (la vigente)"}`);
  const { data: fn, error: fnError } = await db.rpc("get_current_bcv_rate").maybeSingle();
  // A fetch can land between the two reads; then the rows differ and the check says so.
  const mismaFila = fn && new Date(fn.fetched_at).getTime() === new Date(raw.fetched_at).getTime();
  check("15. get_current_bcv_rate() entrega esa misma tasa (lo que leen el enlace del cliente y el catálogo)",
    !fnError && mismaFila && same({ usd: Number(fn.usd), eur: Number(fn.eur), rateDate: fn.rate_date ?? null, fromNext: esperado.fromNext }, esperado),
    fnError?.message ?? (mismaFila ? `base: ${fn.usd} / ${fn.eur} del ${fn.rate_date}` : "entró una tasa nueva entre las dos lecturas: vuelve a correrla"));
  if (enLaBase && esperado.fromNext) {
    check("16. con la siguiente ya entregada, no queda nada que ofrecer (prevista_* en null)", fn?.prevista_date == null && fn?.prevista_usd == null);
  }
}

// ── WHAT A TRANSACTION IS SEALED WITH ──
//
// `getOwnerRateContext` and `resolveMovementRateSnapshot` are the door every sale, fiado, abono
// and layaway payment goes through. They take the database client as an argument, so here they
// get one that answers with invented rows: the rule is exercised end to end without writing a
// rate in dev, which every other session would then be priced with.
console.log("\n── Lo que se sella en una transacción (con filas inventadas, sin tocar la base)");
{
  const { getOwnerRateContext } = await import("../lib/exchange-rate/owner-rate.ts");
  const { resolveMovementRateSnapshot } = await import("../lib/exchange-rate/resolve-movement-rate.ts");
  const { todayInCaracas } = await import("../lib/exchange-rate/rate-status.ts");
  const today = todayInCaracas();
  const shift = (ymd, days) => {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  // `fetched_at` is now, so nothing is refreshed and no provider is asked.
  const fake = (row, country = "VE") => {
    const answer = (data) => {
      const q = { select: () => q, eq: () => q, single: async () => ({ data, error: null }), maybeSingle: async () => ({ data, error: null }) };
      return q;
    };
    return {
      from: (table) => answer(table === "owners" ? { id: "qa", country, first_name: "QA", business_name: "QA" } : null),
      rpc: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
    };
  };
  const base = { usd: 938.4037, eur: 1021.4524, source: "bcv", fetched_at: new Date().toISOString() };

  // Thursday evening: tomorrow's rate is already stored.
  const evening = { ...base, rate_date: today, prevista_usd: 943.1, prevista_eur: 1026.3, prevista_date: shift(today, 1) };
  const c1 = await getOwnerRateContext(fake(evening), "qa-1");
  check("17. con la tasa de mañana ya publicada, la tasa del dueño ES la de mañana",
    c1?.effectiveRate.usd === 943.1 && c1?.effectiveRate.eur === 1026.3 && c1?.officialRate.usd === 943.1 && c1?.rateDate === shift(today, 1),
    JSON.stringify({ rate: c1?.effectiveRate, rateDate: c1?.rateDate }));
  check("18. y no queda casilla que ofrecer: `prevista` va vacía y la tasa se marca como adelantada",
    c1?.prevista === null && c1?.rateIsForecast === true && c1?.rateStatus === "current");
  const s1 = await resolveMovementRateSnapshot(fake(evening), "qa-1", "USD");
  check("19. un fiado en dólares se sella a 943,10, sin pedirlo, y el respaldo dice BCV_PREVISTA",
    s1.ok && s1.snapshot.exchangeRateUsed === 943.1 && s1.snapshot.officialBcvRateAtTime === 943.1 && s1.snapshot.rateModeUsed === "BCV_PREVISTA" && s1.snapshot.rateUsdAtTime === 943.1,
    s1.ok ? `${s1.snapshot.exchangeRateUsed} · ${s1.snapshot.rateModeUsed}` : s1.error);
  const s1e = await resolveMovementRateSnapshot(fake(evening), "qa-1", "EUR", true);
  check("20. en euros igual, y pedir «usar prevista» a mano no cambia nada",
    s1e.ok && s1e.snapshot.exchangeRateUsed === 1026.3 && s1e.snapshot.rateModeUsed === "BCV_PREVISTA");

  // A normal morning: nothing published for tomorrow yet.
  const morning = { ...base, rate_date: today, prevista_usd: null, prevista_eur: null, prevista_date: null };
  const s2 = await resolveMovementRateSnapshot(fake(morning), "qa-2", "USD", true);
  check("21. sin tasa siguiente se sella la de hoy como BCV_AUTO, aunque la petición pida «prevista»",
    s2.ok && s2.snapshot.exchangeRateUsed === 938.4037 && s2.snapshot.rateModeUsed === "BCV_AUTO",
    s2.ok ? `${s2.snapshot.exchangeRateUsed} · ${s2.snapshot.rateModeUsed}` : s2.error);

  // Monday morning, the row is Friday's: its next rate came into force today.
  const monday = { ...base, rate_date: shift(today, -3), prevista_usd: 945, prevista_eur: 1030, prevista_date: today };
  const c3 = await getOwnerRateContext(fake(monday), "qa-3");
  const s3 = await resolveMovementRateSnapshot(fake(monday), "qa-3", "USD");
  check("22. la tasa siguiente que ya entró en vigor se usa y ya NO es adelantada (BCV_AUTO)",
    c3?.effectiveRate.usd === 945 && c3?.rateIsForecast === false && s3.ok && s3.snapshot.exchangeRateUsed === 945 && s3.snapshot.rateModeUsed === "BCV_AUTO",
    s3.ok ? `${s3.snapshot.exchangeRateUsed} · ${s3.snapshot.rateModeUsed}` : s3.error);

  // A broken next rate never reaches a transaction.
  const broken = { ...base, rate_date: today, prevista_usd: 943.1, prevista_eur: 1.006, prevista_date: shift(today, 1) };
  const s4 = await resolveMovementRateSnapshot(fake(broken), "qa-4", "EUR");
  check("23. una tasa siguiente rota (euro 1,006) no se sella: queda la de hoy",
    s4.ok && s4.snapshot.exchangeRateUsed === 1021.4524 && s4.snapshot.rateModeUsed === "BCV_AUTO",
    s4.ok ? `${s4.snapshot.exchangeRateUsed} · ${s4.snapshot.rateModeUsed}` : s4.error);

  // What the database hands out once 256 has run: the next rate already applied, nothing to offer.
  const migrated = { ...base, usd: 943.1, eur: 1026.3, rate_date: shift(today, 1), prevista_usd: null, prevista_eur: null, prevista_date: null };
  const s5 = await resolveMovementRateSnapshot(fake(migrated), "qa-5", "USD");
  check("24. con la 256 ya corrida (la base entrega la siguiente) el resultado es el mismo",
    s5.ok && s5.snapshot.exchangeRateUsed === 943.1 && s5.snapshot.rateModeUsed === "BCV_PREVISTA");

  const co = await resolveMovementRateSnapshot(fake(evening, "CO"), "qa-6", null);
  check("25. un negocio colombiano sigue sin tasa ni moneda", co.ok && co.snapshot.currency === null && co.snapshot.exchangeRateUsed === null);
}

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
process.exit(fallos === 0 ? 0 : 1);
