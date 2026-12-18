import { convertedMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import type { MovementRateSnapshot } from "@/lib/exchange-rate/resolve-movement-rate";
import type { LedgerCurrency } from "@/lib/types";

// Convierte lo que el dueño tecleó en bolívares al monto que se guarda.
//
// POR QUÉ. El cliente paga en bolívares y la deuda vive en dólares o en euros.
// Hasta ahora el dueño tenía que hacer esa división de cabeza —o salirse a la
// calculadora— para saber qué cifra teclear, y cualquier error en esa cuenta es
// dinero suyo.
//
// LO QUE NO CAMBIA: el libro sigue siendo en dólares o en euros. Los bolívares
// son una forma de ESCRIBIR el monto, nunca una tercera moneda donde se guarde
// una deuda. Si eso cambiara, `recalc_client_running_balance` tendría que
// agrupar por una moneda más y los saldos de todo el mundo se partirían en dos.
//
// Y queda constancia de las dos cifras: entry_amount guarda los bolívares que
// se tecleraron y entry_currency dice 'VES'. Esas columnas existen desde la 022,
// cuyo propio comentario dice que guardar lo que el dueño tecleó "es el
// respaldo más defendible en una disputa que una cifra derivada después". Se
// construyeron para esto.
export type MontoConvertido = {
  // Lo que se guarda en `amount`, en la moneda del libro.
  monto: number;
  // Lo que se guarda en `entry_amount`: los bolívares tal cual se escribieron.
  entryAmount: number;
  entryCurrency: "VES";
};

// Dos decimales, redondeo normal. Bs. 45.000 entre 832,4883 da 54,0487… y se
// guarda 54,05.
//
// Se descartó redondear "siempre a favor del dueño" —hacia abajo en un abono,
// hacia arriba en un fiado— porque la misma división daría resultados distintos
// según el tipo de movimiento, y eso es imposible de explicarle a un cliente
// que rehace la cuenta. El resumen del formulario muestra los céntimos antes de
// guardar, así que el dueño los ve y puede ajustar el monto si no le cuadran.
export function convertirDesdeBolivares(
  bolivares: number,
  destino: LedgerCurrency,
  snapshot: MovementRateSnapshot,
  usdEur: UsdEurDecimals,
  // What is owed, when this pays a debt (`convertedMoney`).
  owed = 0,
): MontoConvertido | { error: string } {
  const tasa = snapshot.ledger?.rate;
  const porUnidad = destino === "USD" ? tasa?.usd : tasa?.eur;

  // Sin tasa no hay conversión posible, y aquí no se puede seguir adelante como
  // en el resto del formulario: el monto ENTERO depende de ella. Un fiado en
  // dólares sin tasa se guarda bien porque la cifra la escribió el dueño; uno
  // tecleado en bolívares sin tasa no tiene ninguna cifra que guardar.
  if (!porUnidad || porUnidad <= 0) {
    return {
      error:
        "No pudimos consultar la tasa del BCV, así que no podemos pasar los bolívares a " +
        (destino === "USD" ? "dólares" : "euros") +
        ". Escribe el monto en " +
        (destino === "USD" ? "dólares" : "euros") +
        " o vuelve a intentarlo en un momento.",
    };
  }

  const monto = bolivaresEnLibro(bolivares, destino, { usd: tasa?.usd ?? 0, eur: tasa?.eur ?? 0 }, usdEur, owed) ?? 0;

  // Una cantidad de bolívares tan pequeña que no llega a un céntimo dejaría un
  // movimiento de cero, que no es un movimiento. Se rechaza en vez de guardarlo.
  if (monto <= 0) {
    return { error: "El monto es demasiado pequeño para registrarlo. Revisa la cifra." };
  }

  return { monto, entryAmount: bolivares, entryCurrency: "VES" };
}

// El tope de un abono, expresado en bolívares.
//
// POR QUÉ EXISTE, y es un fallo que estuvo en producción. La deuda vive en
// dólares y el formulario comparaba el tope contra la cifra tecleada fuera cual
// fuera su moneda: con una deuda de $55, escribir "Bs. 100" —doce céntimos—
// daba error, porque 100 es mayor que 55. Un abono legítimo rechazado por
// comparar bolívares con dólares.
//
// HACIA ABAJO, no al redondeo normal. El tope no es solo un número que se
// enseña: es un número que el dueño COPIA cuando quiere saldar la deuda entera.
// Redondeado hacia arriba, esos bolívares vuelven a dólares un céntimo por
// encima de lo que se debe y el servidor los rechaza — el formulario habría
// enseñado un tope que él mismo no acepta. Hacia abajo el peor caso es quedar
// un céntimo corto, que es un saldo de $0,01 y no un abono rechazado.
export function topeEnBolivares(
  deuda: number,
  destino: LedgerCurrency,
  tasa: { usd: number; eur: number } | null | undefined,
): number | null {
  const porUnidad = destino === "USD" ? tasa?.usd : tasa?.eur;
  if (!porUnidad || porUnidad <= 0) return null;
  // Four decimals since 2026-11-17 (`BS_DECIMALS`), still DOWN for the same reason.
  return Math.floor(deuda * porUnidad * 10_000) / 10_000;
}

/**
 * Bolívares in a ledger currency, NOT ROUNDED: for the split of a payment, which rounds each line
 * itself knowing what its fiado owes (`lib/abonos/reparto.ts`). Never for a figure to show or keep.
 */
export function bolivaresCrudos(
  bolivares: number,
  destino: LedgerCurrency,
  rates: { usd: number; eur: number },
): number | null {
  const porUnidad = destino === "USD" ? rates.usd : rates.eur;
  return Number.isFinite(bolivares) && porUnidad > 0 ? bolivares / porUnidad : null;
}

/**
 * Typed bolívares in a ledger currency, rounded to the cent the ledger keeps. Null without a rate.
 *
 * THE ONE FORMULA, for the screen and for the server. The sale with no product typed in bolívares
 * (2026-12-17) shows «Guardar en dólares · $10,63» before saving and the server converts again
 * when it saves; two formulas written apart would drift the day one of them is corrected, and the
 * row the owner tapped would no longer be the figure kept. `convertirDesdeBolivares` uses it too.
 */
export function bolivaresEnLibro(
  bolivares: number,
  destino: LedgerCurrency,
  rates: { usd: number; eur: number },
  usdEur: UsdEurDecimals,
  // What is owed, when this pays a debt: its exact bolívares must clear it (`convertedMoney`).
  owed = 0,
): number | null {
  const porUnidad = destino === "USD" ? rates.usd : rates.eur;
  if (!Number.isFinite(bolivares) || !porUnidad || porUnidad <= 0) return null;
  // At the two or three decimals the business chose (2026-12-18): Bs. 10.000 at 940,7704 is
  // $10,63 at two and $10,630 at three.
  return convertedMoney(bolivares / porUnidad, owed, destino, usdEur);
}
