// No database, no server. The percentage written next to an AGREED retention is the one the
// shopkeeper chose, never one worked back from the rounded amount (owner's correction of
// 2026-12-10: $3,05 at 10 % read «Retienes $0,31 (10,2 %)»). See `retentionPercentLabel`.
import { percentLabel, percentOfTotal, retentionPercentLabel } from "../lib/layaways/percent.ts";

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}
const es = (v, esperado) => [v === esperado, `${v} (esperado ${esperado})`];

check("1. el caso del dueño: $0,31 de $3,05 acordado al 10 % dice 10 %", ...es(retentionPercentLabel({ amount: 0.31, percent: 10 }, 3.05), "10 %"));
check("2. lo que salía antes, para que conste: el monto redondeado da 10,2 %", ...es(percentLabel(0.31, 3.05), "10,2 %"));
check("3. $6,00 de $60 al 10 % sigue diciendo 10 %", ...es(retentionPercentLabel({ amount: 6, percent: 10 }, 60), "10 %"));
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

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
process.exit(fallos === 0 ? 0 : 1);
