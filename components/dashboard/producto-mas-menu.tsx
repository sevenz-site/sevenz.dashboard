"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { MoreVertical, Package, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RegistrarDevolucionDialog, type ReturnContext } from "@/components/dashboard/registrar-devolucion-dialog";
import type { LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import type { SaleLineRow } from "@/lib/sale-lines";
import type { LedgerCurrency } from "@/lib/types";

// THE «⋮» BESIDE A PRODUCT OF A FIADO, owner's request of 2026-11-03: *«un
// botón "More" al lado de cada producto en un fiado y al seleccionarlo mostrará
// la opción "Registrar devolución"»*.
//
// OWNER'S SCREEN ONLY: `detalle-de-transaccion.tsx` draws it when it is handed
// a context, and the client's page never hands one.
//
// «VER PRODUCTO» -- encargo del dueño el 2026-12-27: *«Al seleccionar el botón
// "more" en el producto desde el detalle de la transacción el menú muestra la
// opción "Registrar devolución", debe mostrar también la opción "Ver producto"
// y lleva a la ficha del producto»*.
//
// VA PRIMERO, Y NO ES ARBITRARIO: mirar no cambia nada y devolver sí, así que
// el dedo que falla cae en la opción que no mueve dinero. Es el mismo orden que
// la tarjeta del catálogo, donde «Eliminar» va al final tras un separador.
//
// LAS DOS OPCIONES SON INDEPENDIENTES, y por eso las dos props son opcionales:
// una línea devuelta entera ya no admite devolución --y antes de esto el ⋮
// desaparecía con ella-- pero su producto se sigue pudiendo abrir. Y una línea
// escrita a mano, sin producto del catálogo, admite devolución y no tiene ficha
// a la que ir. El menú no se dibuja cuando no queda ninguna.
//
// `modal={false}`, and the focus handed over by hand: the option opens a dialog
// of its own, and a modal menu keeps its trap alive under it (DESIGN-SYSTEM.md).
export type ReturnMenuContext = ReturnContext & {
  currency: LedgerCurrency | null;
  ledger: LedgerDisplay | null;
};

export function ProductoMasMenu({
  line,
  context,
  verProductoHref = null,
}: {
  line: SaleLineRow;
  /** `null` when there is nothing left to return on this line. */
  context: ReturnMenuContext | null;
  /** The product's sheet, carrying where it was opened from. `null` with no catalogue product. */
  verProductoHref?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const opensDialog = useRef(false);

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-my-1 -mr-1 shrink-0"
            aria-label={`Más opciones de ${line.name}`}
          >
            <MoreVertical className="size-5 text-muted-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(e) => {
            if (opensDialog.current) e.preventDefault();
            opensDialog.current = false;
          }}
        >
          {verProductoHref ? (
            <DropdownMenuItem className="text-xs" asChild>
              <Link href={verProductoHref}>
                <Package className="size-5" aria-hidden="true" />
                Ver producto
              </Link>
            </DropdownMenuItem>
          ) : null}

          {context ? (
            <DropdownMenuItem
              className="text-xs"
              onSelect={() => {
                opensDialog.current = true;
                setOpen(true);
              }}
            >
              <Undo2 className="size-5" aria-hidden="true" />
              Registrar devolución
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Mounted only while open: its quantity and choices start clean every
          time, with no reset to remember. */}
      {open && context ? (
        <RegistrarDevolucionDialog
          open
          onOpenChange={setOpen}
          line={line}
          context={context}
          currency={context.currency}
          ledger={context.ledger}
        />
      ) : null}
    </>
  );
}
