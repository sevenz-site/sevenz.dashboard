"use server";

import { actionContext } from "@/lib/auth/action-context";
import { can } from "@/lib/auth/session-context";
import { readOwnerCountry } from "@/lib/owner-country";
import { teamPlan } from "@/lib/team/plan";
import { createServiceClient } from "@/lib/supabase/service";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { formatAmountForInput, marginFromPrice } from "@/lib/products/price";
import { foldForSearch } from "@/lib/search/fold";
import type { SupabaseClient } from "@supabase/supabase-js";
import { crearApartado, registrarVenta, resolverMostrador, type PagoDeVentaEntrada, type VentaEntrada } from "@/app/(app)/ventas/actions";
import { businessToday } from "@/lib/promotions/rules";
import { diasEntre, MAX_DIAS } from "@/lib/sales-chat/dates";
import { cambiarProveedorDesdeVenta, createProduct } from "@/app/(app)/productos/actions";
import {
  armarLaQueEspera,
  contarVentaRegistrada,
  contestarEnLaApp,
  decirEnElChat,
  desdeDelChat,
  firmarFotos,
  responderEnLaApp,
  type Abrir,
  type Opcion,
  type Turno,
} from "@/lib/sales-chat/assistant";
import { claveDeProveedor, cuentas, montoDelAbono, notaDelVuelto, proveedorDeOtroLado, type Tarjeta } from "@/lib/sales-chat/card";
import { leerBorrador, librosYTasas, retirar } from "@/lib/sales-chat/card-server";
import { cuerpoDeGuardada, ponerProductoCreado, seguirLaVenta, ventaEnCurso } from "@/lib/sales-chat/card-flow";
import * as T from "@/lib/sales-chat/text";
import { formularioDesdeLaVenta } from "@/lib/sales-chat/product-form";
import type { PriceCurrency } from "@/lib/products/price";
import { clientesDeLaLista, type ClienteDeLista, type ListaDelAsistente } from "@/lib/sales-chat/business";
import { businessRowsInApp, ventasDelProducto } from "@/lib/sales-chat/business-read";
import { ventasConDetalle, type PedidoDeVentas } from "@/lib/sales-chat/business-products";
import { spanOfPeriod } from "@/lib/sales-chat/periods";
import type { Periodo } from "@/lib/sales-chat/understand";
import { formatCantidad } from "@/lib/products/cantidad";
import { permissionLabel } from "@/lib/permissions/catalog";

// THE ASSISTANT OF SEVENZ, ITS TWO DOORS (MS-58, frames B1, B8, B9).
//
// OWNER ONLY in this version (D1): `actionContext(null)` refuses an employee, as the page does
// (`requirePageContext`). Employees come with PL-52.
//
// THE PLAN, as on WhatsApp (D6, D17): trial, Pro or Max. Checked here and not only on the page,
// because an action is a request anyone holding the session can send.

export type ResultadoAsistente =
  | { ok: true; turnos: Turno[]; fotos: Record<string, string>; abrir: Abrir }
  | { ok: false; error: string };

const FUERA_DEL_PLAN = "El asistente está en el plan Pro. Puedes seguir viendo tus ventas en Reportes.";

async function contexto() {
  const a = await actionContext(null);
  if (!a.ok) return a;
  const plan = await teamPlan(a.ctx.ownerId).catch(() => null);
  if (!plan || !["trial", "pro", "max"].includes(plan.kind)) return { ok: false as const, error: FUERA_DEL_PLAN };
  const country = await readOwnerCountry(a.supabase, a.ctx.ownerId);
  const ctx = a.ctx;
  // D79: each business question checks the permission behind its screen. Today only the owner
  // reaches here (`actionContext(null)`), who holds them all; the check is already in place for
  // the day employees open the assistant, which first needs a history of their own.
  const allows = (key: Parameters<typeof can>[1]) => can(ctx, key);
  return { ok: true as const, ownerId: a.ctx.ownerId, country, supabase: a.supabase, allows };
}

export async function enviarAlAsistente(entrada: { texto: string; fotos: string[] }): Promise<ResultadoAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const texto = typeof entrada?.texto === "string" ? entrada.texto : "";
  const fotos = Array.isArray(entrada?.fotos) ? entrada.fotos.filter((p): p is string => typeof p === "string") : [];
  const r = await responderEnLaApp({ ownerId: c.ownerId, country: c.country, texto, fotos, supabase: c.supabase, allows: c.allows });
  if (!r.ok) return r;
  return { ...r, fotos: await firmarFotos(c.ownerId, r.turnos) };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// «VER LISTA COMPLETA» (owner's request of 2026-12-29): the whole of a list the answer cut at five,
// in a sheet, read when the sheet opens, from the same function as the answer
// (`clientesDeLaLista`). Reads only (listed in `lib/live/read-actions.ts`). The owner's own clients,
// through the session, and only with the permission the question itself needs.
// ─────────────────────────────────────────────────────────────────────────────────────────────

export type ResultadoDeLista =
  | { ok: true; titulo: string; clientes: ClienteDeLista[] }
  | { ok: false; error: string };

const TITULO_DE_LISTA: Record<ListaDelAsistente["tipo"], (dias: number) => string> = {
  debe_mas: () => "Los que más te deben",
  vencidos: () => "Con el plazo vencido",
  sin_pagar: (dias) => `Más de ${dias} días sin pagar`,
};

export async function listaDelAsistente(lista: ListaDelAsistente): Promise<ResultadoDeLista> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const tipo = lista?.tipo;
  if (tipo !== "debe_mas" && tipo !== "vencidos" && tipo !== "sin_pagar") return { ok: false, error: "No pude abrir esa lista." };
  const dias = tipo === "sin_pagar" ? Math.round(Number(lista.dias)) : 0;
  if (tipo === "sin_pagar" && !(dias >= 1 && dias <= 365)) return { ok: false, error: "No pude abrir esa lista." };
  if (!c.allows("clients.balance")) return { ok: false, error: T.sinPermiso(permissionLabel("clients.balance")) };
  try {
    const [rows, usdEur] = await Promise.all([businessRowsInApp(c.supabase, c.ownerId, c.country), ownerUsdEurDecimals(c.supabase, c.ownerId)]);
    const pedida: ListaDelAsistente = tipo === "sin_pagar" ? { tipo, dias } : { tipo };
    return { ok: true, titulo: TITULO_DE_LISTA[tipo](dias), clientes: clientesDeLaLista(rows, pedida, usdEur) };
  } catch (e) {
    console.error("[chat] lista:", e instanceof Error ? e.message : e);
    return { ok: false, error: T.NO_PUDE_NEGOCIO };
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// V15's «Ver ventas» (frame 2874:43403; owner's decision of 2026-12-30, «Hoja nueva en el chat»):
// one product's sales in the period the question asked, those whose note carries the size when it
// asked one, read fresh with the same function the answer used.
// ─────────────────────────────────────────────────────────────────────────────────────────────

export type FilaDeVenta = { saleId: string; cuando: string; cantidad: string; nota: string | null; href: string };
export type ResultadoDeVentas =
  | { ok: true; titulo: string; descripcion: string; ventas: FilaDeVenta[] }
  | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIODOS: readonly string[] = ["hoy", "ayer", "semana", "mes"];
const EN_EL_PERIODO: Record<string, string> = { hoy: "Hoy", ayer: "Ayer", semana: "Esta semana", mes: "Este mes" };

export async function ventasDelProductoEnElChat(pedido: PedidoDeVentas): Promise<ResultadoDeVentas> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const productId = typeof pedido?.productId === "string" && UUID.test(pedido.productId) ? pedido.productId : null;
  const periodo = pedido?.periodo == null ? null : PERIODOS.includes(pedido.periodo) ? (pedido.periodo as Periodo) : undefined;
  const detalle = typeof pedido?.detalle === "string" ? pedido.detalle.trim().slice(0, 40) || null : null;
  if (!productId || periodo === undefined) return { ok: false, error: "No pude abrir esas ventas." };
  if (!c.allows("reports.inventory")) return { ok: false, error: T.sinPermiso(permissionLabel("reports.inventory")) };
  try {
    // CLAUDE.md, explicit ownership: the product is this business's, checked here and not only by RLS.
    const { data: producto } = await c.supabase.from("products").select("id, name").eq("id", productId).eq("owner_id", c.ownerId).maybeSingle();
    if (!producto) return { ok: false, error: "No encontré ese producto." };
    const now = new Date();
    const rango = periodo
      ? (() => {
          const s = spanOfPeriod(periodo, now, c.country);
          return { desde: new Date(s.desdeUtc), hasta: new Date(Date.parse(s.hastaExclusivoUtc) - 1) };
        })()
      : { desde: new Date(0), hasta: now };
    const todas = await ventasDelProducto(c.supabase, c.ownerId, productId, rango);
    const ventas = ventasConDetalle(todas, detalle);
    const unidades = ventas.reduce((a, v) => a + v.cantidad, 0);
    const nombre = producto.name as string;
    return {
      ok: true,
      titulo: detalle ? `${nombre} ${detalle.toLowerCase()}` : nombre,
      descripcion: `${periodo ? EN_EL_PERIODO[periodo] : "Desde que empezaste"} · ${formatCantidad(unidades)} ${unidades === 1 ? "unidad" : "unidades"} en ${ventas.length} ${ventas.length === 1 ? "venta" : "ventas"}`,
      ventas: ventas.map((v) => ({
        saleId: v.saleId,
        cuando: `${fechaCorta(new Date(v.at), c.country)}, ${T.horaDelNegocio(new Date(v.at), c.country)}`,
        cantidad: `× ${formatCantidad(v.cantidad)}`,
        nota: v.nota,
        href: v.href,
      })),
    };
  } catch (e) {
    console.error("[chat] ventas del producto:", e instanceof Error ? e.message : e);
    return { ok: false, error: T.NO_PUDE_NEGOCIO };
  }
}

/** «27/12», in the business's zone. */
function fechaCorta(d: Date, country: string | null): string {
  return new Intl.DateTimeFormat("es-VE", { timeZone: country === "CO" ? "America/Bogota" : "America/Caracas", day: "2-digit", month: "2-digit" }).format(d);
}

export async function contestarOpcion(opcion: Opcion): Promise<ResultadoAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (!opcion || typeof opcion.id !== "string" || typeof opcion.title !== "string") {
    return { ok: false, error: "No pude leer esa respuesta. Inténtalo de nuevo." };
  }
  const r = await contestarEnLaApp({ ownerId: c.ownerId, country: c.country, opcion, supabase: c.supabase });
  if (!r.ok) return r;
  return { ...r, fotos: {} };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// THE SALE CARD (D85 to D88, frames V1 to V4, V8, V12, V20). The form of three steps went with
// D85 («Se quita»); what it saved, this saves, with the same checks (`registrarVenta`, D30).
// ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A fiado's abono today, as the sale's payment: the rest is the fiado. Before 2026-12-30 a fiado's
 * capture was kept on the card and never sent, so the client was left owing the whole sale. V10's
 * «Me debe la diferencia» is the case that found it. Its bolívares go as typed, with his rate when he
 * gave one (V10c).
 */
function abonoDelFiado(t: Tarjeta, monto: number | null, venezuela: boolean): PagoDeVentaEntrada[] {
  const a = t.abono;
  if (!a || monto == null || !(monto > 0)) return [];
  return [
    {
      currency: t.moneda,
      amount: monto,
      paymentMethod: a.metodo,
      ...(a.bs != null && venezuela ? { entryCurrency: "VES" as const, entryAmount: a.bs, ...(a.tasa != null ? { tasaEscrita: a.tasa } : {}) } : {}),
    },
  ];
}

export type ResultadoDeTarjeta = { ok: true; turnos: Turno[] } | { ok: false; error: string };

// Without migration 309 there is no claim: the draft is read and the sale saved as the form did,
// and a double tap is stopped only by the button turning off on the screen.
const SIN_309 = /could not find the function|does not exist|PGRST202/i;
const SIN_310 = /could not find the function|does not exist|PGRST202/i;

/**
 * «Guardar venta» (V4). SAVES ONCE: the draft is claimed before anything is written
 * (`claim_my_sales_chat_draft`, migration 309), so a second tap, a retry after a dropped signal or
 * an old card tapped by mistake finds nothing to save. If the sale then fails, the claim is undone
 * and the card can be tapped again.
 */
export async function guardarVentaDelChat(draftId: string): Promise<ResultadoDeTarjeta> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (typeof draftId !== "string" || !/^[0-9a-f-]{36}$/i.test(draftId)) return { ok: false, error: T.YA_NO_ABIERTA };
  const { supabase, ownerId, country } = c;

  let tarjeta: Tarjeta | null = null;
  let reclamado = false;
  const claim = await supabase.rpc("claim_my_sales_chat_draft", { p_id: draftId });
  if (claim.error && SIN_309.test(claim.error.message)) {
    tarjeta = (await leerBorrador(supabase, draftId))?.tarjeta ?? null;
  } else if (claim.error) {
    console.error("[asistente] reclamar la tarjeta:", claim.error.message);
    return { ok: false, error: "No pude guardar la venta. Vuelve a intentarlo." };
  } else {
    const campos = claim.data as { tarjeta?: Tarjeta } | null;
    tarjeta = campos?.tarjeta?.v === 1 ? campos.tarjeta : null;
    reclamado = Boolean(campos);
  }
  if (!tarjeta) return { ok: false, error: T.YA_NO_ABIERTA };
  const soltar = async () => {
    if (!reclamado) return;
    const { error } = await supabase.rpc("unclaim_my_sales_chat_draft", { p_id: draftId });
    if (error) console.error("[asistente] soltar la tarjeta:", error.message);
  };

  try {
    const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(supabase, ownerId), librosYTasas(supabase, ownerId)]);
    const t = tarjeta;
    const cu = cuentas(t, usdEur, libros.rates);
    const abonoHoy = t.pago !== "contado" ? montoDelAbono(t, libros.rates, usdEur) : null;
    // V17: the date he confirmed becomes the term, counted from the business's today. A card left
    // open past that date is asked again rather than saved with a term of zero or less.
    let plazo = t.plazoDias;
    if (t.pago !== "contado" && t.fechaLimite) {
      plazo = diasEntre(businessToday(country), t.fechaLimite);
      if (plazo < 1 || plazo > MAX_DIAS) {
        await soltar();
        return { ok: false, error: "Esa fecha ya pasó. Escríbeme la fecha nueva." };
      }
    }
    if (!cu.listo) {
      await soltar();
      return { ok: false, error: cu.faltan[0] ?? "A esta venta le falta algo." };
    }

    // D40: the new products first. One already in the catalogue with the same name is used instead
    // (a save that failed after creating it, tapped again, must not create it twice).
    const ids = new Map<number, string>();
    for (const [i, l] of t.lineas.entries()) {
      if (!l.nuevo) continue;
      const existente = await productoConEseNombre(supabase, ownerId, l.nombre);
      if (existente) {
        ids.set(i, existente);
        continue;
      }
      const costo = cu.lineas[i].costo;
      const margen = costo != null && l.precio != null && costo > 0 ? marginFromPrice(costo, t.moneda, l.precio, t.moneda, libros.rates) : null;
      const r = await createProduct({
        analitica: { source: "assistant" },
        name: l.nombre,
        unit: null,
        activeCurrenciesRetail: [t.moneda],
        activeCurrenciesWholesale: [t.moneda],
        priceRetail: l.precio != null ? formatAmountForInput(l.precio) : null,
        priceWholesale: null,
        fixedRetail: {},
        fixedWholesale: {},
        cost: costo != null ? formatAmountForInput(costo) : null,
        costCurrency: costo != null ? t.moneda : null,
        costCurrencyOther: null,
        marginRetailPct: margen != null ? String(margen) : null,
        marginWholesalePct: null,
        stockOpening: null,
        supplier: l.proveedor?.trim() || null,
        wholesaleMinQuantity: null,
        publishedRetail: false,
        publishedWholesale: false,
        photoPath: null,
        description: null,
      });
      if (r.error || !r.id) {
        await soltar();
        return { ok: false, error: r.error ?? "No pude crear el producto." };
      }
      ids.set(i, r.id);
    }

    // D84, «Campo en el paso 2»: a supplier said for a catalogue product changes the product first,
    // so the sale's line freezes the new one. Empty never wipes it.
    for (const l of t.lineas) {
      const prov = l.proveedor?.trim();
      // V9: the colleague he brought it from is not the product's supplier; it stays on this sale.
      if (!l.productId || !prov || l.deOtroLado || l.proveedorDe === "catalogo" || prov === (l.proveedorCatalogo ?? "")) continue;
      const r = await cambiarProveedorDesdeVenta(l.productId, prov);
      if (r.error) {
        await soltar();
        return { ok: false, error: r.error };
      }
    }

    // V17: a layaway goes through the layaway form's own action, which checks the client (never
    // «Mostrador»), the term, the retention and the initial payment exactly as for the form.
    if (t.pago === "apartado") {
      if (!t.cliente || !t.retencion) {
        await soltar();
        return { ok: false, error: cu.faltan[0] ?? "A este apartado le falta algo." };
      }
      const venezuela = country === "VE";
      const a = t.abono;
      const r = await crearApartado({
        clientId: t.cliente.id,
        lineas: t.lineas.map((l, i) => ({
          productId: (l.productId ?? ids.get(i))!,
          quantity: l.cantidad,
          currency: t.moneda,
          // Only a price that differs from the catalogue's travels: an untouched one keeps the promotion.
          ...(l.precio != null && (l.precioCatalogo == null || Math.abs(l.precio - l.precioCatalogo) > 0.000001) ? { canal: { precio: l.precio } } : {}),
        })),
        plazoDias: plazo,
        cuotas: Math.max(1, Math.min(t.cuotas, plazo)),
        retencion: t.retencion,
        abonoInicial:
          a && abonoHoy != null && abonoHoy > 0
            ? {
                currency: t.moneda,
                amount: abonoHoy,
                paymentMethod: a.metodo,
                ...(a.bs != null && venezuela ? { entryCurrency: "VES" as const, entryAmount: a.bs } : {}),
              }
            : null,
        photoPath: await fotoParaElApartado(ownerId, t),
        descripcion: t.nota?.trim() || null,
        canal: "assistant",
      });
      if (!r.ok) {
        await soltar();
        return r;
      }
      if (!reclamado) await retirar(supabase, draftId);
      const turnos = await contarVentaRegistrada({
        ownerId,
        country,
        titulo: T.APARTADO_GUARDADO,
        cuerpo: cuerpoDeGuardada(t, usdEur, libros.rates),
        draftId,
        apartado: { id: r.layawayId },
      });
      return { ok: true, turnos: [...turnos, ...(await laQueEspera(supabase, ownerId, country))] };
    }

    // A cash sale goes to the client the card shows, as the sale form does (`nueva-venta.tsx`), and
    // to «Mostrador» only without one. Until 2026-12-30 every cash sale of the chat went to
    // «Mostrador» while its card said «Cliente: Mariela Guédez».
    let clientId = t.cliente?.id ?? null;
    if (t.pago === "contado" && !clientId) {
      const m = await resolverMostrador();
      if ("error" in m) {
        await soltar();
        return { ok: false, error: m.error };
      }
      clientId = m.id;
    }
    if (!clientId) {
      await soltar();
      return { ok: false, error: "¿A quién se lo fiaste?" };
    }

    // V6 «Venderlo sin crearlo»: the sale's one product, saved as a sale with no product, named as
    // the card named it. Never mixed with catalogue lines: `registrarVenta` refuses that, and the
    // card only offers it for the only product (`puedeVenderSinCrear`). Checked here again because
    // the draft is the only thing this action trusts.
    const sinCrear = t.lineas.some((l) => l.sinCrear);
    if (sinCrear && (t.lineas.length !== 1 || cu.lineas[0].importe == null)) {
      await soltar();
      return { ok: false, error: T.CREARLO_POR_OTROS };
    }
    const lineas = sinCrear ? [] : t.lineas.map((l, i) => {
      const costo = cu.lineas[i].costo;
      const canal: NonNullable<VentaEntrada["lineas"][number]["canal"]> = {};
      // Only what differs from the catalogue travels: an untouched price keeps the promotion.
      if (l.precio != null && (l.precioCatalogo == null || Math.abs(l.precio - l.precioCatalogo) > 0.000001)) canal.precio = l.precio;
      // V9: a line from elsewhere always carries its cost, which is what the colleague charged.
      if (costo != null && (l.deOtroLado || l.costoCatalogo == null || Math.abs(costo - l.costoCatalogo) > 0.000001)) canal.costo = costo;
      if (l.comision > 0) canal.comision = l.comision;
      if (l.deOtroLado) {
        canal.deOtroLado = true;
        const quien = proveedorDeOtroLado(l);
        if (quien) {
          canal.proveedor = quien;
          if (t.deudas?.[claveDeProveedor(quien)] === "debe" && costo != null && costo > 0) canal.deuda = true;
        }
      }
      return { productId: (l.productId ?? ids.get(i))!, quantity: l.cantidad, currency: t.moneda, ...(Object.keys(canal).length ? { canal } : {}) };
    });

    const venezuela = country === "VE";
    const pagos: PagoDeVentaEntrada[] =
      t.pago === "contado"
        ? t.pagos.length
          ? t.pagos
              .map((p, i) => ({
                currency: t.moneda,
                amount: cu.montos[i] ?? 0,
                paymentMethod: p.metodo,
                // The capture's bolívares are what was paid, as read: stored as typed, never recomputed.
                ...(p.bs != null && venezuela ? { entryCurrency: "VES" as const, entryAmount: p.bs, ...(p.tasa != null ? { tasaEscrita: p.tasa } : {}) } : {}),
              }))
              .filter((p) => p.amount > 0)
          : [{ currency: t.moneda, amount: cu.total, paymentMethod: null }]
        : abonoDelFiado(t, abonoHoy, venezuela);
    const credito = t.pago === "fiado" ? [{ currency: t.moneda, plazoDias: plazo, cuotas: t.cuotas > 1 ? Math.min(t.cuotas, plazo) : null }] : [];

    const unico = t.lineas[0];
    const entrada: VentaEntrada = {
      clientId,
      lineas,
      ...(sinCrear
        ? {
            sinProducto: {
              montos: [{ currency: t.moneda, amount: cu.lineas[0].importe! }],
              descripcion: unico.cantidad !== 1 ? `${unico.nombre} × ${unico.cantidad}` : unico.nombre,
            },
          }
        : {}),
      pagos,
      credito,
      // V11: the change goes to the note with its figure in bolívares (frame `2874:43214`).
      nota: [t.nota?.trim(), notaDelVuelto(t, cu, usdEur, libros.rates)].filter(Boolean).join(" ").slice(0, 500) || null,
      canal: "assistant",
      fotos: t.fotos,
    };
    const r = await registrarVenta(entrada);
    if (!r.ok) {
      await soltar();
      return r;
    }
    if (!reclamado) await retirar(supabase, draftId);

    // Each capture's reference on the payment it paid. Two captures summed (owner's decision of
    // 2026-12-29, «Sumar los dos») are two payments, found by their bolívares (migration 310): the
    // sale's payments are written in one transaction, so their order is not theirs to keep, and a
    // direct update is refused by migration 180's guard. Without 310, only the first reference is
    // kept, on the sale's first payment, as migration 308 did. The sale was just created by this
    // owner (`r.saleId` comes from `registrarVenta`, never from the browser).
    const conRef = venezuela ? (t.pago === "fiado" ? (t.abono ? [t.abono] : []) : t.pagos).filter((p) => p.bs != null && p.ref?.trim()) : [];
    let porMonto = conRef.length > 1;
    if (porMonto) {
      for (const p of conRef) {
        const { error } = await supabase.rpc("set_my_sale_payment_reference_by_amount", {
          p_sale: r.saleId,
          p_entry_amount: p.bs!,
          p_reference: p.ref!.trim().slice(0, 40),
        });
        if (error && SIN_310.test(error.message)) {
          porMonto = false;
          break;
        }
        if (error) console.error("[asistente] guardar referencia:", error.message);
      }
    }
    if (!porMonto) {
      const referencia = (conRef[0]?.ref ?? t.captura?.referencia)?.trim();
      if (referencia) {
        const { error } = await supabase.rpc("set_my_sale_payment_reference", { p_sale: r.saleId, p_reference: referencia.slice(0, 40) });
        // The sale is saved; without migration 308, or on any failure, only V12's warning is lost.
        if (error) console.error("[asistente] guardar referencia:", error.message);
      }
    }

    // The book «Ver venta» opens: the first currency the sale was charged or left owing in.
    const libro = (r.cobrado[0]?.currency ?? r.fiado[0]?.currency ?? t.moneda).toLowerCase();
    const turnos = await contarVentaRegistrada({
      ownerId,
      country,
      titulo: T.VENTA_GUARDADA,
      cuerpo: cuerpoDeGuardada(t, usdEur, libros.rates),
      draftId,
      venta: { saleId: r.saleId, book: libro === "eur" ? "eur" : libro === "cop" ? "cop" : "usd", fiadoId: r.fiado[0]?.movementId ?? null },
    });
    return { ok: true, turnos: [...turnos, ...(await laQueEspera(supabase, ownerId, country))] };
  } catch (e) {
    console.error("[asistente] guardar la venta:", e instanceof Error ? e.message : e);
    await soltar();
    return { ok: false, error: "No pude guardar la venta. Vuelve a intentarlo." };
  }
}

/**
 * V17: the chat's photo the layaway keeps (the capture first, else the product's), COPIED out of
 * `<owner>/chat/`: the nightly cleanup removes a chat photo no sale or turn points to
 * (`sales_chat_stale_chat_photos`), and a layaway is neither. A failed copy saves the layaway
 * without it; the photo is still in the chat.
 */
async function fotoParaElApartado(ownerId: string, t: Tarjeta): Promise<string | null> {
  const foto = t.fotos.find((f) => f.kind === "pago") ?? t.fotos[0];
  if (!foto || !foto.path.startsWith(`${ownerId}/chat/`)) return null;
  const ext = /\.(jpg|jpeg|png|webp)$/i.exec(foto.path)?.[1]?.toLowerCase() ?? "jpg";
  const destino = `${ownerId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await createServiceClient().storage.from("attachments").copy(foto.path, destino);
  if (error) {
    console.error("[asistente] foto del apartado:", error.message);
    return null;
  }
  return destino;
}

/** A live product of this owner with this exact name, ignoring case and accents. */
async function productoConEseNombre(supabase: SupabaseClient, ownerId: string, nombre: string): Promise<string | null> {
  const limpio = nombre.trim();
  if (!limpio) return null;
  // bounded: names that start like this one, in one shop.
  const { data } = await supabase
    .from("products")
    .select("id, name")
    .eq("owner_id", ownerId)
    .is("trashed_at", null)
    .ilike("name", `${limpio.slice(0, 3).replace(/[%_\\]/g, "")}%`)
    .limit(200);
  const buscado = foldForSearch(limpio);
  return (data ?? []).find((p) => foldForSearch(p.name as string) === buscado)?.id ?? null;
}

/** «Descartar» (V1): the card goes grey and nothing is saved. */
export async function descartarVentaDelChat(draftId: string): Promise<ResultadoDeTarjeta> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (typeof draftId !== "string" || !/^[0-9a-f-]{36}$/i.test(draftId)) return { ok: false, error: T.YA_NO_ABIERTA };
  const b = await leerBorrador(c.supabase, draftId);
  if (!b) return { ok: false, error: T.YA_NO_ABIERTA };
  await retirar(c.supabase, draftId);
  const turnos = await decirEnElChat({ ownerId: c.ownerId, country: c.country, dichos: [{ body: T.VENTA_DESCARTADA, draftId }] });
  return { ok: true, turnos: [...turnos, ...(await laQueEspera(c.supabase, c.ownerId, c.country))] };
}

/**
 * The sale «Venta nueva» left waiting (owner's decision of 2026-12-29), now a card of its own. The
 * card above is already saved or discarded: a failure here only leaves the waiting sale waiting.
 */
/**
 * V6 «Crear producto»: called by the product's form after it saved the product (it waits for this
 * before going back to the chat). Ids from the browser: the draft is read through the owner's own
 * session (`my_sales_chat_draft` returns only his) and the product is checked against him.
 */
export async function productoCreadoEnLaVenta(draftId: string, linea: number, productId: string): Promise<{ ok: boolean }> {
  const c = await contexto();
  if (!c.ok) return { ok: false };
  const uuid = /^[0-9a-f-]{36}$/i;
  if (typeof draftId !== "string" || !uuid.test(draftId) || typeof productId !== "string" || !uuid.test(productId)) return { ok: false };
  if (!Number.isInteger(linea) || linea < 0 || linea > 60) return { ok: false };
  try {
    const dichos = await ponerProductoCreado({ supabase: c.supabase, ownerId: c.ownerId, country: c.country, now: new Date(), draftId, linea, productId });
    if (dichos.length) await decirEnElChat({ ownerId: c.ownerId, country: c.country, dichos });
    return { ok: dichos.length > 0 };
  } catch (e) {
    console.error("[asistente] producto creado:", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}

/**
 * «Crear producto» in the chat (owner's request of 2026-12-30): what the sale's quick sheet opens
 * with, read from the card's line. The same reading as the full form's door
 * (`formularioDesdeLaVenta`): through the owner's own session, so another business's draft id gets
 * nothing, and a line already named gets nothing either.
 */
export async function productoParaLaHoja(draftId: string, linea: number): Promise<{ ok: true; producto: ProductoDeLaHoja } | { ok: false; error: string }> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (typeof draftId !== "string" || !Number.isInteger(linea)) return { ok: false, error: T.YA_NO_ABIERTA };
  const f = await formularioDesdeLaVenta(c.supabase, c.ownerId, draftId, linea);
  if (!f) return { ok: false, error: T.YA_NO_ABIERTA };
  const coma = (n: number | null | undefined) => (n == null ? null : String(n).replace(".", ","));
  return {
    ok: true,
    producto: {
      nombre: f.prefill.name ?? "",
      precio: f.prefill.price ?? null,
      moneda: f.currency,
      cantidad: f.cantidad,
      costo: coma(f.prefill.cost),
      costoMoneda: f.prefill.costCurrency && f.prefill.costCurrency !== "OTHER" ? f.prefill.costCurrency : undefined,
      descripcion: f.prefill.description ?? null,
      photoUrl: f.photoUrl,
      deOtroLado: f.deOtroLado,
    },
  };
}

export type ProductoDeLaHoja = {
  nombre: string;
  precio: number | null;
  moneda: PriceCurrency;
  cantidad: number;
  costo: string | null;
  costoMoneda: PriceCurrency | undefined;
  descripcion: string | null;
  photoUrl: string | null;
  /** V9: brought from a colleague; the sheet starts its inventory at 0, not at the line's units. */
  deOtroLado: boolean;
};

/**
 * The quick sheet saved the product: it enters the card's line, with the units the sheet ended
 * with, and the chat gets the new turns at once (no reload). Ids from the browser: the draft is
 * read through the owner's own session and the product is checked against him
 * (`ponerProductoCreado`).
 */
export async function productoCreadoEnElChat(draftId: string, linea: number, productId: string, cantidad: number): Promise<ResultadoAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const uuid = /^[0-9a-f-]{36}$/i;
  if (typeof draftId !== "string" || !uuid.test(draftId) || typeof productId !== "string" || !uuid.test(productId)) return { ok: false, error: T.YA_NO_ABIERTA };
  if (!Number.isInteger(linea) || linea < 0 || linea > 60) return { ok: false, error: T.YA_NO_ABIERTA };
  try {
    const dichos = await ponerProductoCreado({
      supabase: c.supabase,
      ownerId: c.ownerId,
      country: c.country,
      now: new Date(),
      draftId,
      linea,
      productId,
      cantidad: typeof cantidad === "number" ? cantidad : undefined,
    });
    const turnos = dichos.length ? await decirEnElChat({ ownerId: c.ownerId, country: c.country, dichos }) : [];
    return { ok: true, turnos, fotos: await firmarFotos(c.ownerId, turnos), abrir: null };
  } catch (e) {
    console.error("[asistente] producto creado en el chat:", e instanceof Error ? e.message : e);
    return { ok: false, error: "El producto quedó en tu inventario. Si no ves la venta, escríbemela otra vez." };
  }
}

async function laQueEspera(supabase: SupabaseClient, ownerId: string, country: string | null) {
  try {
    const dichos = await armarLaQueEspera({ supabase, ownerId, country, now: new Date() });
    return dichos.length ? await decirEnElChat({ ownerId, country, dichos }) : [];
  } catch (e) {
    console.error("[asistente] la venta que espera:", e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * WhatsApp's «Registrar venta» (D47, D64) opens this chat with the sale already built (V8's note).
 * The draft WhatsApp wrote holds what was said there; it becomes a card here, added to the sale in
 * progress if there is one (D86), and the WhatsApp draft is marked used.
 */
export async function abrirVentaDeWhatsApp(draftId: string): Promise<ResultadoAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (typeof draftId !== "string" || !/^[0-9a-f-]{36}$/i.test(draftId)) return { ok: true, turnos: [], fotos: {}, abrir: null };
  const b = await leerBorrador(c.supabase, draftId);
  // Used, expired or someone else's: the chat opens as it is.
  if (!b || b.tarjeta) return { ok: true, turnos: [], fotos: {}, abrir: null };
  const now = new Date();
  const abierta = await ventaEnCurso(c.supabase, c.ownerId, c.country, now);
  const f = b.fields as Record<string, unknown>;
  const dichos = await seguirLaVenta({
    supabase: c.supabase,
    ownerId: c.ownerId,
    country: c.country,
    now,
    abierta,
    venta: Array.isArray(f.productos) ? (f as never) : null,
    fotos: [],
    pagoLeido: null,
    productoLeido: null,
  });
  await retirar(c.supabase, draftId);
  const turnos = await decirEnElChat({ ownerId: c.ownerId, country: c.country, dichos, now });
  return { ok: true, turnos, fotos: {}, abrir: null };
}

export type Coincidencia = { id: string; at: string; role: "owner" | "assistant"; body: string };

/**
 * V20: the words of the last 30 days that hold `q` (D88). Read with the service role through
 * `sales_chat_search_turns` (migration 309), always for the owner of this session.
 */
export async function buscarEnElChat(q: string): Promise<{ ok: true; coincidencias: Coincidencia[] } | { ok: false; error: string }> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const texto = typeof q === "string" ? q.trim().slice(0, 60) : "";
  if (texto.length < 2) return { ok: true, coincidencias: [] };
  const { data, error } = await createServiceClient().rpc("sales_chat_search_turns", {
    p_owner: c.ownerId,
    p_since: desdeDelChat(new Date()),
    p_query: texto,
  });
  if (error) {
    console.error("[asistente] buscar:", error.message);
    return { ok: false, error: "No pude buscar ahora. Inténtalo en un momento." };
  }
  const filas = (data ?? []) as { id: string; created_at: string; role: "owner" | "assistant"; body: string }[];
  return { ok: true, coincidencias: filas.map((f) => ({ id: f.id, at: f.created_at, role: f.role, body: f.body })) };
}
