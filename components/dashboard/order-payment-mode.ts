"use client";

import { useSyncExternalStore } from "react";

// WHICH «¿CÓMO PAGA?» IS CHOSEN FOR ONE CURRENCY OF AN ORDER, shared between the payment form
// (`OrderCurrencyPaymentForm`, which owns the choice) and the «Total a pagar» card the page draws
// above it (`OrderTotalCard`). They are siblings under a server page, so neither can pass it down.
//
// Why the card needs it (owner, 2026-12-27): a promotion that does not reach «como apartado» by the
// catalogue made the card say «$5,00 ~~$10,00~~» while the layaway footer and its note said
// $10,00 -- the shopkeeper could quote María $5 for a layaway saved at $10. With «Apartado»
// chosen, the card now shows the layaway total. Cash versus credit is not tracked here: the card
// keeps the cash figure and its own line («aplica solo si se registra de contado», frame 29).
type Mode = "pago" | "apartado";

const modes = new Map<string, Mode>();
const listeners = new Set<() => void>();

const keyOf = (orderId: string, currency: string) => `${orderId}:${currency}`;

export function setOrderPaymentMode(orderId: string, currency: string, mode: Mode | null) {
  const key = keyOf(orderId, currency);
  if (mode == null) modes.delete(key);
  else modes.set(key, mode);
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useOrderPaymentMode(orderId: string, currency: string): Mode | null {
  return useSyncExternalStore(
    subscribe,
    () => modes.get(keyOf(orderId, currency)) ?? null,
    () => null,
  );
}
