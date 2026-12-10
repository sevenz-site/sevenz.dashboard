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
}: {
  texto: string;
  activo: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={activo}
      className="flex items-center gap-1 rounded-full border p-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        aria-hidden="true"
        className={`flex size-4 shrink-0 items-center justify-center rounded-full border-2 ${
          activo ? "border-foreground" : "border-muted-foreground/40"
        }`}
      >
        {activo ? <span className="size-2 rounded-full bg-foreground" /> : null}
      </span>
      {texto}
      {children}
    </button>
  );
}
