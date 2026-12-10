"use client";

import { cn } from "@/lib/utils";

// THE FILTER PILL OF THE LAYAWAY LISTS (CT-186). Frame 22b: 12px medium, 28px tall, the chosen one
// filled with #272727. Born in `apartados-lista.tsx` (stage 5) and moved here on 2026-12-08, when
// the customer's «Tus apartados» needed the same pill (CLAUDE.md, «Un valor visual que sale en más
// de una pantalla NACE en un componente»).
export function FilterPill({
  activo,
  onClick,
  children,
}: {
  activo: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-xs font-medium leading-4 outline-none focus-visible:ring-2 focus-visible:ring-ring",
        activo ? "border-brand-primary bg-brand-primary text-white" : "bg-background",
      )}
    >
      {children}
    </button>
  );
}
