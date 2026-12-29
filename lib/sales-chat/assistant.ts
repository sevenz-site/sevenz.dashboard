import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { usdEurDecimalsByOwner } from "@/lib/money/owner-decimals";
import { cargarCierreDelMesServidor, hoyDelNegocio } from "@/lib/reports/cierre-del-mes";
import { entender, type VentaDicha } from "@/lib/sales-chat/understand";
import { leerFotos, type FotoTipo, type PagoLeido, type ProductoLeido } from "@/lib/sales-chat/photos";
import { spanOfPeriod, SIMBOLO } from "@/lib/sales-chat/periods";
import * as T from "@/lib/sales-chat/text";
import { answerBusinessQuestion, isBusinessQuestion } from "@/lib/sales-chat/business-answer";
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
export type Opcion = { id: string; title: string };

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
};

/** What the form opens with: the draft's id, «nueva» for the empty form, or nothing. */
export type Abrir = string | "nueva" | null;

/** The fields a draft carries for the form: what was said, plus the photos and what was read. */
export type CamposDelBorrador = VentaDicha & { fotos?: FotoDeVenta[]; pagoLeido?: PagoLeido | null; productoLeido?: ProductoLeido | null };

type TurnoNuevo = {
  role: Turno["role"];
  source: Turno["source"];
  body: string;
  photos?: FotoDeVenta[] | null;
  draftId?: string | null;
  link?: Turno["link"];
  choices?: Opcion[] | null;
  venta?: Turno["venta"];
};

export async function guardarTurno(service: Service, ownerId: string, country: string | null, now: Date, t: TurnoNuevo) {
  const { error } = await service.rpc("sales_chat_add_turn", {
    p_owner: ownerId,
    p_since: hoyDelNegocio(now, country).desdeUtc,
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

  let abrir: Abrir = null;
  const { intencion } = texto ? await entender(texto) : { intencion: { tipo: "intencion_venta" as const } };

  // A message with photos is a sale (D70), whatever its words were classified as.
  if (isBusinessQuestion(intencion) && !fotos.length) {
    const usdEur = (await usdEurDecimalsByOwner(service))(opts.ownerId);
    const body = await answerBusinessQuestion(intencion, {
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
    // «Ver cierre del día» under the two answers that quote a close, as B1 draws it.
    const conCierre = (intencion.tipo === "consulta" || intencion.tipo === "cobros") && opts.allows("reports.closings");
    decir({ body: body ?? T.NO_PUDE_NEGOCIO, link: conCierre && body !== T.NO_PUDE && body !== T.NO_PUDE_NEGOCIO ? "cierre" : null });
  } else if (intencion.tipo === "venta" || fotos.length) {
    const venta: VentaDicha =
      intencion.tipo === "venta"
        ? intencion.venta
        : { productos: [], cliente: null, pago: null, metodo: null, moneda: null, nota: null };
    const campos: CamposDelBorrador = { ...venta, fotos, pagoLeido, productoLeido };
    const dudoso = venta.productos.findIndex((p) => p.precioEs === "dudoso" && p.precio != null && (p.cantidad ?? 1) > 1);
    const { data: draftId, error } = await service.rpc("sales_chat_create_app_draft", {
      p_owner: opts.ownerId,
      p_fields: campos,
      p_pending: dudoso >= 0 ? { producto: dudoso } : null,
    });
    if (error || typeof draftId !== "string") {
      console.error("[chat] borrador:", error?.message);
      decir({ body: T.APP_FORMULARIO_VACIO, link: "registrar" });
      abrir = "nueva";
    } else {
      if (dudoso >= 0) {
        // D48, the same question as on WhatsApp: the form opens once it is answered.
        const q = T.preguntaPrecio(venta.productos[dudoso], SIMBOLO[venta.moneda ?? "USD"] ?? "$");
        decir({
          body: q.cuerpo,
          draftId,
          choices: [
            { id: `precio:${draftId}:total`, title: q.total },
            { id: `precio:${draftId}:unidad`, title: q.unidad },
          ],
        });
      } else {
        decir({
          body: intencion.tipo === "venta" && intencion.masDeUna ? T.APP_DOS_VENTAS : T.appVentaArmada(fotos.length, Boolean(texto)),
          draftId,
          link: "registrar",
        });
        abrir = draftId;
      }
    }
  } else if (intencion.tipo === "intencion_venta") {
    decir({ body: T.APP_FORMULARIO_VACIO, link: "registrar" });
    abrir = "nueva";
  } else {
    decir({ body: T.AYUDA_APP });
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
    });
  }
  return { ok: true, turnos: guardados, abrir };
}

/** D48 answered in the app: the reading goes into the draft and the form opens. */
export async function contestarPrecioEnLaApp(opts: {
  ownerId: string;
  country: string | null;
  opcion: Opcion;
  now?: Date;
}): Promise<RespuestaApp> {
  const now = opts.now ?? new Date();
  const m = /^precio:([0-9a-f-]{36}):(total|unidad)$/.exec(opts.opcion.id);
  if (!m) return { ok: false, error: T.NO_PUDE };
  const service = createServiceClient();
  const { data: answered, error } = await service.rpc("sales_chat_answer_price", {
    p_owner: opts.ownerId,
    p_draft: m[1],
    p_reading: m[2],
  });
  if (error) console.error("[chat] sales_chat_answer_price:", error.message);
  // An old question tapped again opens the form with the draft as it is, never a second reading.
  const abrir: Abrir = answered === true ? m[1] : "nueva";
  const turnos: TurnoNuevo[] = [
    { role: "owner", source: "app", body: opts.opcion.title.slice(0, 40) },
    { role: "assistant", source: "app", body: T.appVentaArmada(0), draftId: answered === true ? m[1] : null, link: "registrar" },
  ];
  const guardados: Turno[] = [];
  for (const t of turnos) {
    await guardarTurno(service, opts.ownerId, opts.country, now, t);
    guardados.push({ id: crypto.randomUUID(), at: now.toISOString(), role: t.role, source: t.source, body: t.body, photos: null, draftId: t.draftId ?? null, link: t.link ?? null, choices: null, venta: null });
  }
  return { ok: true, turnos: guardados, abrir };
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

/**
 * A photo added INSIDE the short form (D71): Sevenz labels it «Pago» or «Producto» and, when it is
 * a payment capture, reads it (D72), the same reading as a photo sent in the chat. Same caps as a
 * message, so the form cannot be used to call the model without limit.
 */
export async function leerFotosDelFormulario(opts: {
  ownerId: string;
  country: string | null;
  fotos: string[];
}): Promise<
  { ok: true; fotos: FotoDeVenta[]; pagoLeido: PagoLeido | null; productoLeido: ProductoLeido | null } | { ok: false; error: string }
> {
  const rutas = opts.fotos.filter((p) => /^[0-9a-f-]{36}\/chat\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/i.test(p) && p.startsWith(`${opts.ownerId}/`));
  if (!rutas.length || rutas.length !== opts.fotos.length || rutas.length > MAX_FOTOS) return { ok: false, error: T.APP_FOTOS_INVALIDAS };
  const service = createServiceClient();
  const sinCupo = await reclamarCupo(service, opts.ownerId, opts.country, new Date());
  if (sinCupo) return { ok: false, error: sinCupo };
  const imagenes = (await Promise.all(rutas.map((p) => descargar(service, p)))).filter((x) => x !== null);
  const leidas = imagenes.length === rutas.length ? await leerFotos(imagenes) : null;
  // Without a reading every photo stays «Producto»: the shopkeeper retags it with one tap, and a
  // payment capture wrongly taken as a product fills nothing in.
  return {
    ok: true,
    fotos: rutas.map((path, i) => ({ path, kind: leidas?.tipos[i] ?? "producto" })),
    pagoLeido: leidas?.pago ?? null,
    productoLeido: leidas?.producto ?? null,
  };
}

/** B7: «Venta registrada» with «Ver venta», then «Así vas hoy». Saved like every other turn. */
export async function contarVentaRegistrada(opts: {
  ownerId: string;
  country: string | null;
  cuerpo: string;
  venta: NonNullable<Turno["venta"]>;
  now?: Date;
}): Promise<Turno[]> {
  const now = opts.now ?? new Date();
  const service = createServiceClient();
  const nuevos: TurnoNuevo[] = [
    { role: "assistant", source: "app", body: `${T.VENTA_REGISTRADA}\n${opts.cuerpo}`, link: "venta", venta: opts.venta },
  ];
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
    out.push({ id: crypto.randomUUID(), at: now.toISOString(), role: t.role, source: t.source, body: t.body, photos: null, draftId: null, link: t.link ?? null, choices: null, venta: t.venta ?? null });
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
