// «HOY» HAS ONE SPELLING: `conHoy` and `formatBsHoy`, in lib/exchange-rate/format.ts.
//
// Owner's request of 2026-11-06: one standard for the whole app. No database, one second.
// It reads the code and fails on the two ways the standard gets lost:
//   1. the word typed by hand next to a figure, which is how each screen drifts on its own;
//   2. bolivars worked out from a rate with no word at all, which is how a report ended up
//      showing a period's total as if that were what it was worth then.
//
// What it cannot see: a figure computed in another variable and then formatted. That is what
// a read of CLAUDE.md is for.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const archivos = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const ruta = join(dir, e.name);
  if (e.isDirectory()) return archivos(ruta);
  return /\.tsx?$/.test(e.name) ? [ruta] : [];
});

// A line written by hand: the word next to a figure, or «al día del pago» typed out.
const escritaAMano = (linea) =>
  /(\}|\)|•) hoy\b/.test(linea) ||
  /al día del? (pago|la venta)/.test(linea) ||
  // The other two spellings the Figma file had: «Hoy:» in front, and a capital «Hoy» after.
  /[`"']Hoy: |Hoy: \$\{|(\}|\)) Hoy\b/.test(linea);
// A rate of the sale (`exchangeRateUsed`) is sealed and must not say «hoy».
const sinLaPalabra = (linea) =>
  /format(Bs|PriceAmount)\([^)]*\*\s*tasa\b/.test(linea) && !/(formatBsHoy|conHoy)\(/.test(linea);

// THE OTHER DOOR, closed on 2026-12-09. The owner found «Bs. 3.967,6194» with no word under
// each total of the sale's payment step: the figure was worked out in a variable (`bs`,
// `totalEnBolivares`) and printed with `formatPriceAmount(x, "VES")`, which pattern 2 cannot
// see. In this codebase that spelling is only ever an equivalence: a typed or sealed bolivar
// goes through `formatBs`, by its own rule. So a `formatPriceAmount(…, "VES")` without
// `conHoy` is a bolivar of today written without saying so.
//
// READ CALL BY CALL SINCE 2026-12-19, not line by line. The business's decimals gave the function a
// third argument, `"VES", usdEur`, and the old pattern wanted `"VES")`: it matched nothing in the
// whole app and passed, while the sale's «Deuda total» had no «hoy». That call is also spread over
// several lines, which no line pattern can see.
const vesSinPalabra = (codigo) => {
  const halladas = [];
  for (const m of codigo.matchAll(/formatPriceAmount\(/g)) {
    let hondo = 0, i = m.index + m[0].length - 1;
    for (; i < codigo.length; i++) {
      if (codigo[i] === "(") hondo++;
      else if (codigo[i] === ")" && --hondo === 0) break;
    }
    if (!/,\s*"VES"\s*[,)]/.test(codigo.slice(m.index, i + 1))) continue;
    if (/(formatBsHoy|conHoy)\(\s*$/.test(codigo.slice(0, m.index))) continue;
    halladas.push(codigo.slice(0, m.index).split("\n").length);
  }
  return halladas;
};

const aMano = [];
const sinPalabra = [];
const vesSinHoy = [];
for (const ruta of [...archivos("app"), ...archivos("components"), ...archivos("lib")]) {
  if (ruta.replaceAll("\\", "/").endsWith("lib/exchange-rate/format.ts")) continue;
  const codigo = readFileSync(ruta, "utf8");
  vesSinPalabra(codigo).forEach((n) => vesSinHoy.push(`${ruta}:${n}`));
  codigo.split(/\r?\n/).forEach((linea, i) => {
    const t = linea.trim();
    if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("{/*")) return;
    if (escritaAMano(linea)) aMano.push(`${ruta}:${i + 1}`);
    if (sinLaPalabra(linea)) sinPalabra.push(`${ruta}:${i + 1}`);
  });
}

const filas = [];
const check = (nombre, pasa, detalle) => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${pasa ? "" : `  — ${detalle}`}`);
};
// THE PATTERNS ARE TESTED BEFORE THE CODE. From 2026-11-06 to 2026-11-17 the `\b` of the
// capital-«Hoy» pattern was saved as a real backspace byte (0x08), so it matched nothing and
// this suite stayed green while two screens wrote «Bs. … Hoy». A blind regex looks exactly
// like a clean codebase; only feeding it known-bad lines tells the two apart.
const malas = [
  "<span>{valor.secondary} Hoy</span>",
  '{formatPriceAmount(x, "VES")} Hoy',
  "{formatBs(x)} hoy",
  "`Hoy: ${monto}`",
  "Bs. 10 al día de pago",
  "`${formatBs(x)} al día de la venta`",
];
const buenas = ["{conHoy(valor.secondary)}", "{formatBsHoy(x)}", '<EmptyState title="Hoy no registraste nada" />'];
const ciegos = malas.filter((l) => !escritaAMano(l));
const falsos = buenas.filter((l) => escritaAMano(l));
check(
  "0. los patrones cazan las líneas malas de ejemplo y dejan pasar las buenas",
  ciegos.length === 0 && falsos.length === 0 && !sinLaPalabra("{formatBsHoy(a * tasa)}") && sinLaPalabra("{formatBs(a * tasa)}")
    && vesSinPalabra('{formatPriceAmount(bs, "VES")}').length === 1 && vesSinPalabra('{conHoy(formatPriceAmount(bs, "VES"))}').length === 0
    && vesSinPalabra('{formatPriceAmount(\n  (a + b) * tasa,\n  "VES", usdEur,\n)}').length === 1
    && vesSinPalabra('{conHoy(\n  formatPriceAmount(bs, "VES", usdEur),\n)}').length === 0,
  `no cazan: ${ciegos.join(" · ") || "—"}; cazan de más: ${falsos.join(" · ") || "—"}`,
);
check("1. nadie escribe «hoy» ni «al día del pago» a mano junto a una cifra", aMano.length === 0, aMano.join(", "));
check("2. bolívares calculados con la tasa llevan «hoy»", sinPalabra.length === 0, sinPalabra.join(", "));
check("3. una equivalencia escrita con formatPriceAmount(…, \"VES\") lleva «hoy»", vesSinHoy.length === 0, vesSinHoy.join(", "));
console.log(`\n${filas.filter(Boolean).length}/${filas.length} pasan.`);
process.exit(filas.every(Boolean) ? 0 : 1);
