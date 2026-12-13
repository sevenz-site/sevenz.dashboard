// The rule of a valid list of manual cuota days, as cases. Imported by the two suites that hold
// its two copies to the same answers: `qa/manual-cuota-days.mjs` runs them against
// `areValidCuotaDays` (TypeScript) and `qa/cuotas-manuales.mjs` against
// `public.cuota_days_are_valid` and the CHECK on `movements` (migration 257).
//
// One list and not two: a rule written twice needs its borders run against both copies, and two
// lists would drift the same way the two copies can.
//
// [days, cuotas, plazoDias, valid, name]
export const CUOTA_DAYS_CASES = [
  [null, 3, 40, true, "sin fechas a mano"],
  [null, null, null, true, "sin fechas a mano y sin plazo"],
  [[10, 25, 40], 3, 40, true, "el caso del dueño"],
  [[1, 2], 2, 2, true, "el mínimo: día 1 y día 2"],
  [[10, 25, 40], 3, 30, false, "la última no es el plazo"],
  [[10, 25], 3, 25, false, "faltan fechas"],
  [[10, 25, 40, 50], 3, 50, false, "sobran fechas"],
  [[10, 10, 40], 3, 40, false, "dos cuotas el mismo día"],
  [[25, 10, 40], 3, 40, false, "desordenadas"],
  [[0, 25, 40], 3, 40, false, "la primera el día 0"],
  [[-5, 25, 40], 3, 40, false, "un día negativo"],
  [[10.5, 25, 40], 3, 40, false, "medio día"],
  [[], 3, 40, false, "lista vacía"],
  [[10, 25, 40], null, 40, false, "fechas a mano sin cuotas"],
  [[10, 25, 40], 3, null, false, "fechas a mano sin plazo"],
];
