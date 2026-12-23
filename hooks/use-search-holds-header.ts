"use client";

import { useEffect, useState, type RefObject } from "react";

// THE SEARCH FIELD HOLDS THE DARK HEADER COLLAPSED. Owner's request of 2026-12-22: «Al
// seleccionar el search bar en "Catálogo", el header debe pasar a su variante contraída como
// cuando se hace scroll y el input focused (…) El comportamiento del header y del search al
// seleccionarlo y contraer el header replícalo en el resto del app». Asked whether it should
// reopen when the keyboard closes, he chose «Contraída con texto»: collapsed while the field
// has the focus OR has text in it, and back to the scroll's rule only once it is empty and
// unfocused.
//
// It answers two questions about whatever field sits inside `ref`: is the focus in there, and
// does its input hold text. Both headers (`screen-header.tsx` and `home-header.tsx`) feed it
// the wrapper around their search slot and collapse when either is true.
//
// READ FROM THE DOM AND NOT FROM EACH SCREEN'S STATE, on purpose. Eight screens pass eight
// different search fields, each with its own query in its own context (clients, catalogue,
// orders, reports, suppliers…). Threading «has text» out of each one would be eight edits that
// have to stay in step, and the ninth screen would forget. The input is the one thing they
// all share.
//
// WHY IT LISTENS ON THE WHOLE DOCUMENT and not only on the field. The text can change without
// the field firing anything: a «Limpiar filtros» or an ✕ elsewhere on the screen sets the
// query to "" through React. A click or key anywhere re-reads the field one frame later, after
// React has committed — so the header reopens when the query is cleared from outside too.
export function useSearchHoldsHeader(ref: RefObject<HTMLElement | null>) {
  const [state, setState] = useState({ focused: false, hasText: false });

  useEffect(() => {
    let frame = 0;
    const read = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const box = ref.current;
        const input = box?.querySelector("input");
        const focused = !!box && box.contains(document.activeElement);
        const hasText = !!input && input.value.trim() !== "";
        setState((prev) => (prev.focused === focused && prev.hasText === hasText ? prev : { focused, hasText }));
      });
    };
    // Once on mount: a screen can be entered with a query already in its filter context.
    read();
    const events = ["focusin", "focusout", "input", "click", "keyup", "change"] as const;
    for (const e of events) document.addEventListener(e, read, true);
    return () => {
      for (const e of events) document.removeEventListener(e, read, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref]);

  return state;
}
