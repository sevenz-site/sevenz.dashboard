"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { moneyTolerance } from "@/lib/money/decimals";
// THE LAYAWAYS IN THE TRASH (CT-186, stage 4; owner's decision of 2026-12-04, «Construir
// restaurar»).
//
// What can be here, by `trash_layaway` (migration 237): a CANCELLED layaway, or an open one with
// no payments. One with payments and not cancelled is refused there, and so is one with delivered
// products -- so nothing in this list holds money that is still moving.
//
// RESTORING puts it back as it was (`restore_layaway`, migration 239): the money does not move.
// An open one sets its products aside again; when the shelf no longer has them, the shortfall is
// added to the inventory -- the same rule as when the layaway was created -- and the toast says
// how much, product by product, because that is a stock change the shopkeeper did not type.
//
// NOT IN ANY FRAME: this section, its card and its toast were built without a design. They are
// listed for a Figma frame before the release goes out.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { useZonaDelNegocio } from "@/components/fecha";
import { restaurarApartado } from "@/app/(app)/apartados/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { formatDate } from "@/lib/format";
import { layawayWords } from "@/lib/layaways/naming";
import { joinWithY } from "@/lib/layaways/retention-phrase";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";

export type ApartadoEnPapelera = {
  id: string;
  clientName: string;
  code: string | null;
  status: "open" | "delivered" | "cancelled";
  trashedAt: string;
  lines: { name: string; quantity: number }[];
  totals: { currency: PriceCurrency; total: number; paid: number }[];
};

export function PapeleraApartados({ apartados, country }: { apartados: ApartadoEnPapelera[]; country: string | null }) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const zona = useZonaDelNegocio();
  const guardia = useGuardiaDeCuentaPausada();
  const words = layawayWords(country);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function restaurar(a: ApartadoEnPapelera) {
    if (guardia()) return;
    setBusyId(a.id);
    const r = await restaurarApartado({ layawayId: a.id });
    setBusyId(null);
    if (!r.ok) {
      if (!avisarCuentaPausada(r.error)) toast.error(r.error);
      return;
    }
    const titulo = `El ${words.lower} de ${a.clientName} volvió a su ficha`;
    if (r.sumados.length) {
      toast.warning(titulo, {
        description: `No había en tu inventario, así que sumamos ${joinWithY(
          r.sumados.map((s) => `${formatCantidad(s.added)} de ${s.name}`),
        )}.`,
        duration: 10_000,
      });
    } else {
      toast.success(titulo);
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      {apartados.map((a) => {
        const busy = busyId === a.id;
        return (
          <div key={a.id} className="flex flex-col gap-3 rounded-[14px] border bg-background p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-semibold">{a.clientName}</span>
                <span className="text-xs text-muted-foreground">
                  {words.noun}
                  {a.code ? ` ${a.code}` : ""}
                </span>
              </div>
              <ChipConTono tono="gris">{a.status === "cancelled" ? "Cancelado" : "Sin abonos"}</ChipConTono>
            </div>
            <p className="text-sm">{joinWithY(a.lines.map((l) => `${l.name} (${formatCantidad(l.quantity)})`))}</p>
            <div className="flex flex-col gap-1">
              {a.totals.map((t) => (
                <div key={t.currency} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">Total</span>
                  <span className="tabular-nums">
                    {formatPriceAmount(t.total, t.currency, usdEur)}
                    {t.paid > moneyTolerance(t.currency) ? ` · abonó ${formatPriceAmount(t.paid, t.currency, usdEur)}` : ""}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">En la papelera desde {formatDate(a.trashedAt, zona)}</p>
            <div>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void restaurar(a)}>
                <RotateCcw className="size-4" />
                {busy ? "Restaurando…" : "Restaurar"}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
