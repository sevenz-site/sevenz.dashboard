"use client";

// A CHIP OF «¿CUÁNTO PAGA?» AND «¿A QUÉ MONEDA ABONA?»: a radio, the words, the icon after.
// The same build as the two chips `pago-campos.tsx` maps inline, so the third chip («Apartado»)
// sits next to them identical. Its own file so the two sheets share it without importing each
// other.
export function ChipDePago({
  texto,
  activo,
  onClick,
  children,
  invalido = false,
}: {
  texto: string;
  activo: boolean;
  // RED WHEN A CHOICE IS REQUIRED AND MISSING, like the «Método de pago» field
  // (`aria-invalid`, destructive border). Owner's request of 2026-12-17: «¿Cómo paga?» starts
  // with nothing chosen and «sino selecciona se marcan en rojo igual a input de método de pago».
  // Only the drawing: `aria-invalid` does not apply to a button, so the caller announces it
  // with its own message (`role="alert"`).
  invalido?: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={activo}
      className={`flex items-center gap-1 rounded-full border p-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        invalido ? "border-destructive ring-3 ring-destructive/20" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex size-4 shrink-0 items-center justify-center rounded-full border-2 ${
          activo ? "border-foreground" : invalido ? "border-destructive" : "border-muted-foreground/40"
        }`}
      >
        {activo ? <span className="size-2 rounded-full bg-foreground" /> : null}
      </span>
      {texto}
      {children}
    </button>
  );
}
