import { asUsdEurDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import type { SupabaseClient } from "@supabase/supabase-js";
import { IDS_PER_BATCH, readAllPages } from "@/lib/supabase/read-all";
import { layawayBook, layawayRound } from "@/lib/layaways/book";
import type { Rango } from "@/lib/reports/rango";

// «ABONOS A APARTADOS» IN REPORTES › FACTURACIÓN (CT-186, stage 5) -- frames 23 (`2424:26862`)
// and 23w (`2429:32376`): «Dinero recibido por apartados que todavía no se entregan.»
//
// ── IT CHANGES WITH THE PERIOD. Owner's answer of 2026-12-06: «Cambia con el período». ────
// What a period can mean here, since the money moves after it arrives: a payment received in
// November for a layaway delivered in December is a sale in December, not money held. So the
// figure is the money received IN THE PERIOD that the business still keeps as layaway money
// TODAY, per currency:
//
//   kept today    open layaway       → `held` (`book.ts`): paid minus what was delivered
//                 cancelled layaway  → what was retained (the frame: «lo retenido queda»)
//                 delivered layaway  → 0 (the frame: «Pasan a "Ventas" el día que se entregan»)
//   share         payments of the period ÷ every payment of that layaway, in that currency
//   figure        Σ kept today × share
//
// The share is a proportion and not «the latest payments first» because a payment carries no
// mark of which product it paid for: a partial delivery consumes the layaway's money as a
// whole. With no delivery and no cancellation the share is exact: it is just the period's
// payments. A refund leaves (only the retained part stays), and a trashed layaway counts
// nothing, like every trashed transaction in Reportes.
//
// WORST CASE, and it is silent: the figure is NOT «payments received in the period». Ana pays
// $20 on the 1st and the shopkeeper hands over half the products on the 5th: the card for the
// 1st-5th says $10, not $20. That is the definition the frame states («todavía no se
// entregan»), and the grey note under the cards says where the rest went.
//
// DOLLARS AND EUROS ARE TWO BOOKS AND ARE NEVER ADDED (D10).

export type PorLibro = Partial<Record<"USD" | "EUR" | "COP", number>>;

export type LayawayForPeriod = {
  stored: "open" | "delivered" | "cancelled";
  // The decimals it was made with (`layaways.usd_eur_decimals`, migration 278).
  usdEur: 2 | 3;
  lines: { currency: string; quantity: number; unitPrice: number; deliveredAt: string | null; releasedAt: string | null; chargedAmount: number | null }[];
  payments: { currency: string; amount: number; createdAt: string }[];
  retained: { currency: string; amount: number }[];
};

/** Pure: the figure for a set of layaways and a period. No imports beyond `book.ts`. */
export function heldFromPeriod(layaways: LayawayForPeriod[], rango: Rango, usdEur: 2 | 3): PorLibro {
  const desde = rango.desde.getTime();
  const hasta = rango.hasta.getTime();
  const out: Record<string, number> = {};
  for (const l of layaways) {
    const book = layawayBook(l.lines, l.payments, l.usdEur);
    for (const b of book) {
      if (b.paid <= 0) continue;
      const kept =
        l.stored === "open"
          ? Math.max(0, b.held)
          : l.stored === "cancelled"
            ? l.retained.filter((x) => x.currency === b.currency).reduce((s, x) => s + x.amount, 0)
            : 0;
      if (kept <= 0) continue;
      const inPeriod = l.payments
        .filter((p) => p.currency === b.currency)
        .filter((p) => {
          const t = new Date(p.createdAt).getTime();
          return t >= desde && t <= hasta;
        })
        .reduce((s, p) => s + p.amount, 0);
      if (inPeriod <= 0) continue;
      out[b.currency] = (out[b.currency] ?? 0) + kept * Math.min(1, inPeriod / b.paid);
    }
  }
  const result: PorLibro = {};
  // A share worked out here, so at the decimals the business chose (2026-12-18).
  for (const [c, v] of Object.entries(out)) result[c as keyof PorLibro] = layawayRound(v, c, usdEur);
  return result;
}

/**
 * Reads what `heldFromPeriod` needs. Only layaways with a payment in the period can contribute,
 * so those are found first; the rest of each one's payments are needed for the share.
 *
 * THE OWNERSHIP CHECK IS EXPLICIT: the layaways are read with `.eq("owner_id")`, and every child
 * row only for the ids that passed it. It throws on a failed read (`read-all.ts`): the caller
 * draws nothing rather than a plausible half figure.
 */
export async function cargarAbonosAApartados({
  supabase,
  ownerId,
  rango,
  clientId,
  usdEur,
}: {
  supabase: SupabaseClient;
  ownerId: string;
  rango: Rango;
  clientId: string | null;
  usdEur: UsdEurDecimals;
}): Promise<{ porLibro: PorLibro; hayApartados: boolean }> {
  type RawLayaway = { id: string; status: "open" | "delivered" | "cancelled"; usd_eur_decimals: number };
  const layaways = await readAllPages<RawLayaway>((from, to) => {
    let q = supabase
      .from("layaways")
      .select("id, status, usd_eur_decimals", { count: "exact" })
      .eq("owner_id", ownerId)
      .is("deleted_at", null)
      // A layaway created after the period cannot hold a payment from it.
      .lte("created_at", rango.hasta.toISOString());
    if (clientId) q = q.eq("client_id", clientId);
    return q.order("id").range(from, to);
  });
  // `hayApartados`: a business that never set anything aside does not get a block of zeros for
  // a feature it does not use (the same reason «Ventas de contado» hides with nothing to say).
  if (layaways.length === 0) return { porLibro: {}, hayApartados: false };

  type RawLine = {
    layaway_id: string;
    currency: string;
    quantity: number;
    unit_price: number;
    delivered_at: string | null;
    released_at: string | null;
    charged_amount: number | null;
  };
  type RawPayment = { layaway_id: string; currency: string; amount: number; created_at: string };
  type RawCancel = { layaway_id: string; currency: string; retained: number };
  const lines: RawLine[] = [];
  const payments: RawPayment[] = [];
  const cancels: RawCancel[] = [];
  const ids = layaways.map((l) => l.id);
  for (let i = 0; i < ids.length; i += IDS_PER_BATCH) {
    const batch = ids.slice(i, i + IDS_PER_BATCH);
    const [ls, ps, cs] = await Promise.all([
      readAllPages<RawLine>((from, to) =>
        supabase
          .from("layaway_lines")
          .select("layaway_id, currency, quantity, unit_price, delivered_at, released_at, charged_amount", { count: "exact" })
          .in("layaway_id", batch)
          .order("id")
          .range(from, to),
      ),
      readAllPages<RawPayment>((from, to) =>
        supabase
          .from("layaway_payments")
          .select("layaway_id, currency, amount, created_at", { count: "exact" })
          .in("layaway_id", batch)
          .order("id")
          .range(from, to),
      ),
      readAllPages<RawCancel>((from, to) =>
        supabase
          .from("layaway_cancellations")
          .select("layaway_id, currency, retained", { count: "exact" })
          .in("layaway_id", batch)
          .order("id")
          .range(from, to),
      ),
    ]);
    lines.push(...ls);
    payments.push(...ps);
    cancels.push(...cs);
  }

  const porLibro = heldFromPeriod(
    layaways.map((l) => ({
      stored: l.status,
      usdEur: asUsdEurDecimals(l.usd_eur_decimals),
      lines: lines
        .filter((x) => x.layaway_id === l.id)
        .map((x) => ({
          currency: x.currency,
          quantity: Number(x.quantity),
          unitPrice: Number(x.unit_price),
          deliveredAt: x.delivered_at,
          releasedAt: x.released_at,
          chargedAmount: x.charged_amount == null ? null : Number(x.charged_amount),
        })),
      payments: payments
        .filter((p) => p.layaway_id === l.id)
        .map((p) => ({ currency: p.currency, amount: Number(p.amount), createdAt: p.created_at })),
      retained: cancels
        .filter((c) => c.layaway_id === l.id)
        .map((c) => ({ currency: c.currency, amount: Number(c.retained) })),
    })),
    rango,
    usdEur,
  );
  return { porLibro, hayApartados: true };
}
