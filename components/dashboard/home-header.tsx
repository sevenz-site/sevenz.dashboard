"use client";

import Image from "next/image";
import Link from "next/link";
import { Bell, ScanBarcode, Store } from "lucide-react";
import { useBarcodeScanner } from "@/components/barcode/scanner-provider";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { ImportarCartera } from "@/components/dashboard/importar-cartera";
import { NotificationsButton } from "@/components/dashboard/notifications-button";
import { SidebarMenuTrigger } from "@/components/dashboard/sidebar-menu-trigger";
import { useUnreadNotifications } from "@/components/dashboard/unread-notifications-context";
import { useRef } from "react";
import { useSearchHoldsHeader } from "@/hooks/use-search-holds-header";
import { useCollapseOnScroll } from "@/hooks/use-collapse-on-scroll";
import { BADGE_MAX } from "@/lib/types";

// THE INICIO HEADER — delivery 2 of the 2026-10-03 redesign
//
// One dark block that swallows the app bar on this screen: brand, menu,
// notifications, greeting, business name, «Subir libreta» and the search field. On
// `/dashboard` the layout's `AppHeader` hides itself on purpose (see its own
// note), because two stacked bars on a phone cost ~110px of the 667 there are.
//
// ─────────────────────────────────────────────────────────────────────────
// NOT ONE SEMANTIC TOKEN IN THIS FILE, and that isn't purism
//
// The background is `--brand-primary`, which is the same value in light and in
// dark. On a surface that does NOT invert, a colour that DOES is exactly what
// breaks contrast without anyone noticing: `text-muted-foreground` on this grey
// is grey on grey in the light theme. Hence `white/70` and `--brand-secondary`
// instead of tokens. It is the two-layer rule in `DESIGN-SYSTEM.md`, and the
// numbers come from `npm run qa:contraste`.
//
// ─────────────────────────────────────────────────────────────────────────
// WHY THIS IS ONE `sticky` ELEMENT AND NOT THREE
//
// The first version made the brand row and the search field sticky separately,
// letting the greeting scroll away between them: zero JavaScript and zero jump.
// It does not work, and the reason is easy to miss: **a `sticky` element only
// sticks inside its containing block**. If that block is the dark div — 168px
// tall — then past 168px of scroll both rows come unstuck and leave with it.
// The header would stay pinned exactly until it starts to be needed.
//
// Sticking the WHOLE block makes its containing block the screen's column,
// which runs to the bottom — so it stays up for the whole page. The price is
// that the greeting has to hide via state, and the rules for that live in
// `useCollapseOnScroll`, shared with the header of Clientes, Malas pagas and
// Papelera.
export function HomeHeader({
  firstName,
  businessName,
  children,
}: {
  firstName: string | null;
  businessName: string;
  // The search field. It arrives as a child rather than being imported here
  // because it needs `ClientFilterProvider`'s state, which the page mounts: the
  // match list and the cartera at the bottom have to filter by the same thing.
  children: React.ReactNode;
}) {
  // COLLAPSED WHILE THE SEARCH IS IN USE (owner, 2026-12-22): focused, or holding text, the
  // same rule as every other dark header. See `useSearchHoldsHeader`; the scroll's rule, and
  // why it is frozen meanwhile, is in `useCollapseOnScroll`.
  const searchRef = useRef<HTMLDivElement>(null);
  const searching = useSearchHoldsHeader(searchRef);
  const held = searching.focused || searching.hasText;
  const { collapsed: byScroll, collapsibleRef } = useCollapseOnScroll(held);
  const collapsed = held || byScroll;
  const scanner = useBarcodeScanner();
  const guardia = useGuardiaDeCuentaPausada();

  return (
    // `-mx-4 -mt-4` against `AppMain`'s `p-4`: the header runs edge to edge. It
    // is the same device the other screens' contextual bars use. `z-20` puts it
    // over the page and under dialogs and sheets, which live at z-50 — same as
    // the `AppHeader` it replaces.
    <header className="sticky top-0 z-20 -mx-4 -mt-4 flex flex-col bg-brand-primary">
      {/* NO PADDING AND NO GAP ON THE HEADER ITSELF, which is how the Figma
          spec of 2026-10-04 builds it: each of the three rows carries its own,
          and they are not the same. The brand row is 16 all round, the greeting
          is 12 over 10, and the search field has 24 below it and 16 above. A
          single gap on the parent cannot express that, and averaging it is how
          a layout stops matching its design one row at a time. */}
      <div className="flex items-center justify-between gap-2 px-4 py-4">
        {/* Trigger and logo in one group, so the logo stays on the left edge on
            a phone — where there is no trigger — and keeps hugging the trigger
            from md up. Left as three loose children, `justify-between` centred
            the wordmark on desktop and only there, which reads as two different
            headers rather than one. */}
        <div className="flex min-w-0 items-center gap-2">
          {/* DESKTOP ONLY since delivery 3. On a phone the bottom bar now
              carries "Menú", which opens this same sidebar, so a hamburger up
              here would be the second door to one room.

              It stays from md up because the bottom bar is `md:hidden`: on a
              desktop there is no bar, and without this the owner could not
              reopen a collapsed rail from Inicio at all. The two are one
              control split across the breakpoint, not a leftover.

              It is the hamburger and not the panel glyph the app uses elsewhere
              on desktop. One glyph on one surface costs less than two different
              icons for the same action, and the rail keeps its own control on
              every other screen. */}
          <SidebarMenuTrigger className="-ml-2 hidden shrink-0 text-white hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 md:flex" />
          {/* The secondary variant of the logo: #DADADA plus the brand orange.
              It has been in `public/` since delivery 1 waiting for exactly this
              — the primary one is dark grey and would not show on #272727. */}
          <Image
            src="/logo-secundary.svg"
            alt="Sevenz"
            width={111}
            height={40}
            className="h-8 w-auto"
            priority
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* Desktop: the usual popover, with its list inside. Phone: a link to
              /notificaciones, because a 320px popover anchored to the corner of
              a 375px screen has nowhere to land. It is the same split the app
              already made, except the phone now has a door in the header too
              and not only in the bottom bar. */}
          <div className="hidden md:block">
            <NotificationsButton className="text-white hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40" />
          </div>
          <Link
            href="/notificaciones"
            className="flex h-[38px] items-center gap-1 rounded-md px-2 text-sm font-medium text-white outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 md:hidden"
          >
            {/* Label first, bell second. The spec puts the count ON the bell,
                so the badge needs the icon as its positioning box — anchoring
                it to the whole link would float the number off the far corner
                of the text instead. */}
            Notificaciones
            <span className="relative shrink-0">
              <Bell className="size-6" aria-hidden="true" />
              <UnreadBadge />
            </span>
          </Link>
          {/* THE SCAN BUTTON, UP HERE ON INICIO ONLY (MS-58, D56), owner on 2026-12-28: «el
              scaner sube a la cabecera en solo en las pantallas de inicio, en el resto de las
              pantallas queda igual flotante donde está». Its floating spot on Inicio went to
              the assistant (`assistant-fab.tsx`). Phone only, like the floating one it
              replaces: the computer never had a scan button. Same two guards as that one: only
              with «Trabajar con códigos de barras» on, and a paused account gets its dialog
              instead of the camera. NOT IN A FRAME: the owner's «Inicio» frame has no scanner;
              RIGHT of Notificaciones, the owner's correction of
              2026-12-28 («Scaner a la derecha de notificaciones, no a la izquierda»); same 38px height. */}
          {scanner.enabled ? (
            <button
              type="button"
              aria-label="Escanear código"
              onClick={() => {
                if (guardia()) return;
                scanner.openCamera();
              }}
              className="flex size-[38px] items-center justify-center rounded-md text-white outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 md:hidden"
            >
              <ScanBarcode className="size-6" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* What goes away on scroll. It disappears at once, unanimated: animating
          the exit moves the screen while the owner is already reading, and on a
          cheap phone it stutters. Same call as `HideWhileSearching`.

          The ~56px jump on collapse is inherent to any header that shrinks, and
          it is the price of keeping the search field up top. The two guards
          above exist so it happens ONCE and not in a loop. */}
      {collapsed ? null : (
        <div ref={collapsibleRef} className="flex items-start justify-between gap-0.5 px-4 pt-3 pb-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            {/* `first_name` is required by both signup and "Mi negocio", in the
                browser and on the server, so it is treated as present. The
                guard is only for a row that predates that rule: rendering
                "¡Hola !" would be worse than dropping the name. */}
            <p className="text-2xl font-semibold text-white">
              ¡Hola{firstName ? ` ${firstName}` : ""}!
            </p>
            {/* At both widths now. It used to be `md:hidden` because the app bar
                carried the business name from md up and showing it twice read
                as a mistake; on this screen that bar is gone, so this is the
                only place the owner sees which business they are in. */}
            <p className="flex items-center gap-1.5 text-sm text-white/70">
              <Store className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{businessName}</span>
            </p>
          </div>
          {/* «SUBIR LIBRETA» WHERE «ÚLTIMA CONEXIÓN» WAS. Owner's request of 2026-12-11: «Eliminar
              el label "Por cobrar", el botón "Subir libreta" cambiarlo a donde está "Última
              conexión con mismo estilo de color de la información a eliminar (verificar WCAG) y
              eliminar esa información de "Última conexión"». The last sign-in is gone from the
              screen at his request, not as a side effect; it was a two-line corner label
              («Última conexión: / 12 sept. 2026, 11:45 p. m.») formatted in the owner's zone.

              What moving it here costs: this row is the part of the header that hides on
              scroll, so the button is reachable at the top of the page only. It was no better
              before, where it scrolled away with the page; the sidebar keeps its own door.

              `shrink-0` keeps it whole: a long first name wraps the greeting instead. */}
          <div className="shrink-0">
            <ImportarCartera variant="header" />
          </div>
        </div>
      )}

      {/* 24 below and 16 above, from the spec. The gap under the field is the
          one that is deliberately bigger: it is what separates the dark block
          from the page, and the collapsed header leans on it too. */}
      <div ref={searchRef} className="px-4 pt-4 pb-6">{children}</div>
    </header>
  );
}

// The badge, in its own component for one concrete reason: to subscribe to the
// context in here and not in the header. If `HomeHeader` read
// `useUnreadNotifications()`, every change to that number would re-render the
// whole header — search field included, with the owner typing in it.
function UnreadBadge() {
  const { unreadCount } = useUnreadNotifications();
  if (unreadCount <= 0) return null;
  return (
    // Identical to the bottom bar's, on purpose: it is the same notice seen
    // from two places and it has to be the same red dot.
    //
    // It carried a `ring-2 ring-brand-primary` for half an hour, on the grounds
    // that the red did not reach the 3:1 WCAG 1.4.11 asks of a graphic that
    // means something. Two things were wrong and `npm run qa:contraste` said
    // both: the red against #272727 is 3,14:1 — it passes on its own — and a
    // ring in the exact colour of the header it is drawn on is invisible, so it
    // was fixing nothing. The white number inside sits at 4,76:1, which is the
    // one that is genuinely tight: if anyone lightens that red, it falls first.
    <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] font-medium text-white">
      {unreadCount > BADGE_MAX ? `${BADGE_MAX}+` : unreadCount}
    </span>
  );
}
