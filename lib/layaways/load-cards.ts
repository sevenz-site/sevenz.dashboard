import { asUsdEurDecimals } from "@/lib/money/decimals";
import type { SupabaseClient } from "@supabase/supabase-js";
import { IDS_PER_BATCH, readAllPages } from "@/lib/supabase/read-all";
import { businessToday } from "@/lib/promotions/rules";
import { isLive, layawayCard, type LayawayCard, type LayawayCardRow } from "@/lib/layaways/cards";

// READS THE OWNER'S LIVE LAYAWAYS AS CARDS (CT-186, stage 5), for Inicio, the list and the
// client's profile. One reader, so the three cannot count differently.
//
// THE OWNERSHIP CHECK IS EXPLICIT (CLAUDE.md, «Explicit ownership checks»): `.eq("owner_id")` on
// the layaways, and the child rows only for the ids that passed it. RLS is the second layer.
//
// IT THROWS ON A FAILED READ. A card list missing half its rows is a plausible wrong answer
// (`read-all.ts`); the callers decide what to draw instead.
export async function loadLiveLayawayCards(
  supabase: SupabaseClient,
  ownerId: string,
  { country, clientId }: { country: string | null | undefined; clientId?: string },
): Promise<LayawayCard[]> {
  type Raw = {
    id: string;
    client_id: string;
    created_at: string;
    deadline: string;
    status: "open" | "delivered" | "cancelled";
    usd_eur_decimals: number;
    clients: { name: string } | { name: string }[] | null;
  };
  const layaways = await readAllPages<Raw>((from, to) => {
    let q = supabase
      .from("layaways")
      .select("id, client_id, created_at, deadline, status, usd_eur_decimals, clients(name)", { count: "exact" })
      .eq("owner_id", ownerId)
      // Only `open` can be live: delivered and cancelled are stored states (`book.ts`).
      .eq("status", "open")
      .is("deleted_at", null);
    if (clientId) q = q.eq("client_id", clientId);
    return q.order("id").range(from, to);
  });
  if (layaways.length === 0) return [];

  type RawLine = {
    layaway_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    currency: string;
    delivered_at: string | null;
    released_at: string | null;
    charged_amount: number | null;
  };
  type RawPayment = { layaway_id: string; currency: string; amount: number };
  const lines: RawLine[] = [];
  const payments: RawPayment[] = [];
  const ids = layaways.map((l) => l.id);
  for (let i = 0; i < ids.length; i += IDS_PER_BATCH) {
    const batch = ids.slice(i, i + IDS_PER_BATCH);
    const [ls, ps] = await Promise.all([
      readAllPages<RawLine>((from, to) =>
        supabase
          .from("layaway_lines")
          .select("layaway_id, name, quantity, unit_price, currency, delivered_at, released_at, charged_amount", {
            count: "exact",
          })
          .in("layaway_id", batch)
          .order("id")
          .range(from, to),
      ),
      readAllPages<RawPayment>((from, to) =>
        supabase
          .from("layaway_payments")
          .select("layaway_id, currency, amount", { count: "exact" })
          .in("layaway_id", batch)
          .order("id")
          .range(from, to),
      ),
    ]);
    lines.push(...ls);
    payments.push(...ps);
  }

  const today = businessToday(country);
  const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? (x[0] ?? null) : x);
  const rows: LayawayCardRow[] = layaways.map((l) => ({
    id: l.id,
    clientId: l.client_id,
    clientName: one(l.clients)?.name ?? "",
    createdAt: l.created_at,
    deadline: l.deadline,
    stored: l.status,
    usdEur: asUsdEurDecimals(l.usd_eur_decimals),
    lines: lines
      .filter((x) => x.layaway_id === l.id)
      .map((x) => ({
        name: x.name,
        quantity: Number(x.quantity),
        unitPrice: Number(x.unit_price),
        currency: x.currency,
        deliveredAt: x.delivered_at,
        releasedAt: x.released_at,
        chargedAmount: x.charged_amount == null ? null : Number(x.charged_amount),
      })),
    payments: payments
      .filter((p) => p.layaway_id === l.id)
      .map((p) => ({ currency: p.currency, amount: Number(p.amount) })),
  }));
  return rows.map((r) => layawayCard(r, today)).filter((c) => isLive(c.status));
}
