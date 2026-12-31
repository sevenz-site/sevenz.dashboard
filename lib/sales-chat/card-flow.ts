import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { DEFAULT_USD_EUR_DECIMALS, moneyTolerance, roundMoney } from "@/lib/money/decimals";
import { fechaLocal, hoyDelNegocio } from "@/lib/reports/cierre-del-mes";
import { formatPriceAmount, type BolivarRates } from "@/lib/products/price";
import { preciosParaElAsistente } from "@/app/(app)/ventas/actions";
import { formatBs } from "@/lib/exchange-rate/format";
import { methodLabel } from "@/lib/payments/methods";
import { horaDelNegocio, preguntaPrecio } from "@/lib/sales-chat/text";
import * as T from "@/lib/sales-chat/text";
import {
  claveDeCuadre,
  conMonedaElegida,
  cuentas,
  crearEnLaTarjeta,
  elegirCliente,
  elegirPrecio,
  elegirProducto,
  montoSinMoneda,
  porQueHayQueCrearlo,
  puedeVenderSinCrear,
  sinNombrar,
  sumarALaTarjeta,
  tarjetaVacia,
  todasNombradas,
  venderSinCrear,
  vistaAbierta,
  type FichaDeOpcion,
  type FotoDeTarjeta,
  type Tarjeta,
  type VentaParaTarjeta,
  type VistaTarjeta,
  conLecturaElegida,
  dosLecturas,
  traerDeOtroLado,
  ningunoDeEstos,
  deudasDeTarjeta,
  contestarDeuda,
  montoDelAbono,
  conDiferenciaFiada,
  conRebaja,
  conTasa,
  lineasParaRebaja,
  pidiendoLaRebaja,
  formatTasa,
  leerTasa,
  pidiendoLaTasa,
  rebajaPosible,
  rotuloDeTasa,
  tasaDeLaCaptura,
  tasaDelLibro,
  TASA_LEJOS,
  type CampoDeOpcion,
  respuestaDeDeudaEscrita,
  ningunCliente,
  filasDelLote,
  quienDeLaTarjeta,
  conTipo,
  conFechaConfirmada,
  conRetencion,
  leerPorcentaje,
} from "@/lib/sales-chat/card";
import { fechaCorta, fechaLarga } from "@/lib/sales-chat/dates";
import { percentLabel, retentionAmountOfPercent } from "@/lib/layaways/percent";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import {
  catalogoDeTarjeta,
  conPrecios,
  guardarVersion,
  leerBorrador,
  librosYTasas,
  loQueCambio,
  retirar,
  textoDeTarjeta,
  nombresDeClientes,
} from "@/lib/sales-chat/card-server";
import type { PagoLeido, ProductoLeido } from "@/lib/sales-chat/photos";

// THE SALE BY CHAT, MESSAGE BY MESSAGE (MS-58, D85 to D88, frames V1 to V4 and V12).
//
// ONE SALE AT A TIME. While a card is unsaved, every message adds to it (D86: «los tres mensajes
// son de una misma venta»): the capture, then the product's photo, then the text. The sale in
// progress is the newest draft a turn of today points to that was neither saved nor discarded and
// is still open (`ventaEnCurso`). The model never decides that: it only reads what each message says.
//
// WHAT IS SHOWN WHEN (V1): until every product of the sale is known, the assistant answers in
// words (what it read, and the one thing it still needs); from then on it draws the card. Every
// later change draws the card again, says what moved (V2), and the card before turns grey.

/** An assistant turn to save. `tarjeta` travels to the screen only; the stored text is `body`. */
export type Dicho = {
  body: string;
  draftId?: string | null;
  link?: "registrar" | "venta" | null;
  choices?: { id: string; title: string; producto?: FichaDeOpcion; campo?: CampoDeOpcion; href?: string }[] | null;
  tarjeta?: VistaTarjeta | null;
  venta?: { saleId: string; book: "usd" | "eur" | "cop"; fiadoId?: string | null } | null;
};

export type VentaEnCurso = { draftId: string; tarjeta: Tarjeta };

type FilaDeTurno = { id: string; created_at: string; role: string; body: string; draft_id: string | null; link: string | null };

/** The turns that close a draft for good: the sale saved, the card discarded, the capture refused. */
function cerrados(filas: FilaDeTurno[]): Set<string> {
  const out = new Set<string>();
  for (const f of filas) {
    if (!f.draft_id || f.role !== "assistant") continue;
    if (f.link === "venta" || f.body === T.VENTA_DESCARTADA || f.body === T.CAPTURA_YA_ESTABA) out.add(f.draft_id);
  }
  return out;
}

async function filasDeHoy(service: ReturnType<typeof createServiceClient>, ownerId: string, country: string | null, now: Date) {
  const { data, error } = await service.rpc("sales_chat_turns_since", { p_owner: ownerId, p_since: hoyDelNegocio(now, country).desdeUtc });
  if (error) console.error("[tarjeta] turnos de hoy:", error.message);
  return (data ?? []) as FilaDeTurno[];
}

/** The sale being told, if there is one: today's newest open draft that holds a card. */
export async function ventaEnCurso(supabase: SupabaseClient, ownerId: string, country: string | null, now: Date): Promise<VentaEnCurso | null> {
  const filas = await filasDeHoy(createServiceClient(), ownerId, country, now);
  const cerrado = cerrados(filas);
  const vistos = new Set<string>();
  let lecturas = 0;
  for (let i = filas.length - 1; i >= 0 && lecturas < 3; i--) {
    const d = filas[i].draft_id;
    if (!d || filas[i].role !== "assistant" || vistos.has(d)) continue;
    vistos.add(d);
    if (cerrado.has(d)) continue;
    lecturas++;
    const b = await leerBorrador(supabase, d);
    if (b?.tarjeta) return { draftId: d, tarjeta: b.tarjeta };
  }
  return null;
}

function fechaDeHoy(country: string | null, now: Date): string {
  const f = fechaLocal(now, country);
  return `${f.year}-${String(f.month).padStart(2, "0")}-${String(f.day).padStart(2, "0")}`;
}

/** V1: «Leí el pago: Pago móvil por Bs. 19.000,97, ref. 89248772, hoy a las 3:38 p. m.» */
export function leiElPago(p: PagoLeido, country: string | null, now: Date): string {
  const monto = p.moneda === "VES" ? formatBs(p.monto) : formatPriceAmount(p.monto, p.moneda, DEFAULT_USD_EUR_DECIMALS);
  const metodo = p.metodo ? `${p.metodo.charAt(0).toUpperCase()}${p.metodo.slice(1)} por ` : "";
  const partes = [`Leí el pago: ${metodo}${monto}`];
  if (p.referencia) partes.push(`ref. ${p.referencia}`);
  const hoy = fechaDeHoy(country, now);
  if (p.hora) partes.push(p.fecha === hoy ? `hoy a las ${p.hora}` : p.fecha ? `el ${p.fecha.split("-").reverse().join("/")} a las ${p.hora}` : `a las ${p.hora}`);
  // A time read as «05:45 p. m.» already ends in a dot: «p. m..» was what the chat said until
  // 2026-12-30.
  const frase = partes.join(", ");
  return frase.endsWith(".") ? frase : `${frase}.`;
}

/**
 * What the assistant says about a version of the card. `antes` is the version it replaces (V2's
 * «Cambié…»), `leido` what the photos of this message showed (V1's first two answers).
 */
// THE PRODUCT QUESTION CARRIES ITS ANSWERS (V5, owner's report of 2026-12-29). «¿Cuál de tus
// productos es «Ron Santa Teresa Gran Reserva»?» came with no buttons and no names, so there was
// nothing to tap; he wrote «Sí», then «Guardar», and got «toca Guardar venta» twice with no card on
// screen. Now each product it looks like is a row of V5's card «¿Es alguno de tu inventario?»
// (photo, price, stock, «Ver ficha», «Es este»), filled by `conFichas`, plus «No es ninguno: crear
// producto», which for now makes the product on save with the name read (V6, its form prefilled
// from the photo, replaces that next). V5's «Lo traje de otro lado» is NOT drawn: owner's decision
// of 2026-12-29, «V5 sin ese botón»; it arrives with the whole of V9 in tanda 3.
// With nothing alike, V6's sentence and its «Crear producto».
//
// V6 (frame `2874:42986`, built 2026-12-29). «Crear producto» / «No es ninguno: crear producto» no
// longer marks the line to be created on save: the chat opens the product's form filled from the
// card (`/productos/nuevo?desde=asistente`), and on save the product enters the card. «Venderlo sin
// crearlo» goes under it, in V5 too (owner's decision that day, «Igual que V6»), only while
// `puedeVenderSinCrear` holds.
function botonesDelProducto(t: Tarjeta, draftId: string): NonNullable<Dicho["choices"]> {
  const i = t.lineas.findIndex(sinNombrar);
  if (i < 0) return [];
  const l = t.lineas[i];
  const out: NonNullable<Dicho["choices"]> = l.opciones.slice(0, 3).map((op) => ({
    id: `prod:${draftId}:${i}:${op.id}`,
    title: op.name.slice(0, 80),
    producto: { productId: op.id, moneda: t.moneda, precio: null, quedan: null, foto: null },
  }));
  // V9: brought from a colleague, the same products are asked again as «¿Cuál de estos es?», with
  // «Ninguno» instead of «No es ninguno: crear producto» (owner's decision of 2026-12-29).
  if (l.opciones.length && l.deOtroLado) {
    out.push({ id: `ninguno:${draftId}:${i}`, title: T.NINGUNO });
    return out;
  }
  if (l.dicho?.trim()) out.push({ id: `nuevo:${draftId}:${i}`, title: l.opciones.length ? T.NO_ES_NINGUNO : T.CREAR_PRODUCTO });
  // V17, a layaway reserves inventory: only «Crear producto» (owner's decision of 2026-12-31).
  if (t.pago === "apartado" && !t.pidiendoTipo) return out;
  if (l.opciones.length) out.push({ id: `otrolado:${draftId}:${i}`, title: T.LO_TRAJE_DE_OTRO_LADO });
  if (puedeVenderSinCrear(t, i)) out.push({ id: `sincrear:${draftId}:${i}`, title: T.VENDERLO_SIN_CREARLO });
  return out;
}

/**
 * V5's rows need what each product costs, how many are left and its photo. Read once, from this
 * owner's own catalogue only (CLAUDE.md, explicit ownership checks): a product id in a choice that
 * is not this owner's simply gets no row data.
 */
async function conFichas(supabase: SupabaseClient, ownerId: string, dichos: Dicho[]): Promise<Dicho[]> {
  const fichas = dichos.flatMap((d) => (d.choices ?? []).map((c) => c.producto).filter((f): f is FichaDeOpcion => !!f));
  if (!fichas.length) return dichos;
  const ids = [...new Set(fichas.map((f) => f.productId))].slice(0, 10);
  const [usdEur, fotos, precios] = await Promise.all([
    ownerUsdEurDecimals(supabase, ownerId),
    // bounded: the products one question offers (three, at most ten across a reply).
    supabase.from("products").select("id, photo_path").eq("owner_id", ownerId).in("id", ids),
    preciosParaElAsistente(ids.map((id) => ({ productId: id, quantity: 1, currency: fichas.find((f) => f.productId === id)!.moneda }))),
  ]);
  if (fotos.error) console.error("[tarjeta] fotos de las opciones:", fotos.error.message);
  const fotoDe = new Map((fotos.data ?? []).map((f) => [f.id as string, (f.photo_path as string | null) ?? null]));
  const precioDe = new Map<string, { unitPrice: number | null; stock: number | null }>();
  if (!("error" in precios)) ids.forEach((id, k) => precioDe.set(id, precios[k]));
  else console.error("[tarjeta] precios de las opciones:", precios.error);
  return dichos.map((d) =>
    d.choices
      ? {
          ...d,
          choices: d.choices.map((c) => {
            if (!c.producto || !fotoDe.has(c.producto.productId)) return c;
            const p = precioDe.get(c.producto.productId);
            return {
              ...c,
              producto: {
                ...c.producto,
                precio: p?.unitPrice != null ? formatPriceAmount(p.unitPrice, c.producto.moneda, usdEur) : null,
                quedan: p?.stock ?? null,
                foto: fotoDe.get(c.producto.productId) ?? null,
              },
            };
          }),
        }
      : d,
  );
}

export function respuestaDeLaTarjeta(o: {
  antes: Tarjeta | null;
  t: Tarjeta;
  draftId: string;
  leido: { pago: PagoLeido | null; producto: ProductoLeido | null };
  usdEur: Parameters<typeof cuentas>[1];
  rates: BolivarRates | null;
  country: string | null;
  now: Date;
}): Dicho[] {
  const { t, usdEur, rates } = o;
  const c = cuentas(t, usdEur, rates);
  // An amount said with no currency is asked first (owner's decision of 2026-12-30, «Siempre
  // preguntar»): nothing about it is on the card until he answers.
  // V7 first: until it is answered, nothing of that message is on the card.
  if (t.lecturaDudosa) {
    const d = t.lecturaDudosa;
    const leido = o.leido.pago ? `${leiElPago(o.leido.pago, o.country, o.now)} ` : "";
    return [
      {
        body: `${leido}${T.dosLecturas(d.palabra)}`,
        draftId: o.draftId,
        choices: [
          { id: `lectura:${o.draftId}:producto`, title: T.lecturaProducto(d.producto).slice(0, 40) },
          { id: `lectura:${o.draftId}:cliente`, title: T.lecturaCliente(d.cliente.name).slice(0, 40) },
        ],
      },
    ];
  }
  const sinMoneda = montoSinMoneda(t);
  if (sinMoneda != null) {
    const leido = o.leido.pago ? `${leiElPago(o.leido.pago, o.country, o.now)} ` : "";
    return [
      {
        body: `${leido}${T.preguntaMoneda(sinMoneda, t.moneda)}`,
        draftId: o.draftId,
        choices: [
          { id: `moneda:${o.draftId}:VES`, title: formatBs(sinMoneda).slice(0, 20) },
          { id: `moneda:${o.draftId}:LIBRO`, title: formatPriceAmount(sinMoneda, t.moneda, usdEur).slice(0, 20) },
        ],
      },
    ];
  }
  if (!todasNombradas(t)) {
    const partes: string[] = [];
    if (o.leido.pago) partes.push(leiElPago(o.leido.pago, o.country, o.now));
    const k = t.lineas.findIndex(sinNombrar);
    const sinNombre = k >= 0 ? t.lineas[k] : undefined;
    if (o.leido.producto && sinNombre) {
      const veo = o.leido.producto.descripcion ?? o.leido.producto.nombre;
      if (veo) partes.push(`Veo ${veo.charAt(0).toLowerCase()}${veo.slice(1).replace(/\.$/, "")}.`);
      const p = preguntaDelProducto(t, k);
      if (p) partes.push(p);
    } else if (sinNombre) {
      const p = preguntaDelProducto(t, k);
      if (p) partes.push(p);
    } else {
      partes.push(t.lineas.length ? (c.faltan[0] ?? T.QUE_VENDISTE) : T.QUE_VENDISTE);
    }
    const choices = botonesDelProducto(t, o.draftId);
    return [{ body: partes.join(" "), draftId: o.draftId, choices: choices.length ? choices : null }];
  }
  // V17 (frame `2874:43474`): part paid and the rest later, with nothing saying fiado or layaway.
  // Asked in words with its two buttons before the card is drawn, as the frame does.
  if (t.pidiendoTipo && !t.tipoDeTres && c.total > 0) {
    const abono = montoDelAbono(t, rates, usdEur);
    const fmt = (n: number) => formatPriceAmount(n, t.moneda, usdEur);
    const quien = (t.cliente?.name ?? t.clienteDicho ?? "").trim().split(/\s+/)[0];
    const debe = roundMoney(c.total - (abono ?? 0), t.moneda, usdEur);
    return [
      {
        // An abono typed in bolívares is said as typed, its conversion beside it (CLAUDE.md, «SIEMPRE
        // MANDA EL MONTO QUE TECLEÓ EL TENDERO»): «Ender te dio Bs. 5.000,00 ($5,26) de $60,00».
        body:
          abono != null && abono > 0 && quien
            ? T.comoLoAnoto(quien, t.abono?.bs != null && t.abono.monto == null ? `${formatBs(t.abono.bs)} (${fmt(abono)})` : fmt(abono), fmt(c.total))
            : T.FIADO_O_APARTADO,
        draftId: o.draftId,
        choices: [
          { id: `tipo:${o.draftId}:fiado`, title: T.TIPO_FIADO(fmt(debe)) },
          { id: `tipo:${o.draftId}:apartado`, title: T.TIPO_APARTADO },
        ],
      },
    ];
  }
  const out: Dicho[] = [];
  if (o.antes && todasNombradas(o.antes)) {
    const cambio = loQueCambio(o.antes, t, usdEur, rates);
    if (cambio) out.push({ body: cambio });
  }
  // The answers the card waits for, as buttons (NOT IN V1, which draws a sale with nothing missing):
  // a price with two readings (D48) and the client of a fiado with several of the same name.
  const choices: { id: string; title: string; campo?: CampoDeOpcion }[] = [];
  const dudosa = t.lineas.findIndex((l) => l.precioDudoso != null);
  if (t.pidiendoTipo && t.tipoDeTres) {
    // V17, one of several sales of a message: its kind first, on its own card (owner's decision of
    // 2026-12-31, «Siempre, en cada tarjeta»). NOT IN ANY FRAME.
    const fmt = (n: number) => formatPriceAmount(n, t.moneda, usdEur);
    const abono = t.pago !== "contado" ? montoDelAbono(t, rates, usdEur) : null;
    choices.push(
      { id: `tipo:${o.draftId}:contado`, title: T.TIPO_CONTADO },
      { id: `tipo:${o.draftId}:fiado`, title: T.TIPO_FIADO(fmt(roundMoney(c.total - (abono ?? 0), t.moneda, usdEur))) },
      { id: `tipo:${o.draftId}:apartado`, title: T.TIPO_APARTADO },
    );
  } else if (dudosa >= 0) {
    const l = t.lineas[dudosa];
    const q = preguntaPrecio({ nombre: l.nombre, cantidad: l.cantidad, precio: l.precioDudoso, precioEs: "dudoso" }, t.moneda === "EUR" ? "€" : "$");
    choices.push({ id: `precio:${o.draftId}:${dudosa}:total`, title: q.total }, { id: `precio:${o.draftId}:${dudosa}:unidad`, title: q.unidad });
  } else if (!t.cliente && t.clienteOpciones.length) {
    // The client's look-alikes, in a fiado and (since 2026-12-30) in a cash sale, and a way out.
    for (const op of t.clienteOpciones) choices.push({ id: `cli:${o.draftId}:${op.id}`, title: op.name.slice(0, 40) });
    choices.push({ id: `cli:${o.draftId}:ninguno`, title: t.pago === "fiado" ? T.NINGUNO_DE_ESTOS : T.NINGUNO_MOSTRADOR });
  } else if (c.cuadreDudoso) {
    // A capture far from the price (owner's decision of 2026-12-29, «Pregunta antes»).
    choices.push({ id: `cuadre:${o.draftId}:si`, title: T.SI_GUARDAR_ASI }, { id: `cuadre:${o.draftId}:corregir`, title: T.CORREGIR_PRECIO });
  } else if (c.cobroCorto) {
    choices.push(...botonesDelCobroCorto(t, c, o.draftId, usdEur, rates));
  } else {
    // V9: «¿Ya le pagaste los $40,00 a Leonardo?», the first supplier still unanswered.
    const ds = deudasDeTarjeta(t, usdEur);
    const k = ds.findIndex((d) => !d.respuesta);
    if (k >= 0) {
      choices.push(
        { id: `deuda:${o.draftId}:${k}:pagada`, title: T.YA_LE_PAGUE },
        { id: `deuda:${o.draftId}:${k}:debe`, title: T.LE_DEBO(formatPriceAmount(ds[k].monto, t.moneda, usdEur)).slice(0, 40) },
      );
    }
  }
  // V17: the date said, confirmed with one tap (or written); then a layaway's «Si … cancela».
  if (!choices.length && t.pago !== "contado" && t.fechaDicha?.fecha) {
    choices.push({ id: `fecha:${o.draftId}:si`, title: T.SI_ESA_FECHA(fechaCorta(t.fechaDicha.fecha)) });
  } else if (!choices.length && t.pago === "apartado" && !t.retencion && !t.pidiendoRetencion && c.total > 0) {
    // Amount and percentage together (CLAUDE.md, «En el apartado, todo monto va con su porcentaje»).
    const ret = (p: number) => `${p} % · ${formatExactAmount(retentionAmountOfPercent(c.total, p, t.moneda), t.moneda, usdEur)}`;
    choices.push(
      { id: `ret:${o.draftId}:nada`, title: T.RET_NADA },
      { id: `ret:${o.draftId}:10`, title: ret(10) },
      { id: `ret:${o.draftId}:20`, title: ret(20) },
      { id: `ret:${o.draftId}:otro`, title: T.RET_OTRO },
    );
  }
  out.push({
    body: textoDeTarjeta(t, usdEur, rates),
    draftId: o.draftId,
    link: "registrar",
    choices: choices.length ? choices : null,
    tarjeta: vistaAbierta(t, usdEur, rates, fechaDeHoy(o.country, o.now)),
  });
  return out;
}

/**
 * V10's buttons (frame `2874:43155`): «Fue una rebaja», «Me debe la diferencia», «Cobré a otra tasa».
 * Once «Cobré a otra tasa» is tapped, V10b's field (`2875:43818`); for a rate far from the BCV, the
 * confirmation (not drawn: the frame's note says it «asks before using it»).
 */
function botonesDelCobroCorto(t: Tarjeta, c: ReturnType<typeof cuentas>, draftId: string, usdEur: Parameters<typeof cuentas>[1], rates: BolivarRates | null): { id: string; title: string; campo?: CampoDeOpcion }[] {
  const cc = c.cobroCorto!;
  const base = `bcv:${draftId}:${cc.i}`;
  const bcv = tasaDelLibro(t, rates);
  const pedida = t.pidiendoTasa?.i === cc.i ? t.pidiendoTasa : null;
  if (pedida?.porConfirmar != null) {
    return [
      { id: `${base}:usar:${pedida.porConfirmar}:si`, title: T.SI_USAR(formatTasa(pedida.porConfirmar)).slice(0, 40) },
      { id: `${base}:tasa`, title: T.CORREGIR_TASA },
    ];
  }
  if (pedida) {
    const sugerida = tasaDeLaCaptura(c, c.montos);
    if (sugerida == null || !bcv) return [];
    const precio = formatPriceAmount(c.montos[cc.i], t.moneda, usdEur);
    return [
      {
        id: `${base}:usar`,
        title: T.USAR_ESTA_TASA,
        campo: { rotulo: rotuloDeTasa(t.moneda), valor: formatTasa(Math.round(sugerida * 100) / 100), ayuda: T.conTuCapturaSale(formatTasa(sugerida), formatBs(cc.bs), precio, formatTasa(bcv)) },
      },
    ];
  }
  // «¿A cuál producto le rebajaste $0,50?» (owner's decision of 2026-12-30): one button per product
  // that can take it, with its price before and after, and a way back to the three answers.
  if (t.pidiendoRebaja) {
    const fmt = (n: number) => formatPriceAmount(n, t.moneda, usdEur);
    return [
      ...lineasParaRebaja(t, c, usdEur).map((o) => {
        const l = t.lineas[o.k];
        return { id: `${base}:rebajaen:${o.k}`, title: T.rebajaEn(l.nombre, fmt(l.precio ?? 0), fmt(o.precio)).slice(0, 40) };
      }),
      { id: `${base}:volver`, title: T.VOLVER_A_LAS_OPCIONES },
    ];
  }
  const out: { id: string; title: string }[] = [];
  if (rebajaPosible(t, c, usdEur)) out.push({ id: `${base}:rebaja`, title: T.FUE_UNA_REBAJA(formatPriceAmount(cc.enLibro, t.moneda, usdEur)).slice(0, 40) });
  out.push({ id: `${base}:debe`, title: T.ME_DEBE_LA_DIFERENCIA });
  // «Cobré a otra tasa» only when there are bolívares to read a rate from.
  if (cc.origen !== "recibido") out.push({ id: `${base}:tasa`, title: T.COBRE_A_OTRA_TASA });
  return out;
}

/**
 * What is said about a product not yet known. With products alike, nothing: V5's card says it
 * («¿Es alguno de tu inventario?»). With none, V6's sentence.
 */
function preguntaDelProducto(t: Tarjeta, i: number): string | null {
  const l = t.lineas[i];
  if (l.opciones.length) return null;
  const cual = l.dicho?.trim();
  if (!cual) return "No lo encontré en tu inventario. ¿Cómo se llama?";
  // Why only «Crear producto» (owner's decisions of 2026-12-29): said, so a «Venderlo sin crearlo»
  // that vanished after «me costó 12» does not read as a broken button.
  const porQue = porQueHayQueCrearlo(t, i);
  const nota = porQue === "otros" ? ` ${T.CREARLO_POR_OTROS}` : porQue === "costo" ? ` ${T.CREARLO_POR_COSTO}` : "";
  if (l.deOtroLado) return `${T.CREARLO_DE_OTRO_LADO(cual)}${nota}`;
  return `No encontré nada parecido en tu inventario. Te propongo crearlo como «${cual}».${nota}`;
}

/**
 * «Sí», «Guardar» or anything that only confirms, with NO card on screen yet (a product not known):
 * there is no button to tap, so the pending question is asked again with its buttons. With only
 * one product it looks like, «sí» is that one.
 */
export async function repetirLaPregunta(o: Parameters<typeof repetirSinFichas>[0]): Promise<Dicho[]> {
  return conFichas(o.supabase, o.ownerId, await avanzarElLote(o, await repetirSinFichas(o)));
}

async function repetirSinFichas(o: { supabase: SupabaseClient; ownerId: string; country: string | null; now: Date; abierta: VentaEnCurso }): Promise<Dicho[]> {
  const t = o.abierta.tarjeta;
  const i = t.lineas.findIndex(sinNombrar);
  if (i >= 0 && t.lineas[i].opciones.length === 1) {
    const r = await contestarSinFichas({ ...o, id: `prod:${o.abierta.draftId}:${i}:${t.lineas[i].opciones[0].id}` });
    if (r) return r;
  }
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
  return respuestaDeLaTarjeta({ antes: null, t, draftId: o.abierta.draftId, leido: { pago: null, producto: null }, usdEur, rates: libros.rates, country: o.country, now: o.now });
}

/**
 * Adds what one message said or showed to the sale in progress, or starts one, and answers.
 * `venta` is what the text said; the photos were already read by the caller.
 */
export async function seguirLaVenta(o: Parameters<typeof seguirSinFichas>[0]): Promise<Dicho[]> {
  return conFichas(o.supabase, o.ownerId, await avanzarElLote(o, await seguirSinFichas(o)));
}

async function seguirSinFichas(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  abierta: VentaEnCurso | null;
  venta: VentaParaTarjeta | null;
  fotos: FotoDeTarjeta[];
  pagoLeido: PagoLeido | null;
  productoLeido: ProductoLeido | null;
  /** V13: the card is one of a message's sales (only when it starts one). */
  lote?: Pick<Tarjeta, "lote" | "loteEnCurso">;
}): Promise<Dicho[]> {
  const conClientes = Boolean(o.venta?.cliente || (o.venta?.pago && o.venta.pago !== "contado") || (o.abierta && o.abierta.tarjeta.pago !== "contado"));
  // V7 needs the clients' names whenever a product is said; the light read, not the balances.
  const conNombres = !conClientes && !!o.venta?.productos.some((p) => p.nombre?.trim());
  const [cat0, usdEur, nombres] = await Promise.all([
    catalogoDeTarjeta(o.supabase, o.ownerId, { conClientes }),
    ownerUsdEurDecimals(o.supabase, o.ownerId),
    conNombres ? nombresDeClientes(o.supabase, o.ownerId) : Promise.resolve(undefined),
  ]);
  // V17: today, to read a day said in words («el viernes»).
  const cat = { ...(nombres ? { ...cat0, clientes: nombres } : cat0), hoy: fechaDeHoy(o.country, o.now) };
  const base = o.abierta?.tarjeta ?? tarjetaVacia(cat.monedas[0] ?? "USD");
  // V7: a word that is a product's and a client's holds the whole message until the owner says.
  const duda = dosLecturas(o.venta, cat);
  let t = sumarALaTarjeta(base, { venta: duda ? null : o.venta, fotos: o.fotos, pagoLeido: o.pagoLeido, productoLeido: o.productoLeido }, cat, usdEur);
  if (duda) t = { ...t, lecturaDudosa: duda };
  // A capture sent first opens an empty card: the message's first sale is that card.
  if (o.lote && (!o.abierta || !o.abierta.tarjeta.lineas.length)) t = { ...t, ...o.lote };
  t = await conPrecios(t);

  // V12: a capture whose reference is already in a sale asks before it is counted. The new version
  // is written but the open one is NOT retired, so «No, ya estaba» leaves the sale as it was.
  const repetida = o.pagoLeido?.referencia ? await referenciaUsada(o.supabase, o.pagoLeido.referencia) : null;
  const draftId = await guardarVersion({ supabase: o.supabase, ownerId: o.ownerId, tarjeta: t, anterior: repetida ? null : (o.abierta?.draftId ?? null) });
  if (!draftId) return [{ body: "No pude armar la venta. Vuelve a intentarlo en un momento." }];

  if (repetida && o.pagoLeido?.referencia) {
    const cuando = horaDelNegocio(new Date(repetida.created_at), o.country);
    const mismoDia = hoyDelNegocio(new Date(repetida.created_at), o.country).desdeUtc === hoyDelNegocio(o.now, o.country).desdeUtc;
    const cuandoDicho = mismoDia ? `las ${cuando}` : `el ${new Date(repetida.created_at).toLocaleDateString("es-VE", { day: "numeric", month: "numeric" })}`;
    const anterior = o.abierta?.draftId ?? "none";
    return [
      {
        body: T.capturaRepetida(o.pagoLeido.referencia, cuandoDicho, repetida.is_walk_in, repetida.client_name),
        link: "venta",
        venta: { saleId: repetida.sale_id, book: t.moneda === "EUR" ? "eur" : t.moneda === "COP" ? "cop" : "usd" },
        choices: [
          { id: `ref:${draftId}:otra:${anterior}`, title: T.ES_OTRA_VENTA },
          { id: `ref:${draftId}:ya:${anterior}`, title: T.NO_YA_ESTABA },
        ],
      },
    ];
  }
  return respuestaDeLaTarjeta({
    antes: o.abierta?.tarjeta ?? null,
    t,
    draftId,
    leido: { pago: o.pagoLeido, producto: o.productoLeido },
    usdEur,
    rates: cat.rates,
    country: o.country,
    now: o.now,
  });
}

async function referenciaUsada(supabase: SupabaseClient, referencia: string) {
  const ref = referencia.trim().slice(0, 40);
  if (ref.length < 4) return null;
  const { data, error } = await supabase.rpc("my_sale_payment_reference_use", { p_reference: ref });
  // Without migration 308 there is no warning; nothing else changes.
  if (error) return null;
  const fila = (Array.isArray(data) ? data[0] : data) as
    | { sale_id: string; client_name: string | null; is_walk_in: boolean; created_at: string }
    | undefined;
  return fila?.sale_id ? fila : null;
}

/**
 * V6 «Crear producto», back from the product's form: the product just created takes the line it
 * was created for. Only this owner's product (explicit ownership check) and only a line still
 * waiting for its product; otherwise the product stays in the inventory and the chat says the sale
 * is no longer open. The price said in the chat stays the sale's (D74), as with «Es este».
 */
export async function ponerProductoCreado(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  draftId: string;
  linea: number;
  productId: string;
  // The units the chat's quick sheet ended with (2026-12-30): what the shopkeeper last wrote wins.
  cantidad?: number;
}): Promise<Dicho[]> {
  // bounded: one product, by id, of this owner.
  const { data: p, error } = await o.supabase.from("products").select("id, name, stock_opening").eq("id", o.productId).eq("owner_id", o.ownerId).is("trashed_at", null).maybeSingle();
  if (error) console.error("[tarjeta] producto creado:", error.message);
  if (!p) return [];
  const producto = { id: p.id as string, name: p.name as string, stock: p.stock_opening == null ? null : Number(p.stock_opening) };
  const b = await leerBorrador(o.supabase, o.draftId);
  const l = b?.tarjeta?.lineas[o.linea];
  if (!b?.tarjeta || !l || !sinNombrar(l)) return [{ body: T.productoCreadoSinVenta(producto.name) }];
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
  const cantidad = o.cantidad != null && Number.isFinite(o.cantidad) && o.cantidad > 0 && o.cantidad <= 100000 ? o.cantidad : null;
  const base = cantidad == null ? b.tarjeta : { ...b.tarjeta, lineas: b.tarjeta.lineas.map((x, i) => (i === o.linea ? { ...x, cantidad } : x)) };
  const t = await conPrecios(elegirProducto(base, o.linea, producto));
  const nuevo = await guardarVersion({ supabase: o.supabase, ownerId: o.ownerId, tarjeta: t, anterior: o.draftId });
  if (!nuevo) return [{ body: T.productoCreadoSinVenta(producto.name) }];
  const r = respuestaDeLaTarjeta({ antes: null, t, draftId: nuevo, leido: { pago: null, producto: null }, usdEur, rates: libros.rates, country: o.country, now: o.now });
  return conFichas(o.supabase, o.ownerId, await avanzarElLote(o, [{ body: T.productoCreadoEnLaVenta(producto.name) }, ...r]));
}

/** A button of the card or of V12, tapped. The owner's own turn is the caller's. */
/**
 * «le debo» or «ya le pagué» WRITTEN while the card asks «¿Ya le pagaste los $40,00 a Leonardo?»
 * (owner's request of 2026-12-30). Answers exactly as the button would, through the same handler, so
 * the two cannot disagree. Null when the card is not asking that right now (another question comes
 * first: a product, a price with two readings, a fiado's client, a capture that does not match), or
 * when the message is not only that answer; the message then goes on as before.
 */
export async function contestarDeudaEscrita(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  abierta: { draftId: string; tarjeta: Tarjeta };
  texto: string;
}): Promise<Dicho[] | null> {
  const respuesta = respuestaDeDeudaEscrita(o.texto);
  const t = o.abierta.tarjeta;
  if (!respuesta || !todasNombradas(t) || t.lecturaDudosa || t.montosSinMoneda?.length) return null;
  if (t.lineas.some((l) => l.precioDudoso != null) || (!t.cliente && t.clienteOpciones.length)) return null;
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
  if (cuentas(t, usdEur, libros.rates).cuadreDudoso) return null;
  const k = deudasDeTarjeta(t, usdEur).findIndex((d) => !d.respuesta);
  if (k < 0) return null;
  return contestarEnLaTarjeta({ supabase: o.supabase, ownerId: o.ownerId, country: o.country, now: o.now, id: `deuda:${o.abierta.draftId}:${k}:${respuesta}` });
}

/**
 * «Usar esta tasa» (V10c), or the rate written in the chat. A rate more than 20 % from the BCV is
 * asked once more before it is used (V10b's note); «Sí, usar …» comes back with `confirmada`.
 */
async function usarTasa(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  draft: string;
  antes: Tarjeta;
  t: Tarjeta;
  i: number;
  tasa: number;
  confirmada: boolean;
  usdEur: Parameters<typeof cuentas>[1];
  rates: BolivarRates | null;
}): Promise<Dicho[]> {
  const bcv = tasaDelLibro(o.t, o.rates);
  const p = o.t.pagos[o.i];
  if (!bcv || !p || p.bs == null) return [{ body: T.YA_NO_ABIERTA }];
  const lejos = Math.abs(o.tasa - bcv) > bcv * TASA_LEJOS;
  const yaPreguntada = o.confirmada && o.t.pidiendoTasa?.porConfirmar != null && Math.abs(o.t.pidiendoTasa.porConfirmar - o.tasa) < 0.00005;
  const t = lejos && !yaPreguntada ? pidiendoLaTasa(o.t, o.i, o.tasa) : conTasa(o.t, o.i, o.tasa);
  const nuevo = await guardarVersion({ supabase: o.supabase, ownerId: o.ownerId, tarjeta: t, anterior: o.draft });
  if (!nuevo) return [{ body: "No pude cambiar la venta. Vuelve a intentarlo en un momento." }];
  const tarjeta = respuestaDeLaTarjeta({ antes: null, t, draftId: nuevo, leido: { pago: null, producto: null }, usdEur: o.usdEur, rates: o.rates, country: o.country, now: o.now });
  if (t.pidiendoTasa) return tarjeta;
  const c = cuentas(t, o.usdEur, o.rates);
  const monto = roundMoney(p.bs / o.tasa, t.moneda, o.usdEur);
  const justo = !c.cobroCorto && Math.abs(monto - (c.montos[o.i] ?? 0)) <= moneyTolerance(t.moneda);
  return [{ body: T.tasaUsada(formatTasa(o.tasa), formatBs(p.bs), formatPriceAmount(monto, t.moneda, o.usdEur), justo) }, ...tarjeta];
}

/**
 * The rate WRITTEN in the chat («a 945,45», frame `2875:43818`'s note) while the card asks about a
 * capture that does not cover the price. Only a figure near the BCV is a rate: «a 55» is a price,
 * and goes on to the model as a change.
 */
export async function contestarTasaEscrita(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  abierta: { draftId: string; tarjeta: Tarjeta };
  texto: string;
}): Promise<Dicho[] | null> {
  const t = o.abierta.tarjeta;
  if (t.pago !== "contado" || t.pagos.length !== 1 || t.pagos[0].bs == null || !todasNombradas(t) || t.lecturaDudosa || t.montosSinMoneda?.length) return null;
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
  const bcv = tasaDelLibro(t, libros.rates);
  if (!bcv) return null;
  const tasa = leerTasa(o.texto, bcv);
  if (tasa == null) return null;
  const c = cuentas(t, usdEur, libros.rates);
  if (!c.cobroCorto) return null;
  return conFichas(
    o.supabase,
    o.ownerId,
    await usarTasa({ ...o, draft: o.abierta.draftId, antes: t, t, i: c.cobroCorto.i, tasa, confirmada: false, usdEur, rates: libros.rates }),
  );
}

/**
 * V17, answers WRITTEN to the card's own questions: «apartado» or «fiado» to «¿Cómo lo anoto?»,
 * «sí» to «¿Hasta el viernes 1 de enero?», and the figure asked after «Otro porcentaje». Anything
 * else goes on to the model, which reads a date written as a change (`dia_de_pago`).
 */
export async function contestarApartadoEscrito(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  abierta: { draftId: string; tarjeta: Tarjeta };
  texto: string;
}): Promise<Dicho[] | null> {
  const t = o.abierta.tarjeta;
  const llano = o.texto.trim().toLowerCase().replace(/[.!¡]/g, "").trim();
  const id = (resto: string) => contestarEnLaTarjeta({ supabase: o.supabase, ownerId: o.ownerId, country: o.country, now: o.now, id: `${resto}` });
  if (t.pidiendoTipo) {
    const m = /^(?:es |un |es un |como |como un |anotalo como |)(fiado|apartado|de contado|contado)$/.exec(llano.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
    if (!m) return null;
    const tipo = m[1].replace("de ", "");
    // «de contado» is an answer only where the card offers it (one of several sales).
    if (tipo === "contado" && !t.tipoDeTres) return null;
    return id(`tipo:${o.abierta.draftId}:${tipo}`);
  }
  if (t.pago !== "contado" && t.fechaDicha?.fecha && /^(s[ií]+|dale|ok|correcto|exacto|esa|esa fecha|ese dia|ese día|s[ií] esa)$/.test(llano)) {
    return id(`fecha:${o.abierta.draftId}:si`);
  }
  if (t.pago === "apartado" && !t.retencion) {
    if (/^(nada|ninguno|ninguna|no retengo nada|le devuelvo todo)$/.test(llano)) return id(`ret:${o.abierta.draftId}:nada`);
    if (!t.pidiendoRetencion) return null;
    const n = leerPorcentaje(o.texto);
    if (n == null) return null;
    const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
    const nueva = conRetencion(t, n === 0 ? { tipo: "ninguna" } : { tipo: "porcentaje", porcentaje: n });
    const draftId = await guardarVersion({ supabase: o.supabase, ownerId: o.ownerId, tarjeta: nueva, anterior: o.abierta.draftId });
    if (!draftId) return [{ body: "No pude cambiar la venta. Vuelve a intentarlo en un momento." }];
    return conFichas(
      o.supabase,
      o.ownerId,
      respuestaDeLaTarjeta({ antes: null, t: nueva, draftId, leido: { pago: null, producto: null }, usdEur, rates: libros.rates, country: o.country, now: o.now }),
    );
  }
  return null;
}

export async function contestarEnLaTarjeta(o: Parameters<typeof contestarSinFichas>[0]): Promise<Dicho[] | null> {
  const r = await contestarSinFichas(o);
  return r ? conFichas(o.supabase, o.ownerId, await avanzarElLote(o, r)) : null;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// V13 «Dos ventas en un mensaje» (frame `2874:43312`). D86: one card per sale (displaces D46's
// «¿Son dos ventas?»). Owner's decisions of 2026-12-30: the products are confirmed one sale after
// another («Una venta y luego otra») and the cards come out together; five at most («Hasta 5»); a
// change goes to the card it names («La que nombre»); only in the app («solo en la app»).
// ─────────────────────────────────────────────────────────────────────────────────────────────────

type SesionDeLote = { supabase: SupabaseClient; ownerId: string; country: string | null; now: Date };

/**
 * The card of a message's sale became ready (its products confirmed): instead of drawing it, the
 * next sale is built and asked; after the last one, «Son dos ventas. Revisa cada una:» and every card.
 * A card with no `loteEnCurso` (any sale of one message, or a lote already drawn) goes through.
 */
async function avanzarElLote(o: SesionDeLote, dichos: Dicho[]): Promise<Dicho[]> {
  const k = dichos.findIndex((d) => d.link === "registrar" && d.draftId);
  if (k < 0) return dichos;
  const b = await leerBorrador(o.supabase, dichos[k].draftId!);
  const t = b?.tarjeta;
  if (!t?.lote || !t.loteEnCurso) return dichos;
  const { pendientes, hechas, sobran } = t.loteEnCurso;
  // Without the list, so a later correction of this card never builds the next sales again.
  const id = await guardarVersion({ supabase: o.supabase, ownerId: o.ownerId, tarjeta: { ...t, loteEnCurso: null }, anterior: dichos[k].draftId! });
  if (!id) return [{ body: "No pude armar la venta. Vuelve a intentarlo en un momento." }];
  const resto = [...dichos.slice(0, k), ...dichos.slice(k + 1)];
  if (pendientes.length) {
    const [siguiente, ...luego] = pendientes;
    const r = await seguirSinFichas({
      ...o,
      abierta: null,
      venta: siguiente,
      fotos: [],
      pagoLeido: null,
      productoLeido: null,
      lote: { lote: { id: t.lote.id, n: t.lote.n + 1, de: t.lote.de }, loteEnCurso: { pendientes: luego, hechas: [...hechas, id], sobran } },
    });
    return [...resto, ...(await avanzarElLote(o, r))];
  }
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
  const tarjetas: Dicho[] = [];
  for (const d of [...hechas, id]) {
    const x = await leerBorrador(o.supabase, d);
    // A card changed meanwhile was drawn then, with its new version.
    if (!x?.tarjeta) continue;
    tarjetas.push(...respuestaDeLaTarjeta({ antes: null, t: x.tarjeta, draftId: d, leido: { pago: null, producto: null }, usdEur, rates: libros.rates, country: o.country, now: o.now }));
  }
  return [...resto, { body: T.sonVentas(t.lote.de) }, ...tarjetas, ...(sobran > 0 ? [{ body: T.armeLasPrimeras(sobran) }] : [])];
}

/**
 * Every open card of the lote the newest open card belongs to, in their order; one item for a sale
 * that is not part of one. Read from today's card turns, and from the list the card being confirmed
 * carries (a confirmed card has no turn yet).
 */
export async function abiertasDelLote(supabase: SupabaseClient, ownerId: string, country: string | null, now: Date, abierta: VentaEnCurso): Promise<VentaEnCurso[]> {
  const lote = abierta.tarjeta.lote;
  if (!lote) return [abierta];
  const filas = await filasDeHoy(createServiceClient(), ownerId, country, now);
  const cerrado = cerrados(filas);
  const ids = new Set<string>(abierta.tarjeta.loteEnCurso?.hechas ?? []);
  for (let i = filas.length - 1; i >= 0 && ids.size < 12; i--) {
    const f = filas[i];
    if (f.role === "assistant" && f.link === "registrar" && f.draft_id && !cerrado.has(f.draft_id)) ids.add(f.draft_id);
  }
  ids.delete(abierta.draftId);
  const out = new Map<number, VentaEnCurso>([[lote.n, abierta]]);
  for (const id of ids) {
    const b = await leerBorrador(supabase, id);
    const t = b?.tarjeta;
    if (t?.lote?.id === lote.id && !out.has(t.lote.n)) out.set(t.lote.n, { draftId: id, tarjeta: t });
  }
  return [...out.values()].sort((a, b) => a.tarjeta.lote!.n - b.tarjeta.lote!.n);
}

/** «Te falta guardar la venta de José Pérez: Gorra New Era × 1 · $15,00.» Null when none is left. */
export async function recordatorioDelLote(o: SesionDeLote): Promise<Dicho | null> {
  const abierta = await ventaEnCurso(o.supabase, o.ownerId, o.country, o.now);
  if (!abierta?.tarjeta.lote || abierta.tarjeta.loteEnCurso) return null;
  const abiertas = await abiertasDelLote(o.supabase, o.ownerId, o.country, o.now, abierta);
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
  const ventas = abiertas.map((a) => {
    const venta = filasDelLote(a.tarjeta, cuentas(a.tarjeta, usdEur, libros.rates), usdEur).find((f) => f.rotulo === "Venta");
    const quien = a.tarjeta.cliente?.name ?? a.tarjeta.clienteDicho ?? "mostrador";
    return { quien, resumen: venta?.valor ?? quienDeLaTarjeta(a.tarjeta) };
  });
  return ventas.length ? { body: T.teFaltaGuardar(ventas) } : null;
}

async function contestarSinFichas(o: {
  supabase: SupabaseClient;
  ownerId: string;
  country: string | null;
  now: Date;
  id: string;
}): Promise<Dicho[] | null> {
  const precio = /^precio:([0-9a-f-]{36}):(\d{1,2}):(total|unidad)$/.exec(o.id);
  const cli = /^cli:([0-9a-f-]{36}):([0-9a-f-]{36}|ninguno)$/.exec(o.id);
  const ref = /^ref:([0-9a-f-]{36}):(otra|ya):([0-9a-f-]{36}|none)$/.exec(o.id);
  const prod = /^prod:([0-9a-f-]{36}):(\d{1,2}):([0-9a-f-]{36})$/.exec(o.id);
  const nuevoProd = /^nuevo:([0-9a-f-]{36}):(\d{1,2})$/.exec(o.id);
  const cuadre = /^cuadre:([0-9a-f-]{36}):(si|corregir)$/.exec(o.id);
  const sinCrear = /^sincrear:([0-9a-f-]{36}):(\d{1,2})$/.exec(o.id);
  const moneda = /^moneda:([0-9a-f-]{36}):(VES|LIBRO)$/.exec(o.id);
  const lectura = /^lectura:([0-9a-f-]{36}):(producto|cliente)$/.exec(o.id);
  const otroLado = /^otrolado:([0-9a-f-]{36}):(\d{1,2})$/.exec(o.id);
  const ninguno = /^ninguno:([0-9a-f-]{36}):(\d{1,2})$/.exec(o.id);
  const deuda = /^deuda:([0-9a-f-]{36}):(\d{1,2}):(pagada|debe)$/.exec(o.id);
  // V10. `usar` carries the rate as typed in the field («945,45» or «945.45»), and `:si` when a rate
  // far from the BCV was confirmed.
  const bcv = /^bcv:([0-9a-f-]{36}):(\d{1,2}):(rebaja|rebajaen|volver|debe|tasa|usar)(?::([\d.,]{1,16}))?(:si)?$/.exec(o.id);
  // V17: fiado or layaway, the date said, and a layaway's retention.
  const tipo = /^tipo:([0-9a-f-]{36}):(contado|fiado|apartado)$/.exec(o.id);
  const fecha = /^fecha:([0-9a-f-]{36}):si$/.exec(o.id);
  const ret = /^ret:([0-9a-f-]{36}):(nada|10|20|otro)$/.exec(o.id);
  if (!precio && !cli && !ref && !prod && !nuevoProd && !cuadre && !sinCrear && !moneda && !lectura && !otroLado && !ninguno && !deuda && !bcv && !tipo && !fecha && !ret) return null;
  const draft = (precio ?? cli ?? ref ?? prod ?? nuevoProd ?? cuadre ?? sinCrear ?? moneda ?? lectura ?? otroLado ?? ninguno ?? deuda ?? bcv ?? tipo ?? fecha ?? ret)![1];
  const b = await leerBorrador(o.supabase, draft);
  if (!b?.tarjeta) return [{ body: T.YA_NO_ABIERTA }];
  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);

  if (ref) {
    if (ref[2] === "ya") {
      await retirar(o.supabase, draft);
      return [{ body: T.CAPTURA_YA_ESTABA, draftId: draft }];
    }
    // «Es otra venta»: the version with the capture becomes the sale; the one before it goes.
    if (ref[3] !== "none") {
      const previa = await leerBorrador(o.supabase, ref[3]);
      await retirar(o.supabase, ref[3]);
      return respuestaDeLaTarjeta({
        antes: previa?.tarjeta ?? null,
        t: b.tarjeta,
        draftId: draft,
        leido: { pago: b.tarjeta.captura, producto: null },
        usdEur,
        rates: libros.rates,
        country: o.country,
        now: o.now,
      });
    }
    return respuestaDeLaTarjeta({ antes: null, t: b.tarjeta, draftId: draft, leido: { pago: b.tarjeta.captura, producto: null }, usdEur, rates: libros.rates, country: o.country, now: o.now });
  }

  let t = b.tarjeta;
  // «Corregir el precio» changes nothing yet: the corrected price comes as a message (V2).
  if (cuadre?.[2] === "corregir") return [{ body: T.ESCRIBE_EL_PRECIO }];
  if (tipo) {
    if (!t.pidiendoTipo || (tipo[2] === "contado" && !t.tipoDeTres)) return [{ body: T.YA_NO_ABIERTA }];
    const aApartar = tipo[2] === "apartado" && t.lineas.some((l) => l.sinCrear);
    const cat = aApartar ? await catalogoDeTarjeta(o.supabase, o.ownerId, { conClientes: false }) : null;
    t = conTipo(t, tipo[2] as "contado" | "fiado" | "apartado", cat);
  } else if (fecha) {
    const con = conFechaConfirmada(t);
    if (!con || t.pago === "contado") return [{ body: T.YA_NO_ABIERTA }];
    t = con;
  } else if (ret) {
    if (t.pago !== "apartado" || t.retencion) return [{ body: T.YA_NO_ABIERTA }];
    t = ret[2] === "otro" ? { ...t, pidiendoRetencion: true } : ret[2] === "nada" ? conRetencion(t, { tipo: "ninguna" }) : conRetencion(t, { tipo: "porcentaje", porcentaje: Number(ret[2]) });
  } else if (t.pago === "apartado" && !t.pidiendoTipo && (otroLado || sinCrear)) {
    // A button drawn before the card became a layaway (owner's decision of 2026-12-31).
    return [{ body: T.APARTAR_SOLO_CREANDO }];
  } else if (otroLado || ninguno) {
    // V9: only a line still asking which product it is, with products offered.
    const i = Number((otroLado ?? ninguno)![2]);
    const l = t.lineas[i];
    if (!l || !sinNombrar(l) || !l.opciones.length || (ninguno && !l.deOtroLado) || (otroLado && l.deOtroLado)) return [{ body: T.YA_NO_ABIERTA }];
    t = otroLado ? traerDeOtroLado(t, i) : ningunoDeEstos(t, i);
  } else if (bcv) {
    // V10: only while the card still asks about THAT payment.
    const c = cuentas(t, usdEur, libros.rates);
    const i = Number(bcv[2]);
    const tasaBcv = tasaDelLibro(t, libros.rates);
    if (!c.cobroCorto || c.cobroCorto.i !== i) return [{ body: T.YA_NO_ABIERTA }];
    const conCaptura = c.cobroCorto.origen !== "recibido";
    if ((bcv[3] === "tasa" || bcv[3] === "usar") && (!conCaptura || !tasaBcv)) return [{ body: T.YA_NO_ABIERTA }];
    if (bcv[3] === "rebaja") {
      const opciones = lineasParaRebaja(t, c, usdEur);
      if (!opciones.length) return [{ body: T.YA_NO_ABIERTA }];
      // One product that can take it: done. Several: ask which (owner's decision of 2026-12-30).
      t = opciones.length === 1 ? conRebaja(t, c, usdEur, opciones[0].k)! : pidiendoLaRebaja(t);
    } else if (bcv[3] === "rebajaen") {
      const k = Number(bcv[4]);
      const con = Number.isInteger(k) && t.pidiendoRebaja ? conRebaja(t, c, usdEur, k) : null;
      if (!con) return [{ body: T.YA_NO_ABIERTA }];
      t = con;
    } else if (bcv[3] === "volver") {
      t = { ...t, pidiendoRebaja: null, pidiendoTasa: null };
    } else if (bcv[3] === "debe") {
      t = conDiferenciaFiada(t, i, conCaptura ? null : c.cobroCorto.enLibro);
    } else if (bcv[3] === "tasa") {
      t = pidiendoLaTasa(t, i);
    } else {
      const tasa = bcv[4] ? leerTasa(bcv[4], tasaBcv!) : tasaDeLaCaptura(c, c.montos);
      if (tasa == null) return [{ body: T.ESCRIBE_LA_TASA }];
      return usarTasa({ ...o, draft, antes: b.tarjeta, t, i, tasa, confirmada: !!bcv[5], usdEur, rates: libros.rates });
    }
  } else if (deuda) {
    // V9: the question as it was drawn: the same supplier at the same index, still unanswered.
    const d = deudasDeTarjeta(t, usdEur)[Number(deuda[2])];
    if (!d || d.respuesta) return [{ body: T.YA_NO_ABIERTA }];
    t = contestarDeuda(t, d.clave, deuda[3] as "pagada" | "debe");
  } else if (lectura) {
    // V7: only a card that still holds a message with two readings. The client is looked up in this
    // owner's clients alone (the catalogue read is his), so a client id cannot come from the button.
    if (!t.lecturaDudosa) return [{ body: T.YA_NO_ABIERTA }];
    const cat = await catalogoDeTarjeta(o.supabase, o.ownerId, { conClientes: true });
    t = await conPrecios(conLecturaElegida(t, lectura[2] as "producto" | "cliente", cat, usdEur));
  } else if (moneda) {
    // «¿bolívares o dólares?»: only a card that still holds an amount without a currency.
    if (!t.montosSinMoneda?.length) return [{ body: T.YA_NO_ABIERTA }];
    // With the clients: the sale held for its currency may name one («a María Pérez una gorra en
    // 25»). Without them it came back «Venta de mostrador» with María named (found 2026-12-31).
    const cat = await catalogoDeTarjeta(o.supabase, o.ownerId, { conClientes: true });
    t = await conPrecios(conMonedaElegida(t, moneda[2] as "VES" | "LIBRO", cat, usdEur));
  } else if (cuadre) {
    t = { ...t, cuadreAceptado: claveDeCuadre(t, cuentas(t, usdEur, libros.rates).total) };
  } else if (precio) {
    t = elegirPrecio(t, Number(precio[2]), precio[3] as "total" | "unidad", usdEur);
  } else if (prod) {
    // Only a product the card offered for that line, and only one of this owner's (CLAUDE.md,
    // explicit ownership checks): the catalogue read is this owner's alone.
    const i = Number(prod[2]);
    const l = t.lineas[i];
    if (!l || l.productId || !l.opciones.some((x) => x.id === prod[3])) return [{ body: T.YA_NO_ABIERTA }];
    const cat = await catalogoDeTarjeta(o.supabase, o.ownerId, { conClientes: false });
    const p = cat.productos.find((x) => x.id === prod[3]);
    if (!p) return [{ body: "No encontré ese producto en tu inventario." }];
    t = await conPrecios(elegirProducto(t, i, p));
  } else if (sinCrear) {
    const i = Number(sinCrear[2]);
    const l = t.lineas[i];
    if (!l || !sinNombrar(l)) return [{ body: T.YA_NO_ABIERTA }];
    if (!puedeVenderSinCrear(t, i)) return [{ body: porQueHayQueCrearlo(t, i) === "costo" ? T.CREARLO_POR_COSTO : T.CREARLO_POR_OTROS }];
    t = venderSinCrear(t, i);
  } else if (nuevoProd) {
    // Since V6 the chat opens the form for this button and never sends it here; a turn drawn before
    // that, tapped from an old screen, still marks the line to be created on save (D40).
    const i = Number(nuevoProd[2]);
    const l = t.lineas[i];
    if (!l || !sinNombrar(l) || !l.dicho?.trim()) return [{ body: T.YA_NO_ABIERTA }];
    t = crearEnLaTarjeta(t, i, l.dicho.trim());
  } else if (cli?.[2] === "ninguno") {
    if (t.cliente || !t.clienteOpciones.length) return [{ body: T.YA_NO_ABIERTA }];
    t = ningunCliente(t);
  } else if (cli) {
    // bounded: one client, checked against this owner.
    const { data } = await o.supabase.from("clients").select("id, name").eq("id", cli[2]).eq("owner_id", o.ownerId).maybeSingle();
    if (!data) return [{ body: "No encontré ese cliente." }];
    t = elegirCliente(t, { id: data.id as string, name: data.name as string });
  }
  const nuevo = await guardarVersion({ supabase: o.supabase, ownerId: o.ownerId, tarjeta: t, anterior: draft });
  if (!nuevo) return [{ body: "No pude cambiar la venta. Vuelve a intentarlo en un momento." }];
  // V10b and «Me debe la diferencia» draw only the card with its question: the Pago row showing
  // bolívares while the rate is asked, or «Cambié el cliente a Sin elegir», are not changes to
  // announce (frame `2875:43818`); the card's own «¿A quién se lo fiaste?» says what comes next.
  // V17: the kind, the date and the retention are the card's own answers, drawn on it; «Cambié
  // apartado para a…» would only repeat them (seen on 2026-12-30).
  const antes = tipo || fecha || ret ? null : bcv && ["tasa", "debe", "volver"].includes(bcv[3]) ? null : bcv?.[3] === "rebaja" && t.pidiendoRebaja ? null : b.tarjeta;
  return respuestaDeLaTarjeta({ antes, t, draftId: nuevo, leido: { pago: null, producto: null }, usdEur, rates: libros.rates, country: o.country, now: o.now });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// THE SALE THAT WAITS (owner's decisions of 2026-12-29). A message that brings what the open card
// already has (a second capture, another product photo) may be another sale: D86 («every message
// belongs to the open sale») no longer decides it alone, the chat asks «¿misma venta o venta
// nueva?». What the message brought is kept in a draft of its own, with no card, until the answer.
// «Venta nueva» leaves it waiting; it becomes a card alone when the one above is saved or discarded.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export type Espera = { texto: string; fotos: FotoDeTarjeta[]; pagoLeido: PagoLeido | null; productoLeido: ProductoLeido | null };

export async function guardarEspera(ownerId: string, espera: Espera): Promise<string | null> {
  const { data, error } = await createServiceClient().rpc("sales_chat_create_app_draft", {
    p_owner: ownerId,
    p_fields: { espera, fotos: espera.fotos },
    p_pending: null,
  });
  if (error || typeof data !== "string") {
    console.error("[tarjeta] espera:", error?.message);
    return null;
  }
  return data;
}

/** What a waiting draft holds, read with the owner's session (its owner only, never a used one). */
export async function leerEspera(supabase: SupabaseClient, id: string): Promise<Espera | null> {
  const b = await leerBorrador(supabase, id);
  const e = b?.fields.espera as Espera | undefined;
  if (!e || !Array.isArray(e.fotos)) return null;
  return { texto: typeof e.texto === "string" ? e.texto : "", fotos: e.fotos, pagoLeido: e.pagoLeido ?? null, productoLeido: e.productoLeido ?? null };
}

/** Today's sale left waiting by «Venta nueva», if it still waits: the newest one. */
export async function esperaDeHoy(supabase: SupabaseClient, ownerId: string, country: string | null, now: Date): Promise<{ id: string; espera: Espera } | null> {
  const filas = await filasDeHoy(createServiceClient(), ownerId, country, now);
  const vistos = new Set<string>();
  for (let i = filas.length - 1; i >= 0; i--) {
    const f = filas[i];
    if (f.role !== "assistant" || f.body !== T.NUEVA_EN_ESPERA || !f.draft_id || vistos.has(f.draft_id)) continue;
    vistos.add(f.draft_id);
    const espera = await leerEspera(supabase, f.draft_id);
    if (espera) return { id: f.draft_id, espera };
    if (vistos.size >= 3) break;
  }
  return null;
}

/**
 * The state of every card of the day, for the screen (V2, V4): the open one with its rows, the
 * others grey or «Guardada». One draft read, for the newest card only.
 */
export async function conSusTarjetas<Tu extends { id: string; at: string; role: string; body: string; draftId: string | null; link: string | null; choices?: unknown[] | null; tarjeta?: VistaTarjeta | null }>(
  supabase: SupabaseClient,
  ownerId: string,
  country: string | null,
  turnos: Tu[],
): Promise<Tu[]> {
  const guardadas = new Map<string, string>();
  const descartadas = new Set<string>();
  for (const t of turnos) {
    if (t.role !== "assistant" || !t.draftId) continue;
    if (t.link === "venta") guardadas.set(t.draftId, t.at);
    if (t.body === T.VENTA_DESCARTADA) descartadas.add(t.draftId);
  }
  // The newest turn that carries a live draft: a card, or (V5, V6) a product question about one. A card of
  // a message's sales that goes back to asking its product («Apartado» on a line sold without
  // creating it) leaves a question as the newest turn; reading the lote only from the newest CARD
  // turned the message's other card grey on reload (DEV, 2026-12-31).
  const ultimaTarjeta = [...turnos].reverse().find((t) => t.role === "assistant" && t.link === "registrar" && t.draftId);
  const pregunta = [...turnos].reverse().find((t) => t.role === "assistant" && t.draftId && t.link == null && (t.choices?.length ?? 0) > 0);
  // Only a question newer than the newest card stands for it: an older card's live draft (never
  // saved nor discarded) must not open again.
  const ultima = pregunta && (!ultimaTarjeta || turnos.indexOf(pregunta) > turnos.indexOf(ultimaTarjeta)) ? pregunta : ultimaTarjeta;
  // The open cards by turn: the newest one, and (V13) the other cards of its message, which stay open
  // together. One draft read for a sale alone, as before; one per card of the lote otherwise.
  const abiertas = new Map<Tu, VistaTarjeta>();
  const vivo = (t: Tu | undefined) => !!t?.draftId && !guardadas.has(t.draftId) && !descartadas.has(t.draftId);
  if (ultima && vivo(ultima)) {
    const b = await leerBorrador(supabase, ultima.draftId!);
    if (b?.tarjeta) {
      const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(supabase, ownerId), librosYTasas(supabase, ownerId)]);
      const hoy = fechaDeHoy(country, new Date());
      if (ultima.link === "registrar") abiertas.set(ultima, vistaAbierta(b.tarjeta, usdEur, libros.rates, hoy));
      const lote = b.tarjeta.lote?.id;
      if (lote) {
        const otras = turnos.filter((t) => t !== ultima && t.role === "assistant" && t.link === "registrar" && vivo(t)).slice(-12);
        for (const t of otras) {
          const x = await leerBorrador(supabase, t.draftId!);
          if (x?.tarjeta?.lote?.id === lote) abiertas.set(t, vistaAbierta(x.tarjeta, usdEur, libros.rates, hoy));
        }
      }
    }
  }
  return turnos.map((t) => {
    if (t.role !== "assistant" || t.link !== "registrar" || !t.draftId) return t;
    const vista: VistaTarjeta = guardadas.has(t.draftId)
      ? { estado: "guardada", hora: horaDelNegocio(new Date(guardadas.get(t.draftId)!), country) }
      : descartadas.has(t.draftId)
        ? { estado: "descartada" }
        : (abiertas.get(t) ?? { estado: "anterior" });
    return { ...t, tarjeta: vista };
  });
}

/** «Vans Hilary × 1. $55,00 de contado · Pago móvil $20,00 + Cashea $35,00.⏎Ganancia: $13,25.⏎Quedan 4 Vans Hilary.» (V4) */
export function cuerpoDeGuardada(t: Tarjeta, usdEur: Parameters<typeof cuentas>[1], rates: BolivarRates | null): string {
  const c = cuentas(t, usdEur, rates);
  const fmt = (n: number) => formatPriceAmount(n, t.moneda, usdEur);
  const productos = t.lineas.map((l) => `${l.nombre} × ${l.cantidad}`).join(", ");
  const como =
    t.pago === "contado"
      ? `de contado${t.pagos.length ? ` · ${t.pagos.map((p, i) => `${p.metodo ? methodLabel(p.metodo, t.moneda) : "Pago"} ${fmt(c.montos[i] ?? 0)}`).join(" + ")}` : ""}`
      : t.pago === "apartado"
        ? `apartado para ${t.cliente?.name ?? ""}`
        : `a fiado de ${t.cliente?.name ?? ""}`;
  const lineas = [`${productos}. ${fmt(c.total)} ${como}.`];
  // An abono typed in bolívares is said as typed, its conversion beside it (CLAUDE.md, «SIEMPRE
  // MANDA EL MONTO QUE TECLEÓ EL TENDERO»).
  const delAbono = (n: number) => (t.abono?.bs != null && t.abono.monto == null ? `${formatBs(t.abono.bs)} (${fmt(n)})` : fmt(n));
  if (t.pago === "apartado") {
    // V17, NOT IN THE FRAME: what the layaway keeps, each amount with its percentage (CLAUDE.md, «En
    // el apartado, todo monto va con su porcentaje»).
    const abono = montoDelAbono(t, rates, usdEur) ?? 0;
    const falta = roundMoney(c.total - abono, t.moneda, usdEur);
    if (abono > 0) lineas.push(`Abonó ${delAbono(abono)} · ${percentLabel(abono, c.total)} del total; faltan ${fmt(falta)} · ${percentLabel(falta, c.total)}.`);
    if (t.fechaLimite) lineas.push(`Fecha límite: ${fechaLarga(t.fechaLimite)}.`);
    else lineas.push(`Fecha límite: en ${t.plazoDias} días.`);
    if (t.retencion?.tipo === "porcentaje") lineas.push(`Si cancela, retienes ${formatExactAmount(retentionAmountOfPercent(c.total, t.retencion.porcentaje, t.moneda), t.moneda, usdEur)} (${t.retencion.porcentaje} %).`);
    else if (t.retencion) lineas.push("Si cancela, le devuelves todo lo abonado.");
    for (const l of t.lineas) if (l.productId && l.stock != null) lineas.push(`Quedan ${Math.max(0, l.stock - l.cantidad)} ${l.nombre} a la venta.`);
    return lineas.join("\n");
  }
  // A fiado's abono today (V10 «Me debe la diferencia»): what was paid and what is left, so the
  // shopkeeper sees the capture was kept. Not drawn in any frame, added on 2026-12-30.
  const abono = t.pago === "fiado" ? montoDelAbono(t, rates, usdEur) : null;
  if (abono != null && abono > 0) lineas.push(`Abonó ${delAbono(abono)}; queda debiendo ${fmt(roundMoney(c.total - abono, t.moneda, usdEur))}.`);
  if (c.ganancia != null) lineas.push(`Ganancia: ${fmt(c.ganancia)}.`);
  for (const l of t.lineas) {
    // V9: a product brought from a colleague did not leave the shelf, so its stock is unchanged and
    // «Quedan 4» would be false (it said so on 2026-12-30 with 5 still there).
    if (l.productId && l.stock != null && !l.deOtroLado) lineas.push(`Quedan ${Math.max(0, l.stock - l.cantidad)} ${l.nombre}.`);
  }
  // V9: what he said he owes is now in Proveedores; said here so he knows it was kept. Not drawn in
  // any frame (the frames stop at the card), added on 2026-12-30.
  for (const d of deudasDeTarjeta(t, usdEur)) {
    if (d.respuesta === "debe") lineas.push(`Le debes ${fmt(d.monto)} a ${d.proveedor}: queda en Proveedores.`);
  }
  return lineas.join("\n");
}
