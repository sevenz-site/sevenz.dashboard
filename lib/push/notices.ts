import { asUsdEurDecimals, roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { sendPushToOwner } from "@/lib/push/send";
import { formatDisplayCurrency } from "@/lib/exchange-rate/format";
import { formatCurrency } from "@/lib/format";
import { layawayWords } from "@/lib/layaways/naming";

// THE PUSHES THAT GO OUT AT ONCE (plan §3: «Pedido nuevo del catálogo» and «No le llegó un
// WhatsApp a un cliente», group «Pedidos y avisos que no llegaron»). Copy from frame 5 of
// Figma 2636:42150, approved by the owner on 2026-12-12.
//
// THE BUSINESS NAME GOES IN THE TITLE. Frame 5 draws it in the notification's top line, but
// that line is drawn by the phone (the app's or the site's name) and Sevenz cannot write it.
// The owner's decision of 2026-12-11 («Uno por negocio», two businesses on one phone get one
// notice each, each with its name) needs it somewhere we control, so the title carries it.
//
// Every caller `void`s these after its own write: they never throw.

function money(amount: number, currency: string, usdEur: UsdEurDecimals): string {
  if (currency === "USD" || currency === "EUR") return formatDisplayCurrency(roundMoney(amount, currency, usdEur), currency, usdEur);
  if (currency === "COP") return formatCurrency(amount);
  return `${amount.toFixed(2)} ${currency}`;
}

// THROUGH A FUNCTION, NOT THE TABLE (migration 266): production revokes SELECT from
// service_role on `owners`, so a direct read here works in dev and returns nothing in
// production (qa/service-role-reads.mjs; the /admin outage of 2026-09-05).
async function business(ownerId: string): Promise<{ name: string; country: string | null }> {
  const { data } = await createServiceClient().rpc("push_owner_business", { p_owner_id: ownerId });
  const row = (data ?? null) as { business_name?: string | null; country?: string | null } | null;
  return {
    name: row?.business_name?.trim() || "Tu negocio",
    country: row?.country ?? null,
  };
}

// Dollars first, as every other list of ledgers in the app (bloques-de-moneda.ts).
const CURRENCY_ORDER = ["USD", "EUR", "COP"];
function rank(c: string): number {
  const i = CURRENCY_ORDER.indexOf(c);
  return i < 0 ? 99 : i;
}

// «Carlos Méndez te pidió 3 productos por $24,50.» Each figure in its own currency, never
// added together (CLAUDE.md: dollars and euros are two ledgers). The total is what the
// customer ordered at the prices sealed in the order, the same sum the order's own screen
// starts from; promotions are already in those sealed prices.
// THE OWNER COMES FROM THE ORDER ROW, read with the service key: the caller is the customer's
// browser (the public catalogue), which has no say in whose phone this reaches.
export async function pushNewCatalogOrder(orderId: string): Promise<void> {
  try {
    // One function call (migration 266), not three table reads: production revokes SELECT
    // from service_role on `catalog_orders`, `catalog_order_items` and `owners`.
    const { data } = await createServiceClient().rpc("push_order_notice", { p_order_id: orderId });
    const order = (data ?? null) as {
      owner_id?: string | null;
      customer_name?: string | null;
      business_name?: string | null;
      item_count?: number | null;
      totals?: { currency: string; total: number }[] | null;
      usd_eur_decimals?: number | null;
    } | null;
    if (!order?.owner_id) return;
    const ownerId = order.owner_id;
    // The order's own decimals, sealed when the customer sent it (migration 278).
    const usdEur = asUsdEurDecimals(order.usd_eur_decimals);
    const name = { name: order.business_name?.trim() || "Tu negocio" };

    const totals = new Map<string, number>();
    for (const t of order.totals ?? []) {
      if (t.currency) totals.set(t.currency, Number(t.total));
    }
    const figures = [...totals.entries()].sort(([a], [b]) => rank(a) - rank(b)).map(([c, t]) => money(t, c, usdEur));
    const count = Number(order.item_count ?? 0);
    const products = `${count} ${count === 1 ? "producto" : "productos"}`;
    const amount = figures.length ? ` por ${figures.join(" y ")}` : "";

    await sendPushToOwner(ownerId, {
      kind: "catalog_order",
      group: "orders",
      title: `${name.name} · Pedido nuevo`,
      body: `${order.customer_name} te pidió ${products}${amount}. Toca para atenderlo.`,
      url: `/productos/ordenes/${orderId}`,
      // One per order: two orders are two notifications, not one replacing the other.
      tag: `catalog_order:${orderId}`,
    });
  } catch (e) {
    console.error("[push] pedido nuevo:", e instanceof Error ? e.message : e);
  }
}

export type FailedNoticeKind = "receipt" | "installment" | "layaway";

// «apartado» or «plan separe» by the business's country, like every layaway word in the app.
function noticeName(kind: FailedNoticeKind, country: string | null): string {
  if (kind === "receipt") return "El recibo de abono";
  if (kind === "installment") return "El aviso de cuota";
  return `El aviso del ${layawayWords(country).lower}`;
}

// «El recibo de abono no le llegó a Luisa Camacho por WhatsApp. Toca para verlo.» Opens the
// bell's full list, where that same notice is the red row (MS-56).
export async function pushFailedClientNotice(
  ownerId: string,
  kind: FailedNoticeKind,
  clientName: string,
): Promise<void> {
  try {
    const b = await business(ownerId);
    await sendPushToOwner(ownerId, {
      kind: "client_notice_failed",
      group: "orders",
      title: `${b.name} · Un aviso no llegó`,
      body: `${noticeName(kind, b.country)} no le llegó a ${clientName} por WhatsApp. Toca para verlo.`,
      url: "/notificaciones",
    });
  } catch (e) {
    console.error("[push] aviso no llegó:", e instanceof Error ? e.message : e);
  }
}
