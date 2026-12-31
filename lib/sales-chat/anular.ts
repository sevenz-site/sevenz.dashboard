import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { fechaLocal } from "@/lib/reports/cierre-del-mes";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { formatBs } from "@/lib/exchange-rate/format";
import { methodLabel } from "@/lib/payments/methods";
import { eliminarVenta } from "@/app/(app)/ventas/actions";
import { horaDelNegocio } from "@/lib/sales-chat/text";
import * as T from "@/lib/sales-chat/text";
import { conMonedaEscrita, cuentas, resumenDeTarjeta, filasDelResumen, sumarALaTarjeta, tarjetaDesdeVenta, type Tarjeta, type VentaGuardada } from "@/lib/sales-chat/card";
import { catalogoDeTarjeta, conPrecios, guardarVersion, leerBorrador, librosYTasas } from "@/lib/sales-chat/card-server";
import { respuestaDeLaTarjeta, type Dicho } from "@/lib/sales-chat/card-flow";
import { entenderCambio } from "@/lib/sales-chat/understand";
import { elegirVentas, type VentaReciente } from "@/lib/sales-chat/anular-texto";

export { pideAnular, pideCorregirGuardada } from "@/lib/sales-chat/anular-texto";

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// V18 «Anular una venta desde el chat» (frame `2874:43510`, D86 tanda 2). Cancelling always goes
// through a card with its button, as saving does: a message alone never deletes anything (the
// frame's note). Owner's decisions of 2026-12-31:
//   · «Pregunta si hay varias»: when more than one recent sale fits what he said, the chat lists
//     them (three at most) and he taps which. «la última» takes the newest without asking.
//   · «Pregunta en la tarjeta»: a fiado's abonos are asked on the card («Se queda a favor» / «Se
//     borra también») before «Anular venta» shows; the same choice «Eliminar venta» asks on screen.
//   · «Sí, las dos juntas»: «la venta de Ender fue en 60» is offered as cancel and build again. The
//     new card is built and kept as a draft, and is shown only once the old sale is cancelled, so
//     the two can never be saved side by side.
// It runs `eliminarVenta`, the action of «Eliminar venta» on the sale's screen: the same ownership
// check, permission (`transactions.delete`), returns guard, stock back and notice with «Restaurar».
//
// NOT AS THE FRAME SAYS IT: the frame's notice reads «Va a la papelera … Puedes recuperarla desde la
// papelera», and a sale never shows in Papelera (it lists clients and layaways). A cancelled sale
// comes back from its notice in Notificaciones (`restaurarVenta`, CT-105), so that is what the card
// says, and its answer's button goes there. Put to the owner in the report of 2026-12-31.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

type Sesion = { supabase: SupabaseClient; ownerId: string; country: string | null; now: Date };

const DIAS_ATRAS = 30;

/** The owner's sales of the last 30 days, newest first, with their client and product names. */
async function ventasRecientes(s: Sesion): Promise<VentaReciente[]> {
  const desde = new Date(s.now.getTime() - DIAS_ATRAS * 86_400_000).toISOString();
  // bounded: 40 rows. A layaway's delivery is not cancelled from here (its own screen undoes it).
  const { data: ventas, error } = await s.supabase
    .from("sales")
    .select("id, created_at, client_id")
    .eq("owner_id", s.ownerId)
    .is("deleted_at", null)
    .is("layaway_id", null)
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) console.error("[anular] ventas:", error.message);
  const filas = (ventas ?? []) as { id: string; created_at: string; client_id: string }[];
  if (!filas.length) return [];
  const [{ data: clientes }, { data: lineas }] = await Promise.all([
    // bounded: the clients of at most 40 sales, of this owner.
    s.supabase.from("clients").select("id, name, is_walk_in").eq("owner_id", s.ownerId).in("id", [...new Set(filas.map((f) => f.client_id))]),
    // bounded: the lines of at most 40 sales.
    s.supabase.from("sale_lines").select("sale_id, name, quantity, unit_price, currency").in("sale_id", filas.map((f) => f.id)),
  ]);
  const usdEur = await ownerUsdEurDecimals(s.supabase, s.ownerId);
  type Linea = { sale_id: string; name: string; quantity: number; unit_price: number; currency: PriceCurrency };
  const cli = new Map(((clientes ?? []) as { id: string; name: string; is_walk_in: boolean }[]).map((c) => [c.id, c]));
  return filas.map((f) => {
    const c = cli.get(f.client_id);
    return {
      id: f.id,
      createdAt: f.created_at,
      clientId: f.client_id,
      cliente: c && !c.is_walk_in ? c.name : null,
      lineas: ((lineas ?? []) as Linea[]).filter((l) => l.sale_id === f.id).map((l) => ({ name: l.name })),
      total: sumaPorMoneda(
        ((lineas ?? []) as Linea[]).filter((l) => l.sale_id === f.id).map((l) => ({ currency: l.currency, amount: Number(l.unit_price) * Number(l.quantity) })),
        usdEur,
      ),
    };
  });
}

type Detalle = {
  id: string;
  createdAt: string;
  cliente: string | null;
  guardada: VentaGuardada;
  /** The fiados it left (its charges), by currency. */
  fiados: { id: string; currency: PriceCurrency; amount: number }[];
  /** The abonos pointed at those fiados, by currency. */
  abonos: { currency: PriceCurrency; amount: number }[];
};

/** One sale of this owner, still alive, with what the card shows. Null when gone or not his. */
async function leerVenta(s: Sesion, saleId: string): Promise<Detalle | null> {
  // bounded: one sale, by id, of this owner (CLAUDE.md, explicit ownership checks).
  const { data: v } = await s.supabase.from("sales").select("id, created_at, client_id, note").eq("id", saleId).eq("owner_id", s.ownerId).is("deleted_at", null).maybeSingle();
  if (!v) return null;
  const [{ data: cliente }, { data: lineas }, { data: pagos }, { data: cargos }] = await Promise.all([
    s.supabase.from("clients").select("id, name, is_walk_in").eq("id", v.client_id).eq("owner_id", s.ownerId).maybeSingle(),
    // bounded: one sale's lines and payments.
    s.supabase.from("sale_lines").select("product_id, name, quantity, unit_price, currency, unit_cost, supplier, commission, from_elsewhere, stock_taken").eq("sale_id", saleId).order("created_at"),
    s.supabase.from("sale_payments").select("currency, amount, entry_currency, entry_amount, rate_used, payment_method").eq("sale_id", saleId).order("created_at"),
    s.supabase.from("movements").select("id, currency, amount, plazo_dias, cuotas").eq("sale_id", saleId).eq("type", "charge").is("deleted_at", null),
  ]);
  type Linea = { product_id: string | null; name: string; quantity: number; unit_price: number; currency: PriceCurrency; unit_cost: number | null; supplier: string | null; commission: number | null; from_elsewhere: boolean | null; stock_taken: number | null };
  const ls = (lineas ?? []) as Linea[];
  const ids = [...new Set(ls.map((l) => l.product_id).filter((x): x is string => !!x))];
  // bounded: the products of one sale, of this owner.
  const { data: productos } = ids.length ? await s.supabase.from("products").select("id, stock_opening").eq("owner_id", s.ownerId).in("id", ids) : { data: [] };
  const stock = new Map(((productos ?? []) as { id: string; stock_opening: number | null }[]).map((p) => [p.id, p.stock_opening]));
  const fs = ((cargos ?? []) as { id: string; currency: PriceCurrency; amount: number; plazo_dias: number | null; cuotas: number | null }[]).map((c) => ({ ...c, amount: Number(c.amount) }));
  // bounded: the abonos of one sale's fiados.
  const { data: dirigidos } = fs.length
    ? await s.supabase.from("movements").select("currency, amount").in("applies_to_movement_id", fs.map((f) => f.id)).eq("client_id", v.client_id).eq("type", "payment").is("deleted_at", null)
    : { data: [] };
  const abonos = new Map<PriceCurrency, number>();
  for (const a of (dirigidos ?? []) as { currency: PriceCurrency; amount: number }[]) abonos.set(a.currency, (abonos.get(a.currency) ?? 0) + Number(a.amount));
  const c = cliente as { id: string; name: string; is_walk_in: boolean } | null;
  return {
    id: v.id as string,
    createdAt: v.created_at as string,
    cliente: c && !c.is_walk_in ? c.name : null,
    fiados: fs.map((f) => ({ id: f.id, currency: f.currency, amount: f.amount })),
    abonos: [...abonos.entries()].filter(([, n]) => n > 0).map(([currency, amount]) => ({ currency, amount })),
    guardada: {
      cliente: c && !c.is_walk_in ? { id: c.id, name: c.name } : null,
      lineas: ls.map((l) => {
        const enEstante = l.product_id ? stock.get(l.product_id) : null;
        const vuelve = l.from_elsewhere ? 0 : Number(l.stock_taken ?? 0);
        return {
          productId: l.product_id,
          name: l.name,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unit_price),
          currency: l.currency,
          unitCost: l.unit_cost == null ? null : Number(l.unit_cost),
          supplier: l.supplier,
          commission: l.commission == null ? null : Number(l.commission),
          fromElsewhere: !!l.from_elsewhere,
          stockDespues: enEstante == null ? null : Number(enEstante) + vuelve,
        };
      }),
      pagos: ((pagos ?? []) as { currency: string; amount: number; entry_currency: string | null; entry_amount: number | null; rate_used: number | null; payment_method: string | null }[]).map((p) => ({
        metodo: p.payment_method,
        currency: p.currency,
        amount: Number(p.amount),
        bs: p.entry_currency === "VES" && p.entry_amount != null ? Number(p.entry_amount) : null,
        rateUsed: p.rate_used == null ? null : Number(p.rate_used),
      })),
      fiado: fs.length ? { plazoDias: fs[0].plazo_dias, cuotas: fs[0].cuotas } : null,
      nota: (v.note as string | null) ?? null,
    },
  };
}

function fmt(n: number, moneda: PriceCurrency, usdEur: UsdEurDecimals): string {
  return formatPriceAmount(roundMoney(n, moneda, usdEur), moneda, usdEur);
}

/** Whether a sale was today or yesterday, in the business's own day. */
function diaDe(s: Sesion): (iso: string) => "hoy" | "ayer" | null {
  const hoy = fechaLocal(s.now, s.country);
  const n = (x: { year: number; month: number; day: number }) => Date.UTC(x.year, x.month - 1, x.day) / 86_400_000;
  return (iso) => {
    const atras = n(hoy) - n(fechaLocal(new Date(iso), s.country));
    return atras === 0 ? "hoy" : atras === 1 ? "ayer" : null;
  };
}

/** «hoy 3:42 p. m.», «ayer 11:05 a. m.», «martes 29, 11:05 a. m.» */
function cuando(iso: string, s: Sesion): string {
  const d = new Date(iso);
  const hora = horaDelNegocio(d, s.country);
  const f = fechaLocal(d, s.country);
  const hoy = fechaLocal(s.now, s.country);
  const dia = (x: { year: number; month: number; day: number }) => Date.UTC(x.year, x.month - 1, x.day) / 86_400_000;
  const atras = dia(hoy) - dia(f);
  if (atras === 0) return `hoy ${hora}`;
  if (atras === 1) return `ayer ${hora}`;
  const nombre = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"][new Date(Date.UTC(f.year, f.month - 1, f.day)).getUTCDay()];
  return `${nombre} ${f.day}, ${hora}`;
}

/** «Vans Hilary × 1 · $55,00 · hoy 3:42 p. m.» */
function lineaDeVenta(d: Detalle, s: Sesion, usdEur: UsdEurDecimals, conCuando = true): string {
  const productos = d.guardada.lineas.map((l) => `${l.name} × ${l.quantity}`).join(", ");
  const totales = new Map<PriceCurrency, number>();
  for (const l of d.guardada.lineas) totales.set(l.currency, (totales.get(l.currency) ?? 0) + l.unitPrice * l.quantity);
  const total = [...totales.entries()].map(([m, n]) => fmt(n, m, usdEur)).join(" + ");
  return [productos, total, conCuando ? cuando(d.createdAt, s) : null].filter(Boolean).join(" · ");
}

/** «Pago móvil $20,00 + Cashea $35,00», with a fiado as «Fiado $35,00». Bolívares as typed. */
function pagosDeVenta(d: Detalle, usdEur: UsdEurDecimals): string[] {
  const pagos = d.guardada.pagos.map((p) => {
    const metodo = methodLabel(p.metodo, p.currency) ?? "Sin método";
    const monto = p.bs != null ? formatBs(p.bs) : fmt(p.amount, p.currency as PriceCurrency, usdEur);
    return `${metodo} ${monto}`;
  });
  return [...pagos, ...d.fiados.map((f) => `Fiado ${fmt(f.amount, f.currency, usdEur)}`)];
}

/** What goes back to the shelf: «el inventario vuelve a 5», or by product when there are several. */
function inventarioDeVuelta(d: Detalle): string | null {
  const vuelven = d.guardada.lineas.filter((l) => l.productId && !l.fromElsewhere && l.stockDespues != null);
  if (!vuelven.length) return null;
  if (vuelven.length === 1) return `el inventario vuelve a ${vuelven[0].stockDespues}`;
  return `el inventario vuelve a ${vuelven.map((l) => `${l.stockDespues} ${l.name}`).join(", ")}`;
}

function sumaPorMoneda(xs: { currency: PriceCurrency; amount: number }[], usdEur: UsdEurDecimals): string {
  const m = new Map<PriceCurrency, number>();
  for (const x of xs) m.set(x.currency, (m.get(x.currency) ?? 0) + x.amount);
  return [...m.entries()].map(([c, n]) => fmt(n, c, usdEur)).join(" y ");
}

type Abono = "queda" | "borra";

/** The card «¿Anular esta venta?» (frame `2874:43510`), as a turn: its rows, notice and buttons. */
function tarjetaDeAnular(d: Detalle, s: Sesion, usdEur: UsdEurDecimals, o: { abono: Abono | null; nueva: { draftId: string; resumen: string } | null }): Dicho {
  const sufijo = o.nueva ? `:${o.nueva.draftId}` : "";
  const pagos = pagosDeVenta(d, usdEur);
  const quien = d.cliente ?? "tu cliente";
  const inv = inventarioDeVuelta(d);
  const partes = [`Se anula: ${inv ? `${inv} y ` : ""}Reportes deja de contarla.`];
  if (d.fiados.length) partes.push(`La deuda de ${sumaPorMoneda(d.fiados, usdEur)} de ${quien} se borra.`);
  const abonado = d.abonos.length ? sumaPorMoneda(d.abonos, usdEur) : null;
  if (abonado && o.abono === "queda") partes.push(`El abono de ${abonado} se queda en la cuenta de ${quien}.`);
  if (abonado && o.abono === "borra") partes.push(`El abono de ${abonado} se borra también.`);
  partes.push("Puedes recuperarla desde Notificaciones.");
  const preguntar = !!abonado && !o.abono;
  const body = [
    T.ANULAR_TITULO,
    `Venta: ${lineaDeVenta(d, s, usdEur)}`,
    pagos.length ? `${pagos.length > 1 ? "Pagos" : "Pago"}: ${pagos.join(" + ")}` : null,
    o.nueva ? `La armo de nuevo: ${o.nueva.resumen}` : null,
    `Aviso: ${partes.join(" ")}`,
    preguntar ? T.preguntaAbono(abonado!) : null,
  ]
    .filter(Boolean)
    .join("\n");
  const choices = preguntar
    ? [
        { id: `anular:${d.id}:abono:queda${sufijo}`, title: T.ABONO_SE_QUEDA },
        { id: `anular:${d.id}:abono:borra${sufijo}`, title: T.ABONO_SE_BORRA },
        { id: `anular:${d.id}:no${sufijo}`, title: T.NO_DEJARLA },
      ]
    : [
        { id: `anular:${d.id}:si:${o.abono ?? "queda"}${sufijo}`, title: T.ANULAR_VENTA },
        { id: `anular:${d.id}:no${sufijo}`, title: T.NO_DEJARLA },
      ];
  return { body, choices };
}

/** «¿Cuál venta?»: up to three, newest first, each a button. */
function listaDeVentas(cuales: { venta: VentaReciente; draftId?: string | null }[], s: Sesion, titulo: string): Dicho {
  return {
    body: titulo,
    choices: cuales.map(({ venta: v, draftId }) => ({
      id: `anular:${v.id}:ver${draftId ? `:${draftId}` : ""}`,
      title: [v.cliente ?? v.lineas[0]?.name ?? "Venta", v.total, cuando(v.createdAt, s)].filter(Boolean).join(" · ").slice(0, 60),
    })),
  };
}

/** «anula la última venta»: the card, the list, or why there is none. */
export async function proponerAnular(s: Sesion & { texto: string }): Promise<Dicho[]> {
  const e = elegirVentas(s.texto, await ventasRecientes(s), diaDe(s));
  if (e.tipo === "ninguna") return [{ body: e.dicho ? T.sinVentaDe(e.dicho) : T.SIN_VENTAS_PARA_ANULAR }];
  if (e.tipo === "varias") return [listaDeVentas(e.ventas.map((venta) => ({ venta })), s, T.CUAL_ANULAR)];
  const d = await leerVenta(s, e.venta.id);
  if (!d) return [{ body: T.VENTA_YA_ANULADA }];
  return [tarjetaDeAnular(d, s, await ownerUsdEurDecimals(s.supabase, s.ownerId), { abono: null, nueva: null })];
}

/** «Vans Old Skool × 1 · $60,00 · Fiado a Ender Pacheco», the grey card's one line. */
function resumenCorto(t: Tarjeta, usdEur: UsdEurDecimals, rates: Parameters<typeof cuentas>[2]): string {
  const filas = filasDelResumen(resumenDeTarjeta(t, cuentas(t, usdEur, rates), usdEur)).filter((f) => ["Venta", "Pago", "Pagos", "Fiado a"].includes(f.rotulo));
  return filas.map((f) => (f.rotulo === "Fiado a" ? `Fiado a ${f.valor}` : f.valor)).join(" · ") || t.lineas.map((l) => `${l.nombre} × ${l.cantidad}`).join(", ");
}

/** The new card of a correction, kept as a draft until the old sale is cancelled. */
async function armarCorreccion(s: Sesion, d: Detalle, cambio: Parameters<typeof sumarALaTarjeta>[1]["venta"]): Promise<{ draftId: string; resumen: string } | "dos_monedas" | null> {
  const base = tarjetaDesdeVenta(d.guardada);
  if (!base) return "dos_monedas";
  const [cat, usdEur] = await Promise.all([catalogoDeTarjeta(s.supabase, s.ownerId, { conClientes: true }), ownerUsdEurDecimals(s.supabase, s.ownerId)]);
  const precios = await conPrecios(sumarALaTarjeta(base, { venta: cambio }, cat, usdEur));
  // The shelf as it will be once the sale is cancelled: the catalogue still counts it as sold.
  const despues = new Map(d.guardada.lineas.filter((l) => l.productId).map((l) => [l.productId!, l.stockDespues]));
  const t: Tarjeta = { ...precios, lineas: precios.lineas.map((l) => (l.productId && despues.has(l.productId) ? { ...l, stock: despues.get(l.productId) ?? l.stock } : l)) };
  const draftId = await guardarVersion({ supabase: s.supabase, ownerId: s.ownerId, tarjeta: t, anterior: null });
  if (!draftId) return null;
  return { draftId, resumen: resumenCorto(t, usdEur, cat.rates) };
}

/** The saved sale as the model reads a correction to it: «Producto 1: … a 70 USD cada uno». */
function textoDeLaVenta(d: Detalle): string {
  const t = tarjetaDesdeVenta(d.guardada);
  if (!t) return "";
  return t.lineas
    .map((l, i) => `Producto ${i + 1}: ${l.nombre} × ${l.cantidad}${l.precio != null ? `, a ${l.precio} ${t.moneda} cada uno` : ""}`)
    .concat([t.pago === "fiado" ? `Fiado a ${t.cliente?.name ?? "sin cliente"}` : "De contado"])
    .join("\n");
}

/** «la venta de Ender fue en 60»: the card to cancel it, with the new one said under it. */
export async function proponerCorreccion(s: Sesion & { texto: string }): Promise<Dicho[]> {
  const e = elegirVentas(s.texto, await ventasRecientes(s), diaDe(s));
  if (e.tipo === "ninguna") return [{ body: e.dicho ? T.sinVentaDe(e.dicho) : T.SIN_VENTAS_PARA_ANULAR }];
  const ventas = e.tipo === "una" ? [e.venta] : e.ventas;
  const primera = await leerVenta(s, ventas[0].id);
  if (!primera) return [{ body: T.VENTA_YA_ANULADA }];
  // The change is read once, against the newest of them; it is the same words for any of the three.
  const c = await entenderCambio(s.texto, textoDeLaVenta(primera));
  if (c.tipo !== "cambio") return [{ body: T.CAMBIO_NO_ENTENDIDO }];
  // «fue en 60» about a sale in dollars is 60 dollars: a figure with no currency takes the sale's
  // own, instead of asking «¿bolívares o dólares?» on a card that is not on screen yet.
  const escrita = conMonedaEscrita(c.venta, s.texto);
  if (!escrita) return [{ body: T.CAMBIO_NO_ENTENDIDO }];
  const cambio: typeof escrita = escrita.moneda ? escrita : { ...escrita, moneda: primera.guardada.lineas[0]?.currency ?? null };
  if (e.tipo === "una") {
    const nueva = await armarCorreccion(s, primera, cambio);
    if (nueva === "dos_monedas") return [{ body: T.VENTA_DE_DOS_MONEDAS }];
    if (!nueva) return [{ body: T.NO_PUDE_CORREGIR }];
    return [tarjetaDeAnular(primera, s, await ownerUsdEurDecimals(s.supabase, s.ownerId), { abono: null, nueva })];
  }
  const cuales: { venta: VentaReciente; draftId: string | null }[] = [];
  for (const v of ventas) {
    const d = v.id === primera.id ? primera : await leerVenta(s, v.id);
    const nueva = d ? await armarCorreccion(s, d, cambio) : null;
    cuales.push({ venta: v, draftId: nueva && nueva !== "dos_monedas" ? nueva.draftId : null });
  }
  return [listaDeVentas(cuales, s, T.CUAL_CORREGIR)];
}

/**
 * The card's buttons: `anular:<sale>:ver|no|abono:<queda|borra>|si:<queda|borra>[:<draft>]`.
 * The sale is read again with the owner's session each time: an id from the browser reaches only
 * his own, still alive. Null when the id is not one of these.
 */
export async function contestarAnular(s: Sesion & { id: string }): Promise<Dicho[] | null> {
  const m = /^anular:([0-9a-f-]{36}):(ver|no|abono:(queda|borra)|si:(queda|borra))(?::([0-9a-f-]{36}))?$/.exec(s.id);
  if (!m) return null;
  const [, saleId, accion, abonoElegido, abonoAlAnular, draftId] = m;
  const d = await leerVenta(s, saleId);
  if (!d) return [{ body: T.VENTA_YA_ANULADA }];
  const usdEur = await ownerUsdEurDecimals(s.supabase, s.ownerId);
  const nueva = async () => {
    if (!draftId) return null;
    const b = await leerBorrador(s.supabase, draftId);
    if (!b?.tarjeta) return null;
    return { draftId, resumen: resumenCorto(b.tarjeta, usdEur, null) };
  };
  if (accion === "ver") return [tarjetaDeAnular(d, s, usdEur, { abono: null, nueva: await nueva() })];
  if (abonoElegido) return [tarjetaDeAnular(d, s, usdEur, { abono: abonoElegido as Abono, nueva: await nueva() })];
  const book = d.guardada.lineas[0]?.currency === "EUR" ? "eur" : d.guardada.lineas[0]?.currency === "COP" ? "cop" : "usd";
  // «Ver venta» opens what the save's own button opens: a fiado's page, or the sale's.
  if (accion === "no") return [{ body: T.VENTA_SIGUE, link: "venta", venta: { saleId: d.id, book, fiadoId: d.fiados[0]?.id ?? null } }];

  const r = await eliminarVenta(d.id, { withPayments: abonoAlAnular === "borra" });
  if (!r.ok) return [{ body: r.error }];
  const vuelven = d.guardada.lineas.filter((l) => l.productId && !l.fromElsewhere && l.stockDespues != null);
  const anulada: Dicho = {
    body: [
      T.VENTA_ANULADA,
      `${lineaDeVenta(d, s, usdEur, false)}.`,
      vuelven.length ? `Volvió a tu inventario: quedan ${vuelven.map((l) => `${l.stockDespues} ${l.name}`).join(", ")}.` : null,
    ]
      .filter(Boolean)
      .join("\n"),
    choices: [{ id: "ir:/notificaciones", title: T.VER_NOTIFICACIONES, href: "/notificaciones" }],
  };
  if (!draftId) return [anulada];
  // The correction: the card built when it was offered, priced again now that the stock is back.
  const b = await leerBorrador(s.supabase, draftId);
  if (!b?.tarjeta) return [anulada];
  const t = await conPrecios(b.tarjeta);
  const id = await guardarVersion({ supabase: s.supabase, ownerId: s.ownerId, tarjeta: t, anterior: draftId });
  if (!id) return [anulada];
  const libros = await librosYTasas(s.supabase, s.ownerId);
  return [anulada, { body: T.AHORA_CON_EL_CAMBIO }, ...respuestaDeLaTarjeta({ antes: null, t, draftId: id, leido: { pago: null, producto: null }, usdEur, rates: libros.rates, country: s.country, now: s.now })];
}
