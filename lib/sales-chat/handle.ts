import "server-only";
import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";
import { chatPhoneNumberIds, sendChatReply, type ChatReply } from "@/lib/whatsapp/kapso";
import { usdEurDecimalsByOwner } from "@/lib/money/owner-decimals";
import { cargarCierreDelMesServidor, hoyDelNegocio } from "@/lib/reports/cierre-del-mes";
import { spanOfPeriod, SIMBOLO } from "@/lib/sales-chat/periods";
import { guardarTurno, opcionDeFuente, type Opcion } from "@/lib/sales-chat/assistant";
import { teamPlan } from "@/lib/team/plan";
import { siteUrl } from "@/lib/site-url";
import { entender, type Periodo } from "@/lib/sales-chat/understand";
import type { Inbound } from "@/lib/sales-chat/webhook";
import * as T from "@/lib/sales-chat/text";
import { answerBusinessQuestion, isBusinessQuestion } from "@/lib/sales-chat/business-answer";
import { businessRowsForChat } from "@/lib/sales-chat/business-read";

// ONE INBOUND MESSAGE, START TO END (MS-58). Called by /api/whatsapp/chat after it answered
// Kapso, so nothing here can make Kapso retry.
//
// THE ORDER MATTERS, and each step says why:
//   1. Which number it came in on. Only the two the chat may answer from (kapso.ts).
//   2. Who wrote. An owner by `owners.whatsapp`, read on every message so a changed number is
//      followed at once (plan §4). No owner: one fixed line, with a cap per sender, and the
//      model is never called for a stranger.
//   3. Which business, when the number is shared (D18, frame C4).
//   4. The plan: trial, Pro or Max (D6, D17).
//   5. Buttons first (they never count, D49), then text, recorded BEFORE the model is called
//      so a Kapso retry of a slow message is a duplicate and costs nothing.

export const PREGUNTAS_POR_DIA = 7;
// A number that is no owner's gets the line at most this many times a day. Past that, silence:
// each reply is a message from the owners' number to someone who did not ask for it.
const DESCONOCIDO_POR_DIA = 2;

type Owner = {
  id: string;
  business_name: string | null;
  country: string | null;
  sales_greeting_stopped_at: string | null;
  sales_greeting_offered_at: string | null;
  chosen: boolean;
};

type Service = ReturnType<typeof createServiceClient>;


function hashPhone(phone: string): string {
  return createHash("sha256").update(`sales-chat:${phone}`).digest("hex").slice(0, 32);
}

function linkToAssistant(params?: Record<string, string>): string {
  const u = new URL("/asistente", siteUrl());
  for (const [k, v] of Object.entries(params ?? {})) u.searchParams.set(k, v);
  return u.toString();
}

async function record(
  service: Service,
  msg: Inbound,
  owner: Owner | null,
  kind: string,
  counts: boolean,
  now: Date,
): Promise<{ kind: string; duplicate: boolean; used: number } | null> {
  const { data, error } = await service
    .rpc("record_sales_chat_message", {
      p_wamid: msg.wamid,
      p_owner: owner?.id ?? null,
      p_kind: kind,
      p_counts: counts,
      p_since: hoyDelNegocio(now, owner?.country ?? null).desdeUtc,
      p_limit: PREGUNTAS_POR_DIA,
    })
    .single<{ written_kind: string | null; used: number; duplicate: boolean }>();
  if (error || !data) {
    console.error("[chat] record_sales_chat_message:", error?.message);
    return null;
  }
  return { kind: data.written_kind ?? kind, duplicate: data.duplicate, used: Number(data.used ?? 0) };
}

// EVERY READ AND WRITE GOES THROUGH A FUNCTION (migration 301): production gives the service
// role no SELECT on the businesses' tables, so a direct `.from()` here would work in dev and
// fail there in silence. `qa:service-role` fails on one.
async function mark(service: Service, wamid: string, patch: { kind?: string; replied?: boolean; error?: string | null }) {
  const { error } = await service.rpc("sales_chat_mark_message", {
    p_wamid: wamid,
    p_kind: patch.kind ?? null,
    p_replied: patch.replied ?? null,
    p_error: patch.error ?? null,
  });
  if (error) console.error("[chat] sales_chat_mark_message:", error.message);
}

export type Outcome = { kind: string; replied: boolean; ownerId: string | null };

export async function handleInbound(msg: Inbound, now = new Date()): Promise<Outcome> {
  let known: Owner | null = null;
  const out = (kind: string, replied: boolean): Outcome => ({ kind, replied, ownerId: known?.id ?? null });
  if (!chatPhoneNumberIds().includes(msg.phoneNumberId)) return out("wrong_number", false);
  const service = createServiceClient();
  const replies: ChatReply[] = [];
  // D68: once the owner is known and in the plan, what was said and answered goes into the
  // day's conversation the assistant of Sevenz shows. Before that (a stranger, a free plan) the
  // words are not kept.
  let remember: Owner | null = null;
  const send = async (): Promise<boolean> => {
    if (remember) {
      const who = remember;
      const said = msg.text.trim();
      if (said) await guardarTurno(service, who.id, who.country, now, { role: "owner", source: "whatsapp", body: said });
      for (const reply of replies) {
        const draft = reply.kind === "link" ? /[?&]venta=([0-9a-f-]{36})/.exec(reply.url)?.[1] ?? null : null;
        await guardarTurno(service, who.id, who.country, now, {
          role: "assistant",
          source: "whatsapp",
          body: reply.body,
          draftId: draft,
          link: reply.kind === "link" && reply.url.includes("venta=") ? "registrar" : null,
          choices: reply.kind === "buttons" ? reply.buttons : reply.kind === "link" && reply.enLaApp ? [reply.enLaApp as Opcion] : null,
        });
      }
    }
    for (const reply of replies) {
      const r = await sendChatReply({ phoneNumberId: msg.phoneNumberId, to: msg.from, reply });
      if (!r.ok) {
        console.error("[chat] envío:", r.error);
        await mark(service, msg.wamid, { replied: false, error: r.error.slice(0, 300) });
        return false;
      }
    }
    await mark(service, msg.wamid, { replied: true });
    return true;
  };

  // 2. Who wrote. `whatsapp` is stored as digits with the country code; a stray «+» is allowed.
  const { data: found, error: ownerError } = await service.rpc("sales_chat_owners_by_phone", { p_phone: msg.from });
  if (ownerError) {
    // Not knowing who wrote is not «you are nobody»: say it could not look, never the stranger line.
    console.error("[chat] owners:", ownerError.message);
    const r = await record(service, msg, null, "failed", false, now);
    if (!r || r.duplicate) return out("failed", false);
    replies.push({ kind: "text", body: T.NO_PUDE });
    return out("failed", await send());
  }
  const owners = (found ?? []) as Owner[];

  if (!owners.length) {
    const r = await record(service, msg, null, "unknown_number", false, now);
    if (!r || r.duplicate) return out("unknown_number", false);
    const { data: allowed } = await service.rpc("claim_rate_limit_quota", {
      p_key: `sales_chat_unknown:${hashPhone(msg.from)}`,
      p_limit: DESCONOCIDO_POR_DIA,
      p_window_seconds: 86_400,
    });
    if (allowed !== true) return out("unknown_number", false);
    replies.push({ kind: "text", body: T.NUMERO_DESCONOCIDO });
    return out("unknown_number", await send());
  }

  // 3. Which business.
  let owner: Owner | null = owners.length === 1 ? owners[0] : null;
  let justChose = false;
  if (!owner) {
    owner = owners.find((o) => o.chosen) ?? null;
    if (!owner) {
      const n = Number(msg.text.trim());
      if (Number.isInteger(n) && n >= 1 && n <= owners.length) {
        owner = owners[n - 1];
        const { error } = await service.rpc("sales_chat_choose_business", { p_phone: msg.from, p_owner: owner.id });
        if (error) console.error("[chat] sales_chat_choose_business:", error.message);
        justChose = true;
      } else {
        const r = await record(service, msg, null, "choose_business", false, now);
        if (!r || r.duplicate) return out("choose_business", false);
        replies.push({ kind: "text", body: T.preguntaNegocio(owners.map((o) => o.business_name?.trim() || "Mi negocio")) });
        return out("choose_business", await send());
      }
    }
  }
  known = owner;
  const nombre = owners.length > 1 ? owner.business_name?.trim() || "Mi negocio" : null;

  // 4. The plan.
  const plan = await teamPlan(owner.id).catch(() => null);
  if (!plan || !["trial", "pro", "max"].includes(plan.kind)) {
    const r = await record(service, msg, owner, "not_in_plan", false, now);
    if (!r || r.duplicate) return out("not_in_plan", false);
    replies.push({ kind: "text", body: T.FUERA_DEL_PLAN });
    return out("not_in_plan", await send());
  }

  remember = owner;
  const usdEur = (await usdEurDecimalsByOwner(service))(owner.id);
  const answerQuestion = async (periodo: Periodo): Promise<void> => {
    const cierre = await cargarCierreDelMesServidor(service, owner!.id, owner!.country, spanOfPeriod(periodo, now, owner!.country), usdEur);
    replies.push({ kind: "text", body: T.respuestaConsulta({ periodo, cierre, country: owner!.country, now, usdEur, negocio: nombre }) });
  };

  // The shared number's choice: C4 answers today's figures, what the frame shows.
  if (justChose) {
    const r = await record(service, msg, owner, "choose_business", false, now);
    if (!r || r.duplicate) return out("choose_business", false);
    try {
      await answerQuestion("hoy");
    } catch (e) {
      console.error("[chat] cierre:", e instanceof Error ? e.message : e);
      replies.push({ kind: "text", body: T.NO_PUDE });
    }
    return out("choose_business", await send());
  }

  // 5a. Buttons. Ours carry an id we set; a template's quick reply carries its payload or title.
  const button = msg.buttonId ?? "";
  if (button === "stop_greeting" || button === "Detener recordatorio") {
    const r = await record(service, msg, owner, "stop_greeting", false, now);
    if (!r || r.duplicate) return out("stop_greeting", false);
    await setGreeting(service, owner.id, true);
    replies.push({ kind: "text", body: T.RECORDATORIO_DETENIDO });
    return out("stop_greeting", await send());
  }
  if (button === "greeting_yes" || button === "greeting_no") {
    const r = await record(service, msg, owner, button, false, now);
    if (!r || r.duplicate) return out(button, false);
    if (button === "greeting_yes") await setGreeting(service, owner.id, false);
    replies.push({ kind: "text", body: button === "greeting_yes" ? T.REACTIVADO : T.NO_REACTIVADO });
    return out(button, await send());
  }
  const precio = /^precio:([0-9a-f-]{36}):(total|unidad)$/.exec(button);
  if (precio) {
    const r = await record(service, msg, owner, "clarification", false, now);
    if (!r || r.duplicate) return out("clarification", false);
    // An old message tapped again, or someone else's draft: the button still opens the form,
    // empty, rather than one filled with a reading nobody confirmed.
    const { data: answered, error } = await service.rpc("sales_chat_answer_price", {
      p_owner: owner.id,
      p_draft: precio[1],
      p_reading: precio[2],
    });
    if (error) console.error("[chat] sales_chat_answer_price:", error.message);
    const venta = answered === true ? precio[1] : "nueva";
    replies.push({ kind: "link", body: T.VENTA_CON_BOTON, buttonText: T.BOTON_REGISTRAR, url: linkToAssistant({ venta }) });
    await maybeOffer(service, owner, replies);
    return out("clarification", await send());
  }

  if (msg.unsupported || !msg.text.trim()) {
    const r = await record(service, msg, owner, "unsupported", false, now);
    if (!r || r.duplicate) return out("unsupported", false);
    replies.push({ kind: "text", body: T.SOLO_TEXTO });
    return out("unsupported", await send());
  }

  // 5b. Text. Recorded as a counting message first; its kind is corrected once understood.
  const r = await record(service, msg, owner, "other", true, now);
  if (!r || r.duplicate) return out("duplicate", false);
  if (r.kind === "limit_reached") {
    replies.push({ kind: "link", body: T.LIMITE_ALCANZADO, buttonText: T.BOTON_ASISTENTE, url: linkToAssistant() });
    return out("limit_reached", await send());
  }

  // D80 (2026-12-28): every answer to a counted question ends saying how many are left today,
  // and that the assistant of Sevenz has more. Added to the ANSWER (the first reply), not to the
  // reactivation offer that may follow it in a message of its own (D60).
  const quedan = PREGUNTAS_POR_DIA - r.used;
  const sendCounted = async (): Promise<boolean> => {
    const answer = replies[0];
    if (answer) answer.body = `${answer.body}\n\n${T.consultasRestantes(quedan)}`;
    return send();
  };

  const { intencion } = await entender(msg.text);

  // D78 and D80: the same questions as inside Sevenz, answered from the same rows. The sender is
  // the owner (their number is `owners.whatsapp`), who holds every permission.
  if (isBusinessQuestion(intencion)) {
    await mark(service, msg.wamid, { kind: "question" });
    const respuesta = await answerBusinessQuestion(intencion, {
      country: owner.country,
      now,
      usdEur,
      allows: () => true,
      rows: () => businessRowsForChat(owner!.id),
      sales: async (periodo) => {
        const cierre = await cargarCierreDelMesServidor(service, owner!.id, owner!.country, spanOfPeriod(periodo, now, owner!.country), usdEur);
        return T.respuestaConsulta({ periodo, cierre, country: owner!.country, now, usdEur, negocio: nombre });
      },
      negocio: nombre,
    });
    if (respuesta === null) {
      // The close's four rows, products and orders cannot be read without a session yet: the
      // assistant has them.
      const enLaApp = intencion.tipo === "cobros" ? T.COBROS_EN_LA_APP : T.PRODUCTOS_EN_LA_APP;
      replies.push({ kind: "link", body: enLaApp, buttonText: T.BOTON_ASISTENTE, url: linkToAssistant() });
    } else if (respuesta.fuente && respuesta.texto.length <= 1000) {
      // The source's button (the owner's hard rule of 2026-12-29, `business-answer.ts`). A list
      // opens the assistant with its sheet open; a screen, that screen.
      const f = respuesta.fuente;
      const url =
        f.tipo === "lista"
          ? linkToAssistant({ lista: f.lista.tipo, ...(f.lista.tipo === "sin_pagar" ? { dias: String(f.lista.dias) } : {}) })
          : // V15's sheet lives only in the app (products are not read over WhatsApp yet): the chat.
            f.tipo === "ventas"
            ? linkToAssistant()
            : /^https:\/\//.test(f.href)
            ? f.href
            : new URL(f.href, siteUrl()).toString();
      replies.push({ kind: "link", body: respuesta.texto, buttonText: f.titulo, url, enLaApp: opcionDeFuente(f) });
    } else {
      // A failure or a missing permission has no source. A text over WhatsApp's 1024 characters
      // for an interactive body goes plain: only the Ayuda's steps get there, and they carry
      // their link in the text.
      replies.push({ kind: "text", body: respuesta.texto });
    }
    return out("question", await sendCounted());
  }

  if (intencion.tipo === "venta") {
    await mark(service, msg.wamid, { kind: "sale" });
    const dudoso = intencion.venta.productos.findIndex((p) => p.precioEs === "dudoso" && p.precio != null && (p.cantidad ?? 1) > 1);
    const { data: draftId, error: draftError } = await service.rpc("sales_chat_create_draft", {
      p_owner: owner.id,
      p_fields: intencion.venta,
      p_pending: dudoso >= 0 ? { producto: dudoso } : null,
    });
    const draft = typeof draftId === "string" ? { id: draftId } : null;
    if (draftError || !draft) {
      console.error("[chat] borrador:", draftError?.message);
      replies.push({ kind: "link", body: T.VENTA_CON_BOTON, buttonText: T.BOTON_REGISTRAR, url: linkToAssistant({ venta: "nueva" }) });
      return out("sale", await sendCounted());
    }
    if (dudoso >= 0) {
      // D48: ask before filling. The link comes with the answer.
      const p = intencion.venta.productos[dudoso];
      const q = T.preguntaPrecio(p, SIMBOLO[intencion.venta.moneda ?? "USD"] ?? "$");
      replies.push({
        kind: "buttons",
        body: q.cuerpo,
        buttons: [
          { id: `precio:${draft.id}:total`, title: q.total },
          { id: `precio:${draft.id}:unidad`, title: q.unidad },
        ],
      });
      return out("sale", await sendCounted());
    }
    replies.push({
      kind: "link",
      body: intencion.masDeUna ? T.DOS_VENTAS : T.VENTA_CON_BOTON,
      buttonText: T.BOTON_REGISTRAR,
      url: linkToAssistant({ venta: draft.id }),
    });
    await maybeOffer(service, owner, replies);
    return out("sale", await sendCounted());
  }

  if (intencion.tipo === "intencion_venta") {
    await mark(service, msg.wamid, { kind: "sale_intent" });
    replies.push({ kind: "link", body: T.VENTA_CON_BOTON, buttonText: T.BOTON_REGISTRAR, url: linkToAssistant({ venta: "nueva" }) });
    await maybeOffer(service, owner, replies);
    return out("sale_intent", await sendCounted());
  }

  replies.push({ kind: "text", body: T.AYUDA });
  return out("other", await sendCounted());
}

/**
 * D60 and D65: whoever stopped the greeting and writes a sale gets the offer to turn it back
 * on, at most once every seven days, in a message of its own after the link.
 */
async function maybeOffer(service: Service, owner: Owner, replies: ChatReply[]) {
  if (!owner.sales_greeting_stopped_at) return;
  // Due-or-not is decided and stamped in one statement, so two sales in the same second cannot
  // both carry the offer.
  const { data: due, error } = await service.rpc("sales_chat_claim_offer", { p_owner: owner.id });
  if (error) console.error("[chat] sales_chat_claim_offer:", error.message);
  if (due !== true) return;
  replies.push({
    kind: "buttons",
    body: T.OFERTA_REACTIVAR,
    buttons: [
      { id: "greeting_yes", title: T.BOTON_SI_REACTIVAR },
      { id: "greeting_no", title: T.BOTON_NO_REACTIVAR },
    ],
  });
}

async function setGreeting(service: Service, ownerId: string, stopped: boolean) {
  const { error } = await service.rpc("sales_chat_set_greeting", { p_owner: ownerId, p_stopped: stopped });
  if (error) console.error("[chat] sales_chat_set_greeting:", error.message);
}
