"use client";

// «Mover a papelera» for a client, with its confirmation.
//
// ITS OWN FILE since 2026-12-11, when the long-press menu of the client lists started offering
// it too (owner's request that day). Until then it lived inside `client-header-actions.tsx`;
// copying it would leave two confirmations free to drift — one warning about the debt, the
// other not. Text and behaviour are exactly the ficha's; only what happens AFTER changes, and
// the caller decides it (`onTrashed`): the ficha goes back to Inicio, a list just refreshes.

import { useState } from "react";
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
import { trashClient } from "@/app/(app)/clients/[id]/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";

export function TrashClientDialog({
  open,
  onOpenChange,
  clientId,
  clientName,
  balanceText,
  owesMoney,
  hasMovements,
  onTrashed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientId: string;
  clientName: string;
  balanceText: string;
  owesMoney: boolean;
  hasMovements: boolean;
  onTrashed: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function handleTrash() {
    setBusy(true);
    const result = await trashClient(clientId);
    setBusy(false);
    if (result.error) {
      if (!avisarCuentaPausada(result.error)) toast.error(result.error);
      return;
    }
    onOpenChange(false);
    toast.success(`${clientName} está en la papelera`, {
      description: "Puedes restaurarlo cuando quieras desde Papelera.",
    });
    onTrashed();
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {owesMoney ? `${clientName} todavía debe ${balanceText}` : `Mover a ${clientName} a la papelera`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {owesMoney ? (
              <>
                Su deuda de <strong className="text-foreground">{balanceText}</strong> deja de contar en tu
                Cartera, pero no se borra: el historial y el enlace de saldo siguen funcionando, y puedes
                restaurarlo desde Papelera cuando quieras.
              </>
            ) : hasMovements ? (
              <>
                Deja de aparecer en tus listas. Su historial se conserva completo y puedes restaurarlo desde
                Papelera cuando quieras.
              </>
            ) : (
              <>Este cliente no tiene transacciones. Puedes restaurarlo desde Papelera cuando quieras.</>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            // The label repeats the destination rather than saying "Confirmar": the owner
            // should be able to read the button alone and know what it does.
            onClick={(e) => {
              e.preventDefault();
              void handleTrash();
            }}
          >
            {busy ? "Moviendo…" : "Mover a papelera"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
