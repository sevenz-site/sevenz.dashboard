// THE INSTALLMENT CALENDAR OF A LAYAWAY (CT-186), one row per installment and per currency.
//
// Frame 1: «Lo que falta se reparte en cuotas iguales, en cada moneda.» What is left after the
// initial payment, per currency, split in `count` equal parts; the last one absorbs the cents,
// like `lib/cuotas.ts` («100 en 3 cuotas es 33,33 + 33,33 + 33,34»).
//
// THE DATES ARE STORED, NOT DERIVED (APARTADO-PLAN, «Cambiar fecha límite»): a later change of
// deadline must not move the installments already paid, so the calendar is written once, here,
// and `layaway_installments.due_date` is a date. Installment k of n falls `round(days · k / n)`
// days after today, and the last one on the deadline itself. Rounding to whole days is the
// difference with the fiado's formula (which keeps fractions because it compares timestamps):
// a date column has no half day.
//
// No imports, so `qa/` can load it.

export type InstallmentRow = { number: number; due_date: string; currency: string; amount: number };

function addDays(isoDay: string, n: number): string {
  const [y, m, d] = isoDay.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// IN CENTS, AND IN THOUSANDTHS ONLY WHEN WHAT IS LEFT HAS ONE. The amount decides, never the
// business's option of two or three decimals: the same rule as the fiado's cuotas (`lib/cuotas.ts`,
// 2026-12-18), so the two calendars split alike and neither moves when the option changes. The
// same test as `widenDecimals` (lib/money/decimals.ts), written out because this file has no imports.
function unitsPerWhole(currency: string, amount: number): number {
  if (currency !== "USD" && currency !== "EUR") return 100;
  return Math.round(Math.abs(amount) * 1000) % 10 === 0 ? 100 : 1000;
}

export function layawayInstallments({
  today,
  days,
  count,
  remaining,
}: {
  // The business's day today (`businessToday`), not the server's.
  today: string;
  // The deadline is `today + days`.
  days: number;
  count: number;
  // What is left per currency after the initial payment.
  remaining: Record<string, number>;
}): InstallmentRow[] {
  const rows: InstallmentRow[] = [];
  for (const [currency, amount] of Object.entries(remaining)) {
    const f = unitsPerWhole(currency, amount);
    const total = Math.round(amount * f);
    if (total <= 0) continue;
    // EDGE: fewer cents than installments ($0,02 in 4). Equal parts of zero would leave rows of
    // $0,00, which the table refuses (amount > 0). So that currency gets one installment per
    // cent at most -- a case of a few cents, not a decision anybody will notice.
    const n = Math.min(count, total);
    // Rounded like `lib/cuotas.ts` ($20 in 3: 6,67 + 6,67 + 6,66), so the two calendars split
    // alike. When rounding up would leave the last one at zero or less (9 cents in 6), down.
    const rounded = Math.round(total / n);
    const base = total - rounded * (n - 1) > 0 ? rounded : Math.floor(total / n);
    for (let k = 1; k <= n; k++) {
      rows.push({
        number: k,
        due_date: addDays(today, k === n ? days : Math.round((days * k) / n)),
        currency,
        amount: (k === n ? total - base * (n - 1) : base) / f,
      });
    }
  }
  return rows;
}
