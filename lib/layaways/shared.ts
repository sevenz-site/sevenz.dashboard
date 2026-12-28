// THE CLIENT'S LAYAWAYS, AS HIS LINK SEES THEM (CT-186, stage 6) -- what `get_shared_layaways`
// (migration 241) returns, turned into the figures of frames 13 and 26.
//
// EVERY FIGURE COMES FROM THE OWNER'S OWN FUNCTIONS: `layawayBook` for «Abonado» and «Falta para
// retirar», `layawayStatus` for the chip, `installmentStatuses` for «Próximas cuotas». The SQL
// returns rows only, so the two faces cannot disagree (CLAUDE.md, «Un valor visual que sale en
// más de una pantalla NACE en un componente»; the `CT-124` trap of computing it twice).
//
// Imports through `@/` only, which `analytics/alias-hooks.mjs` resolves, so `qa/` can load it.

import { asUsdEurDecimals, recordDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import { layawayBook, layawayRound, layawayStatus, type LayawayBookRow, type LayawayStatus } from "@/lib/layaways/book";
import { installmentStatuses, type InstallmentRowStatus } from "@/lib/layaways/installment-status";
import type { OrderedLine } from "@/lib/layaways/promo-not-applied";

type Currency = "USD" | "EUR" | "COP";

export type SharedLayawayLine = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  currency: Currency;
  tier: "retail" | "wholesale" | null;
  listPrice: number | null;
  promoPercent: number | null;
  deliveredAt: string | null;
  releasedAt: string | null;
  chargedAmount: number | null;
  // The product's photo (migration 265). `undefined` while 265 has not run, so the square is not
  // drawn rather than drawn empty for every line; `null` when the product has none or was deleted.
  photoPath?: string | null;
  // What the customer ordered this line at, when the layaway comes from a catalogue order
  // (migration 297). Null for a direct sale or while 297 has not run.
  ordered: OrderedLine | null;
};

export type SharedLayawayPayment = {
  id: string;
  currency: Currency;
  amount: number;
  entryCurrency: string | null;
  entryAmount: number | null;
  paymentMethod: string | null;
  // From migration 242; `null` before it runs. The storage path, never signed here: the page that
  // shows the photo signs it on the server.
  photoPath: string | null;
  description: string | null;
  isInitial: boolean;
  createdAt: string;
};

export type SharedLayaway = {
  id: string;
  // The decimals it was made with (`layaways.usd_eur_decimals`, migration 278), so its totals never
  // move when the business changes the option. `recordDecimals` drops a third one nobody needs.
  usdEur: UsdEurDecimals;
  code: string | null;
  createdAt: string;
  deadline: string;
  status: LayawayStatus;
  cancelledAt: string | null;
  cancelledBy: "client" | "business" | null;
  lines: SharedLayawayLine[];
  payments: SharedLayawayPayment[];
  book: LayawayBookRow[];
  installmentRows: InstallmentRowStatus[];
  // `percent`: the agreed one, null until `layaway_as_json` returns it (migration 248).
  retentions: { currency: Currency; amount: number; percent: number | null; entryCurrency: string | null; entryAmount: number | null }[];
  // The sales its deliveries wrote (migration 244). Empty before 244: the history then reads
  // «De contado» for a delivery, which is yesterday's page, not an error.
  saleIds: string[];
  cancellations: { currency: Currency; held: number; refunded: number; retained: number; toFiados: number; toCredit: number }[];
};

type Raw = Record<string, unknown>;
const n = (v: unknown) => Number(v);
const nOrNull = (v: unknown) => (v == null ? null : Number(v));
const sOrNull = (v: unknown) => (v == null ? null : String(v));
const list = (v: unknown) => (Array.isArray(v) ? (v as Raw[]) : []);

/**
 * `null` in, `null` out: an unknown token or a failed read. An empty list is an answer (this
 * client never set anything aside); `null` is not, and the page draws no section for it.
 */
function orderedOf(v: unknown): OrderedLine | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const unitPrice = Number(o.unit_price);
  if (!Number.isFinite(unitPrice)) return null;
  return {
    itemId: o.id == null ? null : String(o.id),
    quantity: o.quantity == null ? null : Number(o.quantity),
    unitPrice,
    promoPercent: o.promo_percent == null ? null : Number(o.promo_percent),
    currency: String(o.currency ?? ""),
  };
}

export function parseSharedLayaways(data: unknown, today: string): SharedLayaway[] | null {
  if (!Array.isArray(data)) return null;
  return (data as Raw[]).map((l) => {
    const lines: SharedLayawayLine[] = list(l.lines).map((x) => ({
      id: String(x.id),
      name: String(x.name ?? ""),
      quantity: n(x.quantity),
      unitPrice: n(x.unit_price),
      currency: x.currency as Currency,
      tier: (x.tier as "retail" | "wholesale" | null) ?? null,
      listPrice: nOrNull(x.list_price),
      promoPercent: nOrNull(x.promo_percent),
      deliveredAt: sOrNull(x.delivered_at),
      releasedAt: sOrNull(x.released_at),
      chargedAmount: nOrNull(x.charged_amount),
      photoPath: "photo_path" in x ? sOrNull(x.photo_path) : undefined,
      ordered: orderedOf(x.ordered),
    }));
    const payments: SharedLayawayPayment[] = list(l.payments).map((p) => ({
      id: String(p.id),
      currency: p.currency as Currency,
      amount: n(p.amount),
      entryCurrency: sOrNull(p.entry_currency),
      entryAmount: nOrNull(p.entry_amount),
      paymentMethod: sOrNull(p.payment_method),
      photoPath: sOrNull(p.photo_path),
      description: sOrNull(p.description),
      isInitial: p.is_initial === true,
      createdAt: String(p.created_at),
    }));
    const book = layawayBook(lines, payments, asUsdEurDecimals(l.usd_eur_decimals));
    const status = layawayStatus({
      stored: l.status as "open" | "delivered" | "cancelled",
      deadline: String(l.deadline),
      today,
      lines,
      book,
    });
    // What is still missing, per currency: the same figure the owner's detail page passes
    // (`app/(app)/apartados/[id]/page.tsx`), for the reason `installment-status.ts` gives.
    const remaining: Record<string, number> = {};
    for (const b of book) remaining[b.currency] = b.remaining;
    return {
      id: String(l.id),
      usdEur: recordDecimals(nOrNull(l.usd_eur_decimals), asUsdEurDecimals(l.owner_usd_eur_decimals ?? l.usd_eur_decimals), lines),
      code: sOrNull(l.transaction_code),
      createdAt: String(l.created_at),
      deadline: String(l.deadline),
      status,
      cancelledAt: sOrNull(l.cancelled_at),
      cancelledBy: (l.cancelled_by as "client" | "business" | null) ?? null,
      lines,
      payments,
      book,
      installmentRows: installmentStatuses({
        installments: list(l.installments).map((i) => ({
          number: n(i.number),
          dueDate: String(i.due_date),
          currency: String(i.currency),
          amount: n(i.amount),
        })),
        remainingByCurrency: remaining,
        today,
      }),
      saleIds: Array.isArray(l.sale_ids) ? (l.sale_ids as unknown[]).map(String) : [],
      retentions: list(l.retentions).map((r) => ({
        currency: r.currency as Currency,
        amount: n(r.amount),
        percent: nOrNull(r.percent),
        entryCurrency: sOrNull(r.entry_currency),
        entryAmount: nOrNull(r.entry_amount),
      })),
      cancellations: list(l.cancellations).map((k) => ({
        currency: k.currency as Currency,
        held: n(k.held),
        refunded: n(k.refunded),
        retained: n(k.retained),
        toFiados: n(k.to_fiados),
        toCredit: n(k.to_credit),
      })),
    };
  });
}

/**
 * The total of a currency, the base of every percentage on the customer's screens: the lines not
 * released, or every line once cancelled (all of them are released then). The owner's detail
 * computes the same in `apartado-detalle.tsx`.
 */
export function totalDelApartado(l: SharedLayaway, c: string): number {
  const cancelado = l.status === "cancelled";
  // Rounded with the decimals the layaway was made with, the same as `layawayBook`.
  return layawayRound(
    l.lines
      .filter((x) => x.currency === c && (cancelado || !x.releasedAt))
      .reduce((s, x) => s + layawayRound(x.quantity * x.unitPrice, c, l.usdEur), 0),
    c,
    3,
  );
}

/**
 * What was never delivered of a currency, at its precision: the part an agreed retention still applies
 * to after a partial delivery (`agreedRetentionStillSetAside`). The owner's detail computes the
 * same in `apartado-detalle.tsx`.
 */
export function sinEntregarDelApartado(l: SharedLayaway, c: string): number {
  return layawayRound(
    l.lines
      .filter((x) => x.currency === c && !x.deliveredAt)
      .reduce((s, x) => s + layawayRound(x.quantity * x.unitPrice, c, l.usdEur), 0),
    c,
    3,
  );
}
