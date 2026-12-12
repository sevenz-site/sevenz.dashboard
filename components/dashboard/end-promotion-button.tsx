"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { endPromotion } from "@/app/(app)/productos/promociones/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";

// «Finalizar promoción» (CT-184, frame 9), behind a confirmation: it cannot be undone, and the
// customer's catalogue goes back to list prices at once. Orders already received keep theirs.
// It was «Terminar ahora» until the owner renamed it on 2026-11-29 («Finalizar promoción»); the
// dialog follows the same verb so the button and its confirmation say the same thing.
export function EndPromotionButton({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="h-10 w-full text-destructive md:w-auto" onClick={() => setOpen(true)}>
        Finalizar promoción
      </Button>
      <EndPromotionDialog id={id} name={name} open={open} onOpenChange={setOpen} />
    </>
  );
}

// The confirmation alone, since 2026-12-11: the ⋮ and the long-press menu of the promotions
// list offer «Finalizar promoción» too (owner's request that day), and must ask exactly this.
export function EndPromotionDialog({
  id,
  name,
  open,
  onOpenChange,
}: {
  id: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const setOpen = onOpenChange;
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Finalizar «{name}» ahora?</AlertDialogTitle>
          <AlertDialogDescription>
            Tu catálogo vuelve a sus precios de siempre desde este momento. Los pedidos que ya recibiste guardan su precio. No se puede deshacer.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              startTransition(async () => {
                const r = await endPromotion(id);
                if (!r.ok) {
                  // Paused: this confirmation closes so the app's paused-account dialog is
                  // the one left on screen, not stacked behind it.
                  if (avisarCuentaPausada(r.error)) {
                    setOpen(false);
                    return;
                  }
                  toast.error(r.error);
                  return;
                }
                setOpen(false);
                toast.success("Promoción finalizada.");
                router.refresh();
              });
            }}
          >
            {pending ? "Finalizando…" : "Finalizar promoción"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
