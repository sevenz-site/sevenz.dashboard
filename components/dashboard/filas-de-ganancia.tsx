import { NOMBRE_DE_MONEDA } from "@/components/dashboard/detail-rows";
import { Fragment } from "react";
import { FilaDeTotal } from "@/components/dashboard/fila-de-total";
import {
  formatLedgerAmount,
  type LedgerDisplay,
} from "@/lib/exchange-rate/movement-display";
import { roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import type { TotalDeMoneda } from "@/lib/reports/transaction-profit";
import { libroDeVenta } from "@/lib/ventas-de-contado";

// THE SALE'S PROFIT: ONE ROW PER CURRENCY, FOR EVERY OWNER SCREEN THAT SHOWS A
// TRANSACTION.
//
// ===========================================================================
// WHY THIS IS A COMPONENT AND NOT A BLOCK INSIDE A PAGE
//
// Because it was a block inside a page, and that is exactly what went wrong.
//
// The owner asked for two things on 2026-12-10, cost and profit per product and
// the profit of the whole sale. Both were built, in `e094a880`. The per-product
// half went into `ProductosDelMovimiento`, a component BOTH owner screens
// mount, so it reached both by passing one prop. The sale's total was written
// inline inside `DetalleDeTransaccion`, which the cash-sale screen
// (`/transacciones/venta/[saleId]/[moneda]`) does not mount at all -- so it
// never reached it, and nothing said so:
//
//   · TypeScript does not complain about a returned property nobody reads, and
//     `ganancia.totales` sat computed and unused on that page for six days.
//   · The `qa/` suites read data as the service role; none of them looks at a
//     screen to see whether a row was drawn.
//   · Figma did not ask either: the only «De contado» frame in the file is
//     `2625:26628`, still at V9, while every V12 frame carrying profit is a
//     fiado or a client screen. A review against the frames had nothing to miss.
//
// The owner found it in production on 2026-12-17 and asked for it everywhere:
// *«La ganancia de la venta debe estar en todos los frames de las transacciones
// tal cual está en los frames»*.
//
// So it lives here, and the rule it answers is already in `CLAUDE.md`: «Un
// valor visual que sale en más de una pantalla NACE en un componente». The next
// screen that needs it imports this; it does not copy the rows.
//
// ===========================================================================
// THE THREE DECISIONS IT CARRIES, so no caller can disagree with another
//
// 1. ONE ROW PER CURRENCY AND NEVER A SUM. Dollars and euros are two ledgers,
//    the rule of the whole app. Owner, 2026-12-10: *«Muestra solo la moneda de
//    la venta, ambas monedas si la venta incluyó ambas monedas»*.
// 2. WITH TWO LEDGERS THE ROW SAYS WHICH, with the name the rest of the sheet
//    uses («Dólares»), not the ISO code -- the same wording as «Resumen de
//    compra en Dólares» right above it.
// 3. AN INCOMPLETE TOTAL SAYS SO instead of showing a bare figure. A line with
//    no cost adds no profit, so the total comes out lower than the real one and
//    nothing else would give it away.
//
// `totales` already arrives empty when there is nothing to draw: a transaction
// with no sale behind it, or a currency with nothing sold in it
// (`gananciaDeLaTransaccion`). This returns null for that, so a caller never
// has to guard it.
export function FilasDeGanancia({
  totales,
  ledger,
  usdEur,
}: {
  totales?: TotalDeMoneda[] | null;
  ledger: LedgerDisplay | null;
  // The decimals of THIS sale (`recordDecimals`), the ones its lines and its total are written
  // with on the same screen. A worked-out figure, so it is rounded before it is written.
  usdEur: UsdEurDecimals;
}) {
  if (!totales || totales.length === 0) return null;
  return (
    <>
      {totales.map((t) => {
        const moneda = libroDeVenta(t.currency);
        // SOLD BELOW COST: the word changes and so does the colour, never a
        // minus in front of «Ganancia». Owner's decision of 2026-12-17:
        // *«deja la pérdida en rojo»*, asked of the per-product line; this row
        // follows it because the two are the same figure at two scales, and a
        // total reading «Ganancia −$0,85» above lines that already say
        // «Pérdida» would contradict them on the same screen.
        //
        // The red is `--destructive`, which `globals.css` reserves for money
        // going out («El dinero que sale usa --destructive») -- the same one
        // this row already uses for `tono="debe"`.
        const perdida = t.ganancia < 0;
        const nombre = perdida ? "Pérdida" : "Ganancia";
        // NOT ONE PRODUCT OF THIS BOOK HAS A COST: the figure goes away. Owner's
        // decision of 2026-12-17, shown the case: a sale of $3,05 whose two
        // products had no cost read «Ganancia de la venta $0,00», which says
        // «you earned nothing» when the truth is «nobody can tell». The
        // shopkeeper acts on that: he drops the price of something that was
        // paying him fine.
        //
        // HOW IT IS KNOWN, AND WHEN THAT STOPS WORKING. Nothing was spent on
        // costs (`t.costo === 0`) while lines went uncosted, so there is no
        // cost anywhere to work from. That reading holds ONLY while a cost of
        // zero is impossible -- `app/(app)/productos/actions.ts` rejects it
        // today with «El costo tiene que ser mayor que cero». The owner agreed
        // on 2026-12-17 to open that door in a task of its own (*«al cerrar esto
        // vamos con costo $0»*), and the day it opens THIS LINE IS WRONG: a sale
        // of donated lemons, costing zero for real and earning the full price,
        // would look exactly like a sale nobody costed. Whoever does that task
        // has to count the lines with and without a cost here instead of
        // looking at the total.
        const nadaConCosto = t.costo === 0 && t.lineasSinCosto > 0;
        return (
          <Fragment key={t.currency}>
            <FilaDeTotal
              rotulo={
                totales.length > 1 && moneda
                  ? `${nombre} en ${NOMBRE_DE_MONEDA[moneda]}`
                  : `${nombre} de la venta`
              }
              cifra={
                nadaConCosto
                  ? "No calculable"
                  : formatLedgerAmount(roundMoney(Math.abs(t.ganancia), moneda, usdEur), moneda, ledger, usdEur)
                      .primary
              }
              bolivares={null}
              moneda={moneda}
              tono={perdida ? "debe" : "neutro"}
            />
            {/* WHAT «PARTIAL» MEANS, SPELLED OUT, AND ON ITS OWN FULL-WIDTH LINE.
              Owner's wording of 2026-12-17: *«en ganancia de venta "Ganancia
              parcial, algunos productos no poseen costos registrados"»*.

              IT DOES NOT GO THROUGH `bolivares`, WHICH IS WHERE IT STARTED.
              That slot sits in the row's right-hand column, and the row is a
              `justify-between` whose label has no `shrink-0`: a sentence this
              long squeezed «Pérdida de la venta» into three stacked words on
              a phone. Measured at 375px on 2026-12-17. A caveat about the whole
              figure belongs under the whole row anyway, not beside the number. */}
            {t.lineasSinCosto > 0 ? (
              <div className="text-xs leading-4 text-muted-foreground">
                {nadaConCosto
                  ? "Ningún producto de esta venta tiene costo registrado"
                  : "Ganancia parcial, algunos productos no poseen costos registrados"}
              </div>
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}
