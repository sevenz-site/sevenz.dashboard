"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { dayInZone, zonaDelNegocio } from "@/lib/format";
import { LAYAWAY_STATUS_LABEL, LAYAWAY_STATUS_TONE } from "@/lib/layaways/book";
import type { LayawayCard } from "@/lib/layaways/cards";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";

// ONE LIVE LAYAWAY AS A CARD (CT-186, stage 5) -- frame 5 (`2424:24240`, the client's profile,
// titled with its date) and frame 22b (`2424:26807`, the list, titled with the client's name).
// One component for both, so the two cannot drift (CLAUDE.md, «Un valor visual que sale en más de
// una pantalla NACE en un componente»).
//
// THE WHOLE CARD OPENS THE DETAIL, except «Entregar», which is a link of its own: a button inside a
// link is invalid HTML and, on a phone, the tap would navigate twice. So the card is a box holding
// two links, not one link holding a button.
//
// «ENTREGAR» OPENS THE DETAIL WITH ITS DELIVERY SHEET ALREADY OPEN (`?entregar=1`). The sheet needs
// the whole layaway -- lines, payments, the open fiados -- which only the detail reads, and the
// paused-account refusal lives there too. Building a second delivery path here would be a second
// copy of a flow that moves stock and money.
//
// «FALTA PARA RETIRAR» CARRIES ITS PERCENTAGE, which frames 5 and 22b do not draw: the owner's rule
// of 2026-12-03 (CLAUDE.md, «En el apartado, todo monto va con su porcentaje», «Lo mismo para
// "Abonado" y lo que falta»), and the detail already writes it that way. Said in the stage 5
// report so the frames can follow.
export function ApartadoTarjeta({
  card,
  country,
  titulo,
  desde,
}: {
  card: LayawayCard;
  country: string | null;
  // «fecha»: «Apartado · 1 dic 2026» (frame 5). «cliente»: «Luis Pérez» (frame 22b).
  titulo: "fecha" | "cliente";
  // Where the detail's back arrow returns to. `lista`: `/apartados`; none: the client.
  desde?: "lista";
}) {
  const usdEur = useUsdEurDecimals();
  const words = layawayWords(country);
  const href = `/apartados/${card.id}${desde ? `?desde=${desde}` : ""}`;
  const pagado = card.status === "paid_to_deliver";
  const productos = card.products.map((p) => `${p.name} (${formatCantidad(p.quantity)})`).join(", ");

  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
      <Link href={href} className="flex flex-col gap-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-center justify-between gap-2">
          <span className={titulo === "cliente" ? "min-w-0 truncate text-base font-medium" : "min-w-0 truncate text-sm font-medium"}>
            {titulo === "cliente"
              ? card.clientName
              : `${words.noun} · ${dayLabel(dayInZone(card.createdAt, zonaDelNegocio(country)), true)}`}
          </span>
          <ChipConTono tono={LAYAWAY_STATUS_TONE[card.status]}>{LAYAWAY_STATUS_LABEL[card.status]}</ChipConTono>
        </span>
        {productos ? <span className="text-xs text-muted-foreground">{productos}</span> : null}
        <span className="flex items-start justify-between gap-3">
          <span className="shrink-0 text-xs text-muted-foreground">Falta para retirar</span>
          <span className="text-right text-sm font-semibold tabular-nums">
            {card.remaining.length === 0
              ? "Nada"
              : card.remaining.map((r, i) => (
                  <span key={r.currency} className="whitespace-nowrap">
                    {i > 0 ? " y " : null}
                    {formatPriceAmount(r.amount, r.currency as PriceCurrency, usdEur)}
                    <span className="font-normal text-muted-foreground"> ({percentLabel(r.amount, r.total)})</span>
                  </span>
                ))}
          </span>
        </span>
        <span className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">Fecha límite</span>
          {/* Paid: there is no deadline left to meet, the frame writes a dash. */}
          <span className="text-sm tabular-nums">{pagado ? "—" : dayLabel(card.deadline, true)}</span>
        </span>
      </Link>
      {pagado ? (
        <Button asChild variant="outline" className="h-10 w-full text-base">
          <Link href={`/apartados/${card.id}?entregar=1${desde ? `&desde=${desde}` : ""}`}>Entregar</Link>
        </Button>
      ) : null}
    </div>
  );
}
