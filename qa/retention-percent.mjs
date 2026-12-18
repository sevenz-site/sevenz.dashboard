// No database, no server. The percentage written next to an AGREED retention is the one the
// shopkeeper chose, never one worked back from the rounded amount (owner's correction of
// 2026-12-10: $3,050 at 10 % read «Retienes $0,310 (10,2 %)»). See `retentionPercentLabel`.
import { percentLabel, percentOfTotal, retainedPercentLabel, retentionPercentLabel } from "../lib/layaways/percent.ts";

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}
const es = (v, esperado) => [v === esperado, `${v} (esperado ${esperado})`];

check("1. el caso del dueño: $0,310 de $3,050 acordado al 10 % dice 10 %", ...es(retentionPercentLabel({ amount: 0.31, percent: 10 }, 3.05), "10 %"));
check("2. lo que salía antes, para que conste: el monto redondeado da 10,2 %", ...es(percentLabel(0.31, 3.05), "10,2 %"));
check("3. $6,000 de $60 al 10 % sigue diciendo 10 %", ...es(retentionPercentLabel({ amount: 6, percent: 10 }, 60), "10 %"));
check("4. cada opción del formulario se escribe como se eligió, también con totales que no redondean",
  [5, 10, 15, 20, 25, 30].every((p) => [3.05, 0.99, 7.77, 133.33].every((t) =>
    retentionPercentLabel({ amount: Math.round(t * p) / 100, percent: p }, t) === `${p} %`)));
// «Otro monto»: the action stores `percentOfTotal(amount, total)`, so nothing changes for it.
check("5. «Otro monto»: $1 de $3 guarda 33,3333 y dice 33,3 %",
  ...es(retentionPercentLabel({ amount: 1, percent: percentOfTotal(1, 3) }, 3), "33,3 %"));
check("6. sin el porcentaje guardado (función vieja de la base) cae al cálculo de siempre",
  retentionPercentLabel({ amount: 0.31 }, 3.05) === "10,2 %" && retentionPercentLabel({ amount: 0.31, percent: null }, 3.05) === "10,2 %");
check("7. «Devolver todo»: sin monto no hay porcentaje, aunque llegue uno", ...es(retentionPercentLabel({ amount: 0, percent: 10 }, 3.05), "0 %"));
check("8. un porcentaje que no es número no se escribe: cae al cálculo",
  ...es(retentionPercentLabel({ amount: 6, percent: Number.NaN }, 60), "10 %"));
check("9. un monto mínimo no dice «0 %» de dinero que existe", ...es(retentionPercentLabel({ amount: 0.01, percent: percentOfTotal(0.01, 5000) }, 5000), "<0,1 %"));

// «Retenido» in a cancelled layaway (owner's decision of 2026-12-10, «Sí, ponlo en 10 %»).
check("10. apartado cancelado: se retuvo lo acordado ($0,310 de $3,050 al 10 %) y dice 10 %",
  ...es(retainedPercentLabel(0.31, { amount: 0.31, percent: 10 }, 3.05), "10 %"));
check("11. se retuvo MENOS de lo acordado ($0,200 de una retención de $0,310): dice lo que de verdad se retuvo",
  ...es(retainedPercentLabel(0.2, { amount: 0.31, percent: 10 }, 3.05), "6,6 %"));
check("12. sin retención acordada para esa moneda cae al cálculo del monto",
  retainedPercentLabel(0.31, undefined, 3.05) === "10,2 %" && retainedPercentLabel(0.31, null, 3.05) === "10,2 %");
check("13. lo acordado sin porcentaje guardado (enlace del cliente antes de la migración 248) cae al cálculo",
  ...es(retainedPercentLabel(0.31, { amount: 0.31, percent: null }, 3.05), "10,2 %"));
check("14. una retención acordada de cero no convierte en «0 %» un monto retenido",
  ...es(retainedPercentLabel(0.31, { amount: 0, percent: 0 }, 3.05), "10,2 %"));

// THE WHOLE RANGE, not four hand-picked totals (owner's request of 2026-12-10: «verifica que los
// porcentajes de sistema de apartado y retenciones, etc siempre correspondan al porcentaje exacto
// del input de retención»). Every total from 0,01 to 3.000,00 against every option of the form,
// with the amount as `crearApartado` and the form compute it (`retentionAmountOfPercent`, exact
// since the owner's decision of 2026-12-10, «Exacta, $0,145»). What must hold: the amount IS the
// percentage of the total to the last digit, «Si cancela» and «Retenido» write the option that
// was chosen, `create_layaway` would accept the pair (its tolerance, migration 238), and what is
// refunded plus what is kept is what the business holds. No option rounds to zero any more: 5 %
// of one cent is $0,0005, and it is kept as that.
{
  const { RETENTION_PRESETS, retentionAmountOfPercent, r4 } = await import("../lib/layaways/percent.ts");
  let notExact = 0;
  let doesNotAddUp = 0;
  let withAmount = 0;
  let wrongAgreed = 0;
  let wrongRetained = 0;
  let refusedByDatabase = 0;
  for (let cents = 1; cents <= 300_000; cents++) {
    for (const p of RETENTION_PRESETS) {
      const total = cents / 100;
      const amount = retentionAmountOfPercent(total, p);
      // Integers on both sides, so this is an exact comparison and not a tolerance.
      if (Math.round(amount * 10_000) !== cents * p) notExact++;
      if (Math.abs(r4(total - amount) + amount - total) > 1e-9) doesNotAddUp++;
      if (Math.abs(amount - (total * p) / 100) > 0.01 + total * 0.000001) refusedByDatabase++;
      if (!(amount > 0)) continue;
      withAmount++;
      if (retentionPercentLabel({ amount, percent: p }, total) !== `${p} %`) wrongAgreed++;
      if (retainedPercentLabel(amount, { amount, percent: p }, total) !== `${p} %`) wrongRetained++;
    }
  }
  check("15. todos los totales de 0,01 a 3.000,00 con cada opción: «Si cancela» dice la opción elegida",
    wrongAgreed === 0 && withAmount === 1_800_000, `${withAmount} casos, ${wrongAgreed} distintos`);
  check("16. los mismos casos, al cancelar reteniendo lo acordado: «Retenido» dice la opción elegida",
    wrongRetained === 0, `${wrongRetained} distintos`);
  check("17. la base aceptaría cada par de porcentaje y monto que el formulario manda",
    refusedByDatabase === 0, `${refusedByDatabase} rechazados`);
  check("34. los mismos casos: el monto ES el porcentaje del total, exacto, sin redondear a céntimos",
    notExact === 0, `${notExact} que no lo son`);
  check("35. los mismos casos, al cancelar con todo abonado: lo devuelto más lo retenido es lo abonado",
    doesNotAddUp === 0, `${doesNotAddUp} que no suman`);
}

// AFTER A PARTIAL DELIVERY (owner's decision of 2026-12-10, «Tras una entrega parcial lo retenido
// debe ser lo acordado»): the agreed retention applies to what was still set aside, and keeping
// that in full reads as the agreed percentage. The amounts of 18 and 21 are the ones walked on the
// demo business that day (Harina $1,600 delivered, Arroz $1,450 cancelled, 15 % agreed).
{
  const { agreedRetentionStillSetAside } = await import("../lib/layaways/percent.ts");
  check("18. María: $10 acordados (10 %) de $100, entregado $50, retenidos $5: dice 10 %, no 5 %",
    ...es(retainedPercentLabel(5, { amount: 10, percent: 10 }, 100, 50), "10 %"));
  check("19. con entrega parcial y habiendo abonado menos ($3 de los $5): dice lo que de verdad se retuvo",
    ...es(retainedPercentLabel(3, { amount: 10, percent: 10 }, 100, 50), "3 %"));
  check("20. sin entregas nada cambia: retener menos de lo acordado sigue diciendo su propio porcentaje",
    ...es(retainedPercentLabel(0.2, { amount: 0.31, percent: 10 }, 3.05, 3.05), "6,6 %"));
  check("21. el caso recorrido: $0,4575 acordados (15 %) de $3,050, queda apartado $1,450: son $0,2175 (el 15 % de $1,450) y dice 15 %",
    agreedRetentionStillSetAside(0.4575, 3.05, 1.45) === 0.2175 && retainedPercentLabel(0.2175, { amount: 0.4575, percent: 15 }, 3.05, 1.45) === "15 %",
    `${agreedRetentionStillSetAside(0.4575, 3.05, 1.45)} · ${retainedPercentLabel(0.2175, { amount: 0.4575, percent: 15 }, 3.05, 1.45)}`);
  check("21b. un apartado acordado antes de la migración 250 conserva su monto en céntimos ($0,460): su parte es $0,2187 y sigue diciendo 15 %",
    agreedRetentionStillSetAside(0.46, 3.05, 1.45) === 0.2187 && retainedPercentLabel(0.2187, { amount: 0.46, percent: 15 }, 3.05, 1.45) === "15 %",
    `${agreedRetentionStillSetAside(0.46, 3.05, 1.45)}`);
  check("22. todo entregado o sin acuerdo: no hay retención que aplicar",
    agreedRetentionStillSetAside(10, 100, 0) === 0 && agreedRetentionStillSetAside(0, 100, 50) === 0 && agreedRetentionStillSetAside(10, 0, 0) === 0);
  check("23. lo no entregado nunca cuenta por más que el total", ...es(String(agreedRetentionStillSetAside(10, 100, 250)), "10"));
}

// «SI CANCELA» AFTER A PARTIAL DELIVERY (owner's decision of 2026-12-10, «proporcional a lo
// acordado»): the sentence quotes what would really be kept, on both faces, with the agreed
// percentage. Needs the alias loader (`retention-phrase.ts` imports through «@/»), which is why
// the npm script registers it.
{
  const { retentionPhrase, retentionPhraseForClient } = await import("../lib/layaways/retention-phrase.ts");
  // 15 % of $3,050, exact: $0,4575 (it was $0,460 while the amount was rounded to cents).
  const pedro = [{ currency: "USD", amount: 0.4575, percent: 15, entryCurrency: null, entryAmount: null }];
  const total = () => 3.05;
  check("24. sin entregas: «Retienes $0,4575 (15 %)», el 15 % exacto de $3,050",
    ...es(retentionPhrase(pedro, total, () => 3.05, 3), "Retienes $0,4575 (15 %)"));
  check("25. Pedro se llevó la harina ($1,600) y queda el arroz ($1,450): «Retienes $0,2175 (15 %)», no $0,4575",
    ...es(retentionPhrase(pedro, total, () => 1.45, 3), "Retienes $0,2175 (15 %)"));
  check("26. lo mismo en la voz del cliente: «El negocio se queda con $0,2175 (15 %)»",
    ...es(retentionPhraseForClient(pedro, total, () => 1.45, 3), "El negocio se queda con $0,2175 (15 %)"));
  check("27. todo entregado: la fila queda como constancia del acuerdo, no pasa a «Devuelves todo»",
    ...es(retentionPhrase(pedro, total, () => 0, 3), "Retienes $0,4575 (15 %)"));
  const enBs = [{ currency: "USD", amount: 0.46, percent: 15.082, entryCurrency: "VES", entryAmount: 430 }];
  check("28. retención tecleada en bolívares: entera sale como se tecleó; tras una entrega, en dólares",
    retentionPhrase(enBs, total, () => 3.05, 3) === "Retienes Bs. 430,0000 (15,1 %)" && retentionPhrase(enBs, total, () => 1.45, 3) === "Retienes $0,2187 (15,1 %)",
    `${retentionPhrase(enBs, total, () => 3.05, 3)} · ${retentionPhrase(enBs, total, () => 1.45, 3)}`);
  const dos = [...pedro, { currency: "EUR", amount: 1.5, percent: 10, entryCurrency: null, entryAmount: null }];
  check("29. dos monedas, entrega solo en dólares: cada una con lo suyo",
    ...es(retentionPhrase(dos, (c) => (c === "USD" ? 3.05 : 15), (c) => (c === "USD" ? 1.45 : 15), 3), "Retienes $0,2175 (15 %) y €1,500 (10 %)"));
  check("31. dos monedas y los euros ya entregados del todo: la frase deja de nombrarlos, porque ahí ya no se retiene nada",
    ...es(retentionPhrase(dos, (c) => (c === "USD" ? 3.05 : 15), (c) => (c === "USD" ? 3.05 : 0), 3), "Retienes $0,4575 (15 %)"));
  check("32. dos monedas y TODO entregado: queda el acuerdo entero como constancia",
    ...es(retentionPhrase(dos, (c) => (c === "USD" ? 3.05 : 15), () => 0, 3), "Retienes $0,4575 (15 %) y €1,500 (10 %)"));
  check("33. solo había retención en la moneda que ya se entregó entera: «Devuelves todo lo abonado»",
    ...es(retentionPhrase([dos[1]], (c) => (c === "USD" ? 3.05 : 15), (c) => (c === "USD" ? 3.05 : 0), 3), "Devuelves todo lo abonado"));
  check("30. sin retención acordada sigue diciendo «Devuelves todo lo abonado»",
    ...es(retentionPhrase([{ currency: "USD", amount: 0, percent: 0, entryCurrency: null, entryAmount: null }], total, () => 1.45, 3), "Devuelves todo lo abonado"));
}

// THE EXACT RETENTION (owner's decision of 2026-12-10, «Exacta, $0,145»): Ana's rice of $1,450 at
// 10 % keeps $0,145, not the $0,140 the rounding to cents left.
{
  const { retentionAmountOfPercent, r4 } = await import("../lib/layaways/percent.ts");
  const { formatExactAmount } = await import("../lib/layaways/exact-amount.ts");
  const { formatPriceAmount } = await import("../lib/products/price.ts");
  const { retentionPhrase } = await import("../lib/layaways/retention-phrase.ts");
  check("36. el caso del dueño: el 10 % de $1,450 es $0,145, exacto", ...es(String(retentionAmountOfPercent(1.45, 10)), "0.145"));
  check("37. lo que salía antes, para que conste: la cuenta en coma flotante redondeada a céntimos daba $0,140",
    ...es(String(Math.round(((1.45 * 10) / 100) * 100) / 100), "0.14"));
  check("38. Gustavo, $3,050 al 10 %: $0,305, donde antes se guardaba $0,310", ...es(String(retentionAmountOfPercent(3.05, 10)), "0.305"));
  check("39. un total redondo no cambia: el 10 % de $60 sigue siendo $6", ...es(String(retentionAmountOfPercent(60, 10)), "6"));
  check("40. se escribe con los decimales que tiene: $0,145, $0,2175, $1,305",
    formatExactAmount(0.145, "USD", 3) === "$0,145" && formatExactAmount(0.2175, "USD", 3) === "$0,2175" && formatExactAmount(1.305, "USD", 3) === "$1,305",
    `${formatExactAmount(0.145, "USD", 3)} · ${formatExactAmount(0.2175, "USD", 3)} · ${formatExactAmount(1.305, "USD", 3)}`);
  check("41. y nunca con menos de dos: $6,000, $0,100, €1,500",
    formatExactAmount(6, "USD", 3) === "$6,000" && formatExactAmount(0.1, "USD", 3) === "$0,100" && formatExactAmount(1.5, "EUR", 3) === "€1,500",
    `${formatExactAmount(6, "USD", 3)} · ${formatExactAmount(0.1, "USD", 3)} · ${formatExactAmount(1.5, "EUR", 3)}`);
  let distintos = 0;
  for (let cents = 0; cents <= 300_000; cents++) {
    for (const c of ["USD", "EUR", "COP"]) if (formatExactAmount(cents / 100, c, 3) !== formatPriceAmount(cents / 100, c, 3)) distintos++;
  }
  check("42. un monto en céntimos se escribe igual que siempre, en dólares, euros y pesos (de 0,00 a 3.000,00)",
    distintos === 0, `${distintos} distintos`);
  check("43. en pesos también: el 15 % de $ 1.255,55 conserva sus cuatro decimales",
    formatExactAmount(retentionAmountOfPercent(1255.55, 15), "COP", 3) === `${formatPriceAmount(188.33, "COP", 3)}25`,
    formatExactAmount(retentionAmountOfPercent(1255.55, 15), "COP", 3));
  const ana = [{ currency: "USD", amount: retentionAmountOfPercent(1.45, 10), percent: 10, entryCurrency: null, entryAmount: null }];
  check("44. «Si cancela» de Ana: «Retienes $0,145 (10 %)»", ...es(retentionPhrase(ana, () => 1.45, () => 1.45, 3), "Retienes $0,145 (10 %)"));
  check("45. Ana pagó el arroz entero y cancela: devuelve $1,305 y retiene $0,145, que suman $1,450",
    r4(1.45 - 0.145) === 1.305 && formatExactAmount(r4(1.45 - 0.145), "USD", 3) === "$1,305" && r4(1.305 + 0.145) === 1.45,
    `${formatExactAmount(r4(1.45 - 0.145), "USD", 3)} + ${formatExactAmount(0.145, "USD", 3)}`);
}

// ── «OTRO PORCENTAJE»: A PERCENTAGE TYPED BY THE SHOPKEEPER (owner's request of 2026-12-11) ──
//
// It replaced «Otro monto». What must hold for EVERY whole percentage from 1 to 100, not only the
// six presets: the amount is exact to the fourth decimal, «Si cancela» and «Retenido» write the
// percentage that was typed, and the database would accept the pair. And the gate itself: whole,
// from 1 to 100, nothing else.
{
  const { isRetentionPercent, retentionAmountOfPercent, r4 } = await import("../lib/layaways/percent.ts");
  check("47. un porcentaje tecleado vale del 1 al 100, entero",
    isRetentionPercent(1) && isRetentionPercent(12) && isRetentionPercent(100)
    && !isRetentionPercent(0) && !isRetentionPercent(101) && !isRetentionPercent(-5) && !isRetentionPercent(12.5)
    && !isRetentionPercent(NaN) && !isRetentionPercent("12") && !isRetentionPercent(null) && !isRetentionPercent(Infinity));
  let notExact = 0;
  let doesNotAddUp = 0;
  let wrongAgreed = 0;
  let wrongRetained = 0;
  let refusedByDatabase = 0;
  let cases = 0;
  for (let cents = 1; cents <= 30_000; cents++) {
    for (let p = 1; p <= 100; p++) {
      const total = cents / 100;
      const amount = retentionAmountOfPercent(total, p);
      cases++;
      if (Math.round(amount * 10_000) !== cents * p) notExact++;
      if (Math.abs(r4(total - amount) + amount - total) > 1e-9) doesNotAddUp++;
      if (Math.abs(amount - (total * p) / 100) > 0.01 + total * 0.000001) refusedByDatabase++;
      if (retentionPercentLabel({ amount, percent: p }, total) !== `${p} %`) wrongAgreed++;
      if (retainedPercentLabel(amount, { amount, percent: p }, total) !== `${p} %`) wrongRetained++;
    }
  }
  check("48. todos los totales de 0,01 a 300,00 con cada porcentaje del 1 al 100: el monto es exacto",
    notExact === 0 && cases === 3_000_000, `${cases} casos, ${notExact} que no lo son`);
  check("49. los mismos casos: «Si cancela» y «Retenido» dicen el porcentaje tecleado",
    wrongAgreed === 0 && wrongRetained === 0, `${wrongAgreed} y ${wrongRetained} distintos`);
  check("50. los mismos casos: la base aceptaría el par, y lo devuelto más lo retenido es el total",
    refusedByDatabase === 0 && doesNotAddUp === 0, `${refusedByDatabase} rechazados, ${doesNotAddUp} que no suman`);
  check("51. el caso del dueño: $182,000 al 30 % son $54,600, y un arroz de $1,450 al 12 % son $0,174",
    retentionAmountOfPercent(182, 30) === 54.6 && retentionAmountOfPercent(1.45, 12) === 0.174,
    `${retentionAmountOfPercent(182, 30)} y ${retentionAmountOfPercent(1.45, 12)}`);
}

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
process.exit(fallos === 0 ? 0 : 1);
