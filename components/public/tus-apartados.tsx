"use client";

// «TUS APARTADOS» ON THE CUSTOMER'S LINK (CT-186, stage 6) -- frame 13 (`2424:24713`) and its web
// 13w (`2424:27582`) of section `2424:23647`. Read with the desktop bridge on 2026-12-08.
//
// WHAT THE FRAME DRAWS, kept as drawn: the date title and state chip, the products still set
// aside, «Abonado» in green, «Falta para retirar» in semibold, «Próxima cuota», «Fecha límite», the
// grey «Si cancelas» notice and «Ver detalle ›». Never «Por cobrar» nor «Debe»: the frame's own note
// says it, a layaway is not debt.
//
// ===========================================================================
// WHAT IS HERE AND NOT IN THE FRAME, said so it is not taken for the frame
//
//   · THE FILTER, open on the live ones. Owner's answer of 2026-12-08: «También los entregados y
//     cancelados, debe haber filtro por estado y los vivos por defecto». The pills are the owner
//     list's own (`FilterPill`); their labels are ours.
//   · «Abonado» and «Falta para retirar» carry their percentage (owner's rule of 2026-12-03, «En el
//     apartado, todo monto va con su porcentaje»). The frame predates it.
//   · «Si cancelas» says «el negocio se queda con $6,00 (10 %)», not «el 10 % de lo abonado»:
//     decision B of 2026-12-03 made the base the total, and the frame's phrase would be false.
//   · A delivered or cancelled card shows its products and «Abonado» only. No frame draws them.
//   · The title is `text-xl`, not the frame's 16px: every title of this page shares that class
//     (the comment above «Pendiente» in `app/s/[token]/page.tsx`), and one smaller title would
//     read as a sub-section of «Pendiente».
// ===========================================================================

import { useUsdEurDecimals } from "@/components/money-decimals";
import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { FilterPill } from "@/components/layaways/filter-pill";
import { ORDEN_DE_MONEDAS, quedaDeCuota } from "@/components/layaways/layaway-blocks";
import { dayInZone, zonaDelNegocio } from "@/lib/format";
import {
  LAYAWAY_STATUS_LABEL,
  LAYAWAY_STATUS_TONE,
  LAYAWAY_TOLERANCE,
} from "@/lib/layaways/book";
import { isLive } from "@/lib/layaways/cards";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import { retentionPhraseForClient } from "@/lib/layaways/retention-phrase";
import { sinEntregarDelApartado, totalDelApartado, type SharedLayaway } from "@/lib/layaways/shared";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";

type Filtro = "live" | "delivered" | "cancelled" | "all";

const coincide = (l: SharedLayaway, f: Filtro) =>
  f === "all" ? true : f === "live" ? isLive(l.status) : l.status === f;

export function TusApartados({
  token,
  layaways,
  country,
}: {
  token: string;
  layaways: SharedLayaway[];
  country: string | null;
}) {
  const words = layawayWords(country);
  const [filtro, setFiltro] = useState<Filtro>("live");
  const plural = words.plural.toLowerCase();
  const filtros: { clave: Filtro; rotulo: string }[] = [
    { clave: "live", rotulo: "Activos" },
    { clave: "delivered", rotulo: "Entregados" },
    { clave: "cancelled", rotulo: "Cancelados" },
    { clave: "all", rotulo: "Todos" },
  ];
  const visibles = layaways.filter((l) => coincide(l, filtro));

  return (
    <section className="flex flex-col gap-3">
      <h2 className="mt-1 text-xl font-semibold">Tus {plural}</h2>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label={`Filtrar tus ${plural}`}
      >
        {filtros.map((f) => (
          <FilterPill
            key={f.clave}
            activo={filtro === f.clave}
            onClick={() => setFiltro(f.clave)}
          >
            {f.rotulo} ({layaways.filter((l) => coincide(l, f.clave)).length})
          </FilterPill>
        ))}
      </div>
      {visibles.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {filtro === "live"
            ? `No tienes ${plural} activos.`
            : `No tienes ${plural} en este filtro.`}
        </p>
      ) : (
        visibles.map((l) => (
          <TarjetaDelCliente
            key={l.id}
            token={token}
            layaway={l}
            country={country}
          />
        ))
      )}
    </section>
  );
}

function TarjetaDelCliente({
  token,
  layaway: l,
  country,
}: {
  token: string;
  layaway: SharedLayaway;
  country: string | null;
}) {
  const usdEur = useUsdEurDecimals();
  const words = layawayWords(country);
  const vivo = isLive(l.status);
  const pagado = l.status === "paid_to_deliver";
  const totalDe = (c: PriceCurrency) => totalDelApartado(l, c);
  const sinEntregarDe = (c: PriceCurrency) => sinEntregarDelApartado(l, c);

  // Live: what is still on the shelf for him, as the owner's card says it. Delivered or
  // cancelled: everything it held, since nothing is left on the shelf to name.
  const porNombre = new Map<string, number>();
  for (const x of l.lines) {
    if (vivo && (x.deliveredAt || x.releasedAt)) continue;
    porNombre.set(x.name, (porNombre.get(x.name) ?? 0) + x.quantity);
  }
  const productos = [...porNombre]
    .map(([n, q]) => `${n} (${formatCantidad(q)})`)
    .join(", ");

  const libro = [...l.book].sort(
    (a, b) =>
      ORDEN_DE_MONEDAS.indexOf(a.currency as PriceCurrency) -
      ORDEN_DE_MONEDAS.indexOf(b.currency as PriceCurrency),
  );
  const abonado = libro.filter((b) => b.paid > LAYAWAY_TOLERANCE);
  const falta = libro.filter((b) => b.remaining > LAYAWAY_TOLERANCE);
  // Frame 13 against frame 26: the first installment is overdue («Falta €3,75») and the card's
  // «Próxima cuota» is the second one, so «próxima» is the first that has not come yet.
  const proxima = l.installmentRows.find((r) => r.status === "on_time") ?? null;

  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">
          {words.noun} ·{" "}
          {dayLabel(dayInZone(l.createdAt, zonaDelNegocio(country)), true)}
        </span>
        <ChipConTono tono={LAYAWAY_STATUS_TONE[l.status]}>
          {LAYAWAY_STATUS_LABEL[l.status]}
        </ChipConTono>
      </span>
      {productos ? (
        <span className="text-xs text-muted-foreground">{productos}</span>
      ) : null}
      <Fila rotulo="Abonado">
        <span className="text-money-in">
          {abonado.length === 0
            ? formatPriceAmount(
                0,
                (libro[0]?.currency ?? "USD") as PriceCurrency, usdEur,
              )
            : abonado.map((b, i) => (
                <Fragment key={b.currency}>
                  {i > 0 ? " y " : null}
                  <span className="whitespace-nowrap">
                    {formatPriceAmount(b.paid, b.currency as PriceCurrency, usdEur)}
                    <span className="text-muted-foreground">
                      {" "}
                      ({percentLabel(b.paid, b.total)})
                    </span>
                  </span>
                </Fragment>
              ))}
        </span>
      </Fila>
      {vivo ? (
        <>
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-sm font-medium">
              Falta para retirar
            </span>
            {/* `min-w-0`: with two currencies the figure is wider than what is left of 343px, and
                without it the row pushed 9px past the card's padding (measured on 2026-12-08). Now
                the second currency drops to the next line. */}
            <span className="min-w-0 text-right text-sm font-semibold tabular-nums">
              {falta.length === 0
                ? "Nada"
                : falta.map((b, i) => (
                    <Fragment key={b.currency}>
                      {i > 0 ? " y " : null}
                      <span className="whitespace-nowrap">
                        {formatPriceAmount(
                          b.remaining,
                          b.currency as PriceCurrency, usdEur,
                        )}
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          ({percentLabel(b.remaining, b.total)})
                        </span>
                      </span>
                    </Fragment>
                  ))}
            </span>
          </div>
          {proxima && !pagado ? (
            <Fila rotulo="Próxima cuota">
              {/* What is LEFT of it, not its whole amount (owner's decision of 2026-12-09):
                  «$1,50» once $3 of a $4,50 installment is paid, the figure she has to bring. */}
              {dayLabel(proxima.dueDate)} · {quedaDeCuota(proxima.parts, usdEur)}
            </Fila>
          ) : null}
          <Fila rotulo="Fecha límite">
            {pagado ? "—" : dayLabel(l.deadline, true)}
          </Fila>
          <p className="rounded-lg bg-muted p-3 text-sm text-foreground">
            Si cancelas:{" "}
            {lowerFirst(retentionPhraseForClient(l.retentions, totalDe, sinEntregarDe, usdEur))}.
          </p>
        </>
      ) : null}
      <Link
        href={`/s/${token}/a/${l.id}`}
        className="flex w-fit items-center gap-1 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Ver detalle
        <ChevronRight className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}

function Fila({
  rotulo,
  children,
}: {
  rotulo: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-xs text-muted-foreground">{rotulo}</span>
      <span className="min-w-0 text-right text-sm tabular-nums">
        {children}
      </span>
    </div>
  );
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
