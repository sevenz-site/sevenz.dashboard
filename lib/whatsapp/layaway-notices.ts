import { roundMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { createServiceClient } from "@/lib/supabase/service";
import { zonaDelNegocio } from "@/lib/format";
import { formatBs } from "@/lib/exchange-rate/format";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel, retentionPercentLabel } from "@/lib/layaways/percent";
import { parseSharedLayaways, type SharedLayaway } from "@/lib/layaways/shared";
import { daysBefore } from "@/lib/whatsapp/installment-notices";
import { enviarPlantilla } from "@/lib/whatsapp/kapso";
import { pushFailedClientNotice } from "@/lib/push/notices";
import { buttonSuffix, stampClientNotice } from "@/lib/whatsapp/client-notice-marker";

// THE LAYAWAY'S WHATSAPP NOTICES TO THE CLIENT (CT-186, stage 7). Owner's first version of
// 2026-11-30: T1, T3 and T4. All three approved by Meta and compared with
// `../docs/WHATSAPP-PLANTILLAS.md` on 2026-12-08; their parameter lists live in
// `qa/plantillas-esperadas.mjs` too.
//
//   layaway_created           T1, when the layaway is created (wizard or catalogue order)
//   layaway_ready_for_pickup  T3, with the payment that completes it in EVERY currency
//   layaway_installment_due   T4, before each installment, from the daily cron
//
// WHO RECEIVES THEM IS DECIDED IN THE DATABASE (migration 243): `layaway_notice_target` answers
// consent, phone, trash, a paused business, the shopkeeper's switch and the plan (Max or the
// trial) in one place, and the send gate checks the caps. This file only composes and sends.
//
// EVERY FIGURE COMES FROM THE CLIENT'S OWN LINK: the layaway is the object of
// `get_shared_layaways`, parsed by `parseSharedLayaways`, so «Falta para retirar» in a message is
// the figure the button opens (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en
// un componente»).
//
// SWITCHED OFF unless `WHATSAPP_CLIENT_NOTICES` is exactly `on`, like every client message
// (`recibo-cliente.ts` has the two reasons). A deploy turns nothing on.

export const TEMPLATE_LAYAWAY_CREATED = "layaway_created";
export const TEMPLATE_LAYAWAY_READY = "layaway_ready_for_pickup";
// _v2 since 2026-12-22: «• Monto a pagar:» instead of «• Cuota:», same variables (migration 292
// counts both names in the weekly cap).
export const TEMPLATE_LAYAWAY_INSTALLMENT_DUE = "layaway_installment_due_v2";

export type LayawayNoticeResult =
  | { estado: "enviado"; messageId: string | null }
  | { estado: "omitido"; motivo: string }
  | { estado: "fallido"; error: string };

type Currency = "USD" | "EUR" | "COP";

function clientNoticesEnabled(): boolean {
  return process.env.WHATSAPP_CLIENT_NOTICES === "on";
}

// ── Composing: pure, so the suite can feed it invented layaways ─────────────

const ORDER: Currency[] = ["USD", "EUR", "COP"];
const WORD: Record<Currency, string> = { USD: "dólares", EUR: "euros", COP: "pesos" };
// Half of each currency's smallest unit, and its rounding: 3 decimals for dollars and euros, 2 for
// pesos (owner's decision of 2026-12-17). A flat 0.005 would hide a $0,004 still owed.

const byOrder = <T extends { currency: string }>(rows: T[]) =>
  [...rows].sort((a, b) => (ORDER.indexOf(a.currency as Currency) + 1 || 99) - (ORDER.indexOf(b.currency as Currency) + 1 || 99));

export function money(amount: number, currency: string, usdEur: UsdEurDecimals): string {
  return formatPriceAmount(amount, currency as PriceCurrency, usdEur);
}

// «$60,00 y €15,00»; three as «a, b y c». A currency at zero is never written (the family's rule,
// «una moneda en cero no se escribe»): the caller filters before.
export function joinAmounts(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

// META REJECTS A PARAMETER WITH A LINE BREAK, A TAB OR MORE THAN FOUR SPACES IN A ROW, and it
// rejects the WHOLE message (W1). Product names are typed by shopkeepers, so they are cleaned
// here, not trusted.
export function cleanParam(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
}

// W1: «Zapatos deportivos (1), Medias (3)», on one line. Past `max` characters the rest becomes
// «y 3 más»: a long list would push the message over Meta's 1.024 characters, and what the
// client needs is to recognise the layaway, not an inventory. The link lists everything.
export function productsParam(lines: { name: string; quantity: number }[], max = 160): string {
  const items = lines.map((l) => `${cleanParam(l.name) || "Producto"} (${formatCantidad(l.quantity)})`);
  if (items.length === 0) return "—";
  let out = items[0];
  for (let i = 1; i < items.length; i++) {
    const next = `${out}, ${items[i]}`;
    const rest = items.length - i;
    if (next.length > max) return `${out} y ${rest} más`;
    out = next;
  }
  return out;
}

// «15 de enero», no year (the family's rule). A `YYYY-MM-DD` read as that calendar day, never
// shifted by a zone.
export function longDay(ymd: string): string {
  return new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${ymd.slice(0, 10)}T12:00:00Z`),
  );
}

// A payment as typed (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»): bolívares as
// written, with their equivalent in brackets, «Bs. 3.700,00 ($4,17)».
export function typedPayment(p: { currency: string; amount: number; entryCurrency: string | null; entryAmount: number | null }, usdEur: UsdEurDecimals): string {
  const own = money(p.amount, p.currency, usdEur);
  if (p.entryCurrency === "VES" && p.entryAmount != null) return `${formatBs(p.entryAmount)} (${own})`;
  return own;
}

export function totalOf(l: SharedLayaway, currency: string): number {
  return l.book.find((b) => b.currency === currency)?.total ?? 0;
}

// T1 «Abonado»: the initial payment, which is of one currency (D10b), with its % of THAT
// currency's total (CLAUDE.md, «En el apartado, todo monto va con su porcentaje»). Without one,
// «$0,00» in the layaway's first currency (W2: a parameter is never empty).
export function paidAtCreation(l: SharedLayaway): string {
  const { usdEur } = l;
  const initial = l.payments.find((p) => p.isInitial);
  if (!initial) {
    const first = byOrder(l.book)[0]?.currency ?? "USD";
    return money(0, first, usdEur);
  }
  const pct = percentLabel(initial.amount, totalOf(l, initial.currency));
  return `${typedPayment(initial, usdEur)}, el ${pct} del total en ${WORD[initial.currency as Currency] ?? "su moneda"}`;
}

// T1 «Si cancelas». The agreed retention, % of the TOTAL (decision B, CT-187), and never more
// than what the client paid: `cancel_layaway` caps it at what the business holds (238).
//   none          «te devuelven todo lo abonado»
//   same %        «el negocio retiene $6,00 y €1,50, el 10 % del total, nunca más de lo que hayas abonado»
//   different %   «el negocio retiene $6,00 (10 %) y €3,00 (20 %) del total, nunca más de lo que hayas abonado»
export function cancellationTerms(l: SharedLayaway): string {
  const { usdEur } = l;
  const kept = byOrder(l.retentions.filter((r) => r.amount > moneyTolerance(r.currency)));
  if (kept.length === 0) return "te devuelven todo lo abonado";
  // Exact, as the screens write it (owner's decision of 2026-12-10): «$0,145», never «$0,15».
  const withPct = kept.map((r) => ({ text: formatExactAmount(r.amount, r.currency as PriceCurrency, usdEur), pct: retentionPercentLabel(r, totalOf(l, r.currency)) }));
  const tail = "nunca más de lo que hayas abonado";
  if (new Set(withPct.map((x) => x.pct)).size === 1) {
    return `el negocio retiene ${joinAmounts(withPct.map((x) => x.text))}, el ${withPct[0].pct} del total, ${tail}`;
  }
  return `el negocio retiene ${joinAmounts(withPct.map((x) => `${x.text} (${x.pct})`))} del total, ${tail}`;
}

function bookAmounts(l: SharedLayaway, field: "total" | "paid" | "remaining"): string {
  const { usdEur } = l;
  const parts = byOrder(l.book)
    .filter((b) => b[field] > moneyTolerance(b.currency))
    .map((b) => money(b[field], b.currency, usdEur));
  // W2: never empty.
  return parts.length ? joinAmounts(parts) : money(0, byOrder(l.book)[0]?.currency ?? "USD", usdEur);
}

// The body parameters, in the APPROVED order. Meta rejects a whole message whose parameters it
// does not recognise; `qa/plantillas-esperadas.mjs` holds the same lists.
export function createdParams(l: SharedLayaway, ctx: { clientName: string; businessName: string; country: string | null }) {
  return [
    { nombre: "client_name", texto: cleanParam(ctx.clientName) },
    { nombre: "business_name", texto: cleanParam(ctx.businessName) },
    { nombre: "layaway_name", texto: layawayWords(ctx.country).lower },
    { nombre: "products", texto: productsParam(l.lines.filter((x) => !x.releasedAt)) },
    { nombre: "total", texto: bookAmounts(l, "total") },
    { nombre: "paid", texto: paidAtCreation(l) },
    { nombre: "deadline", texto: longDay(l.deadline) },
    { nombre: "cancellation_terms", texto: cancellationTerms(l) },
  ];
}

export function readyParams(
  l: SharedLayaway,
  paymentId: string | null,
  ctx: { clientName: string; businessName: string; country: string | null },
) {
  const { usdEur } = l;
  // The payment that completed it: the one the action just wrote, or the latest.
  const last =
    (paymentId ? l.payments.find((p) => p.id === paymentId) : undefined) ??
    [...l.payments].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  return [
    { nombre: "client_name", texto: cleanParam(ctx.clientName) },
    { nombre: "layaway_name", texto: layawayWords(ctx.country).lower },
    { nombre: "business_name", texto: cleanParam(ctx.businessName) },
    { nombre: "payment_amount", texto: last ? typedPayment(last, usdEur) : money(0, "USD", usdEur) },
    { nombre: "paid", texto: bookAmounts(l, "paid") },
    // What is still in the shop: an early delivery (D13) already took the rest.
    { nombre: "products", texto: productsParam(l.lines.filter((x) => !x.releasedAt && !x.deliveredAt)) },
  ];
}

// ── T1 and T3: fired by the shopkeeper's action ─────────────────────────────

type Target = {
  ok: boolean;
  reason?: string;
  owner_id: string;
  client_id: string;
  client_name: string;
  phone: string;
  business_name: string;
  country: string | null;
  share_token: string | null;
  layaway: unknown;
};

function businessDay(country: string | null, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zonaDelNegocio(country), year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

async function sendOne(
  layawayId: string,
  template: string,
  periodKey: string,
  reminder: boolean,
  build: (l: SharedLayaway, t: Target) => { nombre: string; texto: string }[] | string,
): Promise<LayawayNoticeResult> {
  if (!clientNoticesEnabled()) return { estado: "omitido", motivo: "desactivado" };
  const supabase = createServiceClient();

  const { data, error } = await supabase.rpc("layaway_notice_target", { p_layaway_id: layawayId });
  if (error) {
    console.error("[aviso de apartado] layaway_notice_target:", error.message);
    return { estado: "fallido", error: "No se pudo comprobar el apartado." };
  }
  const t = data as Target;
  if (!t?.ok) return { estado: "omitido", motivo: t?.reason ?? "desconocido" };

  const l = parseSharedLayaways([t.layaway], businessDay(t.country))?.[0];
  if (!l) return { estado: "fallido", error: "No se pudo leer el apartado." };

  // A string is a reason not to send, decided from the layaway itself.
  const body = build(l, t);
  if (typeof body === "string") return { estado: "omitido", motivo: body };

  // The button needs the client's link token; created if he never had one (CT-1), through the
  // function, never the table (migration 102).
  let token = t.share_token ?? "";
  if (token === "") {
    const { data: created, error: linkError } = await supabase.rpc("whatsapp_share_token_for_client", {
      p_client_id: t.client_id,
    });
    if (linkError || !created) {
      console.error("[aviso de apartado] no pude crear el enlace:", linkError?.message);
      return { estado: "fallido", error: "No se pudo preparar el enlace." };
    }
    token = created as string;
  }

  const { data: reservation, error: reservationError } = await supabase.rpc("whatsapp_send_begin", {
    p_owner_id: t.owner_id,
    p_template: template,
    p_period_key: periodKey,
    p_audience: "client",
    p_recipient: t.phone,
    p_client_id: t.client_id,
    p_layaway_id: layawayId,
    p_reminder: reminder,
  });
  if (reservationError) {
    console.error("[aviso de apartado] whatsapp_send_begin:", reservationError.message);
    return { estado: "fallido", error: "No se pudo reservar el turno de envío." };
  }
  const r = reservation as { id?: string; skip?: string };
  if (r.skip) return { estado: "omitido", motivo: r.skip };

  // MS-56: the marker that tells the bell this client opened his balance from THIS notice.
  const marker = await stampClientNotice(supabase, r.id, body);

  const sent = await enviarPlantilla({
    audience: "client",
    ownerId: t.owner_id,
    to: t.phone,
    plantilla: template,
    parametrosCuerpo: body,
    parametroBoton: { nombre: "share_token", texto: buttonSuffix(token, marker) },
  });

  await supabase.rpc("whatsapp_send_finish", {
    p_id: r.id,
    p_ok: sent.ok,
    p_provider_message_id: sent.ok ? sent.messageId : null,
    p_error: sent.ok ? null : sent.error,
    p_phone_number_id: sent.phoneNumberId,
  });

  if (!sent.ok) {
    console.error(`[aviso de apartado] ${template} falló para ${layawayId}:`, sent.error);
    // MS-5: same as the receipt's (lib/whatsapp/recibo-cliente.ts).
    if (marker) await pushFailedClientNotice(t.owner_id, "layaway", t.client_name);
    return { estado: "fallido", error: sent.error };
  }
  return { estado: "enviado", messageId: sent.messageId };
}

// T1. Once per layaway (the key is the layaway). Not a reminder: it confirms what the client just
// agreed at the counter, so the per-business cap of reminders does not hold it (decision of
// 2026-11-22 for the receipt, the same reason). If the initial payment already covers
// everything, T1 is the only message: the layaway is born paid and T3 never fires.
export async function sendLayawayCreated(layawayId: string): Promise<LayawayNoticeResult> {
  return sendOne(layawayId, TEMPLATE_LAYAWAY_CREATED, `apartado:${layawayId}:creado`, false, (l, t) => {
    if (l.status === "cancelled" || l.status === "delivered") return "apartado_cerrado";
    return createdParams(l, { clientName: t.client_name, businessName: t.business_name, country: t.country });
  });
}

// ── «Le enviamos a María el resumen por WhatsApp» (frame 2) ─────────────────
//
// The success screen may only say it when it is true. T1 leaves in `after()`, so when the screen
// renders the send may be done, half-way, or not started yet. Owner's go-ahead of 2026-12-08
// («Sí, complétalo»). The answer, in order:
//
//   1. The send log has T1 for this layaway: shown unless it failed (`ok === false`). `null` is a
//      reservation still waiting on Kapso, which is a message on its way. A reload days later
//      reads the same row, so the sentence stays true.
//   2. No row yet: only in the first two minutes after the layaway was created -- the send has not
//      reserved its turn yet -- and only if the database says it is going (`layaway_notice_target`,
//      the very check the send makes: consent, phone, plan, the switch, a paused account).
//   3. Anything else: nothing. A layaway from before stage 7, one whose client never accepted, or
//      one whose send failed draws no sentence at all.
//
// THE GAP THAT REMAINS, said so nobody rediscovers it: in cases 1 (`null`) and 2 the screen speaks
// before Kapso answers. If Kapso then refuses, the sentence was false for that one view; a reload
// takes it away. Waiting for Kapso instead would hold the shopkeeper's screen on WhatsApp, which
// is what `after()` exists to avoid.
export const JUST_CREATED_MS = 2 * 60 * 1000;

export function createdNoticeShows(input: {
  row: { ok: boolean | null } | null;
  justCreated: boolean;
  eligible: boolean;
}): boolean {
  if (input.row) return input.row.ok !== false;
  return input.justCreated && input.eligible;
}

export async function layawayCreatedNoticeShown(
  layawayId: string,
  ownerId: string,
  createdAt: string,
  now: Date = new Date(),
): Promise<boolean> {
  const supabase = createServiceClient();
  // Through a function, never the table: `whatsapp_sends` has no grant, so a direct read with
  // the service key works in dev and fails in production (migration 246, `qa:service-role`).
  const { data: status, error } = await supabase.rpc("whatsapp_send_status", {
    p_owner_id: ownerId,
    p_template: TEMPLATE_LAYAWAY_CREATED,
    p_period_key: `apartado:${layawayId}:creado`,
  });
  if (error) {
    console.error("[aviso de apartado] leer el envío de T1:", error.message);
    return false;
  }
  const sent = status as { found?: boolean; ok?: boolean | null } | null;
  const row = sent?.found ? { ok: sent.ok ?? null } : null;
  const justCreated = now.getTime() - new Date(createdAt).getTime() < JUST_CREATED_MS;
  if (row || !justCreated || !clientNoticesEnabled()) {
    return createdNoticeShows({ row: row ?? null, justCreated, eligible: false });
  }
  const { data, error: targetError } = await supabase.rpc("layaway_notice_target", { p_layaway_id: layawayId });
  if (targetError) {
    console.error("[aviso de apartado] layaway_notice_target:", targetError.message);
    return false;
  }
  return createdNoticeShows({ row: null, justCreated, eligible: (data as Target | null)?.ok === true });
}

// T3. Once per layaway. The action calls it only when `add_layaway_payment` answered
// `fully_paid`, which is every currency at once: a payment that completes the dollars and
// leaves euros does not fire it. Asked again here from the layaway itself, so a call from
// anywhere else cannot send «completaste el pago» to someone who has not.
export async function sendLayawayReady(layawayId: string, paymentId: string | null): Promise<LayawayNoticeResult> {
  return sendOne(layawayId, TEMPLATE_LAYAWAY_READY, `apartado:${layawayId}:listo`, false, (l, t) => {
    if (l.status !== "paid_to_deliver") return "no_esta_pagado";
    return readyParams(l, paymentId, { clientName: t.client_name, businessName: t.business_name, country: t.country });
  });
}

// ── T4: the daily cron ──────────────────────────────────────────────────────

export type LayawayCandidateRow = {
  layaway_id: string;
  owner_id: string;
  client_id: string;
  phone: string | null;
  business_name: string;
  country: string | null;
  ultimo_aviso: string | null;
  layaway: unknown;
};

export type PlannedLayawayNotice = {
  layawayId: string;
  ownerId: string;
  clientId: string;
  dueDay: string;
  params: { installment: string; business_name: string; due_date: string; installment_due: string; remaining: string; layaway_name: string };
};

const DAY_MS = 86_400_000;
function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/**
 * Who gets T4 today. Pure: no database, no clock of its own.
 *
 * SAME RULE AS THE FIADO'S `installment_due_soon` (owner's decision of 2026-11-30): N days
 * before the installment, N = clamp(round(term ÷ installments × 0,25), 1, 7), the term counted
 * from the day the layaway was created to its deadline, in the business's zone. Only an
 * installment that `installmentStatuses` does not paint «Pagado», so a client who paid ahead
 * gets nothing. One per phone and business per week, counted with the fiado's notices
 * (`ultimo_aviso` covers both families, migration 243); within the group, the earliest due.
 */
export function planLayawayInstallmentNotices(
  rows: LayawayCandidateRow[],
  now: Date,
): { notices: PlannedLayawayNotice[]; heldByWeeklyCap: number; heldBySharedPhone: number } {
  const byRecipient = new Map<string, (PlannedLayawayNotice & { createdAt: string })[]>();
  const lastNotice = new Map<string, { at: string | null; today: string; country: string | null }>();

  for (const r of rows) {
    const today = businessDay(r.country, now);
    const key = r.phone ? `${r.owner_id}:${r.phone}` : `client:${r.client_id}`;
    const l = parseSharedLayaways([r.layaway], today)?.[0];
    const prev = lastNotice.get(key);
    const at = !prev?.at ? r.ultimo_aviso : !r.ultimo_aviso ? prev.at : Date.parse(r.ultimo_aviso) > Date.parse(prev.at) ? r.ultimo_aviso : prev.at;
    lastNotice.set(key, { at, today, country: r.country });
    if (!l || l.status === "cancelled" || l.status === "delivered" || l.status === "paid_to_deliver") continue;

    const { usdEur } = l;
    const rowsOfDates = l.installmentRows;
    const n = rowsOfDates.length;
    if (n === 0) continue;
    const created = businessDay(r.country, new Date(l.createdAt));
    const term = Math.max(1, daysBetween(created, l.deadline.slice(0, 10)));
    const before = daysBefore(term, n);

    for (const row of rowsOfDates) {
      if (row.status === "paid") continue;
      const missing = byOrder(row.parts.filter((p) => p.missing > moneyTolerance(p.currency)));
      if (missing.length === 0) continue;
      if (addDays(row.dueDate, -before) !== today) continue;
      const list = byRecipient.get(key) ?? [];
      list.push({
        layawayId: l.id,
        ownerId: r.owner_id,
        clientId: r.client_id,
        dueDay: row.dueDate,
        createdAt: l.createdAt,
        params: {
          installment: n === 1 ? "pago" : `cuota ${row.position} de ${n}`,
          business_name: cleanParam(r.business_name),
          due_date: longDay(row.dueDate),
          installment_due: joinAmounts(missing.map((p) => money(roundMoney(p.missing, p.currency, usdEur), p.currency, usdEur))),
          remaining: bookAmounts(l, "remaining"),
          layaway_name: layawayWords(r.country).lower,
        },
      });
      byRecipient.set(key, list);
    }
  }

  const notices: PlannedLayawayNotice[] = [];
  let heldByWeeklyCap = 0;
  let heldBySharedPhone = 0;
  for (const [key, list] of byRecipient) {
    const last = lastNotice.get(key);
    if (last?.at) {
      // Calendar days of the business, like the fiado's: a notice last Monday blocks until this
      // Monday, whatever minute the cron ran each time.
      if (daysBetween(businessDay(last.country, new Date(last.at)), last.today) < 7) {
        heldByWeeklyCap++;
        continue;
      }
    }
    list.sort((a, b) => a.dueDay.localeCompare(b.dueDay) || a.createdAt.localeCompare(b.createdAt));
    const { createdAt: _c, ...chosen } = list[0];
    void _c;
    notices.push(chosen);
    heldBySharedPhone += list.length - 1;
  }
  return { notices, heldByWeeklyCap, heldBySharedPhone };
}

export type LayawayNoticesSummary = { candidatos: number; enviados: number; omitidos: Record<string, number>; fallidos: number };

// Never throws: it runs inside the WhatsApp cron after the fiado's notices, and a failure here
// must not cost the heartbeat or anything sent before it.
export async function sendLayawayInstallmentNotices(now: Date = new Date()): Promise<LayawayNoticesSummary> {
  const summary: LayawayNoticesSummary = { candidatos: 0, enviados: 0, omitidos: {}, fallidos: 0 };
  const skip = (reason: string, n = 1) => {
    if (n > 0) summary.omitidos[reason] = (summary.omitidos[reason] ?? 0) + n;
  };
  if (!clientNoticesEnabled()) {
    skip("desactivado");
    return summary;
  }
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("whatsapp_layaway_cuotas_candidatas");
    if (error) {
      // Before migration 243 the function does not exist: logged, nothing sent, the cron goes on.
      console.error("[avisos de cuota del apartado] candidatos:", error.message);
      summary.fallidos++;
      return summary;
    }
    const plan = planLayawayInstallmentNotices((data ?? []) as LayawayCandidateRow[], now);
    summary.candidatos = plan.notices.length;
    skip("tope_semanal", plan.heldByWeeklyCap);
    skip("mismo_numero", plan.heldBySharedPhone);

    for (const n of plan.notices) {
      const r = await sendOne(
        n.layawayId,
        TEMPLATE_LAYAWAY_INSTALLMENT_DUE,
        `apartado:${n.layawayId}:cuota:${n.dueDay}`,
        // A reminder for the gate: the cap of 20 per business per day applies (MS-27).
        true,
        (_l, t) => [
          { nombre: "client_name", texto: cleanParam(t.client_name) },
          { nombre: "installment", texto: n.params.installment },
          { nombre: "layaway_name", texto: n.params.layaway_name },
          { nombre: "business_name", texto: n.params.business_name },
          { nombre: "due_date", texto: n.params.due_date },
          { nombre: "installment_due", texto: n.params.installment_due },
          { nombre: "remaining", texto: n.params.remaining },
        ],
      );
      if (r.estado === "enviado") summary.enviados++;
      else if (r.estado === "omitido") skip(r.motivo);
      else summary.fallidos++;
    }
  } catch (e) {
    console.error("[avisos de cuota del apartado]", e instanceof Error ? e.message : e);
    summary.fallidos++;
  }
  return summary;
}
