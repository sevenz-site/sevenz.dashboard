import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { ZonaDelNegocioProvider } from "@/components/fecha";
import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import Image from "next/image";
import { AppSidebar } from "@/components/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TourProvider } from "@/components/dashboard/tour-provider";
import { WelcomeGate } from "@/components/onboarding/welcome-carousel";
import { NotificationsButton } from "@/components/dashboard/notifications-button";
import { SidebarMenuTrigger } from "@/components/dashboard/sidebar-menu-trigger";
import { UnreadNotificationsProvider } from "@/components/dashboard/unread-notifications-context";
import { MixpanelIdentify } from "@/components/dashboard/mixpanel-identify";
import { MobileNav } from "@/components/dashboard/mobile-nav";
import { AppMain } from "@/components/dashboard/app-main";
import { AppHeader } from "@/components/dashboard/app-header";
import { ImportProvider } from "@/components/import/import-provider";
import { CreateWithAiProvider } from "@/components/ai-products/create-with-ai-provider";
import { SpreadsheetImportProvider } from "@/components/spreadsheet-import/spreadsheet-import-provider";
import { SearchFocusProvider } from "@/components/dashboard/search-focus-context";
import { RevisionEnCursoProvider } from "@/components/import/revision-en-curso";
import { UnsavedChangesProvider } from "@/components/unsaved-changes-context";
import { CuentaPausadaProvider } from "@/components/dashboard/cuenta-pausada";
import { PushCashSound } from "@/components/push-cash-sound";
import { motivoDeBloqueo } from "@/lib/cuenta-pausada-server";
import { cookies } from "next/headers";
import { countUnreadNotifications } from "@/lib/notifications/unread-count";
import { refreshStockAlerts } from "@/lib/stock-alerts";
import { STOCK_ALERTS_DAY_COOKIE, stockAlertsDayValue } from "@/lib/stock-alerts-day";
import { getCurrentUser, getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { getImportUsageForOwner } from "@/lib/import-usage";
import { getBarcodeSettings } from "@/lib/barcodes/setting-server";
import { BarcodeScannerProvider } from "@/components/barcode/scanner-provider";
import { hasUnreadAssistantNote } from "@/lib/reports/assistant/unread";
import { UnreadReportProvider } from "@/components/dashboard/unread-report-context";
import { can, requirePageContext } from "@/lib/auth/session-context";
import { SaleCatalogPrefetch } from "@/components/dashboard/sale-catalog-prefetch";
import { LiveSync } from "@/components/dashboard/live-sync";
import { getChangeChannel } from "@/lib/live/channel-server";
import { readActionIds } from "@/lib/live/read-actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured()) {
    return <SetupNotice />;
  }

  const supabase = await getRequestClient();
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }
  // PL-52 (D32): every screen of the app is the owner's until phase 2 gives
  // each one its permission. This is the door for all of them at once.
  // It also closes the app after «No fui yo» (lib/security/reset-gate.ts).
  const ctx = await requirePageContext();

  // The proxy already ran today's refresh on the first page visit of the day
  // and left this cookie; see lib/stock-alerts-day.ts for when it did not.
  const stockAlertsDue =
    (await cookies()).get(STOCK_ALERTS_DAY_COOKIE)?.value !== stockAlertsDayValue(ctx.ownerId);

  const [{ data: owner }, unreadCount, importUsage, motivo, barcodes, reportUnread, usdEur, changeChannel] = await Promise.all([
    // Shared with the page and the rate helpers through React cache(): one
    // `owners` read per request instead of one per caller.
    getOwnerShellRow(supabase, ctx.ownerId),
    // Today's inventory notices (CT-162) before counting, so a product still
    // low since yesterday puts its notice in the badge on the first load of
    // the day. Chained, not parallel: the count has to see the new row.
    // Since 2026-11-15 only when the day's refresh has not happened yet, and
    // the count takes the user already validated above instead of asking Auth
    // again through the server action.
    (stockAlertsDue ? refreshStockAlerts(supabase) : Promise.resolve()).then(() =>
      countUnreadNotifications(supabase, ctx.ownerId),
    ),
    getImportUsageForOwner(supabase, ctx.ownerId),
    // Si la cuenta esta pausada. Va en el layout y no en la cartera porque
    // el aviso tiene que salir se entre por donde se entre, y porque desde
    // aqui lo ve cualquier pantalla que rechace una escritura.
    motivoDeBloqueo(supabase, ctx.ownerId),
    // CT-182: whether the scan button, the code field and the gun's sheets are on.
    getBarcodeSettings(supabase, ctx.ownerId),
    // The red dot on «Reportes» (2026-11-25): two one-row reads. See
    // lib/reports/assistant/unread.ts.
    hasUnreadAssistantNote(supabase, ctx.ownerId),
    // Two or three decimals in dollars and euros, chosen in Mi negocio (2026-12-18).
    ownerUsdEurDecimals(supabase, ctx.ownerId),
    getChangeChannel(supabase),
  ]);

  // THE WELCOME CAROUSEL (2026-12-20), only for an owner whose balloon tour is still pending: it
  // comes before the tour, so whoever finished the tour is past it, and no one else pays for this
  // read. On its own and not in OWNER_SHELL_COLUMNS because an error here (the column of migration
  // 290 not there yet) must mean «no carousel», never an app without its owner row.
  let welcomePending = false;
  if (owner && ctx.isOwner && !owner.onboarding_completed_at) {
    const { data: welcome, error } = await supabase
      .from("owners")
      .select("welcome_completed_at")
      .eq("id", ctx.ownerId)
      .maybeSingle();
    if (error) console.error("[layout] welcome_completed_at:", error.message);
    else welcomePending = Boolean(welcome) && !welcome?.welcome_completed_at;
  }

  return (
    <ZonaDelNegocioProvider country={owner?.country ?? null}>
    <MoneyDecimalsProvider value={usdEur}>
    <CuentaPausadaProvider pausada={motivo !== null} motivo={motivo} correo={user.email ?? null}>
    <ImportProvider initialUsage={importUsage}>
    <CreateWithAiProvider>
    <SpreadsheetImportProvider>
    <SearchFocusProvider>
    <RevisionEnCursoProvider>
      <MixpanelIdentify ownerId={ctx.ownerId} email={user.email ?? ""} plan={owner?.plan ?? "free"} />
      <SaleCatalogPrefetch ownerId={ctx.ownerId} enabled={can(ctx, "catalog.view")} tabs={ctx.isOwner} />
      {/* What another device saves shows here within a second or two (migration 294). */}
      <LiveSync token={changeChannel.token} marker={changeChannel.marker} readActions={readActionIds()} />
      {/* MS-5: the till sound when a new-order push arrives with the app on screen. */}
      <PushCashSound />
      {/* Outside the tour and the whole shell: until it ends, neither the balloons nor the menu
          nor a dialog of Inicio exist to appear on top of it. */}
      <WelcomeGate pending={welcomePending} country={owner?.country ?? null}>
      <TourProvider active={!owner?.onboarding_completed_at}>
        <UnsavedChangesProvider>
          <UnreadNotificationsProvider initialCount={unreadCount}>
          <UnreadReportProvider initialUnread={reportUnread}>
          {/* The barcode scanner (CT-182). Wraps the whole shell because its gun guard is on
              for every screen, switch or no switch. */}
          <BarcodeScannerProvider
            enabled={barcodes.enabled}
            ownerId={ctx.ownerId}
            lowStockThreshold={barcodes.lowStockThreshold}
          >
          {/* THE SIDEBAR OPENS AS IT WAS LEFT (web proposal of 2026-11-29, frame 7). The provider
              has always written `sidebar_state`; nothing read it back, so a folded sidebar came
              back open on every page load. Absent cookie, open, as before. */}
          <SidebarProvider defaultOpen={(await cookies()).get("sidebar_state")?.value !== "false"}>
            <AppSidebar businessName={owner?.business_name || user.email || "Mi negocio"} />
            {/* `min-w-0`: as a flex item beside the sidebar this column defaults to
                `min-width: auto`, so it grew to the intrinsic width of its widest
                content (the client table's desktop columns) instead of leaving the
                table's own `overflow-x-auto` to absorb it. Measured in the web audit
                of 2026-11-28: Inicio, Clientes, Malas pagas, Pedidos and the client's
                page ran off the right edge by up to 256px between 768 and 1279px
                (the sidebar's width); 0px with this class. Phone and 1280+ were
                never affected. */}
            <SidebarInset className="min-w-0">
              <AppHeader>
                {/* Phone: the sidebar trigger on the left, the full wordmark on
                    the right — the business name moved under Cartera's greeting
                    and the bottom bar no longer carries "Menú", so this trigger
                    is the only way into the sidebar there. Swapped with CSS
                    rather than a JS check so neither version flashes on load.

                    NO FOLD BUTTON HERE ON A COMPUTER since 2026-11-29 (owner's
                    decision: «sí, quítalo», after seeing both side by side).
                    The sidebar carries its own in its header, on every screen,
                    so this one sat 50 px from it doing the same thing. Folding
                    is still there, in the sidebar and with Ctrl+B. */}
                <SidebarMenuTrigger className="-ml-1 md:hidden" />
                <span className="hidden text-sm font-medium text-muted-foreground md:inline">
                  {owner?.business_name || "Mi negocio"}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  {/* Desktop only: a phone reaches the same list through the
                      bottom bar's Notificaciones and the /notificaciones page. */}
                  <div className="hidden md:block">
                    <NotificationsButton />
                  </div>
                  <Image
                    src="/logo-primary.svg"
                    alt="Sevenz"
                    width={96}
                    height={30}
                    className="h-7 w-auto md:hidden"
                    priority
                  />
                </div>
              </AppHeader>
              {/* Reserves the bar's height plus the iPhone home-indicator strip, so
                  the last row of a list is never stranded underneath it. Kept
                  constant whether the bar is currently visible or not —
                  otherwise the page would jump every time a dialog opened. */}
              <AppMain>{children}</AppMain>
              <MobileNav />
            </SidebarInset>
          </SidebarProvider>
          </BarcodeScannerProvider>
          </UnreadReportProvider>
          </UnreadNotificationsProvider>
        </UnsavedChangesProvider>
      </TourProvider>
      </WelcomeGate>
    </RevisionEnCursoProvider>
    </SearchFocusProvider>
    </SpreadsheetImportProvider>
    </CreateWithAiProvider>
    </ImportProvider>
    </CuentaPausadaProvider>
    </MoneyDecimalsProvider>
    </ZonaDelNegocioProvider>
  );
}
