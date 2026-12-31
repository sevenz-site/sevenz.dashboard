import "server-only";
import { contestarAnular, pideAnular, pideCorregirGuardada, proponerAnular, proponerCorreccion } from "@/lib/sales-chat/anular";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { usdEurDecimalsByOwner } from "@/lib/money/owner-decimals";
import { cargarCierreDelMesServidor, hoyDelNegocio } from "@/lib/reports/cierre-del-mes";
import { entender, entenderCambio } from "@/lib/sales-chat/understand";
import {
  abiertasDelLote,
  recordatorioDelLote,
  contestarDeudaEscrita,
  contestarTasaEscrita,
  contestarApartadoEscrito,
  contestarEnLaTarjeta,
  esperaDeHoy,
  guardarEspera,
  leerEspera,
  repetirLaPregunta,
  seguirLaVenta,
  ventaEnCurso,
  type Dicho,
  type Espera,
  type VentaEnCurso,
} from "@/lib/sales-chat/card-flow";
import { conMonedaEscrita, esPregunta, juntarCapturas, puedeSerOtraVenta, quienDeLaTarjeta, sinNombrar, tarjetaNombrada, todasNombradas, type CampoDeOpcion, type Tarjeta, type FichaDeOpcion, type VentaParaTarjeta, type VistaTarjeta } from "@/lib/sales-chat/card";
import { leerBorrador, librosYTasas, retirar } from "@/lib/sales-chat/card-server";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { formatBs } from "@/lib/exchange-rate/format";
import { leerFotos, type FotoTipo, type PagoLeido, type ProductoLeido } from "@/lib/sales-chat/photos";
import { spanOfPeriod } from "@/lib/sales-chat/periods";
import * as T from "@/lib/sales-chat/text";
import { methodLabel } from "@/lib/payments/methods";
import { answerBusinessQuestion, isBusinessQuestion, type FuenteDeRespuesta } from "@/lib/sales-chat/business-answer";
import type { ListaDelAsistente } from "@/lib/sales-chat/business";
import type { PedidoDeVentas } from "@/lib/sales-chat/business-products";
import { businessRowsInApp, productSourcesInApp } from "@/lib/sales-chat/business-read";
import { cargarFacturacion } from "@/lib/reports/facturacion";
import type { PermissionKey } from "@/lib/permissions/catalog";

// THE ASSISTANT INSIDE SEVENZ (MS-58, frames B1, B8 and B9). The same understanding as the
// WhatsApp chat (`understand.ts`), the same figures (the close Reportes and the push read), and
// the same rule: the model classifies and copies, the server writes every number.
//
// WHAT IS DIFFERENT FROM WHATSAPP, each by a decision:
//   · No seven a day (D25), but the «límite más amplio» of D80, sized for 100 businesses writing
//     at once (the owner's request of 2026-12-28). See «THE CAPS» below.
//   · Photos (D70 to D73): they come only here. A message with photos is a sale.
//   · The form opens right away (D64), instead of a button to tap.
//
// EVERY READ AND WRITE GOES THROUGH A FUNCTION (migrations 301 and 302): production gives the
// service role no SELECT on the businesses' tables.

// THE CAPS, worked out on 2026-12-28 for the owner's case of 100 businesses writing at once.
//
// Measured that day with Gemini's own token counter on today's prompts: a question is 2,329 tokens
// in and about 60 out; a message with 5 photos adds a second call of 5,702 in (1,446 with one).
// At OpenRouter's price for gemini-3.5-flash-lite that day ($0.30 in, $2.50 out, per million) a
// question costs about $0.00085 and a 5-photo sale about $0.003.
//
//   · `POR_DIA` = 100 a business. Fourteen times WhatsApp's 7 (D80: «límite más amplio»). It is
//     the cap that bounds the bill: 100 businesses using every question every day is 300,000 a
//     month, about $255 in text only (about $900 if every one carried 5 photos). A busy shop
//     asking 15 a day and reading 3 sales from photos costs about $0.60 a month.
//   · `POR_HORA` = 30 a business: one script or stuck button cannot spend the day in minutes.
//     Down from 60, which allowed 720 a day and about $1,800 a month at 100 businesses.
//   · `GLOBAL_POR_MINUTO` = 400 for the whole platform: 100 businesses at the fastest a person
//     writes and reads (one every 15 s, 4 a minute). Real use never reaches it; what does is 100
//     accounts scripted at once, and then the reply is «muchas preguntas» instead of a wall of
//     429s from the model. OpenRouter publishes no per-minute ceiling for paid models, so this one
//     is ours. Raise it with the number of businesses: it is sized for 100, not for 300.
//
// Claimed in this order, cheapest refusal first, because a refused claim still counts
// (`claim_rate_limit_quota`): the platform's minute, then the hour, then the day.
const POR_HORA = 30;
const POR_DIA = T.ASISTENTE_POR_DIA;
const GLOBAL_POR_MINUTO = 400;
export const MAX_FOTOS = 5;

// THE BUSINESS'S OWN CAPS GO FIRST, THE PLATFORM'S LAST. `claim_rate_limit_quota` counts every
// claim, refused ones included. With the platform cap first (as built on 2026-12-28), one business
// with a stuck button or a script spent the shared 400 a minute before its own 30 an hour stopped
// it, and every other business got «Hay muchas preguntas en Sevenz». In this order a runaway
// business is refused by its own caps and never reaches the shared one. The cost, accepted: when
// the platform is full, the question already counted in that business's hour and day.
export async function reclamarCupo(
  service: ReturnType<typeof createServiceClient>,
  ownerId: string,
  country: string | null,
  now: Date,
): Promise<string | null> {
  const claim = async (key: string, limit: number, seconds: number) => {
    const { data } = await service.rpc("claim_rate_limit_quota", { p_key: key, p_limit: limit, p_window_seconds: seconds });
    return data === true;
  };
  if (!(await claim(`sales_chat_app:${ownerId}`, POR_HORA, 3_600))) return T.APP_DEMASIADAS;
  // The business's own calendar day, so the 100 come back at its midnight, as WhatsApp's 7 do.
  const d = hoyDelNegocio(now, country);
  const dia = `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  if (!(await claim(`sales_chat_app_day:${ownerId}:${dia}`, POR_DIA, 86_400))) return T.APP_LIMITE_DEL_DIA;
  if (!(await claim("sales_chat_app:global", GLOBAL_POR_MINUTO, 60))) return T.APP_OCUPADO;
  return null;
}

type Service = ReturnType<typeof createServiceClient>;

export type FotoDeVenta = { path: string; kind: FotoTipo };
/**
 * A button under a reply. `producto` makes it a row of V5's «¿Es alguno de tu inventario?». `href`
 * and `lista` make it the answer's source (the owner's hard rule of 2026-12-29, in
 * `business-answer.ts`): a link to the screen, or «Ver lista completa» opening the list in a sheet.
 * Those two are never sent back to the server as an answer.
 */
export type Opcion = {
  id: string;
  title: string;
  producto?: FichaDeOpcion;
  href?: string;
  lista?: ListaDelAsistente;
  /** V15: «Ver ventas», the sheet with one product's sales. */
  ventas?: PedidoDeVentas;
  campo?: CampoDeOpcion;
};

/** An answer's source as the button the chat draws under it. */
export function opcionDeFuente(f: FuenteDeRespuesta): Opcion {
  if (f.tipo === "lista") return { id: `lista:${f.lista.tipo}`, title: f.titulo, lista: f.lista };
  if (f.tipo === "ventas") return { id: `ventas:${f.pedido.productId}`, title: f.titulo, ventas: f.pedido };
  return { id: `ir:${f.href}`.slice(0, 200), title: f.titulo, href: f.href };
}

export type Turno = {
  id: string;
  at: string;
  role: "owner" | "assistant";
  source: "whatsapp" | "app";
  body: string;
  photos: FotoDeVenta[] | null;
  draftId: string | null;
  link: "cierre" | "registrar" | "venta" | null;
  choices: Opcion[] | null;
  /**
   * B7: the sale a «Venta registrada» turn opens with «Ver venta» (migration 303). `fiadoId` is the
   * charge it left, when it left one: «Ver venta» then opens that fiado, as Reportes' «Cierre del
   * día» does, because the sale's own page shows only what was paid and has nothing for a credit
   * sale with no abono. Not stored: read with the owner's session when the chat is drawn
   * (`conSusFiados`), so a fiado sent to the bin simply stops being linked.
   */
  venta: { saleId: string; book: "usd" | "eur" | "cop"; fiadoId?: string | null } | null;
  /** A sale card (D85): its state, and the rows of the open one. Not stored; see `conSusTarjetas`. */
  tarjeta?: VistaTarjeta | null;
};

/** What the form opens with: the draft's id, «nueva» for the empty form, or nothing. */
export type Abrir = string | "nueva" | null;

type TurnoNuevo = {
  role: Turno["role"];
  source: Turno["source"];
  body: string;
  photos?: FotoDeVenta[] | null;
  draftId?: string | null;
  link?: Turno["link"];
  choices?: Opcion[] | null;
  venta?: Turno["venta"];
  tarjeta?: VistaTarjeta | null;
};

// D88 (owner's answer of 2026-12-29, «Sí, 30 días», which displaces D68's «Solo la del día»): the
// conversation is kept 30 days, so the chat's search (V20) can reach them. The screen still opens
// with today only. Every turn written prunes what is older than that (`sales_chat_add_turn`), and
// the morning cron prunes the owners who stopped writing (`sales_chat_purge_turns`).
export const DIAS_DEL_CHAT = 30;
export function desdeDelChat(now: Date): string {
  return new Date(now.getTime() - DIAS_DEL_CHAT * 86_400_000).toISOString();
}

export async function guardarTurno(service: Service, ownerId: string, country: string | null, now: Date, t: TurnoNuevo) {
  const { error } = await service.rpc("sales_chat_add_turn", {
    p_owner: ownerId,
    p_since: desdeDelChat(now),
    p_source: t.source,
    p_role: t.role,
    p_body: t.body,
    p_photos: t.photos ?? null,
    p_draft: t.draftId ?? null,
    p_link: t.link ?? null,
    p_choices: t.choices ?? null,
    p_sale: t.venta?.saleId ?? null,
    p_sale_book: t.venta?.book ?? null,
  });
  // Losing a line of the day's history never costs the answer itself.
  if (error) console.error("[chat] sales_chat_add_turn:", error.message);
}

type TurnoFila = {
  id: string;
  created_at: string;
  source: Turno["source"];
  role: Turno["role"];
  body: string;
  photos: FotoDeVenta[] | null;
  draft_id: string | null;
  link: Turno["link"];
  choices: Opcion[] | null;
  sale_id: string | null;
  sale_book: "usd" | "eur" | "cop" | null;
};

/**
 * V15: the owner's last messages before this one (up to three, oldest first), so a follow-up that
 * leans on them is understood: «¿y cuántas me quedan?» after «¿cuántas vans jilary talla 39 vendí
 * este mes?», and then «¿y la talla 38?», which only the first of the three names the product of
 * (found on 2026-12-30 with one message: it got the list of what is running out). Only for a short
 * message (a follow-up is), only from the last 30 minutes: an hour later «¿y cuántas me quedan?» is
 * about nothing the owner still has in mind. One read, and none for a long message.
 */
async function mensajeAnterior(ownerId: string, country: string | null, now: Date, texto: string): Promise<string | null> {
  if (texto.trim().split(/\s+/).length > 8) return null;
  const turnos = await turnosDeHoy(ownerId, country, now);
  const recientes = turnos
    .filter((t) => t.role === "owner" && t.body.trim() && now.getTime() - Date.parse(t.at) <= 30 * 60_000)
    .slice(-3);
  return recientes.length ? recientes.map((t) => t.body.trim()).join("\n") : null;
}

export async function turnosDeHoy(ownerId: string, country: string | null, now = new Date()): Promise<Turno[]> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("sales_chat_turns_since", {
    p_owner: ownerId,
    p_since: hoyDelNegocio(now, country).desdeUtc,
  });
  if (error) {
    console.error("[chat] sales_chat_turns_since:", error.message);
    return [];
  }
  return ((data ?? []) as TurnoFila[]).map((r) => ({
    id: r.id,
    at: r.created_at,
    role: r.role,
    source: r.source,
    body: r.body,
    photos: r.photos,
    draftId: r.draft_id,
    link: r.link,
    choices: r.choices,
    venta: r.sale_id && r.sale_book ? { saleId: r.sale_id, book: r.sale_book, fiadoId: null } : null,
  }));
}

async function descargar(service: Service, path: string): Promise<{ mime: string; base64: string } | null> {
  const { data, error } = await service.storage.from("attachments").download(path);
  if (error || !data) {
    console.error("[chat] foto:", error?.message);
    return null;
  }
  return { mime: data.type || "image/jpeg", base64: Buffer.from(await data.arrayBuffer()).toString("base64") };
}

export type RespuestaApp =
  | { ok: true; turnos: Turno[]; abrir: Abrir }
  | { ok: false; error: string };

/**
 * One message written in the assistant of Sevenz. The caller checked the session and the plan;
 * `fotos` are paths the browser uploaded, checked again here. `supabase` is the SESSION'S client:
 * questions about the business are read with it, as the screens read them (D78), and `allows`
 * is the session's permissions (D79).
 */
export async function responderEnLaApp(opts: {
  ownerId: string;
  country: string | null;
  texto: string;
  fotos: string[];
  supabase: SupabaseClient;
  allows: (key: PermissionKey) => boolean;
  now?: Date;
}): Promise<RespuestaApp> {
  const now = opts.now ?? new Date();
  const texto = opts.texto.trim().slice(0, 1000);
  // Only the owner's own chat folder: a path from the browser is never trusted as it comes.
  const rutas = opts.fotos.filter((p) => /^[0-9a-f-]{36}\/chat\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/i.test(p) && p.startsWith(`${opts.ownerId}/`));
  if (rutas.length !== opts.fotos.length || rutas.length > MAX_FOTOS) return { ok: false, error: T.APP_FOTOS_INVALIDAS };
  if (!texto && !rutas.length) return { ok: false, error: T.APP_VACIO };

  const service = createServiceClient();
  const sinCupo = await reclamarCupo(service, opts.ownerId, opts.country, now);
  if (sinCupo) return { ok: false, error: sinCupo };

  const turnos: TurnoNuevo[] = [];
  const decir = (t: Omit<TurnoNuevo, "role" | "source">) => turnos.push({ role: "assistant", source: "app", ...t });

  // The photos first: their labels go into the owner's own turn.
  let fotos: FotoDeVenta[] = [];
  let pagoLeido: PagoLeido | null = null;
  let productoLeido: ProductoLeido | null = null;
  if (rutas.length) {
    const imagenes = (await Promise.all(rutas.map((p) => descargar(service, p)))).filter((x) => x !== null);
    const leidas = imagenes.length === rutas.length ? await leerFotos(imagenes) : null;
    fotos = rutas.map((path, i) => ({ path, kind: leidas?.tipos[i] ?? (rutas.length === 1 ? "pago" : "producto") }));
    pagoLeido = leidas?.pago ?? null;
    productoLeido = leidas?.producto ?? null;
  }
  turnos.push({ role: "owner", source: "app", body: texto, photos: fotos.length ? fotos : null });

  const abrir: Abrir = null;
  const decirTodo = (ds: Dicho[]) => ds.forEach((d) => decir(d));

  // D86: while a sale card is unsaved, every message belongs to it unless it plainly does not.
  let abierta = await ventaEnCurso(opts.supabase, opts.ownerId, opts.country, now);
  // V13: with a message's cards open together, a change goes to the card it names (owner, 2026-12-30,
  // «La que nombre»); one that names none, or a photo, asks which (with «Venta nueva» for a photo).
  // What came waits in a draft of its own until the answer, as «¿misma venta o venta nueva?» does.
  let cualVenta: Omit<TurnoNuevo, "role" | "source"> | null = null;
  let cambioLeido: Awaited<ReturnType<typeof entenderCambio>> | undefined;
  if (abierta?.tarjeta.lote && !abierta.tarjeta.loteEnCurso && (texto || fotos.length)) {
    const todas = await abiertasDelLote(opts.supabase, opts.ownerId, opts.country, now, abierta);
    const nombrada = todas.length > 1 && texto ? tarjetaNombrada(todas, texto) : null;
    if (nombrada) abierta = nombrada;
    else if (todas.length > 1) {
      if (!fotos.length && texto) cambioLeido = await entenderCambio(texto, textoParaElModelo(abierta.tarjeta));
      if (fotos.length || cambioLeido?.tipo === "cambio") {
        const id = await guardarEspera(opts.ownerId, { texto, fotos, pagoLeido, productoLeido });
        const clientes = todas.map((a) => a.tarjeta.cliente?.name ?? a.tarjeta.clienteDicho);
        cualVenta = id
          ? {
              body: T.enCualVenta(todas.length === 2 && clientes.every(Boolean) ? (clientes as string[]).map((c) => c.split(" ")[0]) : []),
              draftId: id,
              choices: [
                ...todas.map((a) => ({ id: `cual:${id}:${a.draftId}`, title: T.botonDeVenta(a.tarjeta.lote!.n, quienDeLaTarjeta(a.tarjeta)) })),
                ...(fotos.length ? [{ id: `junta:${id}:nueva`, title: T.VENTA_NUEVA }] : []),
              ],
            }
          : { body: "No pude leer eso. Mándamelo otra vez." };
      }
    }
  }
  // A sale open with NO product yet (only a capture, or a photo nothing was recognised in, and the
  // chat asked «¿Qué vendiste?»): the text is that sale's first words, read as a sale, never as a
  // change to it. Found on 2026-12-29: with the correction reader, «vendí 1 arroz blanco en 2$»
  // came back «otra venta» and the chat answered «guarda o descarta la venta de arriba» with no
  // card above to save.
  let empezada = abierta && abierta.tarjeta.lineas.length === 0 && texto ? (await entender(texto)).intencion : null;
  // «Zapatos blancos» right after «¿Qué vendiste?» is the sale's product, not a question about the
  // inventory (owner, 2026-12-30: it was answered with a product's stock and price instead).
  if (empezada?.tipo === "producto" && !esPregunta(texto)) empezada = { tipo: "venta", venta: ventaDeUnNombre(texto), masDeUna: false };
  // V9: «le debo» / «ya le pagué» typed instead of tapped answers the card's debt question.
  // Answers WRITTEN to the card's question: «le debo» (V9) or a rate, «a 945,45» (V10b).
  const soloTexto = abierta && abierta.draftId && texto && !fotos.length ? { supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, abierta: { draftId: abierta.draftId, tarjeta: abierta.tarjeta }, texto } : null;
  const deudaEscrita = soloTexto && !cualVenta
    ? ((await contestarDeudaEscrita(soloTexto)) ?? (await contestarTasaEscrita(soloTexto)) ?? (await contestarApartadoEscrito(soloTexto)))
    : null;
  if (cualVenta) {
    decir(cualVenta);
  } else if (deudaEscrita) {
    decirTodo(deudaEscrita);
  } else if (abierta && fotos.length && puedeSerOtraVenta(abierta.tarjeta, fotos, pagoLeido)) {
    // Owner's decision of 2026-12-29: a second capture or another product photo may be another
    // sale, so the chat asks before it adds anything. What came is kept until the answer.
    const id = await guardarEspera(opts.ownerId, { texto, fotos, pagoLeido, productoLeido });
    decir(
      id
        ? {
            body: T.MISMA_O_NUEVA,
            draftId: id,
            choices: [
              { id: `junta:${id}:misma`, title: T.MISMA_VENTA },
              { id: `junta:${id}:nueva`, title: T.VENTA_NUEVA },
            ],
          }
        : { body: "No pude leer eso. Mándamelo otra vez." },
    );
  } else if (abierta && empezada && (empezada.tipo === "venta" || (isBusinessQuestion(empezada) && !fotos.length))) {
    if (empezada.tipo === "venta") {
      const lote = loteDelMensaje(empezada, texto);
      if (empezada.masDeUna && !lote) decir({ body: T.APP_DOS_VENTAS });
      decirTodo(
        await seguirLaVenta({
          supabase: opts.supabase,
          ownerId: opts.ownerId,
          country: opts.country,
          now,
          abierta,
          venta: conMonedaEscrita(empezada.venta, texto),
          fotos,
          pagoLeido,
          productoLeido,
          lote,
        }),
      );
    } else {
      await contestarPregunta(texto, empezada);
    }
  } else if (abierta) {
    const cambio = cambioLeido !== undefined ? cambioLeido : texto ? await entenderCambio(texto, textoParaElModelo(abierta.tarjeta)) : null;
    if (!fotos.length && cambio?.tipo === "confirmar" && !todasNombradas(abierta.tarjeta)) {
      // No card on screen yet, so no button to tap: the product question again, with its buttons.
      decirTodo(await repetirLaPregunta({ supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, abierta }));
    } else if (!fotos.length && cambio?.tipo === "confirmar") {
      // V3, owner's decision of 2026-12-28: «Solo el botón». The card stays open.
      decir({ body: T.TOCA_GUARDAR });
    } else if (cambio?.tipo === "otra_venta") {
      // A sale still at its product question has no card on screen, so no «Descartar» to tap: the
      // owner was told to discard it with nothing to discard it with (DEV, 2026-12-31). The
      // reminder's own button (`rec:`), handled on the screen like the card's.
      decir({
        body: T.OTRA_VENTA_ABIERTA,
        ...(abierta.draftId && !todasNombradas(abierta.tarjeta) ? { choices: [{ id: `rec:${abierta.draftId}:descartar`, title: T.DESCARTAR_BOTON }] } : {}),
      });
    } else if (fotos.length || cambio?.tipo === "cambio") {
      decirTodo(
        await seguirLaVenta({
          supabase: opts.supabase,
          ownerId: opts.ownerId,
          country: opts.country,
          now,
          abierta,
          venta: cambio?.tipo === "cambio" ? conMonedaEscrita(cambio.venta, texto) : null,
          fotos,
          pagoLeido,
          productoLeido,
        }),
      );
    } else if (cambio?.tipo === "sin_modelo") {
      decir({ body: T.SIN_MODELO_VENTA });
    } else if (cambio?.tipo === "pregunta" && abierta.tarjeta.lineas.some(sinNombrar) && !esPregunta(texto)) {
      // The card waits for a product's name and this names it (same as above, with a card started).
      decirTodo(
        await seguirLaVenta({ supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, abierta, venta: ventaDeUnNombre(texto), fotos, pagoLeido, productoLeido }),
      );
    } else if (cambio?.tipo === "pregunta") {
      await contestarPregunta(texto);
    } else {
      decir({ body: T.NO_ENTENDI_CAMBIO });
    }
  } else if (!fotos.length && texto && (pideAnular(texto) || pideCorregirGuardada(texto))) {
    // V18 (frame `2874:43510`): cancelling a saved sale, or correcting one, always goes through the
    // card «¿Anular esta venta?» and its button; this message alone deletes nothing.
    if (!opts.allows("transactions.delete")) decir({ body: T.ANULAR_SIN_PERMISO });
    else {
      const s = { supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, texto };
      decirTodo(pideAnular(texto) ? await proponerAnular(s) : await proponerCorreccion(s));
    }
  } else {
    const { intencion, modelo } = texto ? await entender(texto, await mensajeAnterior(opts.ownerId, opts.country, now, texto)) : { intencion: { tipo: "intencion_venta" as const }, modelo: "ninguno" };
    // «vendí unas vans en 70$ efectivo» with the model down came back «Cuéntame la venta», as if
    // nothing had been said (DEV, 2026-12-29). A bare «quiero registrar una venta» still gets it.
    const dijoAlgo = /\d/.test(texto) || texto.trim().split(/\s+/).length > 4;
    // A message with photos is a sale (D70), whatever its words were classified as.
    if (modelo === null && intencion.tipo === "intencion_venta" && dijoAlgo && !fotos.length) {
      decir({ body: T.SIN_MODELO_VENTA });
    } else if (isBusinessQuestion(intencion) && !fotos.length) {
      await contestarPregunta(texto, intencion);
    } else if (intencion.tipo === "venta" || fotos.length) {
      const dichos = await seguirLaVenta({
        supabase: opts.supabase,
        ownerId: opts.ownerId,
        country: opts.country,
        now,
        abierta: null,
        venta: intencion.tipo === "venta" ? conMonedaEscrita(intencion.venta, texto) : null,
        fotos,
        pagoLeido,
        productoLeido,
        lote: intencion.tipo === "venta" ? loteDelMensaje(intencion, texto) : undefined,
      });
      // V13: several sales are a card each. «¿Son dos ventas?» stays only for a message the model
      // counted as two without telling them apart.
      if (intencion.tipo === "venta" && intencion.masDeUna && !intencion.otras?.length) decir({ body: T.APP_DOS_VENTAS });
      decirTodo(dichos);
    } else if (intencion.tipo === "intencion_venta") {
      decir({ body: T.CUENTAME });
    } else {
      decir({ body: T.AYUDA_APP });
    }
  }

  async function contestarPregunta(pregunta: string, ya?: Awaited<ReturnType<typeof entender>>["intencion"]) {
    const intencion = ya ?? (await entender(pregunta, await mensajeAnterior(opts.ownerId, opts.country, now, pregunta))).intencion;
    if (!isBusinessQuestion(intencion)) {
      decir({ body: T.AYUDA_APP });
      return;
    }
    const usdEur = (await usdEurDecimalsByOwner(service))(opts.ownerId);
    const r = await answerBusinessQuestion(intencion, {
      country: opts.country,
      now,
      usdEur,
      allows: opts.allows,
      rows: () => businessRowsInApp(opts.supabase, opts.ownerId, opts.country),
      // The close's four rows, the Facturación cards' arithmetic for the span, read with the
      // session as Reportes reads them (`desgloseDelTramo` in reportes/actions.ts).
      breakdown: async (periodo) => {
        const span = spanOfPeriod(periodo, now, opts.country);
        return cargarFacturacion({
          supabase: opts.supabase,
          ownerId: opts.ownerId,
          rango: { desde: new Date(span.desdeUtc), hasta: new Date(Date.parse(span.hastaExclusivoUtc) - 1) },
          dosLibros: opts.country === "VE",
          soloTransacciones: true,
        });
      },
      sales: async (periodo) => {
        const cierre = await cargarCierreDelMesServidor(service, opts.ownerId, opts.country, spanOfPeriod(periodo, now, opts.country), usdEur);
        return T.respuestaConsulta({ periodo, cierre, country: opts.country, now, usdEur });
      },
      products: productSourcesInApp(opts.supabase, opts.ownerId, opts.country, usdEur, now),
    });
    // The source's button. B1's «Ver cierre del día» under a close is one of them since 2026-12-29;
    // turns saved before keep their `link: "cierre"`, which the chat still draws.
    decir({ body: r?.texto ?? T.NO_PUDE_NEGOCIO, choices: r?.fuente ? [opcionDeFuente(r.fuente)] : null });
    // V13's note: a card of the message left unsaved is reminded in the next answer.
    if (abierta?.tarjeta.lote) {
      const falta = await recordatorioDelLote({ supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now });
      if (falta) decir(falta);
    }
  }

  const guardados: Turno[] = [];
  for (const t of turnos) {
    await guardarTurno(service, opts.ownerId, opts.country, now, t);
    guardados.push({
      id: crypto.randomUUID(),
      at: now.toISOString(),
      role: t.role,
      source: t.source,
      body: t.body,
      photos: t.photos ?? null,
      draftId: t.draftId ?? null,
      link: t.link ?? null,
      choices: t.choices ?? null,
      venta: t.venta ?? null,
      tarjeta: t.tarjeta ?? null,
    });
  }
  return { ok: true, turnos: guardados, abrir };
}

/** V13: the message's other sales, as the card that starts them carries them; none for one sale. */
function loteDelMensaje(i: { otras?: VentaParaTarjeta[]; sobran?: number }, texto: string): Pick<Tarjeta, "lote" | "loteEnCurso"> | undefined {
  if (!i.otras?.length) return undefined;
  return {
    lote: { id: crypto.randomUUID(), n: 1, de: 1 + i.otras.length },
    loteEnCurso: { pendientes: i.otras.map((v) => conMonedaEscrita(v, texto)!), hechas: [], sobran: i.sobran ?? 0 },
  };
}

/** The open card for the model reading a correction: its rows, «Rótulo: valor» per line. */
function textoParaElModelo(t: import("@/lib/sales-chat/card").Tarjeta): string {
  return t.lineas
    .map((l, i) => `Producto ${i + 1}: ${l.nombre || l.dicho || "sin nombre"} × ${l.cantidad}${l.precio != null ? `, a ${l.precio} ${t.moneda} cada uno` : ""}${l.proveedor ? `, proveedor ${l.proveedor}` : ""}`)
    .concat([
      t.pago === "fiado" ? `Fiado a ${t.cliente?.name ?? t.clienteDicho ?? "sin cliente"}` : `De contado${t.pagos.length ? `: ${t.pagos.map((p) => (p.metodo ? methodLabel(p.metodo) : (p.dicho ?? "sin método"))).join(" + ")}` : ""}`,
      t.nota ? `Nota: ${t.nota}` : "",
    ])
    .filter(Boolean)
    .join("\n");
}

/** A button under a card (D48's price, the client) or V12's question, tapped. */
export async function contestarEnLaApp(opts: {
  ownerId: string;
  country: string | null;
  opcion: Opcion;
  supabase: SupabaseClient;
  now?: Date;
}): Promise<RespuestaApp> {
  const now = opts.now ?? new Date();
  const dichos =
    (await contestarAnular({ supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, id: opts.opcion.id })) ??
    (await contestarLaEspera({ supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, id: opts.opcion.id })) ??
    (await contestarEnLaTarjeta({ supabase: opts.supabase, ownerId: opts.ownerId, country: opts.country, now, id: opts.opcion.id }));
  if (!dichos) return { ok: false, error: T.NO_PUDE };
  const service = createServiceClient();
  const turnos: TurnoNuevo[] = [
    { role: "owner", source: "app", body: opts.opcion.title.slice(0, 40) },
    ...dichos.map((d) => ({ role: "assistant" as const, source: "app" as const, ...d })),
  ];
  const guardados: Turno[] = [];
  for (const t of turnos) {
    await guardarTurno(service, opts.ownerId, opts.country, now, t);
    guardados.push({
      id: crypto.randomUUID(),
      at: now.toISOString(),
      role: t.role,
      source: t.source,
      body: t.body,
      photos: null,
      draftId: t.draftId ?? null,
      link: t.link ?? null,
      choices: t.choices ?? null,
      venta: t.venta ?? null,
      tarjeta: t.tarjeta ?? null,
    });
  }
  return { ok: true, turnos: guardados, abrir: null };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// THE SALE THAT WAITS: the answers to «¿misma venta o venta nueva?» and to «¿Sumo los dos pagos o
// tomo uno?» (owner's decisions of 2026-12-29). The waiting draft is read with the owner's session
// (`my_sales_chat_draft` returns only his own, never a used one), so an id from the browser cannot
// reach another business's draft.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

type Sesion = { supabase: SupabaseClient; ownerId: string; country: string | null; now: Date };

function montoDeCaptura(c: PagoLeido): string {
  return c.moneda === "VES" ? formatBs(c.monto) : `${c.monto} ${c.moneda}`;
}

/** What the message said, read as a change to the open card (V2), when it said anything. */
async function loQueDijo(texto: string, abierta: VentaEnCurso | null) {
  if (!texto) return null;
  if (abierta) {
    const c = await entenderCambio(texto, textoParaElModelo(abierta.tarjeta));
    return c?.tipo === "cambio" ? conMonedaEscrita(c.venta, texto) : null;
  }
  const { intencion } = await entender(texto);
  return intencion.tipo === "venta" ? conMonedaEscrita(intencion.venta, texto) : null;
}

/** The waiting message, built as a card of its own (no card open any more). */
async function armarSola(s: Sesion, id: string, e: Espera): Promise<Dicho[]> {
  await retirar(s.supabase, id);
  return seguirLaVenta({ ...s, abierta: null, venta: await loQueDijo(e.texto, null), fotos: e.fotos, pagoLeido: e.pagoLeido, productoLeido: e.productoLeido });
}

async function contestarLaEspera(o: Sesion & { id: string }): Promise<Dicho[] | null> {
  // V13: «¿En la venta de María o en la de José?», answered. What waited goes to that card.
  const cual = /^cual:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(o.id);
  if (cual) {
    const e = await leerEspera(o.supabase, cual[1]);
    if (!e) return [{ body: T.YA_NO_ESPERA }];
    const b = await leerBorrador(o.supabase, cual[2]);
    if (!b?.tarjeta) return [{ body: T.YA_NO_ABIERTA }];
    const base = { draftId: cual[2], tarjeta: b.tarjeta };
    await retirar(o.supabase, cual[1]);
    return seguirLaVenta({ ...o, abierta: base, venta: await loQueDijo(e.texto, base), fotos: e.fotos, pagoLeido: e.pagoLeido, productoLeido: e.productoLeido });
  }
  const junta = /^junta:([0-9a-f-]{36}):(misma|nueva)$/.exec(o.id);
  const capt = /^capt:([0-9a-f-]{36}):(sumar|vieja|nueva)$/.exec(o.id);
  if (!junta && !capt) return null;
  const id = (junta ?? capt)![1];
  const e = await leerEspera(o.supabase, id);
  if (!e) return [{ body: T.YA_NO_ESPERA }];
  const abierta = await ventaEnCurso(o.supabase, o.ownerId, o.country, o.now);
  // The card above was saved or discarded meanwhile: what waited is a sale of its own.
  if (!abierta) return armarSola(o, id, e);

  if (junta?.[2] === "nueva") {
    // One sale waits at a time. A second one is not kept: it is said, and its draft goes.
    const otra = await esperaDeHoy(o.supabase, o.ownerId, o.country, o.now);
    if (otra && otra.id !== id) {
      await retirar(o.supabase, id);
      return [{ body: T.YA_HAY_UNA_EN_ESPERA }];
    }
    return [{ body: T.NUEVA_EN_ESPERA, draftId: id }];
  }

  const vieja = abierta.tarjeta.captura;
  if (junta && e.pagoLeido && vieja) {
    return [
      {
        body: T.dosCapturas(montoDeCaptura(vieja), montoDeCaptura(e.pagoLeido)),
        draftId: id,
        choices: [
          { id: `capt:${id}:sumar`, title: T.SUMAR_LOS_DOS },
          { id: `capt:${id}:vieja`, title: T.soloLaCaptura(montoDeCaptura(vieja)).slice(0, 24) },
          { id: `capt:${id}:nueva`, title: T.soloLaCaptura(montoDeCaptura(e.pagoLeido)).slice(0, 24) },
        ],
      },
    ];
  }

  let base = abierta;
  let fotos = e.fotos;
  let pagoLeido = e.pagoLeido;
  if (capt && e.pagoLeido && vieja) {
    const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(o.supabase, o.ownerId), librosYTasas(o.supabase, o.ownerId)]);
    const j = juntarCapturas(abierta.tarjeta, { fotos: e.fotos, pagoLeido: e.pagoLeido }, capt[2] as "sumar" | "vieja" | "nueva", libros.rates, usdEur);
    base = { draftId: abierta.draftId, tarjeta: j.base };
    fotos = j.fotos;
    pagoLeido = j.pagoLeido;
  }
  await retirar(o.supabase, id);
  return seguirLaVenta({
    ...o,
    abierta: base,
    venta: await loQueDijo(e.texto, base),
    fotos,
    pagoLeido,
    productoLeido: e.productoLeido,
  });
}

/**
 * After «Guardar venta» or «Descartar»: the sale left waiting by «Venta nueva», now alone. Nothing
 * when none waits, or when another card is still open.
 */
export async function armarLaQueEspera(s: Sesion): Promise<Dicho[]> {
  // V13: after one card of a message is saved or discarded, the ones left are reminded.
  const falta = await recordatorioDelLote(s);
  if (falta) return [falta];
  const e = await esperaDeHoy(s.supabase, s.ownerId, s.country, s.now);
  if (!e) return [];
  if (await ventaEnCurso(s.supabase, s.ownerId, s.country, s.now)) return [];
  return [{ body: T.LA_QUE_ESPERABA }, ...(await armarSola(s, e.id, e.espera))];
}

/**
 * Coming back to an unsaved card (owner's decision of 2026-12-29): «Dejaste esta venta sin guardar.
 * ¿La guardas o la descartas?», as the last turn. NOT STORED: drawn when the chat is opened and the
 * last turn is older than `VOLVER_MS`, so a reload a minute later does not repeat it, and it goes
 * when the card is saved or discarded. Its buttons are the card's own (`rec:` ids, handled on the
 * screen with «Guardar venta» and «Descartar»).
 */
const VOLVER_MS = 5 * 60 * 1000;
export async function recordatorioDeVenta(s: Sesion & { turnos: Turno[] }): Promise<Turno | null> {
  const ultimo = s.turnos[s.turnos.length - 1];
  if (!ultimo || s.now.getTime() - Date.parse(ultimo.at) < VOLVER_MS) return null;
  const card = [...s.turnos].reverse().find((t) => t.tarjeta?.estado === "abierta" && t.draftId);
  if (!card?.draftId || !card.tarjeta?.abierta) return null;
  const otra = await esperaDeHoy(s.supabase, s.ownerId, s.country, s.now);
  const listo = card.tarjeta.abierta.listo;
  return {
    id: `recordatorio-${card.draftId}`,
    at: s.now.toISOString(),
    role: "assistant",
    source: "app",
    body: T.ventaSinGuardar(Boolean(otra), listo),
    photos: null,
    draftId: null,
    link: null,
    choices: [
      ...(listo ? [{ id: `rec:${card.draftId}:guardar`, title: T.GUARDAR_VENTA_BOTON }] : []),
      { id: `rec:${card.draftId}:descartar`, title: T.DESCARTAR_BOTON },
    ],
    venta: null,
    tarjeta: null,
  };
}

/** Turns the server writes with no message of the owner (a saved or discarded card). */
export async function decirEnElChat(opts: { ownerId: string; country: string | null; dichos: Dicho[]; now?: Date }): Promise<Turno[]> {
  const now = opts.now ?? new Date();
  const service = createServiceClient();
  const out: Turno[] = [];
  for (const d of opts.dichos) {
    const t: TurnoNuevo = { role: "assistant", source: "app", ...d };
    await guardarTurno(service, opts.ownerId, opts.country, now, t);
    out.push({ id: crypto.randomUUID(), at: now.toISOString(), role: t.role, source: t.source, body: t.body, photos: null, draftId: t.draftId ?? null, link: t.link ?? null, choices: t.choices ?? null, venta: t.venta ?? null, tarjeta: t.tarjeta ?? null });
  }
  return out;
}

/**
 * The photos' addresses for an hour, only those in the owner's own chat folder (the bucket is
 * private). Returned as a map so a turn whose photo could not be signed still shows its text.
 */
export async function firmarFotos(ownerId: string, turnos: Turno[]): Promise<Record<string, string>> {
  return firmarRutas(ownerId, turnos.flatMap((t) => t.photos?.map((f) => f.path) ?? []));
}

/** Signs paths of the owner's chat folder only; anything else is dropped, never signed. */
export async function firmarRutas(ownerId: string, rutas: string[]): Promise<Record<string, string>> {
  const paths = rutas.filter((p) => p.startsWith(`${ownerId}/chat/`)).slice(0, 50);
  if (!paths.length) return {};
  const { data, error } = await createServiceClient().storage.from("attachments").createSignedUrls(paths, 60 * 60);
  if (error) console.error("[chat] fotos firmadas:", error.message);
  const out: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}

/** B7: «Venta registrada» with «Ver venta», then «Así vas hoy». Saved like every other turn. */
export async function contarVentaRegistrada(opts: {
  ownerId: string;
  country: string | null;
  cuerpo: string;
  /** The sale «Ver venta» opens; absent for a layaway (V17), which carries `apartado` instead. */
  venta?: NonNullable<Turno["venta"]> | null;
  /** V17: the layaway «Ver apartado» opens, in the chat's sheet, its arrow back to the chat. */
  apartado?: { id: string } | null;
  /** The card the sale came from (D85): the chat draws that card «Guardada». */
  draftId?: string | null;
  /** V4 says «Venta guardada.»; B7 said «Venta registrada». */
  titulo?: string;
  now?: Date;
}): Promise<Turno[]> {
  const now = opts.now ?? new Date();
  const service = createServiceClient();
  const nuevos: TurnoNuevo[] = [
    {
      role: "assistant",
      source: "app",
      body: `${opts.titulo ?? T.VENTA_REGISTRADA}\n${opts.cuerpo}`,
      // `link: "venta"` is what marks the card «Guardada» (`conSusTarjetas`); a layaway has no sale
      // to open, so its button is a plain link to the layaway.
      link: "venta",
      venta: opts.venta ?? null,
      draftId: opts.draftId ?? null,
      choices: opts.apartado ? [{ id: `ir:/apartados/${opts.apartado.id}`, title: T.VER_APARTADO, href: `/apartados/${opts.apartado.id}?desde=asistente` }] : null,
    },
  ];
  // A layaway is not a sale: «Así vas hoy» would say nothing about it.
  if (opts.apartado) {
    const service = createServiceClient();
    const out: Turno[] = [];
    for (const t of nuevos) {
      await guardarTurno(service, opts.ownerId, opts.country, now, t);
      out.push({ id: crypto.randomUUID(), at: now.toISOString(), role: t.role, source: t.source, body: t.body, photos: null, draftId: t.draftId ?? null, link: t.link ?? null, choices: t.choices ?? null, venta: null });
    }
    return out;
  }
  try {
    const usdEur = (await usdEurDecimalsByOwner(service))(opts.ownerId);
    const cierre = await cargarCierreDelMesServidor(service, opts.ownerId, opts.country, spanOfPeriod("hoy", now, opts.country), usdEur);
    nuevos.push({ role: "assistant", source: "app", body: T.asiVasHoy({ cierre, country: opts.country, now, usdEur }), link: "cierre" });
  } catch (e) {
    // The sale is saved either way; only the day's line is missing, and «Ver cierre del día» is
    // one tap away in Reportes.
    console.error("[chat] cierre tras la venta:", e instanceof Error ? e.message : e);
  }
  const out: Turno[] = [];
  for (const t of nuevos) {
    await guardarTurno(service, opts.ownerId, opts.country, now, t);
    out.push({ id: crypto.randomUUID(), at: now.toISOString(), role: t.role, source: t.source, body: t.body, photos: null, draftId: t.draftId ?? null, link: t.link ?? null, choices: null, venta: t.venta ?? null });
  }
  return out;
}

/**
 * Fills each sale turn's `fiadoId` with the charge that sale left, read with the OWNER'S client:
 * `movements` is not readable by the service role in production. One query for the whole day.
 */
export async function conSusFiados(supabase: SupabaseClient, turnos: Turno[]): Promise<Turno[]> {
  const ids = [...new Set(turnos.flatMap((t) => (t.venta ? [t.venta.saleId] : [])))];
  if (ids.length === 0) return turnos;
  const { data, error } = await supabase
    .from("movements")
    .select("id, sale_id")
    .in("sale_id", ids)
    .eq("type", "charge")
    .is("deleted_at", null);
  // Without it the link falls back to the sale's page, which is right for every cash sale.
  if (error) {
    console.error("[asistente] fiados de las ventas:", error.message);
    return turnos;
  }
  const fiadoDe = new Map((data ?? []).map((m) => [m.sale_id as string, m.id as string]));
  return turnos.map((t) => (t.venta ? { ...t, venta: { ...t.venta, fiadoId: fiadoDe.get(t.venta.saleId) ?? null } } : t));
}

/** A bare product name, as the sale's one product with nothing else said. */
function ventaDeUnNombre(texto: string): VentaParaTarjeta & { productos: { nombre: string; cantidad: null; precio: null; precioEs: null }[]; cliente: null; pago: null; metodo: null; moneda: null; nota: null } {
  return {
    productos: [{ nombre: texto.trim().replace(/[.!]+$/, "").slice(0, 120), cantidad: null, precio: null, precioEs: null }],
    cliente: null,
    pago: null,
    metodo: null,
    moneda: null,
    nota: null,
  };
}
