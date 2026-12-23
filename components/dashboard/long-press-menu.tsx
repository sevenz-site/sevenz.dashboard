"use client";

// ─────────────────────────────────────────────────────────────────────────
// THE MENU THAT OPENS BY HOLDING A CARD (phone) OR RIGHT-CLICKING IT (web)
//
// Owner's request of 2026-12-11: holding a client, a catalogue product or a promotion opens a
// menu with that thing's actions. Asked how the web opens it, where nothing can be «held»
// with a mouse, he chose «Clic derecho».
//
// ONE PIECE FOR THE THREE LISTS (CLAUDE.md, «Un valor visual que sale en más de una pantalla
// NACE en un componente»): the gesture, where the menu appears and the click it must swallow
// live here; each list only says which items it offers.
//
// WHY `useLongPress` AND NOT RADIX'S ContextMenu, which was tried first the same day. Radix
// opens after 700 ms and cancels on ANY `pointermove`, so a finger that trembles a pixel on
// an iPhone never gets its menu. `useLongPress` (CT-21) is the gesture the app already uses
// for multi-select: 500 ms like the phone's own, a 10 px tolerance before it reads the
// movement as a scroll, and the iOS callout and text selection switched off. Two long
// presses in one app that feel different would be learned twice.
//
// WHERE IT OPENS: at the finger, through a zero-size anchor fixed at the press point and
// portalled to `<body>`. Portalled because a card can be a `<tr>`, and a `<span>` inside a
// `<tbody>` is invalid HTML that React reports as a hydration error.
//
// NOTHING MOUNTS UNTIL THE FIRST PRESS (`armed`). A list of hundreds of clients would otherwise
// mount hundreds of menus nobody opens, and the portal needs `document`, which the server
// render does not have.
//
// THE MENU AND ITS DIALOGS GO NEXT TO THE HELD ELEMENT, NEVER INSIDE IT. React bubbles events
// through portals along the component tree, so a menu rendered inside the card would send its
// own taps to the card's handlers: a press on an item would start the card's long-press timer,
// and the click-swallowing below would eat the item's click.
//
// THE CLICK AFTER THE PRESS IS SWALLOWED. Lifting the finger after a long press still fires
// `click` on the card underneath, which would open the client's ficha behind the menu that
// just appeared. `onClickCapture` drops it, and only it: the next press starts clean.
//
// NOT TESTABLE HERE: the browser pane delivers mouse clicks even at phone width. The touch
// path was exercised with synthetic touch pointer events; a real iPhone and a real Android
// are still to be tried, and the QA table says so.

import { useCallback, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLongPress } from "@/hooks/use-long-press";

export type LongPressMenuState = {
  // Spread on the element that is held: the card's button, the card's wrapper or a `<tr>`.
  triggerProps: {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
    onContextMenu: (e: React.MouseEvent) => void;
    onClickCapture: (e: React.MouseEvent) => void;
    style?: React.CSSProperties;
  };
  open: boolean;
  armed: boolean;
  point: { x: number; y: number };
  setOpen: (open: boolean) => void;
  // Opens the menu at a point on the screen without a press: the catalogue rows' ⋮ button
  // (2026-12-22) opens the same menu as holding the row, anchored at the button.
  openAt: (x: number, y: number) => void;
};

export function useLongPressMenu(active = true): LongPressMenuState {
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  // Kept after closing, so the menu fades out where it was instead of jumping to 0,0.
  const [point, setPoint] = useState({ x: 0, y: 0 });
  const lastDown = useRef({ x: 0, y: 0 });
  // Whether the click that follows must be swallowed. Set by a TOUCH opening only: the long-press
  // timer, or the `contextmenu` Android fires on a long press, sometimes before our timer. A
  // right-click fires no click after it, and a keyboard's menu key is followed by the owner's
  // own Enter, which must not be eaten. Cleared by the next press and once used, and only
  // honoured for a moment after the finger LIFTS (not after the menu opens: a finger may stay
  // down for seconds). The click a lifted finger fires comes within milliseconds, so a click
  // later than that (a keyboard Enter, a script) is the owner's and goes through.
  const swallowNextClick = useRef(false);
  const swallowSetAt = useRef(0);
  const lastPointerType = useRef<string>("mouse");

  const openAt = useCallback((x: number, y: number) => {
    setPoint({ x, y });
    setArmed(true);
    setOpen(true);
  }, []);

  const press = useLongPress(() => {
    swallowNextClick.current = true;
    swallowSetAt.current = Date.now();
    openAt(lastDown.current.x, lastDown.current.y);
  }, active);

  // Events from a portal (a dialog the card itself mounts, like «¿Cuál es su número?» on the
  // tablet card) bubble here through the React tree without being inside the card's DOM. Only
  // presses that really land on the card count.
  const fromInside = (e: React.SyntheticEvent) => e.currentTarget.contains(e.target as Node);

  const triggerProps: LongPressMenuState["triggerProps"] = {
    ...press.props,
    onPointerDown: (e) => {
      if (!fromInside(e)) return;
      swallowNextClick.current = false;
      lastPointerType.current = e.pointerType;
      lastDown.current = { x: e.clientX, y: e.clientY };
      press.props.onPointerDown(e);
    },
    onContextMenu: (e) => {
      if (!active || !fromInside(e)) return;
      e.preventDefault();
      swallowNextClick.current = lastPointerType.current === "touch";
      swallowSetAt.current = Date.now();
      // The keyboard's menu key fires `contextmenu` at 0,0: open over the element instead.
      const r = e.currentTarget.getBoundingClientRect();
      const x = e.clientX || r.left + Math.min(24, r.width / 2);
      const y = e.clientY || r.top + r.height / 2;
      openAt(x, y);
    },
    onPointerUp: () => {
      if (swallowNextClick.current) swallowSetAt.current = Date.now();
      press.props.onPointerUp();
    },
    onClickCapture: (e) => {
      if (!fromInside(e)) return;
      if (swallowNextClick.current && Date.now() - swallowSetAt.current < 1000) {
        e.preventDefault();
        e.stopPropagation();
      }
      swallowNextClick.current = false;
    },
  };

  return { triggerProps, open, armed, point, setOpen, openAt };
}

export function LongPressMenu({
  state,
  label,
  children,
}: {
  state: LongPressMenuState;
  // The name of what the menu acts on, on top of the items: a held card is not always the
  // one the owner meant, and the menu should say whose it is before anything is tapped.
  label?: string;
  children: ReactNode;
}) {
  if (!state.armed) return null;
  return (
    <DropdownMenu open={state.open} onOpenChange={state.setOpen}>
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            tabIndex={-1}
            className="pointer-events-none fixed size-0"
            style={{ left: state.point.x, top: state.point.y }}
          />
        </DropdownMenuTrigger>,
        document.body,
      )}
      <DropdownMenuContent align="start" collisionPadding={8} className="w-auto max-w-[min(20rem,calc(100vw-1rem))] min-w-52">
        {label ? <DropdownMenuLabel className="truncate">{label}</DropdownMenuLabel> : null}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
