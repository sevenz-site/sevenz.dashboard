"use client";

import { useState } from "react";
import { ApartadoTarjeta } from "@/components/dashboard/apartado-tarjeta";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { matchesFilter, sortForList, type LayawayCard, type LayawayFilter } from "@/lib/layaways/cards";
import { layawayWords } from "@/lib/layaways/naming";
import { track } from "@/lib/mixpanel";
import { cn } from "@/lib/utils";

// THE LIST OF EVERY LIVE LAYAWAY (CT-186, stage 5) -- frame 22b (`2424:26807`) and its web
// 22bw (`2429:32321`). Opened from the «Apartados» card of Inicio.
//
// THE PILLS FILTER IN THE BROWSER: the page already holds every live layaway (the same rows that
// count on Inicio), so a filter is a re-draw, not a trip to the server.
//
// THE PILL'S NUMBER IS THE COUNT BEHIND IT, so «Por entregar (1)» on this screen and the red «1» of
// Inicio's card are the same figure from the same function.
const FILTROS: { clave: LayawayFilter; rotulo: string }[] = [
  { clave: "all", rotulo: "Todos" },
  { clave: "in_progress", rotulo: "En curso" },
  { clave: "to_deliver", rotulo: "Por entregar" },
  { clave: "overdue", rotulo: "Vencidos" },
];

export function ApartadosLista({ cards, country }: { cards: LayawayCard[]; country: string | null }) {
  const words = layawayWords(country);
  const [filtro, setFiltro] = useState<LayawayFilter>("all");
  const visibles = sortForList(cards.filter((c) => matchesFilter(c, filtro)));

  return (
    <div className="flex flex-1 flex-col">
      <ScreenBackRow href="/dashboard" label="Volver al inicio" soloEnTelefono={false} />
      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col gap-3 pt-2 pb-8">
        <ScreenTitle>{words.plural}</ScreenTitle>
        {/* Frame 22b: 12px medium, 28px tall, the chosen one filled with #272727. They wrap at
            375px (four do not fit on one line), as the frame's 68px-tall row shows. */}
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Filtrar ${words.plural.toLowerCase()}`}>
          {FILTROS.map((f) => {
            const n = cards.filter((c) => matchesFilter(c, f.clave)).length;
            const activo = filtro === f.clave;
            return (
              <button
                key={f.clave}
                type="button"
                aria-pressed={activo}
                onClick={() => {
                  if (activo) return;
                  // WHICH FILTER DO THEY OPEN THE LIST FOR? If «Por entregar» dominates, the list
                  // exists to deliver, and Inicio's card could land there directly. Filed under the
                  // owner. A floor: sent from the browser (`lib/mixpanel.ts`).
                  track("Layaway List Filtered", { filter: f.clave, count: n });
                  setFiltro(f.clave);
                }}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-medium leading-4 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activo ? "border-brand-primary bg-brand-primary text-white" : "bg-background",
                )}
              >
                {f.rotulo} ({n})
              </button>
            );
          })}
        </div>
        {visibles.length === 0 ? (
          // Not drawn in any frame: ours, said in the stage 5 report.
          <p className="py-6 text-center text-sm text-muted-foreground">
            {cards.length === 0
              ? `Todavía no tienes ${words.plural.toLowerCase()} en curso.`
              : `No hay ${words.plural.toLowerCase()} en este filtro.`}
          </p>
        ) : (
          visibles.map((c) => <ApartadoTarjeta key={c.id} card={c} country={country} titulo="cliente" desde="lista" />)
        )}
        <p className="text-xs text-muted-foreground">
          Orden: primero lo pagado por entregar, luego lo vencido, luego lo demás por fecha límite.
        </p>
      </div>
    </div>
  );
}
