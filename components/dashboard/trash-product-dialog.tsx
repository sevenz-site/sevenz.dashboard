"use client";

// «Eliminar» for a product, with its confirmation.
//
// ITS OWN FILE since 2026-12-11, when the long-press menu of the catalogue cards started
// offering it too (owner's request that day). Until then it lived inside `product-detail.tsx`.
// Text and behaviour are the ficha's; only what happens after changes, and the caller decides
// (`onTrashed`): the ficha leaves for the catalogue, a card in the catalogue just refreshes.
//
// DELETING ASKS FIRST, owner's request of 2026-10-10: the button used to delete on the first
// tap, a badly placed finger away.
//
// NO DICE «esta acción no se puede deshacer», porque sí se puede: el producto va a la papelera
// y la notificación trae su botón de restaurar (migración 090).

import { useTransition } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { trashProduct } from "@/app/(app)/productos/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";

export function TrashProductDialog({
  open,
  onOpenChange,
  productId,
  productName,
  onTrashed,
  onPendingChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: string;
  productName: string;
  onTrashed: () => void;
  // The ficha disables its own «Eliminar» button while the write is in flight.
  onPendingChange?: (pending: boolean) => void;
}) {
  const [, startTransition] = useTransition();

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Eliminar {productName}?</AlertDialogTitle>
          <AlertDialogDescription>
            Sale de tu catálogo y deja de verse en los enlaces que hayas compartido. Si te
            arrepientes, puedes restaurarlo desde tus notificaciones.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              startTransition(async () => {
                onPendingChange?.(true);
                const r = await trashProduct(productId);
                onPendingChange?.(false);
                if (r.error) {
                  if (avisarCuentaPausada(r.error)) return;
                  toast.error(r.error);
                  return;
                }
                onTrashed();
                toast.success("Producto eliminado.");
              })
            }
          >
            Eliminar
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
