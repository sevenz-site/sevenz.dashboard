import { tidyMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ChipDeEstado } from "@/components/dashboard/chip-de-estado";
import { TARJETA, TITULO_DE_SECCION } from "@/components/dashboard/detail-rows";
import { NOMBRE_DE_MONEDA } from "@/components/dashboard/detail-rows";
import { formatBs, conHoy, roundBs } from "@/lib/exchange-rate/format";
import { formatLedgerAmount, type LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import { Fecha } from "@/components/fecha";
import { FilaDeTotal } from "@/components/dashboard/fila-de-total";
import { estadosDelFiado, type EstadoDelPlazo } from "@/lib/estado-del-plazo";
import type { PriceCurrency } from "@/lib/products/price";
import type { LedgerCurrency, MovementCurrencyCode } from "@/lib/types";

// «RESUMEN DE ABONO» -- screen «Abono V9», frame `1864:15646`, section
// `1864:15660`. Owner's request of 2026-10-30: an abono split across several
// fiados is ONE transaction, so its detail shows the whole split.
//
// ===========================================================================
// WHAT THE FRAME CHANGED, ALL OF IT FOR EVERY ABONO
//
// It replaces the boxed summary of frame `1580:11677` for every abono, split or
// not -- one layout, so a single abono is just a split with one row:
//
//   · NO BOX. The section is separated by a top border and its title is 16
//     semibold. «Tipo» lived inside it, under the title, until 2026-11-04: it
//     went back under «Fecha», in `DetalleDeTransaccion` (frame «Abono V10»).
//   · «Abonó a fiado» (one row with the fiado's products) becomes «Fiados a
//     los que abonó», one row per fiado: the fiado's date, how this part of the
//     payment arrived against that fiado's term, the part, and its bolivars.
//   · NO «Total por cobrar» AND NO PLAZO TABLE. The owner removed them from the
//     frame on 2026-10-30 while this was being built (read twice: present at
//     the first read of `1864:15660`, gone at the second). Both made sense for
//     ONE fiado -- they were that fiado's -- and mean nothing for four. The
//     book's balance is still on the history card and on the client's page.
//
//     «TOTAL POR COBRAR» CAME BACK ON 2026-11-03, and the reason above does not
//     cover it, which is why it could: the owner asked for it under «Abonó»,
//     «tal cual, con la misma UI que en el detalle del fiado», and it is now
//     the BOOK's balance after this abono -- the history card's «Por cobrar»
//     -- not one fiado's. That figure means the same with one fiado or four.
//     The plazo table stays out.
//
// ===========================================================================
// THE CHIP ON «Abonó»: ONLY WHEN THERE IS ONE FIADO
//
// Owner's answer of 2026-10-30, asked with the case on the table: with four
// fiados, one part can arrive on time and another late, so a single chip on the
// total would summarise something that has no single answer. A split shows no
// chip there; each row carries its own. A single abono keeps the chip it had.
//
// THE ROW'S DATE IS THE FIADO'S, not the abono's (also asked): all the rows of
// a split share the abono's date, so that date would identify nothing. The
// grey «Al día de la compra» chip of the frame's first row is a sample copied
// from the fiado's «Abonos relacionados» list and is not drawn here.
//
// ===========================================================================
// THE BOLIVARS ARE THE TYPED ONES WHEN THERE ARE ANY
//
// CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»: each line of a
// split stores the bolivars typed for it (`entry_amount`), and those are what
// each row shows. The total is their sum, which is the bill itself:
// `registrarAbonoRepartido` refuses a split whose parts do not add up to it.
// Only a line with no typed bolivars falls back to `amount × sealed rate`.

export type PaymentLine = {
  movementId: string;
  amount: number;
  entryCurrency: MovementCurrencyCode | null;
  entryAmount: number | null;
  exchangeRateUsed: number | null;
  // The fiado this line paid. `null` with `fiadoDeleted` false is an abono the
  // FIFO queue spread over the whole balance (everything before migration
  // `126`); with `fiadoDeleted` true, it was directed and that fiado is gone.
  fiado: {
    fecha: string;
    plazoDias: number | null;
    cuotas: number | null;
    cuotaDays?: number[] | null;
    amount: number;
  } | null;
  fiadoDeleted: boolean;
  hrefDelFiado: string | null;
};

function bolivaresDeLaLinea(l: PaymentLine): number | null {
  if (l.entryCurrency === "VES" && l.entryAmount != null) return l.entryAmount;
  if (l.exchangeRateUsed != null) return l.amount * l.exchangeRateUsed;
  return null;
}

// How this line arrived against its fiado's term -- the same function and the
// same inputs the old single-abono chip used, so nothing changes for one row.
function estadoDeLaLinea(
  l: PaymentLine,
  fechaDelAbono: string,
  currency: LedgerCurrency | null,
): EstadoDelPlazo | null {
  if (!l.fiado || l.fiado.plazoDias == null) return null;
  return (
    estadosDelFiado({
      createdAt: l.fiado.fecha,
      plazoDias: l.fiado.plazoDias,
      cuotas: l.fiado.cuotas ?? 1,
      cuotaDays: l.fiado.cuotaDays ?? null,
      amount: l.fiado.amount,
      abonos: [{ fecha: fechaDelAbono, amount: l.amount }],
      currency,
    }).abonos[0] ?? null
  );
}

export function PaymentSummary({
  usdEur,
  createdAt,
  currency,
  ledger,
  lines,
  saldoDelLibro = null,
  encabezado = null,
}: {
  /** Decimals for dollars and euros: the sale's, the layaway's or the business's own. */
  usdEur: UsdEurDecimals;
  createdAt: string;
  currency: LedgerCurrency | null;
  ledger: LedgerDisplay | null;
  lines: PaymentLine[];
  /** What the book owed right after this abono (its last line's
   *  `running_balance`). `null` draws no row. */
  saldoDelLibro?: number | null;
  /** Fecha y tipo, que arma la ficha. Van dentro de la primera tarjeta. */
  encabezado?: ReactNode;
}) {
  // ── LAS FILAS POR LA FECHA DEL FIADO, DEL MÁS VIEJO AL MÁS NUEVO ─────
  //
  // Llegan en el orden en que se escribieron las líneas, que no le dice nada a
  // quien lee: medido en dev el 2026-10-30, un reparto salía «27 oct, 30 sept,
  // 28 oct, 29 oct». Es el mismo orden que el dueño pidió el 2026-10-21 para
  // los abonos dentro de un fiado —*«la más antigua arriba y la más nueva
  // abajo»*— y el mismo en que el reparto los paga. Sin fiado, al final.
  lines = [...lines].sort((a, b) =>
    a.fiado && b.fiado ? a.fiado.fecha.localeCompare(b.fiado.fecha) : a.fiado ? -1 : b.fiado ? 1 : 0,
  );
  // At the ledger's precision (null = pesos, two decimals; dollars and euros three since the
  // owner's decision of 2026-12-17).
  const total = tidyMoney(lines.reduce((sum, l) => sum + l.amount, 0), currency);
  // Bolivars only where the business has them: a Colombian book is `null`.
  const bsPorLinea = currency ? lines.map(bolivaresDeLaLinea) : lines.map(() => null);
  const bsTotal =
    currency && bsPorLinea.every((b) => b != null)
      ? roundBs(bsPorLinea.reduce<number>((sum, b) => sum + (b ?? 0), 0))
      : null;
  const chipArriba = lines.length === 1 ? estadoDeLaLinea(lines[0], createdAt, currency) : null;
  const flag = currency ? (
    <CurrencyFlagIcon currency={currency as PriceCurrency} className="size-4 shrink-0" />
  ) : null;

  return (
    <section className="flex flex-col gap-4">
      <div className={`${TARJETA} gap-1.5`}>
      <h2 className="py-2 text-base font-semibold">
        {`Resumen de abono${currency ? ` en ${NOMBRE_DE_MONEDA[currency]}` : ""}`}
      </h2>

      {/* FECHA Y TIPO, dentro de la tarjeta y bajo el título -- frame
          `2625:26525` («Abono V10»), ajustado por el dueño el 2026-12-11.
          Llegan de fuera porque es la ficha quien los arma: son las mismas dos
          filas que dibuja un fiado, y escribirlas otra vez aquí es como se
          separan dos pantallas que tienen que decir lo mismo. */}
      {encabezado}

      <div className="flex items-center justify-between gap-4 border-y py-4">
        <span className="flex flex-col items-start gap-1">
          <span className="text-xs leading-4 text-muted-foreground">Abonó</span>
          {chipArriba ? <ChipDeEstado estado={chipArriba} /> : null}
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className="flex items-center gap-1 text-base font-semibold tabular-nums text-money-in">
            +{formatLedgerAmount(total, currency, ledger, usdEur).primary}
            {flag}
          </span>
          {bsTotal != null ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatBs(bsTotal)} al día del abono
            </span>
          ) : null}
        </span>
      </div>

      {saldoDelLibro != null
        ? (() => {
            // A credit balance without a minus, explained by the chip: the
            // owner's rule of 2026-10-23, the same as in the fiado's detail.
            const s = formatLedgerAmount(Math.abs(saldoDelLibro), currency, ledger, usdEur);
            return (
              // `border-t-0`: «Abonó» above already ends with a line, and two
              // borders touching read as one thick rule.
              <div className="pb-1 [&>div]:border-t-0">
                <FilaDeTotal
                  rotulo="Total por cobrar"
                  cifra={s.primary}
                  bolivares={s.secondary ? conHoy(s.secondary) : null}
                  moneda={currency}
                  tono={saldoDelLibro > moneyTolerance(currency) ? "debe" : saldoDelLibro < -moneyTolerance(currency) ? "a_favor" : "neutro"}
                  aFavor={saldoDelLibro < -moneyTolerance(currency)}
                />
              </div>
            );
          })()
        : null}

      </div>

      {/* «FIADOS A LOS QUE ABONÓ», EN SU PROPIA TARJETA -- frame `2625:26525`. */}
      <div className={`${TARJETA} gap-1.5`}>
      {/* TÍTULO DE SECCIÓN, en 16 semibold desde el 2026-12-11. Era el rótulo
          pequeño y gris de un dato; el dueño lo señaló como lo que es: el
          título de la tarjeta que lista los fiados. Ver `TITULO_DE_SECCION`. */}
      <p className={`py-2 ${TITULO_DE_SECCION}`}>Fiados a los que abonó</p>
      <ul className="flex flex-col">
        {lines.map((l, i) => {
          const estado = estadoDeLaLinea(l, createdAt, currency);
          const bs = bsPorLinea[i];
          const izquierda = l.fiado ? (
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <span className="text-sm"><Fecha iso={l.fiado.fecha} /></span>
              {estado ? <ChipDeEstado estado={estado} /> : null}
            </span>
          ) : (
            // Without a fiado, the same two sentences the old single row used:
            // the second matters because that money still comes off the
            // balance and nobody sees it unless it is said here.
            <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
              <span className="text-sm">
                {l.fiadoDeleted ? "Un fiado que se eliminó" : "Repartido al saldo total"}
              </span>
              {l.fiadoDeleted ? (
                <span className="text-xs text-muted-foreground">
                  Este abono sigue descontándose del saldo
                </span>
              ) : null}
            </span>
          );
          const derecha = (
            <span className="flex flex-col items-end">
              <span className="flex items-center gap-1 text-sm tabular-nums text-money-in">
                +{formatLedgerAmount(l.amount, currency, ledger, usdEur).primary}
                {flag}
              </span>
              {bs != null ? (
                <span className="text-[10px] font-medium text-muted-foreground tabular-nums">
                  {formatBs(bs)} al día del abono
                </span>
              ) : null}
            </span>
          );
          const clase = `flex items-center gap-2 py-4 ${i > 0 ? "border-t" : ""}`;
          return (
            <li key={l.movementId}>
              {l.fiado && l.hrefDelFiado ? (
                <Link href={l.hrefDelFiado} className={`${clase} transition-colors active:bg-muted/60`}>
                  {izquierda}
                  {derecha}
                  <ChevronRight className="size-6 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              ) : (
                <div className={clase}>
                  {izquierda}
                  {derecha}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      </div>
    </section>
  );
}
