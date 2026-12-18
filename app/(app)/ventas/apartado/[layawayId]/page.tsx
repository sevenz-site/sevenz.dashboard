import { notFound, redirect } from "next/navigation";
import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { recordDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ApartadoRegistrado, type ApartadoResumen } from "@/components/dashboard/apartado-registrado";
import { formatReceiptDateTime } from "@/lib/format";
import type { PriceCurrency } from "@/lib/products/price";
import { layawayCreatedNoticeShown } from "@/lib/whatsapp/layaway-notices";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Apartado registrado — Sevenz" };

// THE LAYAWAY JUST SET ASIDE (CT-186, stage 3) -- frame 2 (`2424:23829`).
//
// A route of its own, like the sale's summary (`/ventas/<id>`): it can be reloaded and opened
// again. `/ventas/apartado/...` and not `/apartados/<id>`, because the layaway's own detail (stage
// 4, frame 3) will live at the latter; this one is the end of the sale flow, and under `/ventas`
// `app-header.tsx` already draws no app bar (it hides it for every `/ventas` route).
//
// THE OWNERSHIP CHECK IS EXPLICIT (CLAUDE.md, «Explicit ownership checks»): the id comes from the
// address bar. `.eq("owner_id", ctx.ownerId)` on the layaway, and the child tables are read only for
// a layaway that passed it. RLS is the second layer. Not found and not yours answer the same 404.
export default async function ApartadoRegistradoPage({
  params,
  searchParams,
}: {
  params: Promise<{ layawayId: string }>;
  // `?venta=<id>`: the sale written in the same wizard run, when some currencies were sold and
  // others set aside (owner's decisions of 2026-12-04: «por moneda», «un apartado», and this
  // screen, not the sale's, at the end).
  searchParams: Promise<{ venta?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { layawayId } = await params;
  const { venta } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(layawayId)) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  const { data: apartado, error } = await supabase
    .from("layaways")
    .select("id, transaction_code, created_at, deadline, installments, client_id, usd_eur_decimals, clients(name), owners(country)")
    .eq("id", layawayId)
    .eq("owner_id", ctx.ownerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) console.error("[ApartadoRegistrado] layaway:", error.message);
  if (!apartado) notFound();

  // The WhatsApp sentence reads the send log with the service client: `whatsapp_sends` is reached
  // only through `security definer` functions and the service role. Asked only for a layaway that
  // just passed the ownership check above, and for this owner's id.
  const [lineas, pagos, retenciones, avisoWhatsapp] = await Promise.all([
    supabase
      .from("layaway_lines")
      .select("id, name, quantity, unit_price, currency, tier, list_price, promo_percent, created_at")
      .eq("layaway_id", apartado.id)
      .order("created_at"),
    supabase
      .from("layaway_payments")
      .select("currency, amount, entry_currency, entry_amount")
      .eq("layaway_id", apartado.id),
    supabase
      .from("layaway_retentions")
      .select("currency, percent, amount, entry_currency, entry_amount")
      .eq("layaway_id", apartado.id),
    layawayCreatedNoticeShown(apartado.id, ctx.ownerId, apartado.created_at),
  ]);
  for (const r of [lineas, pagos, retenciones]) {
    if (r.error) console.error("[ApartadoRegistrado] read:", r.error.message);
  }

  // «Ver venta» only for a live sale of this owner and this same client: the id comes from the
  // address bar, so a made-up or foreign one simply draws no button.
  let ventaId: string | null = null;
  if (venta && /^[0-9a-f-]{36}$/i.test(venta)) {
    const { data: v } = await supabase
      .from("sales")
      .select("id")
      .eq("id", venta)
      .eq("owner_id", ctx.ownerId)
      .eq("client_id", apartado.client_id)
      .is("deleted_at", null)
      .maybeSingle();
    ventaId = v?.id ?? null;
  }

  // Supabase types an embedded to-one relation as an object or an array depending on the
  // generator; read both.
  const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));
  const pais = uno(apartado.owners as { country: string | null } | { country: string | null }[] | null)?.country ?? null;
  const resumen: ApartadoResumen = {
    id: apartado.id,
    code: (apartado.transaction_code as string | null) ?? null,
    clientId: apartado.client_id,
    clientName: uno(apartado.clients as { name: string } | { name: string }[] | null)?.name ?? "",
    country: pais,
    // Formatted here, in the business's zone: the success head is drawn like the sale's, date
    // and time under the title (`formatReceiptDateTime`, the same function as the sale's).
    fecha: formatReceiptDateTime(apartado.created_at as string, pais),
    deadline: apartado.deadline,
    installments: apartado.installments,
    lineas: (lineas.data ?? []).map((l) => ({
      id: l.id,
      name: l.name,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unit_price),
      currency: l.currency as PriceCurrency,
      tier: l.tier as "retail" | "wholesale" | null,
      listPrice: l.list_price == null ? null : Number(l.list_price),
      promoPercent: l.promo_percent == null ? null : Number(l.promo_percent),
    })),
    pagos: (pagos.data ?? []).map((p) => ({
      currency: p.currency as PriceCurrency,
      amount: Number(p.amount),
      entryCurrency: p.entry_currency,
      entryAmount: p.entry_amount == null ? null : Number(p.entry_amount),
    })),
    retenciones: (retenciones.data ?? []).map((r) => ({
      currency: r.currency as PriceCurrency,
      percent: Number(r.percent),
      amount: Number(r.amount),
      entryCurrency: r.entry_currency,
      entryAmount: r.entry_amount == null ? null : Number(r.entry_amount),
    })),
  };

  // This screen can be reopened later, so it is written with the decimals the layaway was made with,
  // like its detail (`recordDecimals`), and not with the business's of today.
  const usdEur = recordDecimals(apartado.usd_eur_decimals as number | null, await ownerUsdEurDecimals(supabase, ctx.ownerId), resumen.lineas);

  return (
    <MoneyDecimalsProvider value={usdEur}>
      <ApartadoRegistrado resumen={resumen} ventaId={ventaId} avisoWhatsapp={avisoWhatsapp} />
    </MoneyDecimalsProvider>
  );
}
