// THE LIVE LAYAWAYS AS CARDS (CT-186, stage 5) -- the client's profile (frame 5), the list
// `/apartados` (22b) and the «Apartados» card of Inicio (22) read the same rows through here, so
// the count on Inicio, the pills of the list and the cards of the profile cannot disagree.
//
// «LIVE» IS WHAT THE SHOP STILL HAS TO DO SOMETHING ABOUT: in progress, paid and waiting to be
// delivered, overdue, or partly delivered. Delivered and cancelled ones are out: the first already
// shows as sales in the client's history and the second as returns. Owner's decision of
// 2026-12-06 for the profile («Solo los vivos»); the list and Inicio follow it so the number on
// Inicio is the number of cards behind it.
//
// No imports beyond `./book`, so `qa/` can load it.

import { layawayBook, layawayStatus, layawayTolerance, type LayawayStatus } from "./book";

export type LayawayCardRow = {
  id: string;
  clientId: string;
  clientName: string;
  createdAt: string;
  deadline: string;
  // The decimals the layaway was made with (`layaways.usd_eur_decimals`, migration 278).
  usdEur: 2 | 3;
  stored: "open" | "delivered" | "cancelled";
  lines: {
    name: string;
    quantity: number;
    unitPrice: number;
    currency: string;
    deliveredAt: string | null;
    releasedAt: string | null;
    chargedAmount: number | null;
  }[];
  payments: { currency: string; amount: number }[];
};

export type LayawayCard = {
  id: string;
  clientId: string;
  clientName: string;
  createdAt: string;
  deadline: string;
  status: LayawayStatus;
  // What is still on the shelf for this customer: «Zapatos deportivos (1), Medias (3)».
  products: { name: string; quantity: number }[];
  // «Falta para retirar», per currency, with the total that is its percentage's base
  // (CLAUDE.md, «En el apartado, todo monto va con su porcentaje»: «lo que falta» included).
  remaining: { currency: string; amount: number; total: number }[];
};

// THE ORDER OF THE CURRENCIES on every card: dollars, euros, pesos -- the detail's `ORDEN`.
const CURRENCY_ORDER = ["USD", "EUR", "COP"];

export function layawayCard(row: LayawayCardRow, today: string): LayawayCard {
  const book = layawayBook(row.lines, row.payments, row.usdEur);
  const status = layawayStatus({ stored: row.stored, deadline: row.deadline, today, lines: row.lines, book });
  // Grouped by name: two lines of the same product at two prices are one product to the customer.
  const byName = new Map<string, number>();
  for (const l of row.lines) {
    if (l.deliveredAt || l.releasedAt) continue;
    byName.set(l.name, (byName.get(l.name) ?? 0) + l.quantity);
  }
  return {
    id: row.id,
    clientId: row.clientId,
    clientName: row.clientName,
    createdAt: row.createdAt,
    deadline: row.deadline,
    status,
    products: [...byName].map(([name, quantity]) => ({ name, quantity })),
    remaining: book
      .filter((b) => b.remaining > layawayTolerance(b.currency))
      .sort((a, b) => CURRENCY_ORDER.indexOf(a.currency) - CURRENCY_ORDER.indexOf(b.currency))
      .map((b) => ({ currency: b.currency, amount: b.remaining, total: b.total })),
  };
}

export const isLive = (s: LayawayStatus) => s !== "delivered" && s !== "cancelled";

// THE LIST'S ORDER, the note of frame 22b: «primero lo pagado por entregar, luego lo vencido,
// luego lo demás por fecha límite». Within each group, the nearest deadline first, and on a tie
// the oldest layaway.
const RANK: Partial<Record<LayawayStatus, number>> = { paid_to_deliver: 0, overdue: 1 };

export function sortForList(cards: LayawayCard[]): LayawayCard[] {
  return [...cards].sort(
    (a, b) =>
      (RANK[a.status] ?? 2) - (RANK[b.status] ?? 2) ||
      a.deadline.localeCompare(b.deadline) ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

// THE PILLS OF THE LIST (frame 22b). «Entregado en parte» has no pill of its own and goes under
// «En curso»: the customer is still paying, which is what that pill answers. Not drawn in any
// frame; said in the stage 5 report.
export type LayawayFilter = "all" | "in_progress" | "to_deliver" | "overdue";

export function matchesFilter(card: LayawayCard, f: LayawayFilter): boolean {
  if (f === "all") return true;
  if (f === "to_deliver") return card.status === "paid_to_deliver";
  if (f === "overdue") return card.status === "overdue";
  return card.status === "in_progress" || card.status === "partly_delivered";
}
