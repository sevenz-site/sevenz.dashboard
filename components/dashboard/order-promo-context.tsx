"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { PromoDelPedido } from "@/lib/orders/promo-del-pedido";

// THE ORDER'S PROMOTIONS FOR EVERY SCREEN OF ITS REGISTRATION (CT-184). Read once by the
// registrar layout and handed down here, instead of threaded through the pages and the dozen
// components that price a line: the total card, each line's amount, the block card, the pay
// step and the summary. Every one of them has to price a line the same way, or the screen
// promises one figure and the sale writes another.
const Ctx = createContext<PromoDelPedido | null>(null);

export function OrderPromoProvider({ value, children }: { value: PromoDelPedido | null; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Null outside the registration flow, or when the promotion could not be read: list prices. */
export function useOrderPromo(): PromoDelPedido | null {
  return useContext(Ctx);
}
