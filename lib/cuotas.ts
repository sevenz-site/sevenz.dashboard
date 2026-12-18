// WHEN EACH CUOTA FALLS DUE, AND FOR HOW MUCH.
//
// ONE FORMULA, THREE PLACES. The deadline of cuota `k` out of `n` is
//
//     created_at + plazo_dias * (k / n) days
//
// and that exact expression is what migration `118` uses to decide whether a
// client reads "Plazo vencido", what migration `120` uses to decide the day a
// client's WhatsApp reminder goes out, and what this function uses to print
// the dates on screen. They have to be the same expression, not three that
// agree today: a screen promising the 19th while the badge turns red on the
// 18th is the product arguing with itself about money.
//
// NO ROUNDING OF THE DAY COUNT, on purpose. 7 days in 2 cuotas is 3,5 days,
// so the first one falls due half a day in. Rounding that to 4 days here --
// which was the first thing written, and wrong -- would have moved the printed
// date a whole day away from the moment the ledger actually judges.
//
// WHAT THIS DOES NOT KNOW IS WHAT IS PAID. It describes the agreement, not its
// state: the amounts are the split, not what is outstanding. Marking a cuota
// as covered needs the FIFO queue that lives in `client_summary_all`, and a
// "Vencida" printed on a cuota the client actually paid would be worse than no
// label at all. See `CT-89` in PENDIENTES.md.

import { roundMoney, widenDecimals } from "@/lib/money/decimals";

export type Cuota = {
  /** 1-based, as the owner counts them. */
  numero: number;
  fecha: Date;
  monto: number;
};

/**
 * How many days after the fiado cuota `k` of `n` falls due. The TypeScript copy of
 * `public.cuota_due_days` (migration 257), operand for operand: the day set by hand when there
 * is one, otherwise `plazoDias * k / n`, with no rounding.
 *
 * `cuotaDays` is `movements.cuota_days`. Owner's decision of 2026-12-11 for a date typed after
 * the term: «sí, y el plazo pasa a ser el día 40», so the last manual day IS `plazoDias` and
 * every reader that only knows the whole term stays right.
 */
export function cuotaDueDays({
  cuotaDays,
  plazoDias,
  k,
  n,
}: {
  cuotaDays?: readonly number[] | null;
  plazoDias: number;
  k: number;
  n: number;
}): number {
  return cuotaDays?.[k - 1] ?? (plazoDias * k) / n;
}

/**
 * The rule of a valid list of manual days, the same one the database enforces with
 * `movements_cuota_days_check`: one whole day per cuota, the first at least day 1, each later
 * than the one before, and the last equal to the term. `null` (no manual dates) is valid.
 * A screen should refuse a bad list with a message of its own; the CHECK is the last line.
 */
export function areValidCuotaDays(
  cuotaDays: readonly number[] | null | undefined,
  cuotas: number | null,
  plazoDias: number | null,
): boolean {
  if (cuotaDays == null) return true;
  if (cuotas == null || plazoDias == null) return false;
  if (cuotaDays.length !== cuotas) return false;
  for (let i = 0; i < cuotaDays.length; i++) {
    const day = cuotaDays[i];
    if (!Number.isInteger(day)) return false;
    if (i === 0 ? day < 1 : day <= cuotaDays[i - 1]) return false;
  }
  return cuotaDays[cuotaDays.length - 1] === plazoDias;
}

export function calcularCuotas({
  createdAt,
  plazoDias,
  cuotas,
  amount,
  cuotaDays,
  currency,
}: {
  createdAt: string;
  plazoDias: number;
  cuotas: number;
  amount: number;
  /** `movements.cuota_days`: the day of each cuota when set by hand. Absent = the formula. */
  cuotaDays?: readonly number[] | null;
  /**
   * The fiado's currency (`null` = pesos). It decides the precision of the split: three
   * decimals in dollars and euros since the owner's decision of 2026-12-17. Optional only so the
   * callers written before it keep compiling; left out, the split rounds to two as it always did.
   */
  currency?: string | null;
}): Cuota[] {
  const inicio = new Date(createdAt).getTime();

  // THE LAST ONE ABSORBS THE REMAINDER. 100 in 3 cuotas is 33,33 + 33,33 +
  // 33,34, not three times 33,33 -- which would add up to 99,99 and leave the
  // owner looking for a cent that was never missing.
  //
  // TWO DECIMALS WHATEVER THE BUSINESS CHOSE, three only when the fiado itself has a third one.
  // The split is not stored: every screen, the client's link and the WhatsApp notice work it out
  // again. Tied to the option, a fiado of $10 in 3 already paid $3,33 + $3,33 would grow a debt
  // of $0,003 per cuota the day the shopkeeper moves to three, and read «Plazo vencido» for it.
  // Tied to the amount, it can never move. (From 2026-12-17 to the 18th, v0.20.0, it was 3,333.)
  const decimals = widenDecimals(2, [amount]);
  const base = roundMoney(amount / cuotas, currency, decimals);

  return Array.from({ length: cuotas }, (_, i) => {
    const numero = i + 1;
    // ONLY THE DATE MOVES with manual days. The amounts below stay the equal split.
    const dias = cuotaDueDays({ cuotaDays, plazoDias, k: numero, n: cuotas });
    return {
      numero,
      fecha: new Date(inicio + dias * 86_400_000),
      monto:
        numero === cuotas
          ? roundMoney(amount - base * (cuotas - 1), currency, decimals)
          : base,
    };
  });
}
