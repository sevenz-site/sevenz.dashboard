"use client";

// ─────────────────────────────────────────────────────────────────────────
// ONE PROMOTION IN THE «Promociones» LIST, with its ⋮ and its long press
//
// Owner's request of 2026-12-11, with the list's status chips circled: «En promociones, agregar
// botón more con opciones: editar, finalizar promoción, y eliminar promoción. Al Dejar presionado
// también muestra esas opciones». The ⋮ and the long press (right-click on the web) open the
// same three items, built once in `Items` below.
//
// WHAT EACH STATUS OFFERS, the detail page's rule (`promociones/[id]/page.tsx`): an ended
// promotion is not edited or finished again, so it offers only «Eliminar promoción».
//
// «ELIMINAR PROMOCIÓN» ONLY IF NOBODY USED IT (owner's choice that day, «Solo si nadie la usó»).
// The list does not know whether it was used: the server decides when asked
// (`deletePromotion`) and answers «Esta promoción ya tiene pedidos: finalízala en vez de
// eliminarla». The confirmation is asked first either way, so the owner reads that answer as the
// reason, not as a failure.
//
// THE ⋮ SITS OUTSIDE THE LINK, over its top right corner: a button inside an `<a>` is invalid
// HTML, and its tap would also open the promotion.

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleStop, MoreVertical, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { LongPressMenu, useLongPressMenu } from "@/components/dashboard/long-press-menu";
import { EndPromotionDialog } from "@/components/dashboard/end-promotion-button";
import { PromotionStatusChip } from "@/components/dashboard/promotion-status-chip";
import { deletePromotion } from "@/app/(app)/productos/promociones/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import type { PromotionStatus } from "@/lib/promotions/rules";

type Opening = "none" | "end" | "delete";

export function PromotionCard({
  id,
  name,
  status,
  dates,
  discounts,
}: {
  id: string;
  name: string;
  status: PromotionStatus;
  // The two grey lines, written by the page with the helpers it already uses.
  dates: string;
  discounts: string;
}) {
  const router = useRouter();
  const menu = useLongPressMenu();
  const [opening, setOpening] = useState<Opening>("none");
  const ended = status === "ended";

  // Rendered by both menus. A function and not a shared element: each menu needs its own copy
  // of the items inside its own content.
  const items = () => (
    <>
      {ended ? null : (
        <>
          <DropdownMenuItem onSelect={() => router.push(`/productos/promociones/${id}/editar`)}>
            <Pencil />
            Editar
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpening("end")}>
            <CircleStop />
            Finalizar promoción
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuItem variant="destructive" onSelect={() => setOpening("delete")}>
        <Trash2 />
        Eliminar promoción
      </DropdownMenuItem>
    </>
  );

  return (
    <>
      <li className="relative">
        {/* The gesture is on the link and not on the `<li>`: the ⋮ menu below is a React child of
            the `<li>`, and its taps would bubble into the long press (see `long-press-menu.tsx`). */}
        <Link
          {...menu.triggerProps}
          href={`/productos/promociones/${id}`}
          className="flex flex-col gap-1.5 rounded-[10px] border p-3.5 pr-12 transition-colors hover:bg-accent/40"
        >
          <span className="flex items-center gap-2">
            <span className="flex-1 text-base leading-[22px] font-semibold">{name}</span>
            <PromotionStatusChip status={status} />
          </span>
          <span className="text-[13px] leading-[19px] text-muted-foreground">{dates}</span>
          <span className="text-[13px] leading-[19px] text-muted-foreground">{discounts}</span>
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* 40px, the app's touch size, centred on the title row (14px padding + 11px). */}
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-1.5 right-1.5 size-10"
              title="Más"
            >
              <MoreVertical className="size-5" />
              <span className="sr-only">Más opciones de {name}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {items()}
          </DropdownMenuContent>
        </DropdownMenu>
      </li>

      <LongPressMenu state={menu} label={name}>
        {items()}
      </LongPressMenu>

      {ended ? null : (
        <EndPromotionDialog
          id={id}
          name={name}
          open={opening === "end"}
          onOpenChange={(o) => setOpening(o ? "end" : "none")}
        />
      )}
      <DeletePromotionDialog
        id={id}
        name={name}
        open={opening === "delete"}
        onOpenChange={(o) => setOpening(o ? "delete" : "none")}
      />
    </>
  );
}

function DeletePromotionDialog({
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
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Eliminar «{name}»?</AlertDialogTitle>
          <AlertDialogDescription>
            Sale de tu lista de promociones y de tu catálogo. No se puede deshacer.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              startTransition(async () => {
                const r = await deletePromotion(id);
                if (!r.ok) {
                  // The refusal («ya tiene pedidos…») is the answer, not a crash: the
                  // confirmation closes and the toast says what to do instead.
                  onOpenChange(false);
                  if (avisarCuentaPausada(r.error)) return;
                  toast.error(r.error);
                  return;
                }
                onOpenChange(false);
                toast.success("Promoción eliminada.");
                router.refresh();
              });
            }}
          >
            {pending ? "Eliminando…" : "Eliminar promoción"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
