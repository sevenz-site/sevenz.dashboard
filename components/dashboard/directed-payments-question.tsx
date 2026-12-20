"use client";

import { Checkbox } from "@/components/ui/checkbox";

// «ELIMINAR TAMBIÉN SU ABONO», the question both delete dialogs ask: the one of a loose fiado
// (`DetalleAcciones`) and the one of a whole sale (`VentaAcciones`). It lived in the first until
// 2026-12-19, when deleting a fiado born in a sale started deleting the sale.
//
// Owner's request of 2026-10-23; why it is asked and not decided is written in `deleteMovement`.
//
// THE NOTE SAYS WHAT HAPPENS IF IT IS LEFT UNTICKED, not what ticking does: an abono without its
// fiado keeps counting on the balance, and nobody sees it until somebody adds up.
//
// UNTICKED BY DEFAULT, and the caller re-arms it on every opening: ticked by accident, it deletes
// a payment the client did make.
export function DirectedPaymentsQuestion({
  count,
  withWhat,
  checked,
  onChange,
  disabled,
}: {
  count: number;
  withWhat: "el fiado" | "la venta";
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}) {
  if (count === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border p-3">
      <label className="flex items-start gap-2.5 text-sm leading-5">
        <Checkbox
          checked={checked}
          onCheckedChange={(v) => onChange(v === true)}
          disabled={disabled}
          className="mt-0.5"
        />
        <span>Eliminar también {count === 1 ? "su abono" : `sus ${count} abonos`}</span>
      </label>
      <p className="text-xs leading-4 text-muted-foreground">
        {checked
          ? `Se eliminarán con ${withWhat}. Podrás restaurar cada uno por separado desde Notificaciones.`
          : count === 1
            ? "Si no lo eliminas, ese abono se queda y se seguirá descontando del saldo del cliente."
            : "Si no los eliminas, esos abonos se quedan y se seguirán descontando del saldo del cliente."}
      </p>
    </div>
  );
}
