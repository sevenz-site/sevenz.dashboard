import { asUsdEurDecimals, moneyTolerance, recordDecimals } from "@/lib/money/decimals";
import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ApartadoDetalle, type DetalleDeApartado } from "@/components/dashboard/apartado-detalle";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import { getBolivarRates } from "@/lib/products/catalog";
import { businessToday } from "@/lib/promotions/rules";
import { layawayBook, layawayStatus } from "@/lib/layaways/book";
import { installmentStatuses } from "@/lib/layaways/installment-status";
import type { BolivarRates, PriceCurrency } from "@/lib/products/price";
import { formatCantidad } from "@/lib/products/cantidad";
import { readAllByIds } from "@/lib/supabase/read-all";
import { requirePageContext } from "@/lib/auth/session-context";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "@/lib/products/availability";
import type { ProductoDeLaLinea } from "@/components/dashboard/foto-de-la-linea";
import type { OrderedLine } from "@/lib/layaways/promo-not-applied";

export const metadata = { title: "Detalle del apartado — Sevenz" };

// THE LAYAWAY'S DETAIL (CT-186, stage 4) -- frames 3, 4, 17, 18, 19, 20 and 21 of `2424:23647`.
//
// THE OWNERSHIP CHECK IS EXPLICIT (CLAUDE.md, «Explicit ownership checks»): the id comes from the
// address bar, so the layaway is read with `.eq("owner_id", ctx.ownerId)` and every child table only
// for a layaway that passed it. RLS is the second layer. Not found and not yours answer the same
// 404. A trashed one is a 404 too: it lives in the papelera, where it can be restored.
//
// EVERY FIGURE IS DERIVED FROM THE ROWS by the same functions the server actions use
// (`layawayBook`, `layawayStatus`, `installmentStatuses`), so what the screen offers is what the
// database will accept.
export default async function ApartadoDetallePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // `entregar=1`: «Entregar» was tapped on a card (profile or list, stage 5), open its sheet.
  // `desde=lista`: the back arrow returns to `/apartados` instead of the client.
  // `desde=asistente`: «Ver apartado» under the chat's «Apartado guardado.» (V17); back to the chat.
  searchParams: Promise<{ entregar?: string; desde?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { id } = await params;
  const { entregar, desde } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  const { data: apartado, error } = await supabase
    .from("layaways")
    .select(
      // `document_id`, `document_type` y `whatsapp`: «Datos del comprador» en la cara del dueño
      // lleva las tres filas (encargo del dueño, 2026-12-12).
      "id, transaction_code, created_at, deadline, usd_eur_decimals, installments, status, cancelled_at, cancelled_by, moved_to_other_product, client_id, clients(name, document_id, document_type, whatsapp), owners(country, low_stock_threshold)",
    )
    .eq("id", id)
    .eq("owner_id", ctx.ownerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) console.error("[ApartadoDetalle] layaway:", error.message);
  if (!apartado) notFound();

  const [lineas, pagos, cuotas, cambios, cancelaciones, retenciones, ventas, abiertos, escribe, tasa] = await Promise.all([
    supabase
      .from("layaway_lines")
      // THE ORDER LINE IS READ EVEN IF THE SHOPKEEPER REMOVED IT FROM THE ORDER (`deleted_at` set,
      // migration 161), on purpose. A layaway line only gets its `catalog_order_item_id` from a
      // live order line (`selladas` in `registrarVenta` filters them), so a removed one here was
      // removed AFTER the layaway existed: a stale tab of the order could do it until
      // 2026-12-27, when the order actions started refusing a part already registered
      // (`monedasRegistradas`). Rows from before may still carry it. The
      // product is still in the layaway and the customer still ordered it at that price, so the
      // note «Lo pediste a…» stays true. Filtering would drop it and leave the higher price with
      // nothing explaining it, and the customer's face (`layaway_as_json`, migration 298, which
      // reads this table unfiltered) would keep showing the note: the two faces would disagree.
      // Checked in DEV on 2026-12-27. `deleted_at` is listed so `qa:lineas-borradas` sees this
      // read is deliberate; nothing below uses it.
      .select(
        "id, product_id, name, quantity, unit_price, currency, tier, list_price, promo_percent, delivered_at, released_at, sale_id, charged_amount, stock_added, created_at, catalog_order_items(id, quantity, unit_price, promo_percent, currency, deleted_at)",
      )
      .eq("layaway_id", apartado.id)
      .order("created_at")
      .order("id"),
    supabase
      .from("layaway_payments")
      .select("id, currency, amount, entry_currency, entry_amount, is_initial, created_at")
      .eq("layaway_id", apartado.id)
      .order("created_at"),
    supabase
      .from("layaway_installments")
      .select("number, due_date, currency, amount")
      .eq("layaway_id", apartado.id)
      .is("superseded_at", null)
      .order("number"),
    supabase
      .from("layaway_deadline_changes")
      .select("previous_deadline, new_deadline, reason, created_at")
      .eq("layaway_id", apartado.id)
      .order("created_at"),
    supabase
      .from("layaway_cancellations")
      .select("currency, held, refunded, retained, to_fiados, to_credit")
      .eq("layaway_id", apartado.id),
    supabase
      .from("layaway_retentions")
      .select("currency, percent, amount, entry_currency, entry_amount")
      .eq("layaway_id", apartado.id),
    // bounded: the delivery sales of ONE layaway, at most one per unit on its lines.
    supabase
      .from("sales")
      .select("id, created_at")
      .eq("layaway_id", apartado.id)
      .eq("owner_id", ctx.ownerId)
      .order("created_at"),
    supabase.rpc("get_open_charges_for_client", { p_client_id: apartado.client_id }),
    puedeEscribir(supabase, ctx.ownerId),
    getOwnerRateContextResult(supabase, ctx.ownerId),
  ]);
  for (const r of [lineas, pagos, cuotas, cambios, cancelaciones, retenciones, ventas, abiertos]) {
    if (r.error) console.error("[ApartadoDetalle] read:", r.error.message);
  }

  const uno = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));
  const country = uno(apartado.owners as { country: string | null } | { country: string | null }[] | null)?.country ?? null;
  const today = businessToday(country);

  // THE PRODUCTS BEHIND THE LINES, for the photo square and the card it opens (frame `2424:23921`,
  // same square as the transaction details). Read after the lines because it needs their ids; a
  // failure costs the squares their photo, never the screen. Filtered by `owner_id` as well:
  // the ids come from this owner's layaway, but the check stays explicit (CLAUDE.md).
  const productIds = [
    ...new Set((lineas.data ?? []).map((l) => l.product_id as string | null).filter((x): x is string => Boolean(x))),
  ];
  type FilaDeProducto = {
    id: string;
    name: string;
    unit: string | null;
    description: string | null;
    stock_opening: number | null;
    photo_path: string | null;
  };
  const productos = productIds.length
    ? await readAllByIds<FilaDeProducto>(productIds, (batch, from, to) =>
        supabase
          .from("products")
          .select("id, name, unit, description, stock_opening, photo_path")
          .in("id", batch)
          .eq("owner_id", ctx.ownerId)
          .order("id")
          .range(from, to),
      ).catch((e: unknown) => {
        console.error("[apartado] productos de las líneas:", e instanceof Error ? e.message : e);
        return [] as FilaDeProducto[];
      })
    : [];
  const umbralDeStock =
    uno(apartado.owners as { low_stock_threshold: number | null } | { low_stock_threshold: number | null }[] | null)
      ?.low_stock_threshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  const fichas = new Map<string, ProductoDeLaLinea>(
    productos.map((f) => [
      f.id,
      {
        id: f.id,
        name: f.name,
        unit: f.unit,
        description: f.description,
        stock: f.stock_opening,
        photoPath: f.photo_path,
        umbralDeStock,
      },
    ]),
  );

  const lines = (lineas.data ?? []).map((l) => ({
    id: l.id as string,
    name: l.name as string,
    quantity: Number(l.quantity),
    unitPrice: Number(l.unit_price),
    currency: l.currency as PriceCurrency,
    tier: (l.tier as "retail" | "wholesale" | null) ?? null,
    listPrice: l.list_price == null ? null : Number(l.list_price),
    promoPercent: l.promo_percent == null ? null : Number(l.promo_percent),
    deliveredAt: (l.delivered_at as string | null) ?? null,
    releasedAt: (l.released_at as string | null) ?? null,
    saleId: (l.sale_id as string | null) ?? null,
    chargedAmount: l.charged_amount == null ? null : Number(l.charged_amount),
    stockAdded: l.stock_added == null ? 0 : Number(l.stock_added),
    photoPath: fichas.get(l.product_id as string)?.photoPath ?? null,
    producto: fichas.get(l.product_id as string) ?? null,
    // What the customer ordered it at, from the catalogue order (null for a direct sale): the
    // same record the customer's link reads (migration 297), so the two faces say the same.
    ordered: orderedFromRow(l.catalog_order_items),
  }));
  const payments = (pagos.data ?? []).map((p) => ({
    id: p.id as string,
    currency: p.currency as PriceCurrency,
    amount: Number(p.amount),
    entryCurrency: (p.entry_currency as string | null) ?? null,
    entryAmount: p.entry_amount == null ? null : Number(p.entry_amount),
    isInitial: p.is_initial === true,
    createdAt: p.created_at as string,
  }));
  // THE DECIMALS IT WAS MADE WITH, for its book and for every figure below (`recordDecimals`).
  const hechoCon = asUsdEurDecimals(apartado.usd_eur_decimals);
  const usdEur = recordDecimals(hechoCon, await ownerUsdEurDecimals(supabase, ctx.ownerId), lines);
  const book = layawayBook(lines, payments, hechoCon);
  const status = layawayStatus({
    stored: apartado.status as "open" | "delivered" | "cancelled",
    deadline: apartado.deadline as string,
    today,
    lines,
    book,
  });

  // What is still missing, per currency: the calendar is covered from the first installment and
  // what is left sits on the last ones (see `installment-status.ts`).
  const remaining: Record<string, number> = {};
  for (const b of book) remaining[b.currency] = b.remaining;
  const installmentRows = installmentStatuses({
    installments: (cuotas.data ?? []).map((i) => ({
      number: Number(i.number),
      dueDate: i.due_date as string,
      currency: i.currency as string,
      amount: Number(i.amount),
    })),
    remainingByCurrency: remaining,
    today,
  });

  // «Entregas» (frames 19 and 20): one row per sale, named by what it took home.
  const deliveries = (ventas.data ?? []).map((s) => {
    const suyas = lines.filter((l) => l.saleId === s.id);
    return {
      saleId: s.id as string,
      createdAt: s.created_at as string,
      label: suyas.map((l) => `${l.name} (${formatCantidad(l.quantity)})`).join(", "),
    };
  });

  // THE CLIENT'S OPEN FIADOS, for «Abonar a sus fiados» when cancelling (owner's decision of
  // 2026-12-04) and to hide «Dejar a favor» while he owes in that book: the same function
  // `cancel_layaway` checks against, so the screen never offers what the database refuses.
  type FilaCargo = { movement_id: string; sale_id: string | null; charge_at: string; currency: string | null; pending: number; description: string | null };
  const filas = ((abiertos.data ?? []) as FilaCargo[]).filter((f) => Number(f.pending) > moneyTolerance(f.currency));
  const saleIds = [...new Set(filas.map((f) => f.sale_id).filter((x): x is string => x != null))];
  const nombres = new Map<string, string[]>();
  if (saleIds.length) {
    // Read to the end (qa:lecturas-sin-tope): a client's open fiados can add up to more lines
    // than one page. A failed read only costs the product names of the option, never the page.
    const sl = await readAllByIds<{ sale_id: string; name: string }>(saleIds, (batch, from, to) =>
      supabase.from("sale_lines").select("sale_id, name").in("sale_id", batch).order("id").range(from, to),
    ).catch((e: unknown) => {
      console.error("[apartado] nombres de los fiados:", e instanceof Error ? e.message : e);
      return [];
    });
    for (const l of sl) nombres.set(l.sale_id, [...(nombres.get(l.sale_id) ?? []), l.name]);
  }
  const openFiados = filas.map((f) => ({
    movementId: f.movement_id,
    // `get_open_charges_for_client` spells the Colombian book NULL.
    currency: (f.currency ?? "COP") as PriceCurrency,
    pending: Number(f.pending),
    chargeAt: f.charge_at,
    label: (f.sale_id ? nombres.get(f.sale_id)?.join(", ") : null) || f.description?.trim() || "Fiado",
  }));

  let rates: BolivarRates | null = null;
  let prevista: { fecha: string; usd: number; eur: number } | null = null;
  if (tasa.kind === "ve") {
    rates = await getBolivarRates(tasa.context.effectiveRate);
    prevista = tasa.context.prevista ?? null;
  }

  // El cliente del apartado, para «Datos del comprador» además de la fila «Cliente» que la
  // pantalla ya tenía. `uno()` porque PostgREST devuelve la relación como objeto o como lista
  // según la forma del select, y este archivo ya lo resolvía así.
  const cliente = apartado.clients as
    | { name: string; document_id: string | null; document_type: string | null; whatsapp: string | null }
    | { name: string; document_id: string | null; document_type: string | null; whatsapp: string | null }[]
    | null;

  const detalle: DetalleDeApartado = {
    id: apartado.id as string,
    ownerId: ctx.ownerId,
    code: (apartado.transaction_code as string | null) ?? null,
    country,
    today,
    clientId: apartado.client_id as string,
    clientName: uno(cliente)?.name ?? "",
    clientDocumentId: uno(cliente)?.document_id ?? null,
    clientDocumentType: uno(cliente)?.document_type ?? null,
    clientWhatsapp: uno(cliente)?.whatsapp ?? null,
    createdAt: apartado.created_at as string,
    deadline: apartado.deadline as string,
    status,
    cancelledAt: (apartado.cancelled_at as string | null) ?? null,
    cancelledBy: (apartado.cancelled_by as "client" | "business" | null) ?? null,
    movedToOtherProduct: apartado.moved_to_other_product === true,
    lines,
    book,
    payments,
    installmentRows,
    deadlineChanges: (cambios.data ?? []).map((c) => ({
      previous: c.previous_deadline as string,
      next: c.new_deadline as string,
      reason: (c.reason as string | null) ?? null,
      createdAt: c.created_at as string,
    })),
    cancellations: (cancelaciones.data ?? []).map((c) => ({
      currency: c.currency as PriceCurrency,
      held: Number(c.held),
      refunded: Number(c.refunded),
      retained: Number(c.retained),
      toFiados: Number(c.to_fiados),
      toCredit: Number(c.to_credit),
    })),
    retentions: (retenciones.data ?? []).map((r) => ({
      currency: r.currency as PriceCurrency,
      percent: Number(r.percent),
      amount: Number(r.amount),
      entryCurrency: (r.entry_currency as string | null) ?? null,
      entryAmount: r.entry_amount == null ? null : Number(r.entry_amount),
    })),
    deliveries,
    openFiados,
    rates,
    prevista,
    paused: !escribe,
  };

  return (
    <MoneyDecimalsProvider value={usdEur}>
      <ApartadoDetalle detalle={detalle} abrirEntregar={entregar === "1"} desde={desde === "lista" || desde === "asistente" ? desde : null} />
    </MoneyDecimalsProvider>
  );
}

// The embedded order item comes as an object, or as a one-item array depending on how the
// relation is typed: either way it is one row or none.
function orderedFromRow(v: unknown): OrderedLine | null {
  const row = (Array.isArray(v) ? v[0] : v) as
    | { id?: unknown; quantity?: unknown; unit_price?: unknown; promo_percent?: unknown; currency?: unknown }
    | null
    | undefined;
  if (!row || row.unit_price == null) return null;
  return {
    itemId: row.id == null ? null : String(row.id),
    quantity: row.quantity == null ? null : Number(row.quantity),
    unitPrice: Number(row.unit_price),
    promoPercent: row.promo_percent == null ? null : Number(row.promo_percent),
    currency: String(row.currency ?? ""),
  };
}
