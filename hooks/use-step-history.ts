"use client";

import { useEffect, useRef, useState } from "react";
import { newFlowId } from "@/lib/analytics/flow-client";

// THE PHONE'S BACK BUTTON GOES BACK ONE STEP, AND STAYS IN THE FLOW — for a flow whose steps live
// in `useState`.
//
// Owner's rule (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ, Y NUNCA SACA DE UN FLUJO A MEDIAS»,
// 2026-12-11). To the browser such a flow is ONE page: without this, «<» on step 2 leaves it with
// everything typed. The owner asked for it flow by flow -- the sale on 2026-12-11, the product on
// 2026-12-13, «Nuevo cliente» and «Crear promoción» on 2026-12-19 -- so the next one mounts this
// instead of meeting the fault again.
//
// `nueva-venta.tsx` and `producto-flujo.tsx` carry their own older copy of the mechanism. They were
// left as they are on purpose: both work, and both also use their index to leave the flow.
//
// `position` is the step, or anything else that «<» should undo first (an open sheet). Moving
// FORWARD pushes an entry with no address of its own. Moving BACK inside the flow (the arrow, a
// «Revisar» link, an error that returns to step 1) rewinds to the entry that position already has,
// so one tap is always one step. `onBack` puts a position on screen.
//
// After saving, `finishFlow` closes every entry of the flow: see `lib/navigation/finished-flows.ts`.
type Mark = { flow: string; i: number };
const markOf = (state: unknown) => (state as { sevenzSteps?: Mark } | null)?.sevenzSteps;

export function useStepHistory<T extends string | number>(position: T, onBack: (to: T) => void) {
  const [flow] = useState(newFlowId);
  const stack = useRef<T[]>([]);
  const index = useRef(0);

  // THE LISTENER BELOW IS ADDED ONCE, so `onBack` reaches it through a ref and never through its
  // dependencies. Next hears `popstate` first and React redraws before the next listener runs: one
  // that is removed and added again on every render is gone by its turn, and «<» changed the history
  // but not the screen. Measured on 2026-12-19.
  const latestOnBack = useRef(onBack);
  useEffect(() => {
    latestOnBack.current = onBack;
  });

  useEffect(() => {
    if (stack.current.length === 0) {
      stack.current = [position];
      window.history.replaceState({ ...window.history.state, sevenzSteps: { flow, i: 0 } }, "");
      return;
    }
    if (stack.current[index.current] === position) return;
    const earlier = index.current > 0 ? stack.current.lastIndexOf(position, index.current - 1) : -1;
    if (earlier >= 0) {
      window.history.go(earlier - index.current);
      index.current = earlier;
      return;
    }
    // THE ENTRY BEING LEFT GETS ITS MARK BACK if it lost it. Next rewrites the current entry's
    // state when a server action revalidates the page, and that drops our mark: in the assistant,
    // a reply arrived, the owner opened a photo, and back from it found an unmarked entry and did
    // nothing (measured 2026-12-28). It is ours for sure: it is the screen on display right now.
    if (!markOf(window.history.state)) {
      window.history.replaceState({ ...window.history.state, sevenzSteps: { flow, i: index.current } }, "");
    }
    stack.current = [...stack.current.slice(0, index.current + 1), position];
    index.current += 1;
    window.history.pushState({ sevenzSteps: { flow, i: index.current } }, "");
  }, [position, flow]);

  useEffect(() => {
    function onPop(e: PopStateEvent) {
      const mark = markOf(e.state);
      if (!mark) return;
      // An entry left by an earlier pass through this screen: a tap that would do nothing.
      if (mark.flow !== flow) {
        window.history.back();
        return;
      }
      // OUR OWN REWIND, already on screen. Calling `onBack` here would erase the error that sent
      // the shopkeeper back to step 1, an instant after showing it.
      if (mark.i === index.current) return;
      const to = stack.current[mark.i];
      if (to == null) return;
      index.current = mark.i;
      latestOnBack.current(to);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [flow]);
}
