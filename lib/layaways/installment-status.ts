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
//   covered = Σ payments that are NOT the initial one + what became a fiado (`charged`)
//
// The initial payment is outside the calendar: the installments were drawn over what was left
// after it (`layawayInstallments`). A fiado left by an early delivery counts as covered: that
// money is no longer owed to the layaway, it is owed to the fiado, and leaving it «Falta» would
// make the shopkeeper chase the same dollars twice.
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

const r2 = (n: number) => Math.round(n * 100) / 100;
const TOLERANCE = 0.005;

export function installmentStatuses({
  installments,
  coveredByCurrency,
  today,
}: {
  // Only the live ones (`superseded_at is null`).
  installments: InstallmentForStatus[];
  // Per currency: non-initial payments + charged.
  coveredByCurrency: Record<string, number>;
  // The business's day (`businessToday`), `YYYY-MM-DD`.
  today: string;
}): InstallmentRowStatus[] {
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
    let left = r2(coveredByCurrency[c] ?? 0);
    for (const i of installments.filter((x) => x.currency === c).sort((a, b) => a.number - b.number)) {
      const taken = Math.min(Math.max(left, 0), i.amount);
      left = r2(left - taken);
      missingOf.set(i, r2(i.amount - taken));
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
    const allPaid = parts.every((p) => p.missing <= TOLERANCE);
    return {
      position: k + 1,
      dueDate,
      parts,
      status: allPaid ? "paid" : dueDate < today ? "overdue" : "on_time",
    };
  });
}
