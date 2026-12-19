"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banknote, MoreVertical, Share2, Trash2 } from "lucide-react";
import { compartirTransaccion } from "@/components/dashboard/detalle-acciones";
import { DirectedPaymentsQuestion } from "@/components/dashboard/directed-payments-question";
import type { DatosParaCompartir } from "@/lib/share-balance";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { eliminarVenta } from "@/app/(app)/ventas/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";

// EL «⋮» DEL DETALLE DE UNA VENTA. Frame `1487:9876`.
//
// ===========================================================================
// LA CONFIRMACIÓN DICE LO QUE SE LLEVA, CON SUS CIFRAS
//
// Este menú vive en la pantalla de UNA moneda, pero el borrado se lleva la
// VENTA ENTERA — el porqué está en `eliminarVenta`, y se resume en que borrar
// media venta no es representable sin un borrado duro.
//
// Así que la confirmación no puede decir «¿eliminar esta venta?» y ya. Tiene
// que nombrar lo que desaparece: la parte que se está mirando, la de las otras
// monedas si las hay, y sobre todo **los fiados**, que son deuda viva. Un
// tendero que entra a quitar un cobro de 40 dólares y se lleva por delante un
// fiado de 30 euros sin que nadie se lo dijera es el peor resultado posible de
// esta pantalla.
export function VentaAcciones({
  saleId,
  clientId,
  // Lo que desaparece, ya formateado por quien sabe de monedas. Una línea por
  // cosa: «Cobro de contado de $40.00», «Fiado de €30.00».
  loQueSeLleva,
  compartir = null,
  rutaPublica = null,
  payHref = null,
  directedPayments = 0,
}: {
  saleId: string;
  clientId: string;
  loQueSeLleva: string[];
  // «COMPARTIR», FIRST IN THE MENU AS IN A FIADO'S — owner's request of
  // 2026-11-09: the cash-sale detail «debe tener el botón "Compartir" igual que
  // abono y fiado». Null for the Mostrador, which has nobody to send it to.
  compartir?: DatosParaCompartir | null;
  rutaPublica?: string | null;
  // «PAGAR», only from the detail of a fiado that still owes. Since 2026-12-19 that screen mounts
  // this menu too, and it had «Pagar» before: no function is lost on the way.
  payHref?: string | null;
  // How many abonos point at the sale's fiados. See `saleDeletionSummary`.
  directedPayments?: number;
}) {
  const router = useRouter();
  const guardia = useGuardiaDeCuentaPausada();
  const [confirmando, setConfirmando] = useState(false);
  const [borrando, setBorrando] = useState(false);
  // Off by default and re-armed on every opening: see `DirectedPaymentsQuestion`.
  const [withPayments, setWithPayments] = useState(false);

  // HAY FIADO DE POR MEDIO O NO, y la frase cambia. No es cosmético: con un
  // fiado dentro, el borrado mueve el saldo del cliente y lo que se restaura
  // después llega por la notificación del movimiento. Sin fiado no hay
  // movimiento, así que no hay notificación y no hay vuelta atrás desde la
  // app. Las dos cosas hay que decirlas antes, no después.
  //
  // Since CT-105 (2026-12-11) the second half is no longer true: a sale with no
  // fiado leaves its own notice (`sale_deletions`, migration 252) and comes back
  // from it. Both cases now say it can be restored; only the fiado case adds that
  // the balance moves, because a cash sale does not touch it.
  const hayFiado = loQueSeLleva.some(
    (l) => l.toLowerCase().startsWith("fiado") || l.startsWith("Pagado con saldo a favor"),
  );

  async function borrar() {
    if (guardia()) return;
    setBorrando(true);
    const r = await eliminarVenta(saleId, {
      withPayments: directedPayments > 0 && withPayments,
    });
    setBorrando(false);
    if (!r.ok) {
      if (!avisarCuentaPausada(r.error)) toast.error(r.error);
      return;
    }
    toast.success("Venta eliminada");
    router.replace(`/clients/${clientId}`);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-9" aria-label="Más opciones">
            <MoreVertical className="size-5" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {compartir && rutaPublica ? (
            <DropdownMenuItem onSelect={() => void compartirTransaccion(compartir, rutaPublica)}>
              <Share2 className="size-4" />
              Compartir
            </DropdownMenuItem>
          ) : null}
          {payHref ? (
            <DropdownMenuItem asChild>
              <Link href={payHref}>
                <Banknote className="size-4" />
                Pagar
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            variant="destructive"
            onSelect={(e) => {
              e.preventDefault();
              setWithPayments(false);
              setConfirmando(true);
            }}
          >
            <Trash2 className="size-4" />
            Eliminar venta
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmando} onOpenChange={setConfirmando}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar esta venta?</AlertDialogTitle>
            <AlertDialogDescription>
              Se elimina la compra entera, no solo lo que estás viendo.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {/* LA LISTA VA FUERA DE `AlertDialogDescription`: ese componente
              monta un `<p>`, y un `<ul>` dentro de un `<p>` es HTML inválido —
              el navegador cierra el párrafo solo y React se queja en
              hidratación. Mismo caso que la casilla de WhatsApp en su diálogo. */}
          <ul className="flex flex-col gap-1 rounded-lg border bg-muted/30 p-3 text-sm">
            {loQueSeLleva.map((l) => (
              <li key={l} className="flex items-start gap-2">
                <span aria-hidden className="text-muted-foreground">
                  ·
                </span>
                {l}
              </li>
            ))}
          </ul>

          <DirectedPaymentsQuestion
            count={directedPayments}
            withWhat="la venta"
            checked={withPayments}
            onChange={setWithPayments}
            disabled={borrando}
          />

          <p className="text-xs leading-relaxed text-muted-foreground">
            {hayFiado
              ? "El saldo de este cliente se recalcula. Podrás restaurarla después desde Notificaciones."
              : "Podrás restaurarla después desde Notificaciones."}
          </p>

          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={borrar} disabled={borrando}>
              {borrando ? "Eliminando..." : "Eliminar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
