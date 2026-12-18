"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { EyeOff, RotateCcw } from "lucide-react";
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
import {
  ClientCardBody,
  CLIENT_CARD_ROW,
  clientCardShell,
  CLIENT_CARD_INNER,
} from "@/components/dashboard/client-card";
import {
  ClientStatusLegend,
} from "@/components/dashboard/client-filters";
import { hideClientPermanently, restoreClient } from "@/app/(app)/clients/[id]/actions";
import { clientHref } from "@/lib/client-origin";
import { formatDate } from "@/lib/format";
import { useZonaDelNegocio } from "@/components/fecha";
import { combinedBalanceUsd } from "@/lib/exchange-rate/convert";
import type { OwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { formatBalanceSummary } from "@/lib/exchange-rate/movement-display";
import { cn } from "@/lib/utils";
import { type ClientSummaryAll } from "@/lib/types";
import { estadoDeCliente } from "@/lib/estado-del-plazo";
import { track } from "@/lib/mixpanel";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { useSharedClientFilters } from "@/components/dashboard/client-filter-context";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { EmptyState } from "@/components/dashboard/empty-state";

export function PapeleraTable({
  rows,
  rateContext = null,
}: {
  rows: ClientSummaryAll[];
  rateContext?: OwnerRateContext | null;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const zona = useZonaDelNegocio();
  // The client currently being hidden for good, or null. Held as the row
  // itself rather than a boolean, so the confirmation can name the person
  // without a second lookup.
  const [hiding, setHiding] = useState<ClientSummaryAll | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Cuenta pausada: restaurar y eliminar sacan el dialogo.
  const guardia = useGuardiaDeCuentaPausada();
  const ledger = rateContext ? { rate: rateContext.effectiveRate } : null;

  // The same search sheet as Cartera, Clientes and Malas pagas. balancesOf points it at the snapshot taken when each client was
  // hidden, so "Monto desde", the status filter and the amount sorts all agree
  // with the figures printed on these cards — filtering by an amount the card
  // does not show is the kind of mismatch nobody reports and everybody
  // distrusts.
  // El estado llega del proveedor que monta la pantalla, porque desde el spec
  // del 2026-10-04 el buscador y los chips viven en la cabecera oscura, encima
  // de esta tabla. El proveedor recibe `balances="al-ocultar"`, que es lo que
  // apunta los filtros al saldo congelado y no al actual.
  //
  // El cast de vuelta es seguro: la pantalla le pasa al proveedor exactamente
  // estas filas, y `ClientSummaryAll` es `ClientSummary` mas tres campos.
  const compartido = useSharedClientFilters();
  const filters = compartido;
  const sortedRows = (filters?.sortedRows ?? []) as ClientSummaryAll[];

  async function handleRestore(row: ClientSummaryAll) {
    if (guardia()) return;
    setBusyId(row.client_id);
    const result = await restoreClient(row.client_id, "papelera");
    setBusyId(null);
    if (result.error) {
      if (!avisarCuentaPausada(result.error)) toast.error(result.error);
      return;
    }
    toast.success(`${row.name} volvió a tus clientes`);
    router.refresh();
  }

  async function handleHide() {
    if (!hiding) return;
    const row = hiding;
    setBusyId(row.client_id);
    const result = await hideClientPermanently(row.client_id, "papelera");
    setBusyId(null);
    if (result.error) {
      if (!avisarCuentaPausada(result.error)) toast.error(result.error);
      return;
    }
    setHiding(null);
    toast.success(`${row.name} quedó oculto definitivamente`);
    router.refresh();
  }

  if (rows.length === 0) {
    return (
      <p className="rounded-[14px] border bg-background px-4 py-6 text-center text-sm text-muted-foreground">
        Tu papelera está vacía.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {sortedRows.length === 0 ? (
        <EmptyState className="order-2" title="Ningún cliente coincide con estos filtros" />
      ) : null}

      {/* Same card as Cartera, Clientes and Malas pagas — ClientCardBody is
          shared, so the four cannot drift. The wrapper differs: those three
          are a <button>, and this one carries two action buttons inside the
          card, which a <button> cannot legally contain. */}
      <div className="order-2 flex flex-col gap-3">
        {sortedRows.map((row) => {
          // Everything here reads the snapshot taken when the client was
          // hidden, not today's ledger. Today's is the same number, but the
          // snapshot is what left the totals, and it is what a report will
          // quote — so the card and the report say the same thing.
          const balance = row.trashed_balance ?? 0;
          const balanceUsd = row.trashed_balance_usd ?? 0;
          const balanceEur = row.trashed_balance_eur ?? 0;
          const judgementBalance = rateContext
            ? combinedBalanceUsd(balanceUsd, balanceEur, rateContext.effectiveRate)
            : balance;
          // `CT-137`, un libro a la vez. Los saldos que entran son los
          // CONGELADOS del párrafo de arriba, no los de hoy — por eso esta
          // pantalla no puede usar el `estadoDe` del hook compartido, que lee
          // los vivos, y monta la llamada ella misma.
          const { status, currency, overdueCount } = estadoDeCliente({
            fila: row,
            saldos: { cop: balance, usd: balanceUsd, eur: balanceEur },
            saldoCombinado: judgementBalance,
            dosLibros: rateContext !== null,
          });
          const busy = busyId === row.client_id;
          return (
            <div
              key={row.client_id}
              // The whole card opens the client, matching the rows in Cartera
              // and Clientes — on a phone the name alone is a small target,
              // and a card that looks like a row should behave like one.
              className={clientCardShell(status)}
              role="link"
              tabIndex={0}
              onClick={() => {
                track("Client Details Opened", { client_id: row.client_id, source: "papelera" });
                router.push(clientHref(row.client_id, "papelera"));
              }}
              onKeyDown={(e) => {
                // role="link" rather than a real anchor, because an anchor
                // wrapping the action buttons would make them links too. That
                // trade means the keyboard behaviour has to be supplied here.
                if (e.key !== "Enter" && e.key !== " ") return;
                if (e.target !== e.currentTarget) return;
                e.preventDefault();
                track("Client Details Opened", { client_id: row.client_id, source: "papelera" });
                router.push(clientHref(row.client_id, "papelera"));
              }}
            >
              {/* The inner white card wraps the row AND the actions: since the
                  spec of 2026-10-04 the shell is only the coloured edge, so
                  anything that should sit on the card's surface goes in here or
                  it ends up floating outside it. */}
              <div className={cn(CLIENT_CARD_INNER, "flex cursor-pointer flex-col pb-3")}>
              <div className={CLIENT_CARD_ROW}>
                <ClientCardBody
                  name={row.name}
                  documentId={row.document_id}
                  documentType={row.document_type}
                  status={status}
                  overdueCount={overdueCount}
                  monedaDelEstado={currency}
                  hasPendingReview={row.has_pending_review}
                  isFlagged={row.is_flagged}
                  balance={balance}
                  balanceUsd={balanceUsd}
                  balanceEur={balanceEur}
                  ledger={ledger}
                  note={
                    row.trashed_at ? `En la papelera desde ${formatDate(row.trashed_at, zona)}` : undefined
                  }
                />
              </div>
              {/* Inside a clickable card, so every click here has to stop
                  before it reaches the card's handler — otherwise Restaurar
                  would also navigate away from the screen that was about to
                  show the result, and Ocultar would open its confirmation on
                  top of a page that is already leaving. */}
              <div className="flex flex-wrap gap-2 px-4" onClick={(e) => e.stopPropagation()}>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void handleRestore(row)}>
                  <RotateCcw className="size-4" />
                  Restaurar
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => {
                    if (guardia()) return;
                    setHiding(row);
                  }}>
                  <EyeOff className="size-4" />
                  Ocultar definitivamente
                </Button>
              </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Phone only — above sm the legend rides inside the filter row. */}
      <ClientStatusLegend className="order-3" />

      <AlertDialog open={hiding !== null} onOpenChange={(open) => (open ? null : setHiding(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ocultar a {hiding?.name} definitivamente</AlertDialogTitle>
            <AlertDialogDescription>
              {hiding
                ? `Debe ${formatBalanceSummary(
                    hiding.trashed_balance ?? 0,
                    hiding.trashed_balance_usd ?? 0,
                    hiding.trashed_balance_eur ?? 0,
                    ledger, usdEur,
                  )}. `
                : null}
              Deja de aparecer también en la Papelera y no vas a poder restaurarlo tú mismo. Su historial no se
              borra y su enlace de saldo sigue funcionando, para que pueda pagarte si algún día vuelve.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyId !== null}
              onClick={(e) => {
                e.preventDefault();
                void handleHide();
              }}
            >
              {busyId !== null ? "Ocultando…" : "Ocultar definitivamente"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
