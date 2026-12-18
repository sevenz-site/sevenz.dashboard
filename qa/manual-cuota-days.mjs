// No database, no server. The dates of a fiado's cuotas when the shopkeeper sets them by hand
// (migration 257, `movements.cuota_days`), as the TypeScript side computes them.
//
// The owner's request: «se debe poder editar de manera manual las fechas de la cuotas
// autogeneradas, también restablecer por defecto una vez editadas manualmente». And, for a
// date typed after the term, on 2026-12-11: «sí, y el plazo pasa a ser el día 40».
//
// WHAT IT GUARDS
//   A. With no manual days NOTHING changes. `calcularCuotas` is compared against the old
//      formula written out here, for the cases the other suites already lean on.
//   B. With manual days only the DATES move: the amounts stay the equal split.
//   C. `areValidCuotaDays` answers like the CHECK of the migration, border by border. The same
//      list of cases is run against the database by `qa:cuotas-manuales`, so the two copies of
//      the rule are held to the same answers.
//   D. The state of a fiado (`estadosDelFiado`, `estadoDelFiado`, `vencimientoEfectivo`,
//      `estadoPorLibro`) is judged on the manual day, before and after each one, and half a
//      cuota does not refresh the deadline.
//   E. The WhatsApp notice planner counts from the manual day.
import { areValidCuotaDays, calcularCuotas, cuotaDueDays } from "../lib/cuotas.ts";
import { estadoDelFiado, estadoPorLibro, estadosDelFiado, vencimientoEfectivo } from "../lib/estado-del-plazo.ts";
import { CUOTA_DAYS_CASES } from "./manual-cuota-days-cases.mjs";

const { planInstallmentNotices } = await import("../lib/whatsapp/installment-notices.ts");

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

const DAY = 86_400_000;
const T0 = "2026-12-01T16:00:00.000Z"; // noon in Caracas
const at = (days) => new Date(Date.parse(T0) + days * DAY);
const iso = (d) => d.toISOString();

// ── A. NO MANUAL DAYS: BYTE FOR BYTE THE OLD ANSWER ────────────────────────
{
  // The function as it was before migration 257, copied here so the comparison does not depend
  // on the code under test.
  const before = ({ createdAt, plazoDias, cuotas, amount }) => {
    const inicio = new Date(createdAt).getTime();
    const base = Math.round((amount / cuotas) * 100) / 100;
    return Array.from({ length: cuotas }, (_, i) => {
      const numero = i + 1;
      const dias = (plazoDias * numero) / cuotas;
      return {
        numero,
        fecha: new Date(inicio + dias * 86_400_000),
        monto: numero === cuotas ? Math.round((amount - base * (cuotas - 1)) * 100) / 100 : base,
      };
    });
  };
  const casos = [
    { createdAt: T0, plazoDias: 30, cuotas: 3, amount: 90 },
    { createdAt: T0, plazoDias: 30, cuotas: 4, amount: 100 },
    { createdAt: T0, plazoDias: 7, cuotas: 2, amount: 100 },
    { createdAt: T0, plazoDias: 40, cuotas: 3, amount: 100 },
    { createdAt: T0, plazoDias: 365, cuotas: 36, amount: 1234.56 },
    { createdAt: T0, plazoDias: 15, cuotas: 1, amount: 50 },
  ];
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check("A1. sin fechas a mano, calcularCuotas da lo mismo que antes (6 casos)",
    casos.every((c) => igual(calcularCuotas(c), before(c))));
  check("A2. con cuotaDays null o undefined, también lo mismo",
    casos.every((c) => igual(calcularCuotas({ ...c, cuotaDays: null }), before(c)) &&
      igual(calcularCuotas({ ...c, cuotaDays: undefined }), before(c))));
  check("A3. 7 días en 2 cuotas sigue siendo 3,5 días: sin redondear",
    cuotaDueDays({ plazoDias: 7, k: 1, n: 2 }) === 3.5, String(cuotaDueDays({ plazoDias: 7, k: 1, n: 2 })));
  check("A4. 30 días en 3 cuotas: 10, 20 y 30",
    [1, 2, 3].map((k) => cuotaDueDays({ cuotaDays: null, plazoDias: 30, k, n: 3 })).join() === "10,20,30");
}

// ── B. MANUAL DAYS: ONLY THE DATES MOVE ────────────────────────────────────
const MANUAL = [10, 25, 40];
{
  const c = calcularCuotas({ createdAt: T0, plazoDias: 40, cuotas: 3, amount: 100, cuotaDays: MANUAL });
  check("B1. {10, 25, 40}: las fechas son el día 10, el 25 y el 40",
    c.map((x) => iso(x.fecha)).join() === [10, 25, 40].map((d) => iso(at(d))).join(),
    c.map((x) => iso(x.fecha).slice(0, 10)).join(" · "));
  const sinManual = calcularCuotas({ createdAt: T0, plazoDias: 40, cuotas: 3, amount: 100 });
  check("B2. los montos no cambian: 33,33 + 33,33 + 33,34",
    c.map((x) => x.monto).join() === "33.33,33.33,33.34" && c.map((x) => x.monto).join() === sinManual.map((x) => x.monto).join(),
    c.map((x) => x.monto).join(" + "));
  check("B3. la última fecha es el final del plazo: el plazo pasó a ser el día 40",
    iso(c.at(-1).fecha) === iso(at(40)));
  check("B4. el día de la cuota 2 sale de la lista, no de la fórmula (25 y no 26,67)",
    cuotaDueDays({ cuotaDays: MANUAL, plazoDias: 40, k: 2, n: 3 }) === 25);
}

// ── C. THE RULE OF A VALID LIST, BORDER BY BORDER ──────────────────────────
// The cases live in `manual-cuota-days-cases.mjs`; `qa/cuotas-manuales.mjs` runs the same list
// against the database's copy of the rule.
{
  for (const [days, cuotas, plazo, valid, nombre] of CUOTA_DAYS_CASES) {
    const v = areValidCuotaDays(days, cuotas, plazo);
    check(`C. ${valid ? "vale" : "se rechaza"}: ${nombre}`, v === valid, `${JSON.stringify(days)} en ${cuotas} cuotas, plazo ${plazo}`);
  }
}

// ── D. THE STATE IS JUDGED ON THE MANUAL DAY ───────────────────────────────
{
  const fiado = { createdAt: T0, plazoDias: 40, cuotas: 3, amount: 90, cuotaDays: MANUAL };
  const estadoEn = (dia, pendiente = 90) => estadoDelFiado({ ...fiado, pendiente, ahora: at(dia) });
  const venceEn = (dia, pendiente = 90) => iso(vencimientoEfectivo({ ...fiado, pendiente, ahora: at(dia) }));

  check("D1. sin pagar nada: el día 9 está dentro del plazo y el 11 vencido",
    estadoEn(9) === "dentro" && estadoEn(11) === "vencido", `${estadoEn(9)} · ${estadoEn(11)}`);
  check("D2. con la fórmula habría vencido el día 13,33: el día 12 sin fechas a mano sigue dentro",
    estadoDelFiado({ ...fiado, cuotaDays: null, pendiente: 90, ahora: at(12) }) === "dentro" && estadoEn(12) === "vencido");
  check("D3. el vencimiento que se enseña es el día 10", venceEn(5) === iso(at(10)), venceEn(5).slice(0, 10));

  // Half a cuota (29 of 30) does not refresh the deadline. Owner's decision of 2026-10-16.
  check("D4. media cuota NO refresca: pagar 29 de 30 deja el vencimiento en el día 10",
    venceEn(5, 61) === iso(at(10)) && estadoEn(11, 61) === "vencido", venceEn(5, 61).slice(0, 10));
  check("D5. la cuota entera pasa el vencimiento al día 25, no al 26,67",
    venceEn(11, 60) === iso(at(25)) && estadoEn(24, 60) === "dentro" && estadoEn(26, 60) === "vencido",
    venceEn(11, 60).slice(0, 10));
  check("D6. dos cuotas enteras: vence el día 40, antes dentro y después vencido",
    venceEn(26, 30) === iso(at(40)) && estadoEn(39, 30) === "dentro" && estadoEn(41, 30) === "vencido");
  check("D7. pagado entero es «pagado», con fechas a mano o sin ellas", estadoEn(50, 0) === "pagado");

  const { cuotas } = estadosDelFiado({ ...fiado, abonoInicial: 30, ahora: at(26) });
  check("D8. la tabla de cuotas el día 26 con una pagada: pagado · vencido · dentro",
    cuotas.map((c) => c.estado).join() === "pagado,vencido,dentro", cuotas.map((c) => c.estado).join(" · "));

  // The per-book state spreads each open fiado into `vencimientoEfectivo`. `getClientStatus`
  // reads the real clock (`Date.now()`), so these two are dated from today: a fiado taken 12
  // days ago, whose first cuota fell due on day 10 by hand and would fall on day 13,33 by formula.
  const hace12 = new Date(Date.now() - 12 * DAY).toISOString();
  const libro = (cuotaDays) => estadoPorLibro({
    saldos: { USD: 90 },
    abiertos: [{ createdAt: hace12, plazoDias: 40, cuotas: 3, amount: 90, pendiente: 90, currency: "USD", cuotaDays }],
    daysSincePayment: 0,
  }).USD;
  check("D9. el estado del libro a los 12 días: vencido con fechas a mano, dentro sin ellas",
    libro(MANUAL).status === "plazo_vencido" && libro(MANUAL).vencidos === 1 &&
      libro(null).status === "dentro_del_plazo" && libro(null).vencidos === 0 &&
      libro(undefined).status === "dentro_del_plazo",
    `${libro(MANUAL).status} (${libro(MANUAL).vencidos}) · ${libro(null).status} (${libro(null).vencidos})`);

  // A Colombian business: its currency is null, which is one more book.
  const co = estadoPorLibro({
    saldos: { COP: 90000 },
    abiertos: [{ createdAt: hace12, plazoDias: 40, cuotas: 3, amount: 90000, pendiente: 90000, currency: null, cuotaDays: MANUAL }],
    daysSincePayment: 0,
  }).COP;
  check("D10. un negocio colombiano (moneda null) se juzga igual", co.status === "plazo_vencido" && co.vencidos === 1, `${co.status} (${co.vencidos})`);
}

// ── E. THE WHATSAPP NOTICE COUNTS FROM THE MANUAL DAY ──────────────────────
{
  const fila = (over) => ({
    movement_id: "m-1",
    client_id: "c-1",
    owner_id: "o-1",
    created_at: T0,
    amount: 90,
    currency: "USD",
    plazo_dias: 40,
    cuotas: 3,
    pendiente: 90,
    business_name: "Bodega La Esquina",
    country: "VE",
    is_flagged: false,
    balance: 0,
    balance_usd: 90,
    balance_eur: 0,
    ultimo_aviso: null,
    phone: "584120000000",
    ...over,
  });
  // 40 days in 3 cuotas: the early notice goes round(13,33 × 0,25) = 3 days before.
  const plan = (dia, over) => planInstallmentNotices([fila(over)], at(dia), () => 2).notices;

  let n = plan(7, { cuota_days: MANUAL });
  check("E1. aviso previo de la cuota 1: sale el día 7, tres días antes del día 10 puesto a mano",
    n.length === 1 && n[0].kind === "soon" && n[0].cuota === 1 && n[0].dueDay === "2026-12-11",
    n.length ? `${n[0].kind} cuota ${n[0].cuota}, vence ${n[0].dueDay}` : "ningún aviso");
  n = plan(7, {});
  check("E2. el mismo fiado sin fechas a mano NO avisa el día 7 (su cuota vence el 13,33)", n.length === 0, `${n.length} avisos`);
  n = plan(17, { cuota_days: MANUAL });
  check("E3. aviso de 7 días de retraso: sale el día 17, contado desde el día 10",
    n.length === 1 && n[0].kind === "d7" && n[0].cuota === 1, n.length ? `${n[0].kind} cuota ${n[0].cuota}` : "ningún aviso");
  n = plan(22, { cuota_days: MANUAL, pendiente: 60 });
  check("E4. con la cuota 1 pagada, el aviso previo de la 2 sale el día 22 (vence el 25)",
    n.length === 1 && n[0].kind === "soon" && n[0].cuota === 2 && n[0].dueDay === "2026-12-26",
    n.length ? `${n[0].kind} cuota ${n[0].cuota}, vence ${n[0].dueDay}` : "ningún aviso");
  n = plan(7, { cuota_days: null });
  check("E5. cuota_days null (o una base anterior a la 257) se porta como sin fechas a mano", n.length === 0);
}

const fallos = filas.filter((f) => !f).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
if (fallos) process.exitCode = 1;
