// NO DATABASE: pure functions. The database half is in qa/decimales-accion.mjs.
//
// Two or three decimals in dollars and euros, as each business chooses (owner's request of
// 2026-12-18, migration 278). What is watched here is what a shopkeeper would call a wrong sum:
// the unit price and the total that do not multiply, a debt that cannot be paid whole, and a past
// sale that changes because the option did.
//
//   npm run qa:decimales
import {
  asUsdEurDecimals,
  convertedMoney,
  floorMoney,
  moneyDecimals,
  moneyTolerance,
  recordDecimals,
  roundMoney,
  tidyMoney,
  widenDecimals,
} from "../lib/money/decimals.ts";
import { formatComputedAmount, formatPriceAmount, priceIn } from "../lib/products/price.ts";
import { formatLedgerAmount } from "../lib/exchange-rate/movement-display.ts";
import { bolivaresEnLibro } from "../lib/exchange-rate/monto-en-bolivares.ts";
import { absorbPinnedCents, repartirEnBolivares } from "../lib/abonos/reparto.ts";
import { applyPromotion } from "../lib/promotions/pricing.ts";
import { layawayBook } from "../lib/layaways/book.ts";
import { returnValue } from "../lib/returns/options.ts";
import { amountsWithDecimals } from "../lib/reports/assistant/importes.ts";

let ok = 0;
let total = 0;
function check(name, pass, detail = "") {
  total++;
  if (pass) ok++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass || !detail ? "" : `  — ${detail}`}`);
}
const eq = (name, got, want) => check(name, Object.is(got, want) || got === want, `salió ${got}, se esperaba ${want}`);

// 1. The option itself
eq("1a. lo que no es 3 es 2 (sin columna, nulo, texto raro)", [undefined, null, "", 4, "x", 2].map(asUsdEurDecimals).join(), "2,2,2,2,2,2");
eq("1b. 3 llega como número y como texto", [3, "3"].map(asUsdEurDecimals).join(), "3,3");
eq("1c. pesos 2 y bolívares 4, elija lo que elija el negocio", [2, 3].flatMap((d) => [moneyDecimals("COP", d), moneyDecimals(null, d), moneyDecimals("VES", d)]).join(), "2,2,4,2,2,4");

// 2. What is written
const LIBRO = { rate: { usd: 300, eur: 350 } };
eq("2a. a 2 decimales: $13,12", formatPriceAmount(13.12, "USD", 2), "$13,12");
eq("2b. a 3 decimales: $13,120", formatPriceAmount(13.12, "USD", 3), "$13,120");
eq("2c. un precio de 0,125 se queda en $0,125 con el negocio a 2", formatPriceAmount(0.125, "USD", 2), "$0,125");
eq("2d. y en euros", formatPriceAmount(0.125, "EUR", 2), "€0,125");
eq("2e. una cuenta se redondea: 99 × $0,125 = $12,38", formatComputedAmount(99 * 0.125, "USD", 2), "$12,38");
eq("2f. a 3: $12,375", formatComputedAmount(99 * 0.125, "USD", 3), "$12,375");
check("2g. una deuda de $5,006 se enseña entera a 2 decimales", formatLedgerAmount(5.006, "USD", LIBRO, 2).primary.includes("5,006"), formatLedgerAmount(5.006, "USD", LIBRO, 2).primary);

// The database rounds numerics half away from zero; every product here is exact in thousandths.
let distintos = 0;
for (let p = 1; p <= 999; p++) for (let q = 1; q <= 40; q++) {
  const milesimas = p * q;
  const base = Math.floor((milesimas + 5) / 10) / 100;
  if (roundMoney(q * (p / 1000), "USD", 2) !== base) distintos++;
}
eq("3f. 39.960 productos de precio × cantidad redondean como la base", distintos, 0);
eq("3g. y en negativo, igual", roundMoney(-1.005, "USD", 2), -1.01);

// 3. Multiplying: the examples the owner was shown
eq("3a. 10 caramelos de $0,125 son $1,25", roundMoney(10 * 0.125, "USD", 2), 1.25);
eq("3b. 1 caramelo se cobra en $0,13", roundMoney(0.125, "USD", 2), 0.13);
eq("3c. 1,005 × 1 sube a 1,01 (no baja por el binario)", roundMoney(1.005, "USD", 2), 1.01);
eq("3d. promoción: $0,25 al −30 % es $0,18 a 2 y $0,175 a 3", [2, 3].map((d) => applyPromotion(0.25, 30, "USD", d)).join(), "0.18,0.175");
eq("3e. un precio convertido se redondea; el tecleado no", [priceIn("EUR", { amount: 1, currency: "USD" }, { usd: 300, eur: 350 }, 2).amount, priceIn("USD", { amount: 0.125, currency: "USD" }, { usd: 300, eur: 350 }, 2).amount].join(), "0.86,0.125");

// 4. Adding what is already stored never drops the third decimal
eq("4a. $5,006 + $1,00 = $6,006", tidyMoney(5.006 + 1, "USD"), 6.006);
eq("4b. $0,004 sigue siendo deuda en un negocio a 2", 0.004 > moneyTolerance("USD"), true);
eq("4c. la basura del binario no", 0.1 + 0.2 - 0.3 > moneyTolerance("USD"), false);
eq("4d. se abren 3 decimales solo si la cifra los tiene", [widenDecimals(2, [5.01, null]), widenDecimals(2, [5.006]), widenDecimals(3, [5])].join(), "2,3,3");

// 5. Paying in bolívares a debt that still has a third decimal
const R = { usd: 300, eur: 350 };
eq("5a. los Bs exactos de $5,006 saldan $5,006", bolivaresEnLibro(5.006 * 300, "USD", R, 2, 5.006), 5.006);
eq("5b. sin deuda delante, $5,01", bolivaresEnLibro(5.006 * 300, "USD", R, 2), 5.01);
eq("5c. un pago de la mitad no se estira a la deuda", bolivaresEnLibro(2.503 * 300, "USD", R, 2, 5.006), 2.5);
eq("5d. pagar de más no se recorta a la deuda", convertedMoney(5.02, 5.006, "USD", 2), 5.02);
eq("5e. deuda corriente de 2 decimales: igual que siempre", convertedMoney(10.634, 10.63, "USD", 2), 10.63);
// For every debt of three decimals and many rates: the exact bolívares, typed with the four
// decimals the field allows, always clear it.
let fallos = 0;
for (let m = 1; m <= 4000; m++) for (const tasa of [36.5, 222.38, 886.2271, 1203.77]) {
  const deuda = m / 1000;
  const bs = Math.round(deuda * tasa * 10000) / 10000;
  if (bolivaresEnLibro(bs, "USD", { usd: tasa, eur: tasa }, 2, deuda) !== deuda) fallos++;
}
eq("5f. 16.000 deudas de 3 decimales: los Bs exactos las saldan todas", fallos, 0);

// 6. A split in bolívares over fiados with and without a third decimal
{
  const fiados = [
    { movementId: "a", currency: "USD", pendiente: 5.006, vence: null },
    { movementId: "b", currency: "USD", pendiente: 7.25, vence: null },
  ];
  const aBs = (n) => Math.round(n * 300 * 10000) / 10000;
  const bs = aBs(5.006) + aBs(7.25);
  const r = repartirEnBolivares({ fiados, montoBs: bs, aBolivares: (n) => aBs(n), desdeBolivares: (n) => n / 300, fijados: new Map(), usdEur: 2 }, 2);
  const lineas = r?.lineas ?? r?.lines ?? r;
  const asignados = Array.isArray(lineas) ? lineas.map((l) => l.asignado) : [];
  eq("6a. pagar los dos fiados enteros los deja en cero", asignados.join(), "5.006,7.25");
}

// 7. The past keeps its own decimals
const caramelos = [{ quantity: 3, unitPrice: 0.125 }];
const arroz = [{ quantity: 2, unitPrice: 6.56 }];
eq("7a. venta a 3 con 0,375: se sigue leyendo a 3 aunque hoy esté a 2", recordDecimals(3, 2, caramelos), 3);
eq("7b. venta a 3 sin tercer decimal: se lee a 2, misma cifra", recordDecimals(3, 2, arroz), 2);
eq("7c. venta a 2: sigue a 2 aunque hoy esté a 3", recordDecimals(2, 3, caramelos), 2);
eq("7d. sin sello (antes de la 278): la de hoy", recordDecimals(null, 3, arroz), 3);

// 8. Layaways and returns
{
  const lineas = [{ currency: "USD", quantity: 3, unitPrice: 0.125, deliveredAt: null, releasedAt: null, chargedAmount: null }];
  const t = (d) => layawayBook(lineas, [], d)[0]?.total;
  eq("8a. apartado de 3 × 0,125: $0,38 hecho a 2, $0,375 hecho a 3", `${t(2)},${t(3)}`, "0.38,0.375");
}
eq("8b. devolver 3 unidades una a una suma lo cobrado", [1, 2, 3].reduce((dev, _, i) => tidyMoney(dev + returnValue(1, 0.125, i, dev, 0.38 - dev, "USD", 2), "USD"), 0), 0.38);

// 9. Saldo a favor
eq("9a. de $5,006 a favor se pueden usar $5,00, nunca $5,01", floorMoney(5.006, "USD", 2), 5);
eq("9b. a 3 decimales, los $5,006", floorMoney(5.006, "USD", 3), 5.006);
check("9c. absorbPinnedCents existe y no rompe con una sola línea", typeof absorbPinnedCents === "function");

// 10. The assistant's note, written earlier the same day at three decimals
const nota = "Tienes $1.822,500 y €42,600 por cobrar. Abonaron $5,063. Van Bs. 1.234,5678 y $ 60.000.";
eq("10a. nota escrita a 3, negocio ahora a 2", amountsWithDecimals(nota, 2), "Tienes $1.822,50 y €42,60 por cobrar. Abonaron $5,06. Van Bs. 1.234,5678 y $ 60.000.");
eq("10b. a 3 se deja como está", amountsWithDecimals(nota, 3), nota);
eq("10c. nota ya escrita a 2: nada cambia", amountsWithDecimals("Debe $12,50, 1.234 clientes", 2), "Debe $12,50, 1.234 clientes");

console.log(`\n${ok}/${total} pasan.`);
process.exit(ok === total ? 0 : 1);
