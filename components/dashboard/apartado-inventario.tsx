"use client";

// «¿DEVOLVER ESTE PRODUCTO A TU INVENTARIO?» (CT-186, owner's decision of 2026-12-03).
//
// When a product was set aside without enough on the shelf, the units that were missing were
// ADDED to the inventory first (`layaway_lines.stock_added`, migration 238), so the shopkeeper's
// count stayed true. When the layaway lets that product go -- cancelled, or an open one sent to
// the trash -- the question is whether those added units exist: [Devolver a inventario] puts the
// whole quantity back on the shelf, [No volver al inventario] puts back only what really was
// there and takes the added units off. The second button was «Eliminar producto» until the owner
// approved the rename the same day: it read as deleting the product from the catalogue.
//
// ONE COMPONENT for the two doors that release lines (the cancel sheet and the trash dialog), so
// the question cannot be worded two ways. Not answered, the caller does not let the action go:
// guessing would move stock nobody decided to move.

import { formatCantidad } from "@/lib/products/cantidad";

export type DecisionDeInventario = Record<string, "devolver" | "descartar" | undefined>;

type LineaConSumado = { id: string; name: string; stockAdded: number; deliveredAt: string | null; releasedAt: string | null };

/** The lines still set aside that took added units: the only ones the question applies to. */
export function lineasConSumado<T extends LineaConSumado>(lineas: T[]): T[] {
  return lineas.filter((l) => !l.deliveredAt && !l.releasedAt && l.stockAdded > 0);
}

export function PreguntaDeInventario({
  lineas,
  decision,
  onDecision,
}: {
  lineas: LineaConSumado[];
  decision: DecisionDeInventario;
  onDecision: (d: DecisionDeInventario) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {lineas.map((l) => (
        <div key={l.id} className="flex flex-col gap-2">
          <p className="text-sm font-medium">¿Devolver este producto a tu inventario?</p>
          <p className="text-xs text-muted-foreground">
            {l.name}: sumaste {formatCantidad(l.stockAdded)} a tu inventario porque no había.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["devolver", "Devolver a inventario"],
                ["descartar", "No volver al inventario"],
              ] as const
            ).map(([valor, texto]) => (
              <button
                key={valor}
                type="button"
                aria-pressed={decision[l.id] === valor}
                onClick={() => onDecision({ ...decision, [l.id]: valor })}
                className={`min-h-10 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  decision[l.id] === valor ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                }`}
              >
                {texto}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
