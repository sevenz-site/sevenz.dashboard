"use client";

// ─────────────────────────────────────────────────────────────────────────
// THE MENU OF A CLIENT CARD: hold it on the phone, right-click it on the web
//
// Owner's request of 2026-12-11, with a screenshot of the Clientes list: «Al dejar presionado
// un cliente muestra menú con opciones: compartir saldo (abre wa.me), editar, notificaciones,
// mover a papelera, registrar fiado, registrar abono». Mounted on every list built with
// `ClientTable` — Inicio, Clientes and Malas pagas — because the three draw the same card and
// a gesture that works on one and not on the others would read as broken.
//
// THE ORDER IS HIS, WITH ONE CHANGE, said in the report that delivered it: «Mover a papelera»
// goes last, under a separator and in red, instead of fourth. A menu opened by a finger that
// lands near the middle of it should not put the one destructive item between two
// everyday ones.
//
// EVERY ITEM DOES WHAT THE FICHA DOES, through the ficha's own pieces, never a copy:
//   Compartir saldo   `useShareBalance`, the wide «Compartir saldo vía WhatsApp» button:
//                     wa.me with the message, or the «¿cuál es su número?» dialog first.
//   Editar            `EditClientDialog`.
//   Notificaciones    `ClientNoticesDialog`.
//   Registrar fiado   the sale wizard, as «Venta o fiado» opens it (`?cliente=`).
//   Registrar abono   the payment flow, as «Agregar abono» opens it; disabled with nothing
//                     owed, like that button.
//   Mover a papelera  `TrashClientDialog`, the same confirmation that names the debt.
//
// The ficha's editable fields, whether the phone accepts notices and whether the client has
// movements are not in the list row (`client_summary`), so they are read when the menu opens
// (`clientMenuData`), not for every row of a list of hundreds.
//
// A PAUSED ACCOUNT gets the same `guardia()` the ficha's menu applies, on the same items.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BellRing, HandCoins, Pencil, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { WhatsappIcon } from "@/components/icons/whatsapp";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { LongPressMenu, useLongPressMenu, type LongPressMenuState } from "@/components/dashboard/long-press-menu";
import { useShareBalance } from "@/components/dashboard/share-actions";
import { EditClientDialog } from "@/components/dashboard/edit-client-dialog";
import { ClientNoticesDialog } from "@/components/dashboard/client-notices-dialog";
import { TrashClientDialog } from "@/components/dashboard/trash-client-dialog";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { clientMenuData, type ClientMenuData } from "@/app/(app)/clients/[id]/actions";
import { consentPhoneKey } from "@/lib/phone";
import type { PaymentOrigin } from "@/lib/payment-origin";
import type { OwnerCountry } from "@/lib/types";

export type ClientListSource = "cartera" | "malas_pagas" | "clientes";

// Which list the menu was opened on → where «Registrar abono» returns.
const PAYMENT_ORIGIN_OF: Record<ClientListSource, PaymentOrigin> = {
  cartera: "inicio",
  clientes: "clientes",
  malas_pagas: "malas_pagas",
};

type Loaded = Extract<ClientMenuData, { ok: true }>;
type Opening = "none" | "edit" | "notices" | "trash";

export function ClientQuickMenu({
  clientId,
  clientName,
  whatsapp,
  balanceText,
  owesMoney,
  ownerCountry,
  source,
  walkIn = false,
  children,
}: {
  clientId: string;
  clientName: string;
  whatsapp: string | null;
  balanceText: string;
  // Anything owed in any ledger: decides whether «Registrar abono» is offered and which of
  // the trash confirmations shows.
  owesMoney: boolean;
  ownerCountry: OwnerCountry;
  source: ClientListSource;
  // The business's «Mostrador»: holding its card opens NO menu. First its balance, notices, sale
  // and payment went (owner's request of 2026-12-27: «el cliente mostrador no debe tener las opciones de
  // "Abonar", "Vender", compartir saldo vía whatsapp ni notificaciones», and «Quitarlas también»),
  // then, the same day, «Editar» and «Mover a papelera»: «no debe poder … editar o mover a
  // papelera». A menu with nothing in it is not drawn; the card still opens the ficha.
  walkIn?: boolean;
  // The held element. It receives the gesture's props.
  children: (menu: LongPressMenuState) => React.ReactNode;
}) {
  const router = useRouter();
  const menu = useLongPressMenu(!walkIn);
  const guardia = useGuardiaDeCuentaPausada();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [opening, setOpening] = useState<Opening>("none");
  const share = useShareBalance({
    clientId,
    clientName,
    whatsapp,
    balanceText,
    ownerCountry,
    screen: source,
    remindControl: "long_press_menu",
  });

  // Reads once per menu, then reuses: opening «Editar» right after «Notificaciones» should
  // not wait twice. A failed read says so and opens nothing.
  async function withData(next: Opening) {
    let data = loaded;
    if (!data) {
      const r = await clientMenuData(clientId);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      data = r;
      setLoaded(r);
    }
    setOpening(next);
  }

  return (
    <>
      {children(menu)}

      <LongPressMenu state={menu} label={clientName}>
        {walkIn ? null : (
          <DropdownMenuItem onSelect={() => share.handleRemind()} disabled={share.pending}>
            <WhatsappIcon />
            Compartir saldo
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => {
            if (guardia()) return;
            void withData("edit");
          }}
        >
          <Pencil />
          Editar
        </DropdownMenuItem>
        {/* Not gated by a paused account, exactly as on the ficha: a paused shopkeeper must
            still be able to switch a client's notices OFF (owner's decision of 2026-12-03). */}
        {walkIn ? null : (
          <>
            <DropdownMenuItem onSelect={() => void withData("notices")}>
              <BellRing />
              Notificaciones
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                if (guardia()) return;
                router.push(`/ventas/nueva?cliente=${clientId}&desde=menu`);
              }}
            >
              <ShoppingBag />
              Registrar fiado
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!owesMoney}
              onSelect={() => {
                if (guardia()) return;
                router.push(`/abonos/nuevo?cliente=${clientId}&desde=${PAYMENT_ORIGIN_OF[source]}`);
              }}
            >
              <HandCoins />
              Registrar abono
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            if (guardia()) return;
            void withData("trash");
          }}
        >
          <Trash2 />
          Mover a papelera
        </DropdownMenuItem>
      </LongPressMenu>

      {share.dialogo}

      {/* Outside the menu on purpose: Radix unmounts the menu's content when it closes, and
          would take a dialog living inside it along (see `EditClientDialog`'s controlled mode). */}
      {loaded ? (
        <>
          <EditClientDialog
            client={loaded.client}
            ownerCountry={ownerCountry}
            open={opening === "edit"}
            onOpenChange={(o) => {
              setOpening(o ? "edit" : "none");
              // The list shows the name and document: a saved edit must not leave the old ones.
              if (!o) {
                setLoaded(null);
                router.refresh();
              }
            }}
          />
          <ClientNoticesDialog
            open={opening === "notices"}
            onOpenChange={(o) => {
              setOpening(o ? "notices" : "none");
              if (!o) setLoaded(null);
            }}
            clientId={clientId}
            clientName={clientName}
            activo={loaded.aceptaAvisos}
            hasWhatsapp={consentPhoneKey(loaded.client.whatsapp) !== null}
          />
          <TrashClientDialog
            open={opening === "trash"}
            onOpenChange={(o) => setOpening(o ? "trash" : "none")}
            clientId={clientId}
            clientName={clientName}
            balanceText={balanceText}
            owesMoney={owesMoney}
            hasMovements={loaded.hasMovements}
            // The list stays: it only has to drop the card.
            onTrashed={() => {
              setLoaded(null);
              router.refresh();
            }}
          />
        </>
      ) : null}
    </>
  );
}
