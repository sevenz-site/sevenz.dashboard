"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState } from "react";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ShareActions } from "@/components/dashboard/share-actions";
import { ClientQuickMenu } from "@/components/dashboard/client-quick-menu";
import type { LongPressMenuState } from "@/components/dashboard/long-press-menu";
import {
  ClientCardBody,
  CLIENT_CARD_ROW,
  clientCardShell,
  CLIENT_CARD_INNER,
} from "@/components/dashboard/client-card";
import { ClientStatusLegend, useClientFilters } from "@/components/dashboard/client-filters";
import { ClientSearchInline } from "@/components/dashboard/client-search-sheet";
import { useSharedClientFilters } from "@/components/dashboard/client-filter-context";
import { ExchangeRateBalanceDisplay } from "@/components/exchange-rate-balance-display";
import { useHiddenBalances } from "@/hooks/use-hidden-balances";
import { conHoy } from "@/lib/exchange-rate/format";
import { useTour } from "@/components/dashboard/tour-context";
import { cn } from "@/lib/utils";
import { track } from "@/lib/mixpanel";
import type { CreditScoreResult } from "@/lib/credit-score";
import type { OwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { formatBalanceSummary } from "@/lib/exchange-rate/movement-display";
import { clientHref } from "@/lib/client-origin";
import { formatDocumentId } from "@/lib/format";
import { Fecha } from "@/components/fecha";
import { EmptyState } from "@/components/dashboard/empty-state";
import {
  CLIENT_STATUS_BADGE_CLASS,
  clientStatusLabel,
  CLIENT_STATUS_LABEL,
  CREDIT_SCORE_TIER_BADGE_CLASS,
  MALA_PAGA_BADGE_CLASS,
  type ClientSummary,
  type OwnerCountry,
} from "@/lib/types";

const PAGE_SIZE = 15;

export function ClientTable({
  rows,
  scores,
  rateContext = null,
  ownerCountry,
  emptyMessage = "Todavía no tienes clientes. Importa tu libreta o registra una transacción manual.",
  source,
  walkInId = null,
}: {
  rows: ClientSummary[];
  scores?: Record<string, CreditScoreResult>;
  // Only present for a country='VE' owner with a rate already fetched —
  // absent (null) means every row renders exactly like today's COP figure.
  rateContext?: OwnerRateContext | null;
  // Solo para el prefijo por defecto al pedir el WhatsApp de un cliente que
  // no lo tiene. NO se deduce de `rateContext`: ese es null tanto para un
  // negocio colombiano como para uno venezolano cuya tasa no cargó, y
  // confundir esas dos cosas ya costó un fallo (ver getOwnerRateContext).
  ownerCountry: OwnerCountry;
  emptyMessage?: string;
  // Which page rendered this table — tags "Client Details Opened" so it's
  // possible to tell regular Cartera lookups apart from Malas Pagas and the
  // standalone Clientes list.
  source: "cartera" | "malas_pagas" | "clientes";
  // The business's «Mostrador» (`readWalkInClientId`): its row offers no balance to share and
  // its menu no notices, sale or payment. Owner's request of 2026-12-27.
  walkInId?: string | null;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const tour = useTour();
  const tourDemoActive = tour.step === 2;
  const [page, setPage] = useState(1);
  const ledger = rateContext ? { rate: rateContext.effectiveRate } : null;

  // Search, sort, status and the amount range all live in the shared filter
  // block, so this screen, Malas pagas, Cartera and Papelera cannot drift.
  // Any filter change invalidates the current page, so always jump back to
  // page 1 rather than risk landing on an empty page of results.
  const ownFilters = useClientFilters(rows, rateContext, { onFilterChange: () => setPage(1) });
  // Cuando la pantalla ya sostiene el estado —porque su buscador está en otro
  // punto del documento, como en Cartera— la tabla lo toma del contexto en vez
  // de crear el suyo, y no pinta ningún control: el disparador vive arriba.
  // Sin esto habría dos estados y la lista diría una cosa mientras el buscador
  // dice otra.
  const sharedFilters = useSharedClientFilters();
  const filters = sharedFilters ?? ownFilters;
  const { sortedRows, estadoDe } = filters;

  // El reinicio de página del estado propio llega por `onFilterChange`, que el
  // proveedor compartido no puede pasar: lo crea antes de que esta tabla
  // exista. Así que cuando el estado viene de fuera se reinicia aquí. Sin
  // esto, filtrar desde la página 3 deja al dueño mirando una lista vacía que
  // parece decir "no hay nadie".
  //
  // Se ajusta EN RENDER, no en un efecto: es el patrón que React documenta
  // para "reiniciar estado cuando cambia algo de fuera", y un efecto aquí
  // pinta primero la página equivocada y la corrige después — además de que
  // el lint lo rechaza por encadenar renders.
  const sc = sharedFilters?.controls;
  const sharedFilterKey = sc
    ? JSON.stringify([sc.nameQuery, sc.statusFilter, sc.minAmount, sc.maxAmount, sc.sortBy])
    : null;
  const [prevFilterKey, setPrevFilterKey] = useState(sharedFilterKey);
  if (sharedFilterKey !== prevFilterKey) {
    setPrevFilterKey(sharedFilterKey);
    setPage(1);
  }

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pagedRows = sortedRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // INICIO'S EYE HIDES THE CLIENTS' AMOUNTS TOO (owner's request of 2026-11-29, before the
  // v0.15.0 launch: «los botones del inicio de ocultar saldos de por cobrar y ventas deben
  // ocultar también los saldos de la tabla y cards de clientes debajo en el home»). The same
  // switch as the two cards above (`useHiddenBalances`, remembered between visits), so covering
  // the total and leaving each client's debt in plain sight under it cannot happen. Only on
  // Inicio (`source === "cartera"`), as asked: Clientes and Malas pagas keep their amounts.
  // What stays: the status chips, the flags, «Puntaje» and «Último abono», none of them an amount.
  const [montosOcultos] = useHiddenBalances();
  const ocultarMontos = montosOcultos && source === "cartera";
  // A hidden amount at the table's size, with its «hoy» line masked the same way
  // (`HideableBalance`, «•••••• hoy»), so the row keeps its height.
  const montoOculto = (conLineaHoy: boolean) => (
    <div className="flex flex-col gap-0.5">
      <p className="text-lg font-semibold tabular-nums">••••••</p>
      {conLineaHoy ? <p className="text-xs text-muted-foreground tabular-nums">{conHoy("••••••")}</p> : null}
    </div>
  );

  // «Ver más», «Compartir saldo» and «Recordar por WhatsApp»: one copy for the table's last
  // column and the 768–1023 px cards, so the two widths offer the same three things.
  const acciones = (row: (typeof sortedRows)[number]) => (
    <div className="flex items-center justify-end gap-1">
      <Button variant="ghost" size="icon" asChild title="Ver más">
        <Link
          href={clientHref(row.client_id, source)}
          onClick={() => track("Client Details Opened", { client_id: row.client_id, source })}
        >
          <Eye className="size-4" />
        </Link>
      </Button>
      {row.client_id === walkInId ? null : (
      <ShareActions
        screen={source}
        clientId={row.client_id}
        clientName={row.name}
        whatsapp={row.whatsapp}
        balanceText={formatBalanceSummary(row.balance, row.balance_usd, row.balance_eur, ledger, usdEur)}
        ownerCountry={ownerCountry}
      />
      )}
    </div>
  );

  // HOLD A CARD (phone) OR RIGHT-CLICK IT (web) for its menu, on the three layouts (owner's
  // request of 2026-12-11; see `client-quick-menu.tsx`). The key moves to the wrapper, which is
  // what the list maps now.
  const conMenu = (
    row: (typeof sortedRows)[number],
    render: (menu: LongPressMenuState) => React.ReactNode,
  ) => (
    <ClientQuickMenu
      key={row.client_id}
      clientId={row.client_id}
      clientName={row.name}
      whatsapp={row.whatsapp}
      balanceText={formatBalanceSummary(row.balance, row.balance_usd, row.balance_eur, ledger, usdEur)}
      owesMoney={ownerCountry === "VE" ? row.balance_usd > 0 || row.balance_eur > 0 : row.balance > 0}
      ownerCountry={ownerCountry}
      source={source}
      walkIn={row.client_id === walkInId}
    >
      {render}
    </ClientQuickMenu>
  );

  if (rows.length === 0 && !tourDemoActive) {
    return (
      <EmptyState className="flex-1" title={emptyMessage} />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Campo y chips en la propia pantalla: la lista está justo debajo, así
          que no hay nada que abrir. Cartera es la excepción —su lista queda al
          final de la pantalla— y monta su propia hoja arriba del todo; aquí se
          reconoce porque el estado le llega por contexto.

          order-1 on both breakpoints; on a phone the status legend is split
          off below the list (order-3) instead of riding with the filters. */}
      {sharedFilters ? null : <ClientSearchInline filters={filters} className="order-1" />}
      <div className="order-2 flex flex-col gap-3 md:order-3">
        {sortedRows.length === 0 && !tourDemoActive ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed py-16 text-center">
            <p className="text-sm text-muted-foreground">Ningún cliente coincide con estos filtros.</p>
          </div>
        ) : (
          <>
            {/* Below md the table is stripped to four columns anyway — Puntaje,
                Último abono and Acciones are md-only — so the same four pieces
                of data are shown as cards instead, which read far better on a
                phone than a horizontally scrolling table. md, not sm, so a
                screen either behaves like a phone or doesn't: the bottom nav
                switches at exactly the same width. The tour's demo row isn't
                repeated here — on mobile the tour only runs step 1. */}
            <div className="flex flex-col gap-3 md:hidden">
              {pagedRows.map((row) => {
                // `CT-137`: el estado, su moneda y sus vencidos salen juntos
                // del mismo sitio, para que el chip y la cifra de al lado no
                // puedan hablar de libros distintos.
                const { status, currency, overdueCount } = estadoDe(row);
                return conMenu(row, (menu) => (
                  <button
                    type="button"
                    {...menu.triggerProps}
                    onClick={() => {
                      track("Client Details Opened", { client_id: row.client_id, source });
                      router.push(clientHref(row.client_id, source));
                    }}
                    className={clientCardShell(status)}
                  >
                    {/* The inner white card. Separate from the shell since the
                        spec of 2026-10-04: the shell is only the coloured edge
                        the status paints, and this is the surface. */}
                    <div className={cn(CLIENT_CARD_INNER, CLIENT_CARD_ROW)}>
                    <ClientCardBody
                      name={row.name}
                      documentId={row.document_id}
                      documentType={row.document_type}
                      status={status}
                      overdueCount={overdueCount}
                      monedaDelEstado={currency}
                      hasPendingReview={row.has_pending_review}
                      isFlagged={row.is_flagged}
                      balance={row.balance}
                      balanceUsd={row.balance_usd}
                      balanceEur={row.balance_eur}
                      ledger={ledger}
                      ocultarMonto={ocultarMontos}
                    />
                    </div>
                  </button>
                ));
              })}
            </div>

            {/* FROM 768 TO 1023 PX, CARDS WITH THE TABLE'S ACTIONS (owner's approval of
                2026-11-29, web proposal frame 1, `2363:26071`). With the sidebar open, 768 px
                leaves 480 px of content: a phone's width, where seven columns scrolled inside
                their frame and «Puntaje», «Último abono» and «Acciones» sat out of sight. The
                card is the phone's, and the three actions (Ver más, Compartir saldo,
                WhatsApp) go beside it, OUTSIDE its button, because a button cannot hold
                buttons. The phone keeps its card as it was: it never had these actions. */}
            <div className="hidden flex-col gap-3 md:flex lg:hidden">
              {pagedRows.map((row) => {
                const { status, currency, overdueCount } = estadoDe(row);
                return conMenu(row, (menu) => (
                  <div className={clientCardShell(status)} {...menu.triggerProps}>
                    <div className={cn(CLIENT_CARD_INNER, "flex items-center")}>
                      <button
                        type="button"
                        onClick={() => {
                          track("Client Details Opened", { client_id: row.client_id, source });
                          router.push(clientHref(row.client_id, source));
                        }}
                        className={cn(CLIENT_CARD_ROW, "min-w-0 flex-1 text-left")}
                      >
                        <ClientCardBody
                          name={row.name}
                          documentId={row.document_id}
                          documentType={row.document_type}
                          status={status}
                          overdueCount={overdueCount}
                          monedaDelEstado={currency}
                          hasPendingReview={row.has_pending_review}
                          isFlagged={row.is_flagged}
                          balance={row.balance}
                          balanceUsd={row.balance_usd}
                          balanceEur={row.balance_eur}
                          ledger={ledger}
                          ocultarMonto={ocultarMontos}
                        />
                      </button>
                      <div className="shrink-0 pr-2">{acciones(row)}</div>
                    </div>
                  </div>
                ));
              })}
            </div>

            {/* The table from 1024 px; «Puntaje» and «Último abono» only from 1280 (frame 2,
                `2363:26345`): between 1024 and 1279 they no longer fit beside the amounts, and
                both stay on the client's page. */}
            <div className="hidden overflow-x-auto rounded-lg border lg:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    {rateContext ? (
                      <>
                        {/* Con su bandera, igual que las tarjetas de abajo
                            y que las dos fichas de saldo, desde el
                            2026-10-16. Es la misma pantalla en su otro
                            ancho: dejar las siglas aquí y la bandera en la
                            tarjeta sería la misma columna contada de dos
                            formas según el tamaño del aparato. */}
                        <TableHead>
                          <span className="flex items-center gap-1.5">
                            <CurrencyFlagIcon currency="USD" />
                            Por cobrar USD
                          </span>
                        </TableHead>
                        <TableHead>
                          <span className="flex items-center gap-1.5">
                            <CurrencyFlagIcon currency="EUR" />
                            Por cobrar EUR
                          </span>
                        </TableHead>
                      </>
                    ) : (
                      <TableHead>Por cobrar</TableHead>
                    )}
                    <TableHead>Estado</TableHead>
                    <TableHead className="hidden xl:table-cell">Puntaje</TableHead>
                    <TableHead className="hidden xl:table-cell">Último abono</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tourDemoActive ? (
                    <>
                      <TableRow
                        data-tour="demo-client-row"
                        className="cursor-pointer bg-accent/40"
                        onClick={() => {
                          if (tour.step === 2) tour.advance();
                        }}
                      >
                        <TableCell className="font-medium">
                          <div>
                            Cliente de ejemplo
                            <Badge variant="outline" className="ml-2 align-middle text-[10px]">
                              ejemplo
                            </Badge>
                          </div>
                          <div className="text-xs font-normal text-muted-foreground">—</div>
                        </TableCell>
                        {rateContext ? (
                          <>
                            <TableCell className="tabular-nums">
                              <ExchangeRateBalanceDisplay balance={0} currency="USD" ledger={ledger} size="sm" />
                            </TableCell>
                            <TableCell className="tabular-nums">
                              <ExchangeRateBalanceDisplay balance={0} currency="EUR" ledger={ledger} size="sm" />
                            </TableCell>
                          </>
                        ) : (
                          <TableCell className="tabular-nums">
                            <ExchangeRateBalanceDisplay balance={0} currency={null} ledger={null} size="sm" />
                          </TableCell>
                        )}
                        <TableCell>
                          <Badge variant="outline" className={CLIENT_STATUS_BADGE_CLASS.sin_deuda}>
                            {CLIENT_STATUS_LABEL.sin_deuda}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground xl:table-cell">—</TableCell>
                        <TableCell className="hidden text-muted-foreground xl:table-cell">—</TableCell>
                        <TableCell className="hidden md:table-cell" />
                      </TableRow>
                    </>
                  ) : null}
                  {pagedRows.map((row) => {
                    const { status, overdueCount } = estadoDe(row);
                    // The Mostrador has no credit score (owner's request of 2026-12-27, «no debe
                    // poder … mostrar puntaje de crédito»): it is nobody, and it never owes.
                    const score = row.client_id === walkInId ? undefined : scores?.[row.client_id];
                    return conMenu(row, (menu) => (
                      <TableRow
                        {...menu.triggerProps}
                        className="cursor-pointer"
                        onClick={() => {
                          track("Client Details Opened", { client_id: row.client_id, source });
                          router.push(clientHref(row.client_id, source));
                        }}
                      >
                        <TableCell className="font-medium">
                          <div>
                            {row.name}
                            {row.has_pending_review ? (
                              <Badge variant="outline" className="ml-2 align-middle text-[10px]">
                                revisar
                              </Badge>
                            ) : null}
                          </div>
                          <div className="text-xs font-normal text-muted-foreground">
                            {formatDocumentId(row.document_id, row.document_type)}
                          </div>
                        </TableCell>
                        {rateContext ? (
                          <>
                            <TableCell className="tabular-nums">
                              {ocultarMontos ? montoOculto(true) : (
                                <ExchangeRateBalanceDisplay
                                  balance={row.balance_usd}
                                  currency="USD"
                                  ledger={ledger}
                                  size="sm"
                                />
                              )}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {ocultarMontos ? montoOculto(true) : (
                                <ExchangeRateBalanceDisplay
                                  balance={row.balance_eur}
                                  currency="EUR"
                                  ledger={ledger}
                                  size="sm"
                                />
                              )}
                            </TableCell>
                          </>
                        ) : (
                          <TableCell className="tabular-nums">
                            {ocultarMontos ? montoOculto(false) : (
                              <ExchangeRateBalanceDisplay balance={row.balance} currency={null} ledger={null} size="sm" />
                            )}
                          </TableCell>
                        )}
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant="outline" className={CLIENT_STATUS_BADGE_CLASS[status]}>
                              {clientStatusLabel(status, overdueCount)}
                            </Badge>
                            {row.is_flagged ? (
                              <Badge variant="outline" className={MALA_PAGA_BADGE_CLASS}>
                                Mala paga
                              </Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="hidden xl:table-cell">
                          {score ? (
                            <div className="flex items-center gap-1.5">
                              <span className="tabular-nums">{score.score}</span>
                              <Badge variant="outline" className={CREDIT_SCORE_TIER_BADGE_CLASS[score.tier]}>
                                {score.tier}
                              </Badge>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground xl:table-cell">
                          {row.last_payment_at ? <Fecha iso={row.last_payment_at} /> : "Nunca"}
                          <span className="ml-1 text-xs">({row.days_since_payment}d)</span>
                        </TableCell>
                        <TableCell className="hidden md:table-cell" onClick={(e) => e.stopPropagation()}>
                          {acciones(row)}
                        </TableCell>
                      </TableRow>
                    ));
                  })}
                </TableBody>
              </Table>
            </div>

            {pageCount > 1 ? (
              <Pagination>
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      href="#"
                      text="Anterior"
                      onClick={(e) => {
                        e.preventDefault();
                        if (safePage > 1) setPage(safePage - 1);
                      }}
                      className={safePage <= 1 ? "pointer-events-none opacity-50" : undefined}
                    />
                  </PaginationItem>
                  <PaginationItem>
                    <span className="px-2 text-sm text-muted-foreground">
                      Página {safePage} de {pageCount}
                    </span>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      href="#"
                      text="Siguiente"
                      onClick={(e) => {
                        e.preventDefault();
                        if (safePage < pageCount) setPage(safePage + 1);
                      }}
                      className={safePage >= pageCount ? "pointer-events-none opacity-50" : undefined}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            ) : null}
          </>
        )}
      </div>

      {/* Phone only — above sm the legend rides inside the filter row instead,
          and this renders nothing. */}
      <ClientStatusLegend className="order-3" />
    </div>
  );
}
