"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BellRing, EyeOff, MoreVertical, Pencil, RotateCcw, Share2, Trash2 } from "lucide-react";
import { WhatsappIcon } from "@/components/icons/whatsapp";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ClientNoticesDialog } from "@/components/dashboard/client-notices-dialog";
import { consentPhoneKey } from "@/lib/phone";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getOrCreateShareLink } from "@/app/(app)/dashboard/actions";
import { mensajeDeSaldo } from "@/lib/share-balance";
import { hideClientPermanently, restoreClient } from "@/app/(app)/clients/[id]/actions";
import { TrashClientDialog } from "@/components/dashboard/trash-client-dialog";
import { track } from "@/lib/mixpanel";
import { EditClientDialog } from "@/components/dashboard/edit-client-dialog";
import type { Client, OwnerCountry } from "@/lib/types";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { publicLinkBase } from "@/lib/public-link";

// Which confirmation is on screen. One state rather than a boolean per dialog:
// two AlertDialogs can never be open at once, and modelling it as two booleans
// is how they end up both true.
type Confirming = "none" | "trash" | "hide";

// The client detail header carries exactly two controls: Chat, which is the
// thing owners do many times a day, and More, which holds everything else.
// Sharing moved into the menu deliberately — it was a second icon competing
// for the same corner, and on a phone that corner is the whole header.
export function ClientHeaderActions({
  clientId,
  clientName,
  whatsapp,
  balanceText,
  owesMoney,
  hasMovements,
  trashedAt,
  client,
  ownerCountry,
  aceptaAvisos,
  onDark = false,
}: {
  clientId: string;
  clientName: string;
  whatsapp: string | null;
  // Si el TELÉFONO de este cliente acepta avisos hoy. Sale de
  // `client_accepts_whatsapp`, la misma función que usará la puerta de envío:
  // una segunda consulta que respondiera «casi» lo mismo acabaría discrepando.
  aceptaAvisos: boolean;
  // Pre-formatted by the caller — "$47.000,00" for a COP client, or
  // "$50.00 y €20.00" for a VE client with debt in both currencies. Keeps this
  // component currency-agnostic rather than re-deriving formatting logic that
  // already lives in formatLedgerAmount/formatCurrency.
  balanceText: string;
  // Drives which confirmation the owner sees. A client who owes money is the
  // case owners regret, so it gets a confirmation that says the amount out
  // loud; an empty record created by mistake gets a one-line one.
  owesMoney: boolean;
  hasMovements: boolean;
  // Non-null means this client is already in the Papelera, and the menu offers
  // the way back out instead of the way in.
  trashedAt: string | null;
  // Para "Editar" dentro del menú. Antes era un lápiz al lado del nombre; con
  // el nombre centrado bajo la foto ya no cabe ahí sin romper el centro.
  client: Client;
  ownerCountry: OwnerCountry;
  // Drawn on the client detail's dark header since 2026-10-04. `ghost` has no
  // colour of its own, so the icons would inherit `--foreground` — dark grey
  // on a #272727 header in the light theme — and its hover paints `bg-muted`
  // over `text-foreground`, which on this surface flashes an inverted chip.
  onDark?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editando, setEditando] = useState(false);
  // The confirmations live outside DropdownMenu on purpose. Selecting an item
  // closes the menu and unmounts its children, so an AlertDialog nested inside
  // one disappears in the same frame it was asked to open.
  const [avisosAbierto, setAvisosAbierto] = useState(false);
  const [confirming, setConfirming] = useState<Confirming>("none");
  const [busy, setBusy] = useState(false);
  // Cuenta pausada: ni se abre la confirmacion.
  const guardia = useGuardiaDeCuentaPausada();
  const isTrashed = trashedAt !== null;
  // The Mostrador loses every way of sending its balance and its notices. Owner's request of 2026-12-27: «el cliente mostrador no debe tener las opciones de
  // "Abonar", "Vender", compartir saldo vía whatsapp ni notificaciones», and, asked the same day,
  // the other two ways of sending its balance link go too («Quitarlas también»).
  //
  // AND IT HAS NO «MÁS» BUTTON AT ALL: nothing is left in it once editing and the papelera go.
  // Owner's request of 2026-12-27, the same day as the first one: «Cliente Mostrador no debe poder marcarse como
// mala paga, mostrar puntaje de crédito, editar o mover a papelera (desaparece botón "more" en la parte superior
// derecha)». It DISPLACES that first decision, which had kept «Editar cliente» and «Mover a papelera» (f1dcf197).
  // A Mostrador ALREADY in the papelera (possible before that day) keeps the menu, with
  // «Restaurar cliente»: without it the only way out would be the next walk-in sale.
  const isWalkIn = client.is_walk_in === true;
  const sinMenu = isWalkIn && !isTrashed;

  function resolveUrl(): Promise<string | null> {
    return new Promise((resolve) => {
      startTransition(async () => {
        const result = await getOrCreateShareLink(clientId);
        if ("error" in result) {
          toast.error(result.error);
          resolve(null);
          return;
        }
        resolve(`${publicLinkBase()}${result.path}`);
      });
    });
  }

  // One message, both routes. They differ only in how it leaves the app —
  // WhatsApp with the client's own number prefilled, or the share sheet, which
  // has no recipient of its own.
  //
  // Y ahora tambien lo manda el "Compartir" de la ficha de un movimiento, asi
  // que el texto se escribe en lib/share-balance.ts y no aqui: tres botones
  // mandando lo mismo no pueden depender de que nadie retoque uno.
  function buildMessage(url: string) {
    return mensajeDeSaldo(clientName, balanceText, url);
  }

  async function handleShare() {
    const url = await resolveUrl();
    if (!url) return;
    const message = buildMessage(url);

    if (navigator.share) {
      try {
        await navigator.share({ text: message });
        track("Share Link Opened", { client_id: clientId, method: "native", control: "menu_share", screen: "client_profile" });
      } catch {
        // Dismissing the sheet rejects. That is the owner deciding not to
        // send, not a failure, so it gets no toast and no event.
      }
      return;
    }

    // Desktop browsers without navigator.share fall back to the clipboard —
    // the whole message rather than the bare link, so what you paste is the
    // same thing the sheet would have sent.
    await navigator.clipboard.writeText(message);
    toast.success("Mensaje copiado", { description: message });
    track("Share Link Opened", { client_id: clientId, method: "copy", control: "menu_share", screen: "client_profile" });
  }

  async function handleChat() {
    const url = await resolveUrl();
    if (!url) return;
    const phone = whatsapp ? whatsapp.replace(/\D/g, "") : "";
    const wa = `https://wa.me/${phone}?text=${encodeURIComponent(buildMessage(url))}`;
    window.open(wa, "_blank", "noopener,noreferrer");
    track("Share Link Opened", { client_id: clientId, method: "whatsapp", control: "whatsapp_icon", screen: "client_profile" });
  }

  async function handleRestore() {
    if (guardia()) return;
    setBusy(true);
    const result = await restoreClient(clientId, "client_detail");
    setBusy(false);
    if (result.error) {
      if (!avisarCuentaPausada(result.error)) toast.error(result.error);
      return;
    }
    toast.success(`${clientName} volvió a tus clientes`);
    router.refresh();
  }

  async function handleHide() {
    setBusy(true);
    const result = await hideClientPermanently(clientId, "client_detail");
    setBusy(false);
    if (result.error) {
      if (!avisarCuentaPausada(result.error)) toast.error(result.error);
      return;
    }
    setConfirming("none");
    toast.success(`${clientName} quedó oculto definitivamente`);
    router.replace("/dashboard");
  }

  // One class for both buttons: they are the same control on the same surface,
  // and two copies of it is how one of them gets fixed and the other does not.
  const botonClase = onDark
    ? "text-brand-secondary hover:bg-white/10 hover:text-white focus-visible:border-white focus-visible:ring-white/40"
    : undefined;

  return (
    <div className="flex items-center gap-1">
      {/* Fuera del menú a propósito: ver el comentario de modo controlado en
          EditClientDialog. Aquí solo se monta; quien lo abre es el menú. */}
      <EditClientDialog
        client={client}
        ownerCountry={ownerCountry}
        open={editando}
        onOpenChange={setEditando}
      />
      {isWalkIn ? null : (
        <Button
          variant="ghost"
          size="icon"
          className={botonClase}
          disabled={pending}
          onClick={handleChat}
          title="Chat"
        >
          <WhatsappIcon className="size-5" />
          <span className="sr-only">Chat por WhatsApp</span>
        </Button>
      )}

      {sinMenu ? null : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={botonClase} disabled={pending} title="Más">
            <MoreVertical className="size-5" />
            <span className="sr-only">Más opciones</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {/* Un cliente en la papelera no se edita: restaurarlo primero es la
              única acción que tiene sentido, y está arriba en este mismo menú. */}
          {isTrashed ? null : (
            <DropdownMenuItem onSelect={() => {
              if (guardia()) return;
              setEditando(true);
            }}>
              <Pencil />
              Editar cliente
            </DropdownMenuItem>
          )}
          {isWalkIn ? null : (
            <DropdownMenuItem onSelect={() => void handleShare()}>
              <Share2 />
              Compartir enlace
            </DropdownMenuItem>
          )}
          {/* MS-35. Se llama «Notificaciones» SIEMPRE, encendidas o apagadas:
              una entrada de menú que se renombra sola no se encuentra dos veces
              en el mismo sitio. Y no aparece para un cliente en la papelera,
              donde la única acción con sentido es restaurarlo.

              `onSelect` cierra el menú y el diálogo abre un frame después, que
              es lo que lo mantiene montado cuando su disparador ya no existe. */}
          {isTrashed || isWalkIn ? null : (
            <DropdownMenuItem
              // NOT gated by the paused account, unlike the items around it. It was, from
              // 2026-10-12 until the owner's decision of 2026-12-03: «puede apagarlos pero no
              // activarlos desde mi negocio y a cada cliente individual». A paused shopkeeper
              // must still be able to honour a client's «no me mandes más», so the dialog
              // opens; it is the dialog's switch that refuses turning notices ON.
              onSelect={() => setAvisosAbierto(true)}
            >
              <BellRing />
              Notificaciones
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {isTrashed ? (
            <>
              <DropdownMenuItem disabled={busy} onSelect={() => void handleRestore()}>
                <RotateCcw />
                Restaurar cliente
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => {
                  if (guardia()) return;
                  setConfirming("hide");
                }}>
                <EyeOff />
                Ocultar definitivamente
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem
              variant="destructive"
              // Radix closes the menu on select and the dialog opens from the
              // state below, one frame later — which is what keeps the dialog
              // mounted after its trigger is gone.
              onSelect={() => {
                if (guardia()) return;
                setConfirming("trash");
              }}
            >
              <Trash2 />
              Mover a papelera
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      )}

      <ClientNoticesDialog
        open={avisosAbierto}
        onOpenChange={setAvisosAbierto}
        clientId={clientId}
        clientName={clientName}
        activo={aceptaAvisos}
        hasWhatsapp={consentPhoneKey(whatsapp) !== null}
      />

      <TrashClientDialog
        open={confirming === "trash"}
        onOpenChange={(open) => setConfirming(open ? "trash" : "none")}
        clientId={clientId}
        clientName={clientName}
        balanceText={balanceText}
        owesMoney={owesMoney}
        hasMovements={hasMovements}
        // From the ficha the client no longer exists on screen: back to Inicio.
        onTrashed={() => router.replace("/dashboard")}
      />

      <AlertDialog open={confirming === "hide"} onOpenChange={(open) => setConfirming(open ? "hide" : "none")}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ocultar a {clientName} definitivamente</AlertDialogTitle>
            <AlertDialogDescription>
              Deja de aparecer también en la Papelera y no vas a poder restaurarlo tú mismo. Su historial no se
              borra y su enlace de saldo sigue funcionando, para que pueda pagarte si algún día vuelve.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void handleHide();
              }}
            >
              {busy ? "Ocultando…" : "Ocultar definitivamente"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
