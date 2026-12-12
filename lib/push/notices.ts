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

function money(amount: number, currency: string): string {
  if (currency === "USD" || currency === "EUR") return formatDisplayCurrency(amount, currency);
  if (currency === "COP") return formatCurrency(amount);
  return `${amount.toFixed(2)} ${currency}`;
}

async function business(ownerId: string): Promise<{ name: string; country: string | null }> {
  const { data } = await createServiceClient()
    .from("owners")
    .select("business_name, country")
    .eq("id", ownerId)
    .maybeSingle();
  return {
    name: (data?.business_name as string | null)?.trim() || "Tu negocio",
    country: (data?.country as string | null) ?? null,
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
    const supabase = createServiceClient();
    const [{ data: order }, { data: items }] = await Promise.all([
      supabase.from("catalog_orders").select("customer_name, owner_id").eq("id", orderId).maybeSingle(),
      supabase.from("catalog_order_items").select("quantity, unit_price, currency").eq("order_id", orderId).is("deleted_at", null),
    ]);
    if (!order?.owner_id) return;
    const ownerId = order.owner_id as string;
    const name = await business(ownerId);

    const totals = new Map<string, number>();
    for (const i of items ?? []) {
      const c = String(i.currency ?? "");
      if (!c) continue;
      totals.set(c, (totals.get(c) ?? 0) + Number(i.quantity) * Number(i.unit_price));
    }
    const figures = [...totals.entries()].sort(([a], [b]) => rank(a) - rank(b)).map(([c, t]) => money(t, c));
    const count = items?.length ?? 0;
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
