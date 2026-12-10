"use client";

import { useState } from "react";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { usePrecioUsdt } from "@/components/dashboard/use-precio-usdt";
import {
  CalculatorSurface,
  RateCalculator,
  type MonedaCalculadora,
} from "@/components/exchange-rate-calculator";
import { ExchangeRateLegalDisclaimer } from "@/components/exchange-rate-legal-disclaimer";
import { formatBs } from "@/lib/exchange-rate/format";
import type { RateStatus } from "@/lib/exchange-rate/rate-status";

// THE CALCULATOR ON THE LOGIN SCREEN, usable with no account. Owner's request of
// 2026-12-09, while the Play Store closed test ran: «quiero ajustar la pantalla de inicio
// que ven los usuarios apenas descargar el app, para que puedan usar la calculadora desde
// allí sin autenticarse». Option A of three, then adjusted by him in Figma the same day:
// frames A1 (the card), A2 (the sheet on a phone) and A3 (the floating window on the
// web) in the section «Propuesta · Calculadora sin cuenta en la pantalla de entrada».
//
// THE OWNER'S CALCULATOR, not the client's: «Tú pones / Tú cobras», the prevista and
// «Compartir» (his choice that day: it is the one the shopkeeper will use once signed
// up). Mounted as-is, so the two cannot drift. What it does NOT carry from Inicio is the
// 90-day table: frame A2 draws the calculator, «Compartir» and the legal note, nothing
// below.
//
// ONLY THE DOLLAR ON THE CARD. The frame shows «$1 = Bs. …» alone; the euro is one tab
// away inside. Every other rate row in the app shows both, so this is the frame's
// decision, not an oversight.
//
// USDT WITH NO SESSION goes through `/api/public-usdt` (the owner's choice that day:
// «Sí, con límite»). Why that route has no per-phone counter: its own header.

// `Login Calculator Used`, through its own public route (no session here, so `/api/track`
// would drop it). Business question and the join to signup: lib/analytics/login-calculator.ts.
// Fire-and-forget: the calculator never waits for it, and a failure loses only a count.
// `keepalive` so a «Compartir» that hands the page to the share sheet still gets sent.
function report(action: "opened" | "shared") {
  fetch("/api/login-calculator-event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
    keepalive: true,
  }).catch(() => {});
}

export function LoginRateCalculator({
  rate,
  rateDate,
  rateStatus,
  rateFetchedAt,
}: {
  rate: { usd: number; eur: number };
  rateDate: string | null;
  rateStatus: RateStatus;
  rateFetchedAt: string | null;
}) {
  const [pair, setPair] = useState<MonedaCalculadora>("USD");
  const [open, setOpen] = useState(false);
  // Asked for on opening, not on page load: most visits to this page are owners
  // signing in, and they should not pay for a request to Binance's price.
  const { precio: usdt, edadSegundos: edadUsdt } = usePrecioUsdt(open, undefined, true);

  // Same guard as the owner's strip: a USDT tab whose price went away falls back to
  // dollars instead of staying on a tab with no rate.
  if (pair === "USDT" && !usdt) setPair("USD");

  return (
    <CalculatorSurface
      open={open}
      onOpenChange={(next) => {
        // Once per opening, in the handler and not in an effect, so a re-render can
        // never count it twice.
        if (next && !open) report("opened");
        setOpen(next);
      }}
      // Frame A3: «Calculadora» and ✕ on top, 380 wide. It opens below the card, where
      // the frame puts it; Radix flips it above only if there is no room below.
      popoverClassName="w-[min(380px,calc(100vw-2rem))] p-4"
      popoverTitle
      // THE WHOLE CARD OPENS IT, like the owner's strip and the client's row, with
      // «Calcular» drawn as a span: a button inside a button is invalid HTML and the
      // inner one stops working.
      trigger={() => (
        <button
          type="button"
          className="flex w-full items-center gap-4 rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="flex flex-1 flex-col gap-0.5">
            <span className="text-lg leading-6 font-medium text-foreground">Tasa del día</span>
            <span className="flex items-center gap-1.5 text-[13px] font-medium tabular-nums text-foreground">
              <CurrencyFlagIcon currency="USD" className="size-3.5 shrink-0" />
              $1 =
              <CurrencyFlagIcon currency="VES" className="size-3.5 shrink-0" />
              {formatBs(rate.usd)}
            </span>
          </span>
          <span className="shrink-0 rounded-lg border bg-background px-3 py-2 text-xs text-foreground">
            Calcular
          </span>
        </button>
      )}
    >
      <RateCalculator
        rate={rate}
        usdt={usdt?.ask ?? null}
        edadUsdt={edadUsdt}
        pair={pair}
        onPairChange={setPair}
        rateDate={rateDate}
        rateStatus={rateStatus}
        rateFetchedAt={rateFetchedAt}
        onShared={() => report("shared")}
      />
      <ExchangeRateLegalDisclaimer incluyeUsdt={!!usdt} />
    </CalculatorSurface>
  );
}
