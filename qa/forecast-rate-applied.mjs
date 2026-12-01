// «APLICAR TASA BCV PREVISTA» HAS TO CHANGE WHAT IS CHARGED, everywhere the box is drawn.
//
// Owner's report of 2026-11-29, with a screenshot: in the sale's payment sheet the box was
// drawn, ticked and sent, and changed nothing. The sheet only had the prevista's DATE, so it
// converted the bolívares with today's rate, and the server sealed the payment at today's rate
// too: the flag reached only the fiado left over. The calculator and the abono did it right,
// which is why it looked like a sale-only bug — and why a check that only tried one screen
// would have passed.
//
// No database, one second. It reads the code and fails on the four ways this comes back:
//   1. a type that carries the prevista with its date only (the screen then cannot convert);
//   2. a screen that draws the box but never reads the prevista's rate;
//   3. `registrarVenta` no longer reading the flag on a PAYMENT (only on the fiado);
//   4. a caller that sends a payment in bolívares to `registrarVenta` without the flag.
//
// What it cannot see: a rate read and then not used. The browser test of that day covers it
// (equivalence, the suggested total following the rate, and the rows sealed in the database).
//
//   node qa/forecast-rate-applied.mjs              → the working tree
//   node qa/forecast-rate-applied.mjs --ref HEAD~1 → the same checks on another commit (to see it fail once)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const refArg = process.argv.indexOf("--ref");
const REF = refArg > -1 ? process.argv[refArg + 1] : null;
const archivos = (dir) => REF
  ? execFileSync("git", ["ls-tree", "-r", "--name-only", REF, dir], { encoding: "utf8" }).split(/\r?\n/).filter((f) => /\.tsx?$/.test(f))
  : readdirSync(dir, { withFileTypes: true }).flatMap((e) => { const ruta = join(dir, e.name).replaceAll("\\", "/"); return e.isDirectory() ? archivos(ruta) : /\.tsx?$/.test(e.name) ? [ruta] : []; });
const leer = (ruta) => (REF ? execFileSync("git", ["show", `${REF}:${ruta}`], { encoding: "utf8", maxBuffer: 1 << 26 }) : readFileSync(ruta, "utf8"));
const codigo = (texto) => texto.split(/\r?\n/).map((l) => { const t = l.trim(); return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("{/*") ? "" : l; });

const fallos = [];
const todos = [...archivos("app"), ...archivos("components"), ...archivos("lib")];
for (const ruta of todos) {
  const lineas = codigo(leer(ruta));
  const texto = lineas.join("\n");
  // 1. The prevista with its date only.
  lineas.forEach((l, i) => { if (/prevista\??:\s*\{\s*fecha:\s*string\s*\}/.test(l)) fallos.push(`1 · ${ruta}:${i + 1} lleva la prevista solo con su fecha: la pantalla no puede convertir con ella`); });
  // 2. The box drawn, the rate never read.
  if (/Aplicar tasa BCV prevista/.test(texto) && !/prevista\??\.(usd|eur)\b|tasaPrevista|montoConvertido\(/.test(texto)) {
    fallos.push(`2 · ${ruta} dibuja la casilla de la prevista y nunca lee su tasa`);
  }
  // 4. A payment in bolívares to registrarVenta without the flag: an object with `entryAmount:`
  //    inside a `pagos` list must carry `usarPrevista` too.
  lineas.forEach((l, i) => {
    if (!/\bpagos\b[^=]*[:=]/.test(l)) return;
    const ventana = lineas.slice(i, i + 25).join("\n");
    if (/entryAmount:/.test(ventana) && /registrarVenta|VentaEntrada/.test(texto) && !/usarPrevista/.test(ventana)) {
      fallos.push(`4 · ${ruta}:${i + 1} manda pagos en bolívares sin la casilla de la prevista`);
    }
  });
}
// 3. The sale's server action reads the flag on the payment.
const ventas = codigo(leer("app/(app)/ventas/actions.ts")).join("\n");
if (!/pago\.usarPrevista/.test(ventas)) fallos.push("3 · registrarVenta no lee la casilla en el PAGO: solo el fiado que queda la usaría");

if (fallos.length) {
  console.error(`qa:forecast-applied — ${fallos.length} FALLO(S)${REF ? ` en ${REF}` : ""}:`);
  for (const f of fallos) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`qa:forecast-applied — ✔ la prevista se convierte con su tasa en todas las pantallas que la ofrecen, y el servidor la sella también en el pago${REF ? ` (${REF})` : ""}`);
