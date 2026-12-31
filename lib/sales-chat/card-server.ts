import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { readAllPages } from "@/lib/supabase/read-all";
import { getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import { getBolivarRates } from "@/lib/products/catalog";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { BolivarRates, PriceCurrency } from "@/lib/products/price";
import { preciosParaElAsistente } from "@/app/(app)/ventas/actions";
import {
  conElCatalogo,
  cuentas,
  filasDeTarjeta,
  resumenDeTarjeta,
  type CatalogoDeTarjeta,
  type Tarjeta,
} from "@/lib/sales-chat/card";

// THE SERVER HALF OF THE SALE CARD (MS-58, D85 to D88). `card.ts` decides what the card says; this
// reads what it needs (the shop's product names, its book and rates, its clients when a client is
// named), keeps each version of the card in a draft, and finds the card still open today.
//
// EVERY VERSION IS ITS OWN DRAFT. A correction («fueron 50», V2) writes a new draft and marks the
// one before used, so the old card turns grey and its «Guardar venta» stops working: the server
// refuses a used draft (`claim_my_sales_chat_draft`, migration 309). Updating one draft in place
// would let a tap on the old card save the new figures without the owner having seen them there.

export type CardContext = CatalogoDeTarjeta & { rates: BolivarRates | null };

/** The shop's live product names and stock, its book and today's rates. Read with the session. */
export async function catalogoDeTarjeta(
  supabase: SupabaseClient,
  ownerId: string,
  opts: { conClientes: boolean },
): Promise<CardContext> {
  const [productos, tasas, clientes] = await Promise.all([
    // One shop's live catalogue, names only, read to its end: the forgiving search needs them all.
    readAllPages<{ id: string; name: string; stock_opening: number | null }>((from, to) =>
      supabase
        .from("products")
        .select("id, name, stock_opening", { count: "exact" })
        .eq("owner_id", ownerId)
        .is("trashed_at", null)
        .order("name")
        .order("id")
        .range(from, to),
    ).catch((e: unknown) => {
      console.error("[tarjeta] productos:", e instanceof Error ? e.message : e);
      return [];
    }),
    librosYTasas(supabase, ownerId),
    opts.conClientes ? clientesDelNegocio(supabase, ownerId) : Promise.resolve(undefined),
  ]);
  return {
    productos: productos.map((p) => ({ id: p.id, name: p.name, stock: p.stock_opening == null ? null : Number(p.stock_opening) })),
    monedas: tasas.monedas,
    rates: tasas.rates,
    clientes,
  };
}

// The same answer as `contextoDeVenta` in ventas/actions.ts: Colombia books pesos, Venezuela dollars
// and euros, and a Venezuelan shop without today's rate still books them (it just cannot convert).
export async function librosYTasas(supabase: SupabaseClient, ownerId: string): Promise<{ monedas: PriceCurrency[]; rates: BolivarRates | null }> {
  const r = await getOwnerRateContextResult(supabase as never, ownerId).catch(() => null);
  if (!r || r.kind === "pais_desconocido") return { monedas: ["USD", "EUR"], rates: null };
  if (r.kind === "co") return { monedas: ["COP"], rates: null };
  if (r.kind === "ve_sin_tasa") return { monedas: ["USD", "EUR"], rates: null };
  return { monedas: ["USD", "EUR"], rates: await getBolivarRates(r.context.effectiveRate).catch(() => null) };
}

/**
 * The clients' names only, for V7's check on every product said (2026-12-30): the plain table, not
 * `client_summary`, which works out every balance and is the read that was cut at 8 s on a
 * 277-client business (v0.23.1). Same clients: not the walk-in counter, not in the trash.
 */
export async function nombresDeClientes(supabase: SupabaseClient, ownerId: string): Promise<{ id: string; name: string }[]> {
  const filas = await readAllPages<{ id: string; name: string }>((from, to) =>
    supabase
      .from("clients")
      .select("id, name", { count: "exact" })
      .eq("owner_id", ownerId)
      .eq("is_walk_in", false)
      .is("trashed_at", null)
      .is("deleted_at", null)
      .order("name")
      .order("id")
      .range(from, to),
  ).catch((e: unknown) => {
    console.error("[tarjeta] nombres de clientes:", e instanceof Error ? e.message : e);
    return [];
  });
  return filas.map((f) => ({ id: f.id, name: f.name }));
}

/** Every client a sale can go to: not the walk-in counter, not in the trash. */
async function clientesDelNegocio(supabase: SupabaseClient, ownerId: string): Promise<{ id: string; name: string }[]> {
  const [{ data: comodin }, filas] = await Promise.all([
    // bounded: the walk-in client, one per business.
    supabase.from("clients").select("id").eq("owner_id", ownerId).eq("is_walk_in", true),
    readAllPages<{ client_id: string; name: string }>((from, to) =>
      supabase
        .from("client_summary")
        .select("client_id, name", { count: "exact" })
        .eq("owner_id", ownerId)
        .order("name")
        .order("client_id")
        .range(from, to),
    ).catch((e: unknown) => {
      console.error("[tarjeta] clientes:", e instanceof Error ? e.message : e);
      return [];
    }),
  ]);
  const fuera = new Set((comodin ?? []).map((x) => x.id as string));
  return filas.filter((f) => !fuera.has(f.client_id)).map((f) => ({ id: f.client_id, name: f.name }));
}

/** The catalogue's price, cost, stock and supplier for every chosen product of the card. */
export async function conPrecios(t: Tarjeta): Promise<Tarjeta> {
  const idx = t.lineas.map((l, i) => (l.productId ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return t;
  const r = await preciosParaElAsistente(idx.map((i) => ({ productId: t.lineas[i].productId!, quantity: t.lineas[i].cantidad, currency: t.moneda })));
  if ("error" in r) {
    console.error("[tarjeta] precios:", r.error);
    return t;
  }
  const lineas = [...t.lineas];
  idx.forEach((i, k) => {
    lineas[i] = conElCatalogo(lineas[i], r[k]);
  });
  return { ...t, lineas };
}

/**
 * Writes a version of the card as a draft and retires the one before it. The draft's `fotos` field
 * is what the nightly photo cleanup reads to keep an open card's photos (migration 309).
 */
export async function guardarVersion(opts: {
  supabase: SupabaseClient;
  ownerId: string;
  tarjeta: Tarjeta;
  anterior: string | null;
}): Promise<string | null> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("sales_chat_create_app_draft", {
    p_owner: opts.ownerId,
    p_fields: { tarjeta: opts.tarjeta, fotos: opts.tarjeta.fotos },
    p_pending: null,
  });
  if (error || typeof data !== "string") {
    console.error("[tarjeta] borrador:", error?.message);
    return null;
  }
  if (opts.anterior) await retirar(opts.supabase, opts.anterior);
  return data;
}

/** Marks a version used, so its card turns grey and «Guardar venta» on it saves nothing. */
export async function retirar(supabase: SupabaseClient, draftId: string) {
  const { error } = await supabase.rpc("use_my_sales_chat_draft", { p_id: draftId });
  if (error) console.error("[tarjeta] retirar:", error.message);
}

/** A draft still open, read with the owner's session; `null` when used, expired or someone else's. */
export async function leerBorrador(supabase: SupabaseClient, draftId: string): Promise<{ tarjeta: Tarjeta | null; fields: Record<string, unknown> } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) return null;
  const { data, error } = await supabase.rpc("my_sales_chat_draft", { p_id: draftId });
  if (error) {
    console.error("[tarjeta] leer borrador:", error.message);
    return null;
  }
  const fila = (Array.isArray(data) ? data[0] : data) as { fields: Record<string, unknown> | null } | undefined;
  if (!fila) return null;
  const fields = fila.fields ?? {};
  const t = fields.tarjeta as Tarjeta | undefined;
  return { tarjeta: t && t.v === 1 ? t : null, fields };
}

/** The text of a card's turn: what the grey versions, the search and the model read. */
export function textoDeTarjeta(t: Tarjeta, usdEur: UsdEurDecimals, rates: BolivarRates | null): string {
  return resumenDeTarjeta(t, cuentas(t, usdEur, rates), usdEur);
}

// The rows a correction names, with their article: «Cambié el precio a $50,00.» (V2).
const ARTICULO: Record<string, string> = {
  Producto: "el producto",
  Precio: "el precio",
  Pago: "el pago",
  Pagos: "los pagos",
  Costo: "el costo",
  Proveedor: "el proveedor",
  Cliente: "el cliente",
  "Fiado a": "el cliente",
  Plazo: "el plazo",
  Nota: "la nota",
  // V17: «Cambié abonó a…» and «Cambié apartado para a…» read wrong (seen on 2026-12-30).
  "Apartado para": "el cliente",
  "Fecha límite": "la fecha límite",
  Abonó: "el abono",
  "Si cancela": "la retención",
};

/** «Cambié el precio a $50,00. Los pagos quedan en Pago móvil $20,00 + Cashea $30,00.» (V2) */
export function loQueCambio(antes: Tarjeta, despues: Tarjeta, usdEur: UsdEurDecimals, rates: BolivarRates | null): string | null {
  const a = new Map(filasDeTarjeta(antes, cuentas(antes, usdEur, rates), usdEur, rates).map((f) => [f.rotulo, f.valor]));
  const cambios = filasDeTarjeta(despues, cuentas(despues, usdEur, rates), usdEur, rates).filter(
    // «Falta» follows the price and the abono: said with them, never as a change of its own.
    (f) => !["Fotos", "Ganancia", "Total", "Falta"].includes(f.rotulo) && a.get(f.rotulo) !== f.valor,
  );
  if (!cambios.length) return null;
  const nombre = (rotulo: string) => ARTICULO[rotulo.replace(/ \d+$/, "")] ?? rotulo.toLowerCase();
  const plural = (rotulo: string) => nombre(rotulo).startsWith("los ");
  const frases = cambios.slice(0, 4).map((f, i) => {
    if (i === 0) return `Cambié ${nombre(f.rotulo)} a ${f.valor}.`;
    const n = nombre(f.rotulo);
    return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${plural(f.rotulo) ? "quedan" : "queda"} en ${f.valor}.`;
  });
  return frases.join(" ");
}
