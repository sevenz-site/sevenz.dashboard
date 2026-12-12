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
// THE CLIENT'S VIEW CARRIES IT TOO, WITH THE NAME ALONE. Owner's request of 2026-12-11:
// «En los detalles de transacciones de la vista del cliente, incluye en todos la sección
// "Datos del comprador" igual como está en el dueño». He was asked which rows it should
// carry, because the share link `/s/<token>` asks for no password, and chose the name only.
//
// THIS DISPLACES HIS «solo en la vista del dueño» OF THE SAME DAY, and the reason the two
// other rows cannot be drawn there stays written: `get_shared_balance` does not return the
// client's document at all. Migration `043` took it out on 2026-09-09 because any anon
// caller holding a share link could read it, and 109 of 168 production clients had one on
// file; of the phone the payload keeps only `whatsapp_last4`. So the two missing rows are
// not an omission to fill in later — putting them back means undoing that migration.
//
// A ROW THE CALLER OMITS IS NOT DRAWN, which is a different thing from a row whose value is
// missing: `undefined` means «this face does not have this field», «—» means «the field
// exists and is empty». Only the second one keeps its row, per the rule below.
//
// The client's own buyer card in `components/public/cart-screen.tsx` — the details it types
// before sending an order — is a different screen and is unrelated to this.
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
  /** Already formatted with its prefix (`formatDocumentId`), or «—». Omitted: no row. */
  documento?: string;
  /** Readable (`telefonoLegible`) or as typed, or «—». Omitted: no row. */
  telefono?: string;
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
      {documento !== undefined ? (
        <FilaDelComprador nombre="Documento">{documento}</FilaDelComprador>
      ) : null}
      {telefono !== undefined ? (
        <FilaDelComprador nombre="Teléfono">{telefono}</FilaDelComprador>
      ) : null}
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

/**
 * A line between groups of rows inside the card. The layaway's detail (frame `2424:23921`) adds
 * two groups under the buyer's rows (Fecha / Tipo / Estado, then Fecha límite / Si cancela),
 * each under one of these, and the layaway payment's card puts its rows under one too.
 *
 * 8PX OF AIR ON EACH SIDE OF THE LINE, measured in the frame (node `2641:23087`, 2026-12-12):
 * the phone row ends at y=76, the line sits at y=84 and «Fecha» starts at y=93. The rows here
 * already carry 6px of their own (`py-1.5` in `FilaDelComprador`), so the line adds only 2px a
 * side (`my-0.5`). Writing the frame's 8 literally would give 14.
 */
export function SeparadorDeTarjeta() {
  return <div className="my-0.5 h-px w-full bg-border" aria-hidden="true" />;
}
