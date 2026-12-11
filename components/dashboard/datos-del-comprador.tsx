import type { ReactNode } from "react";
import { UserRound } from "lucide-react";
import { TITULO_DE_SECCION } from "@/components/dashboard/detail-rows";

// «DATOS DEL COMPRADOR», ONE CARD FOR EVERY OWNER SCREEN THAT SAYS WHO BOUGHT.
//
// Owner's request of 2026-12-11, with the order's card on screen: «El detalle de transacción
// debe mostrar los datos del cliente (solo en la vista del dueño) usando el mismo componente
// para mostrar los datos del cliente en transacción exitosa y pedido».
//
// Until then there were three hand-written copies (the sale's success screen, the abono's
// success screen and the order) with two looks: a 124px label at 12px on the success screens,
// a 14px label and a medium-weight value on the order. The order's look won because it is the
// one the owner pointed at. The two transaction details are the fourth and fifth screens.
//
// THE CLIENT'S VIEW HAS ITS OWN (`components/public/cart-screen.tsx`, the customer's own
// details before sending an order) and stays out: the request says «solo en la vista del
// dueño».
//
// A ROW STAYS WHEN ITS VALUE IS MISSING, with «—»: the rule of `DESIGN-SYSTEM.md`, a missing
// value that disappears cannot be told apart from one that was never asked for. Callers pass
// the dash; this card does not guess what «missing» means for each field.

export function DatosDelComprador({
  nombre,
  documento,
  telefono,
  children,
}: {
  nombre: string;
  /** Already formatted with its prefix (`formatDocumentId`), or «—». */
  documento: string;
  /** Readable (`telefonoLegible`) or as typed, or «—». */
  telefono: string;
  /** More rows (`FilaDelComprador`) or a notice that belongs inside the card. */
  children?: ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-[10px] border p-4">
      <div className="flex items-center justify-between pt-1 pb-2">
        <h2 className={TITULO_DE_SECCION}>Datos del comprador</h2>
        <UserRound className="size-5 shrink-0" aria-hidden="true" />
      </div>
      <FilaDelComprador nombre="Nombre y apellido">{nombre}</FilaDelComprador>
      <FilaDelComprador nombre="Documento">{documento}</FilaDelComprador>
      <FilaDelComprador nombre="Teléfono">{telefono}</FilaDelComprador>
      {children}
    </section>
  );
}

/** One row of the card: muted label on the left, the value on the right. */
export function FilaDelComprador({ nombre, children }: { nombre: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="shrink-0 text-sm text-muted-foreground">{nombre}</span>
      <span className="min-w-0 text-right text-sm font-medium break-words">{children}</span>
    </div>
  );
}
