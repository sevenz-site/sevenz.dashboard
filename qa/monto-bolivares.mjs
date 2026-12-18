// La conversion de bolivares a la moneda del libro. Sin red ni base de datos.
//
// Existe porque el dueño teclea bolivares y lo que se guarda es otra cifra: si
// esta cuenta se desvia, nadie lo nota mirando la pantalla — el numero se ve
// razonable igual. Y porque el redondeo con dinero de gente merece una prueba.
import { convertirDesdeBolivares, topeEnBolivares } from "../lib/exchange-rate/monto-en-bolivares.ts";

let fallos = 0;
const check = (nombre, ok, detalle) => {
  if (!ok) fallos++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${nombre}${detalle ? "  — " + detalle : ""}`);
};

const snap = (usd, eur) => ({ ledger: { currency: "USD", rate: { usd, eur } } });
const VIGENTE = snap(832.4883, 968.06734453);
const PREVISTA = snap(842.2067, 977.8777773);

// El caso del reporte, con numeros reales.
const a = convertirDesdeBolivares(45000, "USD", VIGENTE, 3);
check("Bs. 45.000 a la tasa del viernes -> $54,055 (tres decimales desde el 2026-12-17)", a.monto === 54.055, `= ${a.monto}`);
const b = convertirDesdeBolivares(45000, "USD", PREVISTA, 3);
check("Bs. 45.000 a la tasa del lunes -> $53,431", b.monto === 53.431, `= ${b.monto}`);
check("la diferencia son los 62 centimos del reporte (624 milésimas)",
  Math.round((a.monto - b.monto) * 1000) === 624, `${(a.monto - b.monto).toFixed(3)}`);

// Euros usan SU tasa, no la del dolar. Confundirlas es el fallo que este
// producto ya cometio dos veces con la moneda.
const e = convertirDesdeBolivares(45000, "EUR", VIGENTE, 3);
check("euros usan la tasa del euro", Math.abs(e.monto - 45000 / 968.06734453) < 0.01, `= ${e.monto}`);
check("euros y dolares dan cifras distintas", e.monto !== a.monto);

// Rounding to three decimals (dollars and euros since the owner's decision of 2026-12-17), up and down.
check("redondea hacia arriba", convertirDesdeBolivares(1000, "USD", snap(3, 3), 3).monto === 333.333);
check("redondea hacia abajo", convertirDesdeBolivares(2000, "USD", snap(3, 3), 3).monto === 666.667);

// Lo tecleado queda anotado tal cual, que es el respaldo en una disputa.
check("guarda los bolivares tecleados", a.entryAmount === 45000 && a.entryCurrency === "VES");

// Sin tasa no se puede convertir, y aqui NO se sigue adelante: el monto entero
// depende de ella.
const sinTasa = convertirDesdeBolivares(45000, "USD", { ledger: null }, 3);
check("sin tasa -> rechaza con un mensaje", "error" in sinTasa, sinTasa.error?.slice(0, 48));

// Una cantidad que no llega a un centimo no es un movimiento.
const cero = convertirDesdeBolivares(0.001, "USD", VIGENTE, 3);
check("monto que redondea a cero -> rechaza", "error" in cero);


// -- El tope de un abono, en bolivares -----------------------------------
//
// La propiedad que importa no es la cifra: es que el tope que se ENSENA se
// pueda TECLEAR. El dueno que quiere saldar la deuda entera copia ese numero,
// y si al volver a dolares sale un centimo por encima, el servidor lo rechaza
// y el formulario habra ensenado un tope que el mismo no acepta.
const TASA = { usd: 832.4883, eur: 968.06734453 };

for (const deuda of [55, 0.01, 1, 12.34, 240.24, 999.99, 1000]) {
  const tope = topeEnBolivares(deuda, "USD", TASA);
  const vuelta = convertirDesdeBolivares(tope, "USD", { ledger: { currency: "USD", rate: TASA } }, 3);
  const monto = "error" in vuelta ? null : vuelta.monto;
  check("el tope de $" + deuda + " se puede teclear entero",
    monto !== null && monto <= deuda, "Bs. " + tope + " -> $" + monto);
  check("y no se queda corto por mas de un centimo ($" + deuda + ")",
    monto !== null && deuda - monto <= 0.01, "faltan " + (deuda - (monto ?? 0)).toFixed(4));
}

// Euros con la tasa del euro, no con la del dolar.
check("el tope en euros usa la tasa del euro",
  // Floored to four decimals since 2026-11-17: bolivars carry four (`BS_DECIMALS`).
  topeEnBolivares(10, "EUR", TASA) === Math.floor(10 * TASA.eur * 10_000) / 10_000,
  "= " + topeEnBolivares(10, "EUR", TASA));
check("el tope en euros y en dolares no coinciden",
  topeEnBolivares(10, "EUR", TASA) !== topeEnBolivares(10, "USD", TASA));

// Sin tasa no hay tope. Devolver un numero aqui seria inventarse un limite.
check("sin tasa no hay tope", topeEnBolivares(55, "USD", null) === null);
check("con tasa cero tampoco", topeEnBolivares(55, "USD", { usd: 0, eur: 0 }) === null);

// El fallo del reporte: Bs. 100 contra una deuda de $55 es un abono de doce
// centimos y tiene que caber de sobra.
const topeDe55 = topeEnBolivares(55, "USD", TASA);
check("Bs. 100 cabe en una deuda de $55", 100 <= topeDe55, "tope Bs. " + topeDe55);
check("Bs. 200.000 NO cabe en una deuda de $55", 200000 > topeDe55);

console.log(`\n${fallos === 0 ? "TODO EN VERDE" : fallos + " FALLO(S)"}`);
process.exit(fallos === 0 ? 0 : 1);
