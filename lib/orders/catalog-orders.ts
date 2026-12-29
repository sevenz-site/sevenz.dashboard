import { recordDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllByIds } from "@/lib/supabase/read-all";

// CATALOGUE ORDERS, READ SIDE. Deliverable D of the inventory plan.
//
// ===========================================================================
// WHY "UNATTENDED" AND "UNREAD" ARE NOT THE SAME THING
//
// The owner decided on 2026-10-16 that the bell's red number counts orders
// that still need attention, not notifications nobody has opened (CT-71).
// Those are two different states and conflating them is how a counter starts
// lying: the shopkeeper opens the bell, the number drops to zero, and three
// orders are still sitting there unprepared.
//
// So an order's notice does NOT carry a `read_at` of its own. It derives its
// state from the order: `status = 'new'` is unattended and therefore still
// counted, anything else is attended and drops out. One number, and it stays
// honest because it is reading the thing it claims to be about.
//
// The columns this needs -- `status` and `seen_at` -- have been on the table
// since migration 108, put there on purpose for this.
// ===========================================================================

export type CatalogOrderStatus = "new" | "seen" | "registered" | "discarded";

export type CatalogOrderRow = {
  id: string;
  owner_id: string;
  catalog_link_id: string | null;
  customer_name: string;
  customer_document: string;
  // La letra, desde la migración `155`. `null` en todo pedido anterior: a
  // nadie se le preguntó, y no hay nada que deducir.
  customer_document_type: string | null;
  customer_whatsapp: string;
  customer_whatsapp_raw: string;
  wants_whatsapp_notices: boolean;
  status: CatalogOrderStatus;
  seen_at: string | null;
  created_at: string;
  // La dirección, desde la migración `157`: la pide el carrito y es `null` en
  // todo pedido anterior.
  customer_address: string | null;
  // Optional email from the cart, migration `263`. `null` on every older order.
  customer_email: string | null;
  // SI ESTE PEDIDO YA ES UNA VENTA — migración `157`. Las dos columnas, y no
  // una: `sale_id` dice CUÁL es y `registered_at` CUÁNDO se hizo, que es lo
  // que la pantalla del pedido enseña.
  //
  // Se seleccionan SIEMPRE y no solo donde hacen falta. Son la única parada
  // que impide registrar dos veces el mismo pedido, y una parada que depende
  // de que cada lector se acuerde de pedir la columna no es una parada: la
  // pantalla que la olvide sigue compilando y deja al cliente debiendo el
  // doble, sin error y sin nada en rojo.
  sale_id: string | null;
  registered_at: string | null;
  // The decimals for dollars and euros the order was made with (migration 278): what its screens
  // write it with. Registering it uses the business's own, like any new sale.
  usd_eur_decimals: number;
};

export type CatalogOrderItemRow = {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  currency: string;
  tier: "retail" | "wholesale";
  comment: string | null;
  // CT-184 (migration 228): the % the promotion took off, when one applied.
  promo_percent?: number | null;
  // ... and the unit price before it (228), for the struck price of the order's screens.
  list_price?: number | null;
};

export const ORDER_COLUMNS =
  "id, owner_id, catalog_link_id, customer_name, customer_document, customer_document_type, customer_whatsapp, customer_whatsapp_raw, wants_whatsapp_notices, status, seen_at, created_at, customer_address, customer_email, sale_id, registered_at, usd_eur_decimals";

export const ORDER_ITEM_COLUMNS =
  "id, order_id, product_id, product_name, quantity, unit_price, currency, tier, comment, promo_percent, list_price";

// UN PEDIDO ESTÁ PENDIENTE MIENTRAS NO ESTÉ REGISTRADO.
//
// Decisión del dueño el 2026-10-25: *«eliminemos el concepto de pedido
// atendido, el pedido se recibe (…) y en el app el pedido se registra (…) si
// presiona el botón "Registrar pedido" y no completa el registro, el pedido
// vuelve a su estado original»*.
//
// SE PREGUNTA POR «registered» Y NO POR «new», y esa es toda la diferencia.
// Antes había un escalón intermedio —`seen`, que ponía «Marcar como
// atendido»— y un pedido en él dejaba de contar como pendiente sin que nadie
// hubiera registrado nada. Ese botón y ese sello ya no existen, pero las
// filas viejas que quedaron en `seen` sí: preguntando por el final, vuelven a
// contar como pendientes, que es lo que son.
//
// `discarded` NO CUENTA, aunque tampoco esté registrado: es el estado de un
// pedido descartado a propósito. Lo escribe `descartarPedido` desde el «⋮» de
// la pantalla del pedido --encargo del dueño el 2026-10-26-- y esto es lo que
// impide que un pedido descartado siga sonando en la campana.
export function isUnregistered(order: Pick<CatalogOrderRow, "status">): boolean {
  return order.status !== "registered" && order.status !== "discarded";
}

// ── UN PEDIDO DESCARTADO NO ENTRA AL FLUJO DE REGISTRO ────────────────
//
// THE GUARD THE WHOLE FLOW WAS MISSING, measured in dev on 2026-10-26: every
// screen checked `registered_at` and NONE checked `status`, so a discarded
// order walked the flow and `registrarPedidoComoVenta` answered `ok:true`.
// The order ended up `registered` with its `discarded_at` still set, the bell
// kept showing it in red as discarded, and that notice's «Restaurar» button
// answered «Ese pedido no está descartado».
//
// WHAT IT COST, had it shipped: the shopkeeper discards Pedro's order because
// they talked and it is off. Later they come back with the browser's back
// arrow, or tap the red notice that is still there, and the app lets them
// charge. Pedro owes money for an order the app said was discarded -- and
// nothing is in error, nothing is red.
//
// A FUNCTION AND NOT `=== "discarded"` IN EIGHT PLACES, for the same reason
// `unicaMonedaDelPedido` is one: eight copies are eight chances for one of
// them to be forgotten, and the one that is forgotten is a door with no lock.
// Six screens and the action ask this; the answer has to be the same word.
export function estaDescartado(order: Pick<CatalogOrderRow, "status">): boolean {
  return order.status === "discarded";
}

// The number the bell and the Catálogo link both show: orders NOT registered. A `head: true` count
// so it never drags the rows across just to say how many there are.
// QUÉ ES «SIN ATENDER», EN UN SITIO. La lista la leen el contador de la
// campana y el dinero que Reportes enseña a su lado: si cada uno la escribiera,
// el día que se añada un estado la pantalla diría «5 pedidos» y «$0
// pendientes» sin que nada falle.
export const ESTADOS_YA_ATENDIDOS = "(registered,discarded)";

// `llegadosEntre`: only the orders that ARRIVED in that window (Reportes with a
// date chosen, owner's request of 2026-12-08). Left out -- the bell, the
// Pedidos link, Reportes with no date -- it counts every unattended order.
export type VentanaDePedidos = { desdeIso: string; hastaIso: string };

export async function countUnregisteredOrders(
  supabase: SupabaseClient,
  ownerId: string,
  llegadosEntre: VentanaDePedidos | null = null,
): Promise<number> {
  let q = supabase
    .from("catalog_orders")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .not("status", "in", ESTADOS_YA_ATENDIDOS);
  if (llegadosEntre) q = q.gte("created_at", llegadosEntre.desdeIso).lte("created_at", llegadosEntre.hastaIso);
  const { count, error } = await q;

  // A failure counts as zero rather than throwing: this number decorates a
  // link and a bell, and neither is worth taking a screen down for. The real
  // reason goes to the server log.
  if (error) {
    console.error("[orders] count sin registrar:", error.message);
    return 0;
  }
  return count ?? 0;
}

// CUÁNTO DINERO ESPERA EN LOS PEDIDOS SIN ATENDER, en su moneda más grande.
//
// Encargo del dueño el 2026-10-27: *«debe mostrar el total del dinero
// pendiente por atender (la mayor moneda), ya que mostrar el dinero pendiente
// por atender es un cue visual para incentivar a que atienda los pedidos»*.
//
// «LA MAYOR MONEDA» Y NO UNA SUMA, y eso no es una simplificación: en este
// producto NO existe una tasa de euro a dólar --solo BCV a bolívares-- así que
// un total único sería una cifra inventada. Es la misma regla que
// `totalsByCurrency` lleva escrita desde el 2026-10-14.
//
// LO QUE CUESTA, dicho entero: con pedidos en dos monedas, la tarjeta enseña
// SOLO la mayor, así que el dinero que espera es MÁS del que se lee. Preferir
// eso a inventar un total es deliberado -- una cifra baja de más empuja a
// atender igual; una inventada no se puede ni comprobar.
export async function pendingOrdersMoney(
  supabase: SupabaseClient,
  ownerId: string,
  // The same window as `countUnregisteredOrders`, so the count and the money
  // of the card always speak of the same orders.
  llegadosEntre: VentanaDePedidos | null = null,
): Promise<{ currency: string; amount: number } | null> {
  let q = supabase
    .from("catalog_orders")
    .select("id")
    .eq("owner_id", ownerId)
    .not("status", "in", ESTADOS_YA_ATENDIDOS);
  if (llegadosEntre) q = q.gte("created_at", llegadosEntre.desdeIso).lte("created_at", llegadosEntre.hastaIso);
  const { data: ordenes, error } = await q;
  if (error || !ordenes?.length) {
    if (error) console.error("[orders] dinero sin atender:", error.message);
    return null;
  }

  const { data: items } = await supabase
    .from("catalog_order_items")
    .select("quantity, unit_price, currency")
    .in("order_id", ordenes.map((o: { id: string }) => o.id))
    // LAS LÍNEAS BORRADAS NO CUENTAN. El tendero puede quitar una del pedido
    // antes de registrarlo, y cobrarla aquí diría que espera más dinero del
    // que el cliente va a pagar.
    .is("deleted_at", null);

  const porMoneda = totalsByCurrency(items ?? []);
  if (!porMoneda.length) return null;
  return porMoneda.reduce((a, b) => (b.amount > a.amount ? b : a));
}

// THE DECIMALS AN ORDER IS WRITTEN WITH: the ones it was made with (`recordDecimals`). Only its
// dollar and euro lines say whether a third one is in use; a bolívar price always has four.
export function orderDecimals(
  sealed: number | null | undefined,
  current: UsdEurDecimals,
  items: Pick<CatalogOrderItemRow, "quantity" | "unit_price" | "currency">[],
): UsdEurDecimals {
  const lines = items
    .filter((i) => i.currency === "USD" || i.currency === "EUR")
    .map((i) => ({ quantity: Number(i.quantity), unitPrice: Number(i.unit_price) }));
  return recordDecimals(sealed, current, lines);
}

// WHAT AN ORDER IS WORTH, PER CURRENCY, and never as one total.
//
// Same rule the cart already follows (owner decision, 2026-10-14, decision 4):
// there is no EUR→USD rate anywhere in this product, only BCV to bolívares,
// so adding two currencies into a single figure would be inventing one. A
// shopkeeper reading "total: 45" would have no way to know what 45 means.
// `listAmount` (CT-184): the same total at the prices before the promotion, from each line's
// sealed `list_price` (migration 228). Equal to `amount` when no line carried one; the order
// detail strikes it through when it is higher (CLAUDE.md, «Todo descuento se ve»).
export function totalsByCurrency(
  items: (Pick<CatalogOrderItemRow, "quantity" | "unit_price" | "currency"> & { list_price?: number | null })[],
): { currency: string; amount: number; listAmount: number }[] {
  const byCurrency = new Map<string, { amount: number; listAmount: number }>();
  for (const item of items) {
    const q = Number(item.quantity);
    const acc = byCurrency.get(item.currency) ?? { amount: 0, listAmount: 0 };
    acc.amount += q * Number(item.unit_price);
    acc.listAmount += q * Number(item.list_price ?? item.unit_price);
    byCurrency.set(item.currency, acc);
  }
  return [...byCurrency.entries()]
    .map(([currency, t]) => ({ currency, amount: t.amount, listAmount: t.listAmount }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

// ===========================================================================
// THE PRODUCT BEHIND AN ORDER LINE — frame 1371:7229, 2026-10-17
//
// The owner asked to open a line of an order and see the product in detail.
// His decision of the same day, after the frame contradicted an earlier one:
// THE PRODUCT BLOCK IS TODAY'S CATALOGUE, THE ORDER CARD IS SEALED.
//
// That is not a compromise, it is what the screen is for. Cost, supplier,
// margin and stock are the shopkeeper's own numbers and he is reading them to
// decide whether to fulfil the order -- a stock of "12" from last Tuesday
// helps nobody, and a frozen cost or margin would be actively misleading. The
// one thing the customer actually agreed to --how many, at what price, at
// which tier-- is already sealed in `catalog_order_items` and needs no
// migration to stay that way.
//
// WHAT IT COSTS, said out loud: change a product's photo or description and
// an old order's card shows the new one. The screen says that block is the
// catalogue, which is the honest mitigation, not a cure.
//
// `product_id` IS NULLABLE AND A DELETED PRODUCT IS A REAL STATE. The line
// keeps its name and price either way, so the row still reads; the detail
// then has nothing to show and says so rather than opening half empty.
export type OrderProductRow = {
  id: string;
  name: string;
  unit: string | null;
  description: string | null;
  photo_path: string | null;
  stock_opening: number | null;
  cost: number | null;
  cost_currency: string | null;
  cost_currency_other: string | null;
  supplier: string | null;
  margin_retail_pct: number | null;
  margin_wholesale_pct: number | null;
  price_retail: number | null;
  price_wholesale: number | null;
  base_currency_retail: string | null;
  base_currency_wholesale: string | null;
  // The prices the owner TYPED in each currency, per tier (`product_price_overrides`). The
  // order sheet shows today's catalogue prices, and a typed one wins over the conversion:
  // owner's rule of 2026-11-15, «el valor escrito a mano es el que manda». Filled by
  // `readOrderProducts`; absent means none.
  overrides?: Record<"retail" | "wholesale", Partial<Record<string, number>>>;
};

export const ORDER_PRODUCT_COLUMNS =
  "id, name, unit, description, photo_path, stock_opening, cost, cost_currency, cost_currency_other, supplier, margin_retail_pct, margin_wholesale_pct, price_retail, price_wholesale, base_currency_retail, base_currency_wholesale";

// The products an order's lines point at, indexed by id.
//
// ONE QUERY FOR THE WHOLE ORDER, not one per line opened. The detail is a
// dialog that is already mounted: fetching on open would put a wait exactly
// where the shopkeeper expects an immediate answer, and an order has a
// handful of lines.
//
// `.eq("owner_id", ownerId)` EXPLICITLY, even though the ids come from an
// order already proven to be his: it is one filter, and it is the rule this
// project wrote after `getOrCreateShareLink` and `confirmImport`.
export async function readOrderProducts(
  supabase: SupabaseClient,
  ownerId: string,
  items: Pick<CatalogOrderItemRow, "product_id">[],
): Promise<Map<string, OrderProductRow>> {
  const ids = [...new Set(items.map((i) => i.product_id).filter((v): v is string => v !== null))];
  if (ids.length === 0) return new Map();

  // bounded: the products of ONE order's lines.
  const { data, error } = await supabase
    .from("products")
    .select(ORDER_PRODUCT_COLUMNS)
    .eq("owner_id", ownerId)
    .in("id", ids);

  // A failed read is not "the product was deleted": the dialog would say the
  // product is gone when it is right there. Logged and left empty, which the
  // dialog reports as "no pudimos cargarlo".
  if (error) {
    console.error("[orders] readOrderProducts:", error.message);
    return new Map();
  }

  // The typed prices of the same products, in one more read. A failed read leaves them
  // out and the sheet falls back to converting, which is what it did before: logged, never
  // a broken dialog.
  //
  // PAGED BY IDS (PL-34), like the same read in `app/(app)/productos/page.tsx`: up to eight
  // rows per product, so a long order passes 1,000 before its products do, and the API cuts
  // there without saying so. Found by `qa:lecturas-sin-tope` in the v0.8.0 checklist, on the
  // release branch, before it shipped. Only the products that passed the owner filter above
  // are asked for.
  const owned = (data ?? []).map((p) => p.id as string);
  const pinned = owned.length
    ? await readAllByIds<{ product_id: string; tier: string; currency: string; amount: number }>(
        owned,
        (batch, from, to) =>
          supabase
            .from("product_price_overrides")
            .select("product_id, tier, currency, amount", { count: "exact" })
            .in("product_id", batch)
            .order("product_id")
            .order("tier")
            .order("currency")
            .range(from, to),
      ).catch((e: Error) => {
        console.error("[orders] readOrderProducts overrides:", e.message);
        return [];
      })
    : [];

  return new Map(
    (data ?? []).map((p) => {
      const overrides: Record<"retail" | "wholesale", Partial<Record<string, number>>> = { retail: {}, wholesale: {} };
      for (const o of pinned) {
        if (o.product_id !== p.id || (o.tier !== "retail" && o.tier !== "wholesale")) continue;
        overrides[o.tier as "retail" | "wholesale"][o.currency as string] = Number(o.amount);
      }
      return [p.id, { ...(p as OrderProductRow), overrides }];
    }),
  );
}
