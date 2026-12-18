// THE STATE OF EACH INSTALLMENT OF A LAYAWAY (CT-186, stage 4): the «Estado» column of «Próximas
// cuotas» (frames 3, 18 and 19).
//
// ONE FUNCTION FOR BOTH FACES (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en
// un componente»): the owner's detail now, the customer's link in stage 6. The decision lives
// here; the chip only paints it.
//
// HOW MONEY MEETS INSTALLMENTS, per currency, in installment order. The walk of
// `change_layaway_deadline` (migration 237) counts payments only, not `charged`: so after an
// early delivery a chip here can read «Pagado» while the deadline change does not keep that
// installment. The deadline sheet previews with the server's walk, not with these chips.
//
//   covered = Σ live installments − what is still missing (`book.remaining`)
//
// Said the other way round: what is missing sits on the LAST installments, so the «Falta» of the
// rows always adds up to «Falta para retirar». Until 2026-12-09 this was «payments after the
// initial one + charged», which is the same number while the calendar is the one drawn at
// creation (it spreads total − initial, and a fiado from an early delivery is money no longer
// owed to the layaway). It stops being the same after a deadline change that follows an early
// delivery: `change_layaway_deadline` re-spreads total − charged − initial, so `charged` was
// subtracted twice and the rows owed less than the layaway. Invisible while the table showed
// whole installments; not once it shows what is left of each one (below).
//
// WHAT IS LEFT OF EACH INSTALLMENT is what the screens show, not its whole amount. Owner's
// decision of 2026-12-09, «Mostrar lo que queda de la cuota»: Luisa owed $1,50 of a $4,50
// installment and her link said «Próxima cuota 5 ene · $4,50», so she could pay $4,50, or be
// charged it. `missing` is that figure; `amount` stays for the «de $4,50» next to it.
//
// A ROW IS A DATE, not a number. The calendar is stored per currency, and after a deadline change
// each currency is renumbered after its own kept installments, so «3» can be two different dates
// in dollars and euros. Grouping by date keeps «12 dic · $10,00 y €3,75» on one row, as the frames
// draw it, and N° is the row's position.
//
//   paid      every currency of that date is covered            → «Pagado» (green)
//   overdue   the date has passed and something is missing      → «Falta €3,75» (amber, never
//                                                                  «Crítico»: owner's decision)
//   on_time   the date has not come, whatever has been paid     → «Dentro del plazo» (blue)
//
// No imports, so `qa/` can load it.

export type InstallmentForStatus = { number: number; dueDate: string; currency: string; amount: number };

export type InstallmentRowStatus = {
  position: number;
  dueDate: string;
  // Per currency: USD, EUR, COP.
  parts: { currency: string; amount: number; missing: number }[];
  status: "paid" | "overdue" | "on_time";
};

// Per-currency rounding, owner's decision of 2026-12-17: dollars and euros 3 decimals, pesos 2.
// The same as `layawayRound`/`layawayTolerance` in `./book`, copied because this file has no
// imports (`qa:cuotas-apartado` loads it with plain Node, no alias or extension hooks).
const decimalsOf = (c: string) => (c === "USD" || c === "EUR" ? 3 : 2);
const round = (n: number, c: string) => Math.round(n * 10 ** decimalsOf(c)) / 10 ** decimalsOf(c);
const toleranceOf = (c: string) => 0.5 / 10 ** decimalsOf(c);

export function installmentStatuses({
  installments,
  remainingByCurrency,
  today,
}: {
  // Only the live ones (`superseded_at is null`).
  installments: InstallmentForStatus[];
  // Per currency: what is still missing, `book.remaining` (total − charged − every payment).
  remainingByCurrency: Record<string, number>;
  // The business's day (`businessToday`), `YYYY-MM-DD`.
  today: string;
}): InstallmentRowStatus[] {
  // 0. What covers each currency's calendar (see the header), never below zero.
  const coveredByCurrency: Record<string, number> = {};
  for (const i of installments) coveredByCurrency[i.currency] = round((coveredByCurrency[i.currency] ?? 0) + i.amount, i.currency);
  for (const c of Object.keys(coveredByCurrency)) {
    coveredByCurrency[c] = Math.max(0, round(coveredByCurrency[c] - (remainingByCurrency[c] ?? 0), c));
  }

  // 1. Per currency, walk the installments in number order and give each what the money reaches.
  const missingOf = new Map<InstallmentForStatus, number>();
  // Dollars, then euros, then pesos, as every other money list of the app and as frame 3 writes
  // the row («$10,00 y €3,75»). Taking them in the order the rows arrive wrote «€2,60 y $1,50»
  // when the database returned the euro installment first (seen at 375px on 2026-12-04).
  const ORDER = ["USD", "EUR", "COP"];
  const currencies = [...new Set(installments.map((i) => i.currency))].sort(
    (a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99),
  );
  for (const c of currencies) {
    let left = round(coveredByCurrency[c] ?? 0, c);
    for (const i of installments.filter((x) => x.currency === c).sort((a, b) => a.number - b.number)) {
      const taken = Math.min(Math.max(left, 0), i.amount);
      left = round(left - taken, c);
      missingOf.set(i, round(i.amount - taken, c));
    }
  }

  // 2. One row per date.
  const dates = [...new Set(installments.map((i) => i.dueDate))].sort();
  return dates.map((dueDate, k) => {
    const parts = currencies.flatMap((c) =>
      installments
        .filter((i) => i.dueDate === dueDate && i.currency === c)
        .map((i) => ({ currency: c, amount: i.amount, missing: missingOf.get(i) ?? i.amount })),
    );
    const allPaid = parts.every((p) => p.missing <= toleranceOf(p.currency));
    return {
      position: k + 1,
      dueDate,
      parts,
      status: allPaid ? "paid" : dueDate < today ? "overdue" : "on_time",
    };
  });
}
