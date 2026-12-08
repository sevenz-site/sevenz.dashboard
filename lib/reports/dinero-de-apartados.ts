import type { SupabaseClient } from "@supabase/supabase-js";
import { IDS_PER_BATCH, readAllPages } from "@/lib/supabase/read-all";

// THE LAYAWAY MONEY THAT CAME IN AND WENT BACK, ON THE DAY IT DID (CT-186).
//
// Owner's decisions of 2026-12-08, each chosen in front of the case «María sets aside $60 of
// shoes, pays $20 on Monday and $40 on Friday and takes them home on Friday»:
//
//   - «Las ventas, cierre del día y abonos deben reflejar lo abonado al apartado porque son
//     ingresos», and where: «En "Abonos"». Monday's «Abonos» and close add $20; Friday's, $40.
//   - «Total vendido» and the profit count the shoes ON THE DAY THEY ARE DELIVERED («El día que
//     se entregan»), as before: that is the day the goods leave the shelf.
//   - A refund when cancelling comes off the income of the day it is paid back («Sí, se restan
//     ese día»): $20 in, $18 back, $2 kept.
//
// THE DOUBLE COUNT THIS EXISTS TO AVOID. `deliver_layaway` (237) writes a normal sale whose
// `sale_payments` carry the money already received as layaway payments. Counted as it was, Friday
// would add the same $60 again to «Ventas de contado». So every reader of `sale_payments` skips
// the payments of a sale with `layaway_id` (`facturacion.ts`, `ventas-del-periodo.ts`), and this
// module is where that money is counted instead, once, on the day it really came in.
//
// What is NOT here, on purpose:
//   - `to_fiados` and `to_credit` of a cancellation. That money is not paid back: it stays with
//     the business as a payment of the client's fiados or as his credit, so it was income once,
//     when it came in, and it is never subtracted.
//   - What became a fiado at delivery (the uncovered part): it is a real `charge` movement and
//     goes to «Fiados» like any other.
//   - A trashed layaway: it counts nothing, like every trashed transaction in Reportes.
//
// THE OWNERSHIP CHECK IS EXPLICIT: the layaways are read with `.eq("owner_id")` and every child
// row only for ids that passed it. It throws on a failed read (`read-all.ts`).

export type DineroDeApartado = {
  kind: "payment" | "refund";
  layawayId: string;
  clientId: string;
  currency: "USD" | "EUR" | "COP";
  amount: number;
  method: string | null;
  createdAt: string;
  // What the shopkeeper typed, for the rows of «Ver todo» (CLAUDE.md, «SIEMPRE MANDA EL MONTO
  // QUE TECLEÓ EL TENDERO»). Null on a refund, which is stored in the book's currency only.
  entryCurrency: string | null;
  entryAmount: number | null;
};

export async function cargarDineroDeApartados(
  supabase: SupabaseClient,
  {
    ownerId,
    desdeIso,
    hastaIso,
    clientId = null,
  }: { ownerId: string; desdeIso: string; hastaIso: string; clientId?: string | null },
): Promise<DineroDeApartado[]> {
  type RawLayaway = { id: string; client_id: string };
  const layaways = await readAllPages<RawLayaway>((from, to) => {
    let q = supabase
      .from("layaways")
      .select("id, client_id", { count: "exact" })
      .eq("owner_id", ownerId)
      .is("deleted_at", null)
      // A layaway created after the window cannot have money in it.
      .lte("created_at", hastaIso);
    if (clientId) q = q.eq("client_id", clientId);
    return q.order("id").range(from, to);
  });
  if (layaways.length === 0) return [];
  const clientOf = new Map(layaways.map((l) => [l.id, l.client_id]));

  type RawPayment = {
    layaway_id: string;
    currency: "USD" | "EUR" | "COP";
    amount: number;
    payment_method: string | null;
    entry_currency: string | null;
    entry_amount: number | null;
    created_at: string;
  };
  type RawCancel = {
    layaway_id: string;
    currency: "USD" | "EUR" | "COP";
    refunded: number;
    refund_method: string | null;
    created_at: string;
  };
  const out: DineroDeApartado[] = [];
  const ids = layaways.map((l) => l.id);
  for (let i = 0; i < ids.length; i += IDS_PER_BATCH) {
    const batch = ids.slice(i, i + IDS_PER_BATCH);
    const [ps, cs] = await Promise.all([
      readAllPages<RawPayment>((from, to) =>
        supabase
          .from("layaway_payments")
          .select("layaway_id, currency, amount, payment_method, entry_currency, entry_amount, created_at", {
            count: "exact",
          })
          .in("layaway_id", batch)
          .gte("created_at", desdeIso)
          .lte("created_at", hastaIso)
          .order("id")
          .range(from, to),
      ),
      readAllPages<RawCancel>((from, to) =>
        supabase
          .from("layaway_cancellations")
          .select("layaway_id, currency, refunded, refund_method, created_at", { count: "exact" })
          .in("layaway_id", batch)
          .gt("refunded", 0)
          .gte("created_at", desdeIso)
          .lte("created_at", hastaIso)
          .order("id")
          .range(from, to),
      ),
    ]);
    for (const p of ps) {
      out.push({
        kind: "payment",
        layawayId: p.layaway_id,
        clientId: clientOf.get(p.layaway_id) ?? "",
        currency: p.currency,
        amount: Number(p.amount),
        method: p.payment_method,
        createdAt: p.created_at,
        entryCurrency: p.entry_currency,
        entryAmount: p.entry_amount == null ? null : Number(p.entry_amount),
      });
    }
    for (const c of cs) {
      out.push({
        kind: "refund",
        layawayId: c.layaway_id,
        clientId: clientOf.get(c.layaway_id) ?? "",
        currency: c.currency,
        amount: Number(c.refunded),
        method: c.refund_method,
        createdAt: c.created_at,
        entryCurrency: null,
        entryAmount: null,
      });
    }
  }
  return out;
}
