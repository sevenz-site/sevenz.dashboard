"use client";


import { useUsdEurDecimals } from "@/components/money-decimals";
import { track } from "@/lib/mixpanel";
import Link from "next/link";
import { CalendarClock, ChevronRight, Eye, EyeOff } from "lucide-react";
import { useHiddenBalances } from "@/hooks/use-hidden-balances";
import { PedidosIcon, VERDE_PEDIDOS } from "@/components/icons/pedidos";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { formatComputedAmount, formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { formatBsHoy } from "@/lib/exchange-rate/format";
import { hrefDeSeccion } from "@/lib/reports/secciones";
import { cn } from "@/lib/utils";

// ═══════════════════════════════════════════════════════════════════════
// INICIO'S FOUR CARDS -- frame 22 (`2424:26351`) and its web 22w (`2429:32808`), CT-186
// stage 5. Owner's adjustment of 2026-11-30, written in `../docs/APARTADO-PLAN.md`.
//
// A 2 × 2 grid on the phone («Por cobrar» and «Ventas» on top, «Apartados» and «Pedidos»
// below) and one row of four from `lg` up. Not from `md`: at 768px the side bar takes ~240px
// and four cards would get ~115px each, too narrow for a flag and a figure. 22w is drawn at
// 1280; between 768 and 1024 the grid stays 2 × 2.
//
// ── «POR COBRAR» IS NOW THE SMALL CARD, AND WHAT IT DROPPED IS ON PURPOSE ────
// It replaces the big «Capital por cobrar» card (`balance-card.tsx`, deleted with this
// change). Owner's decisions of 2026-11-30, each chosen in front of its worst case:
//   - ONLY THE MAIN CURRENCY, no line for the other one and no «+1 moneda» notice
//     («Solo la principal», «Sí, sale del todo»). Worst case, accepted: Rosa sees €500 and
//     does not learn here that she is also owed $5. «Ver todo» shows both.
//   - NO BOLÍVARES OF TODAY under the figure («Sí, sale a propósito»).
//   - THE MAIN CURRENCY IS THE ONE WITH MORE DEBT AT TODAY'S RATE («La de más deuda»),
//     decided by the page. The rate only picks the currency; the figure is its own book.
// What it KEPT from the big card: the eye (hides every figure on the screen), the flag next
// to the figure, the `--money-due` colour, and the way to Reportes («Ver todo»).
//
// ── THE COLOUR OF «POR COBRAR» IS NOT IN THE FRAME ─────────────────────────
// Frames 22 and 22w draw the card hidden only («••••» in grey). The visible figure keeps the
// orange it always had, and that has a cost: `--money-due` gives 3.36:1 on white, legal only
// for large text (≥ 24px, DESIGN-SYSTEM.md). At the frame's 18px bold it is below the 4.5:1
// floor. Put to the owner in the stage 5 report, with black as the alternative, and he chose
// on 2026-12-08: «Dejar el naranja como está». It stays orange knowing the contrast cost.
//
// ── THE EYE HIDES THE MONEY OF THE WHOLE SCREEN ────────────────────────────
// Owner's correction of 2026-10-28: either eye hides every figure, because it exists so the
// client across the counter does not see the business's money. Both eyes read the same
// `useHiddenBalances` store. Counts (layaways, orders) are not money and are never hidden.
//
// ── «VENTAS»: EVERYTHING SINCE THE FIRST SALE ───────────────────────────────
// Owner's decision of 2026-12-08: *«En el home todo muestra totales, sin rango de fechas»*. It
// displaces his decision of 2026-10-28 (the last 30 days) and keeps its reason: this is the
// period Reportes opens with -- since the same day, no date at all -- so the figure does not
// change under the shopkeeper's finger when he taps it.
// ═══════════════════════════════════════════════════════════════════════

type HomeCard = "balance" | "sales" | "layaways" | "orders";

/** The frame that all four share: title and icon, the figure, the footer and its chevron. */
function Tarjeta({
  titulo,
  icono,
  href,
  card,
  children,
  pie,
  insignia,
}: {
  titulo: string;
  icono: React.ReactNode;
  href: string;
  card: HomeCard;
  children: React.ReactNode;
  pie: React.ReactNode;
  insignia?: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      // WHICH CARD OF THE HOME LEADS ANYWHERE. Owner's request of 2026-11-04: *«Cards en
      // el home»*. It decides what stays at the top. Filed under the owner.
      onClick={() => track("Home Card Tapped", { card, destination: href })}
      // Frame 22: padding 14, radius 12, gap 10, 1px border, no fill. `min-w-0` so a long
      // figure truncates instead of widening its column at 320px.
      className="flex min-w-0 flex-col gap-2.5 rounded-xl border p-3.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-lg leading-6 font-medium text-foreground">{titulo}</span>
        {icono}
      </span>
      {children}
      <span className="mt-auto flex items-center justify-between gap-1">
        {pie}
        <span className="flex shrink-0 items-center gap-1">
          {insignia}
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        </span>
      </span>
    </Link>
  );
}

/**
 * The eye. NOT A BUTTON: a button inside a link is invalid HTML and, on a phone, the tap
 * navigates anyway. So it is a `span` with a button role that stops the event before the link
 * sees it.
 */
function Ojo({ card, oculto, alternar }: { card: "balance" | "sales"; oculto: boolean; alternar: () => void }) {
  const accionar = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // DO THEY HIDE THE AMOUNTS? If a lot, the app is used with people in front and the
    // default should change. Filed under the owner.
    track("Balance Visibility Toggled", { card, visible: oculto });
    alternar();
  };
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={oculto ? "Mostrar montos" : "Ocultar montos"}
      aria-pressed={oculto}
      onClick={accionar}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") accionar(e);
      }}
      className="-m-1 shrink-0 rounded p-1 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {oculto ? <Eye className="size-5" aria-hidden /> : <EyeOff className="size-5" aria-hidden />}
    </span>
  );
}

/** The red count of the footer (frame: #dc2626, 11px semibold, padding 1/6). */
function Globo({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] leading-none font-semibold text-white tabular-nums">
      {n}
    </span>
  );
}

export function InicioResumenCards({
  porCobrar,
  ventas,
  libro,
  tasa,
  apartados,
  apartadosTitulo,
  sinAtender,
}: {
  /** The main book's debt today: the currency with more debt at today's rate. */
  porCobrar: { amount: number; currency: PriceCurrency };
  /** What was sold in the last 30 days, in `libro`. */
  ventas: number;
  /** The sales book. `"COP"` for a Colombian business. */
  libro: PriceCurrency;
  /** Bs per unit of that book. `null` in Colombia or without a rate. */
  tasa: number | null;
  /** Live layaways and how many of them are paid and waiting. `null` when the read failed. */
  apartados: { live: number; toDeliver: number } | null;
  /** «Apartados» / «Planes separe». */
  apartadosTitulo: string;
  sinAtender: number;
}) {
  const usdEur = useUsdEurDecimals();
  const [oculto, alternarOculto] = useHiddenBalances();

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-4">
      {/* ══ POR COBRAR ═══════════════════════════════════════════════ */}
      <Tarjeta
        titulo="Por cobrar"
        card="balance"
        href="/reportes"
        icono={<Ojo card="balance" oculto={oculto} alternar={alternarOculto} />}
        pie={<span className="min-w-0 truncate text-sm text-muted-foreground">Ver todo</span>}
      >
        <span className="flex min-w-0 items-center gap-2">
          <CurrencyFlagIcon currency={porCobrar.currency} className="size-5 shrink-0" />
          <span
            className={cn(
              "truncate text-lg leading-6 font-bold tabular-nums",
              oculto ? "text-muted-foreground" : "text-money-due",
            )}
          >
            {oculto ? "••••" : formatPriceAmount(porCobrar.amount, porCobrar.currency, usdEur)}
          </span>
        </span>
      </Tarjeta>

      {/* ══ VENTAS ═══════════════════════════════════════════════════ */}
      <Tarjeta
        titulo="Ventas"
        card="sales"
        href={hrefDeSeccion("cartera")}
        icono={<Ojo card="sales" oculto={oculto} alternar={alternarOculto} />}
        pie={
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            {/* WITHOUT A RATE NO EQUIVALENCE IS INVENTED: none in Colombia, and in Venezuela
                bolívares from an old rate would be worse than nothing. */}
            {oculto ? "Ventas ocultas" : tasa != null ? formatBsHoy(ventas * tasa) : "Desde que empezaste"}
          </span>
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          <CurrencyFlagIcon currency={libro} className="size-5 shrink-0" />
          <span
            className={cn(
              "truncate text-lg leading-6 font-bold tabular-nums",
              oculto ? "text-muted-foreground" : "text-brand-sales",
            )}
          >
            {oculto ? "••••" : formatComputedAmount(ventas, libro, usdEur)}
          </span>
        </span>
      </Tarjeta>

      {/* ══ APARTADOS ════════════════════════════════════════════════ */}
      {/* SHOWN EVEN AT ZERO, the same reasoning as «Pedidos»: hiding it would make the one
          way into the list appear only once there is something in it. The red count is the
          paid layaways waiting to be delivered, the ones that need the shopkeeper today. */}
      <Tarjeta
        titulo={apartadosTitulo}
        card="layaways"
        href="/apartados"
        icono={<CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        pie={
          // «VER TODOS», THE WAY INTO THE LIST, like «Ver todo» on «Por cobrar». Owner's
          // decision of 2026-12-12, chosen when the number stopped being the paid ones: the
          // old «Pagados, por entregar» described the old figure and would now be false, since
          // a live layaway is usually not paid at all. The size is «Por cobrar»'s 14px, not the
          // 13px of a caption that had to fit a long sentence on the phone.
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            {apartados ? "Ver todos" : "No se pudo cargar"}
          </span>
        }
        insignia={apartados ? <Globo n={apartados.toDeliver} /> : null}
      >
        {/* THE LAYAWAYS THAT HAVE NOT FINISHED: «En curso», «Pagado, por entregar», «Vencido»
            and «Entregado en parte». Owner's decision of 2026-12-12, naming the four states.

            THIS REVERSES HIS DECISION OF 2026-12-09, and the reason it was taken is worth
            keeping: back then the figure was this same `live` and the caption said «Pagados,
            por entregar», so «2» sat over those words with none of them paid and read as two to
            hand over. What makes the figure right this time is that the caption went with it --
            it now says «Ver todos», so nothing promises the number is the paid ones. The red
            badge still counts those, which is what the shopkeeper has to act on today. */}
        <span className="text-2xl leading-8 tabular-nums">{apartados ? apartados.live : "—"}</span>
      </Tarjeta>

      {/* ══ PEDIDOS ══════════════════════════════════════════════════ */}
      <Tarjeta
        titulo="Pedidos"
        card="orders"
        href="/productos/ordenes"
        icono={<PedidosIcon className="size-5 shrink-0" style={{ color: VERDE_PEDIDOS }} />}
        pie={
          // «Sin atend…» on the phone (frame 22), «Pedidos sin atender» from `lg` (22w).
          <span className="min-w-0 truncate text-[13px] text-muted-foreground lg:text-sm">
            <span className="lg:hidden">Sin atender</span>
            <span className="hidden lg:inline">Pedidos sin atender</span>
          </span>
        }
        insignia={<Globo n={sinAtender} />}
      >
        <span className="text-2xl leading-8 tabular-nums">{sinAtender}</span>
      </Tarjeta>
    </div>
  );
}
