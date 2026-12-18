// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) -- reads .env.local.
//
// The layaway's three WhatsApp notices to the client (CT-186, stage 7):
// `layaway_created` (T1), `layaway_ready_for_pickup` (T3) and `layaway_installment_due` (T4),
// in lib/whatsapp/layaway-notices.ts and migration 243.
//
// NOTHING GOES TO KAPSO. `fetch` is intercepted and what Kapso WOULD have received is inspected.
//
// TWO PARTS:
//
//   A. THE TEXT AND THE DECISION, with invented layaways and a chosen «now». No database. Every
//      format rule of the family lives here: one line of products (W1), never an empty parameter
//      (W2), the amount typed in bolívares, each figure with its currency and its percentage, the
//      retention terms, «cuota 2 de 3» or «pago», «apartado» or «plan separe», the date without a
//      year, the window before an installment (the fiado's rule), the weekly cap shared with the
//      fiado's notices, and one notice per phone.
//
//   B. THE WHOLE PATH IN DEV: a real client and layaways written through the OWNER'S session,
//      migration 243's target and candidates, the send gate, the exact parameters and button,
//      the clients' number, idempotency, consent, the shopkeeper's switch, and that a fiado's
//      notice holds the layaway's that week. It WRITES in dev and deletes what it wrote, by id,
//      in the `finally`. It needs migration 243 in dev; check B0 says so if it is missing.
//
// Output is read by the owner, so it stays in Spanish.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { PLANTILLAS_ESPERADAS, problemaDelBoton, PHONE_ID_OWNERS, PHONE_ID_CLIENTS } from "./plantillas-esperadas.mjs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);
const DEV_REF = "vzqppwrwnmlbrxizskdh";
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
if (ref !== DEV_REF) {
  console.error(`ME NIEGO A CORRER. .env.local apunta a "${ref}", no a la rama dev (${DEV_REF}).`);
  process.exit(1);
}
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "KAPSO_API_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
  if (!env[k]) {
    console.error(`Falta ${k} en .env.local.`);
    process.exit(1);
  }
  process.env[k] = env[k];
}
process.env.WHATSAPP_CLIENT_NOTICES = "off";

const interceptados = [];
const fetchReal = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, init) => {
  if (String(url).includes("kapso.ai")) {
    interceptados.push({ ...JSON.parse(init.body), __url: String(url) });
    return new Response(JSON.stringify({ messages: [{ id: "qa-interceptado" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return fetchReal(url, init);
};

const N = await import("../lib/whatsapp/layaway-notices.ts");
const { parseSharedLayaways } = await import("../lib/layaways/shared.ts");
const S = await import("../lib/layaways/notices-setting.ts");
const { layawayDeliveredLabel } = await import("../lib/layaways/naming.ts");

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa: !!pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

// ── A. Invented layaways ────────────────────────────────────────────────────
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const linea = (name, quantity, unit_price, currency = "USD", extra = {}) => ({
  id: id(), name, quantity, unit_price, currency, tier: "retail", list_price: null, promo_percent: null,
  delivered_at: null, released_at: null, charged_amount: null, ...extra,
});
const pago = (currency, amount, extra = {}) => ({
  id: id(), currency, amount, entry_currency: currency, entry_amount: amount, payment_method: "cash",
  photo_path: null, description: null, is_initial: false, created_at: "2026-12-02T15:00:00Z", ...extra,
});
const apartado = (over = {}) => ({
  id: id(), transaction_code: "AP-QA", created_at: "2026-12-01T15:00:00Z", deadline: "2027-01-30",
  status: "open", cancelled_at: null, cancelled_by: null, lines: [], payments: [], installments: [],
  retentions: [], cancellations: [], ...over,
});
const parse = (raw, today = "2026-12-16") => parseSharedLayaways([raw], today)[0];
const ctxVE = { clientName: "María Pérez", businessName: "Bodega El Sol", country: "VE" };
const valor = (params, nombre) => params.find((p) => p.nombre === nombre)?.texto;

console.log("\n── A. El texto y la decisión, sin base de datos ──\n");

// A1-A3. Products: one line, cleaned, truncated.
{
  const l = parse(apartado({ lines: [linea("Zapatos deportivos", 1, 40), linea("Medias", 3, 5)] }));
  check("A1. productos en una línea: «Zapatos deportivos (1), Medias (3)»", N.productsParam(l.lines) === "Zapatos deportivos (1), Medias (3)", N.productsParam(l.lines));
  const sucio = N.productsParam([{ name: "Arroz\n  Mary\t1kg", quantity: 2 }]);
  check("A2. un salto de línea o un tabulador en el nombre se limpia (W1)", sucio === "Arroz Mary 1kg (2)", sucio);
  const muchos = Array.from({ length: 20 }, (_, i) => ({ name: `Producto número ${i + 1}`, quantity: 1 }));
  const corto = N.productsParam(muchos);
  check("A3. veinte productos se cortan con «y N más» y no pasan de ~170 caracteres", /y \d+ más$/.test(corto) && corto.length <= 175, `${corto.length} car.: …${corto.slice(-30)}`);
}

// A4-A6. «Abonado» at creation.
{
  const sin = parse(apartado({ lines: [linea("Zapatos", 1, 60)] }));
  check("A4. sin abono inicial, «Abonado» es «$0,000», nunca vacío (W2)", N.paidAtCreation(sin) === "$0,000", N.paidAtCreation(sin));
  const usd = parse(apartado({ lines: [linea("Zapatos", 1, 60)], payments: [pago("USD", 20, { is_initial: true })] }));
  check("A5. abono inicial de $20 sobre $60: «$20,000, el 33,3 % del total en dólares»", N.paidAtCreation(usd) === "$20,000, el 33,3 % del total en dólares", N.paidAtCreation(usd));
  const ves = parse(apartado({ lines: [linea("Zapatos", 1, 60)], payments: [pago("USD", 20, { is_initial: true, entry_currency: "VES", entry_amount: 17724.6 })] }));
  // Four decimals: the owner's rule of 2026-11-17 for every bolivar in the app, so the message reads like the screen.
  check("A6. abono tecleado en bolívares: sale lo tecleado (4 decimales, como la pantalla), y el equivalente entre paréntesis", N.paidAtCreation(ves) === "Bs. 17.724,6000 ($20,000), el 33,3 % del total en dólares", N.paidAtCreation(ves));
}

// A7. «Si cancelas».
{
  const lines = [linea("Zapatos", 1, 60), linea("Cartera", 1, 15, "EUR")];
  const nada = parse(apartado({ lines }));
  const igual = parse(apartado({ lines, retentions: [{ currency: "USD", amount: 6 }, { currency: "EUR", amount: 1.5 }] }));
  const distinto = parse(apartado({ lines, retentions: [{ currency: "USD", amount: 6 }, { currency: "EUR", amount: 3 }] }));
  check("A7a. sin retención: «te devuelven todo lo abonado»", N.cancellationTerms(nada) === "te devuelven todo lo abonado");
  check(
    "A7b. mismo % en las dos monedas: una sola cifra de %",
    N.cancellationTerms(igual) === "el negocio retiene $6,000 y €1,500, el 10 % del total, nunca más de lo que hayas abonado",
    N.cancellationTerms(igual),
  );
  check(
    "A7c. % distinto por moneda: cada monto con el suyo",
    N.cancellationTerms(distinto) === "el negocio retiene $6,000 (10 %) y €3,000 (20 %) del total, nunca más de lo que hayas abonado",
    N.cancellationTerms(distinto),
  );
  // The owner's case of 2026-12-10, in the message: $3,050 at 10 % keeps $0,310, which worked back
  // from the amount is 10,2 %. With the percentage `layaway_as_json` returns from migration 248 on,
  // the customer reads the 10 % that was agreed.
  const gustavo = [linea("Harina", 1, 1.6), linea("Arroz", 1, 1.45)];
  const acordado = parse(apartado({ lines: gustavo, retentions: [{ currency: "USD", amount: 0.31, percent: 10 }] }));
  check(
    "A7d. $0,310 de $3,050 acordado al 10 %: el mensaje dice «el 10 % del total», no 10,2 %",
    N.cancellationTerms(acordado) === "el negocio retiene $0,310, el 10 % del total, nunca más de lo que hayas abonado",
    N.cancellationTerms(acordado),
  );
}

// A8-A10. The whole T1 and T3 parameter lists.
{
  const raw = apartado({
    lines: [linea("Zapatos", 1, 60), linea("Cartera", 1, 15, "EUR")],
    payments: [pago("USD", 20, { is_initial: true })],
    retentions: [{ currency: "USD", amount: 6 }, { currency: "EUR", amount: 1.5 }],
  });
  const p1 = N.createdParams(parse(raw), ctxVE);
  check(
    "A8. T1 lleva sus 8 variables en el orden APROBADO por Meta",
    JSON.stringify(p1.map((p) => p.nombre)) === JSON.stringify(PLANTILLAS_ESPERADAS.layaway_created.cuerpo),
    p1.map((p) => p.nombre).join(","),
  );
  check("A8b. T1: total por moneda, «$60,000 y €15,000»; plazo «30 de enero»; «apartado»", valor(p1, "total") === "$60,000 y €15,000" && valor(p1, "deadline") === "30 de enero" && valor(p1, "layaway_name") === "apartado", `${valor(p1, "total")} · ${valor(p1, "deadline")} · ${valor(p1, "layaway_name")}`);

  // T3: the dollar line was delivered early, then everything paid with a payment in bolívares.
  const raw3 = apartado({
    lines: [linea("Zapatos", 1, 60, "USD", { delivered_at: "2026-12-05T15:00:00Z" }), linea("Cartera", 1, 15, "EUR")],
    payments: [pago("USD", 60), pago("EUR", 11.25), pago("EUR", 3.75, { id: "pago-final", entry_currency: "VES", entry_amount: 3700, created_at: "2026-12-10T15:00:00Z" })],
  });
  const l3 = parse(raw3);
  const p3 = N.readyParams(l3, "pago-final", ctxVE);
  check(
    "A9. T3 lleva sus 6 variables en el orden APROBADO",
    JSON.stringify(p3.map((p) => p.nombre)) === JSON.stringify(PLANTILLAS_ESPERADAS.layaway_ready_for_pickup.cuerpo),
  );
  check("A9b. T3: el abono que lo completó, como se tecleó: «Bs. 3.700,0000 (€3,750)»", valor(p3, "payment_amount") === "Bs. 3.700,0000 (€3,750)", valor(p3, "payment_amount"));
  check("A9c. T3: «Productos» solo lo que sigue en el negocio (lo entregado antes no)", valor(p3, "products") === "Cartera (1)", valor(p3, "products"));
  check("A9d. T3: «Abonado» por moneda, «$60,000 y €15,000»", valor(p3, "paid") === "$60,000 y €15,000", valor(p3, "paid"));
  check("A9e. y el apartado se lee «Pagado, por entregar», lo que pide T3 para salir", l3.status === "paid_to_deliver", l3.status);

  const todos = [...p1, ...p3];
  check("A10. ningún parámetro vacío ni con salto de línea, tabulador o 5 espacios (W1, W2)", todos.every((p) => p.texto && !/[\n\r\t]| {5,}/.test(p.texto)));

  const co = N.createdParams(parse(apartado({ lines: [linea("Tenis", 1, 120000, "COP")] })), { ...ctxVE, country: "CO" });
  check("A10b. un negocio colombiano dice «plan separe», y el total en pesos", valor(co, "layaway_name") === "plan separe" && /^\$\s?120\.000,00$/.test(valor(co, "total")), `${valor(co, "layaway_name")} · ${valor(co, "total")}`);
}

// A11-A18. T4: the window, the cap, the phone.
{
  // Created 2026-12-01, deadline 2027-01-30: 60 days, 3 installments → 20 days each → 5 days before.
  const cuotas = [
    { number: 1, due_date: "2026-12-21", currency: "USD", amount: 20 },
    { number: 2, due_date: "2027-01-10", currency: "USD", amount: 20 },
    { number: 3, due_date: "2027-01-30", currency: "USD", amount: 20 },
  ];
  const fila = (over = {}, layawayOver = {}) => ({
    layaway_id: "x", owner_id: "dueño-1", client_id: "cliente-1", phone: "584120000001",
    business_name: "Bodega El Sol", country: "VE", ultimo_aviso: null,
    layaway: apartado({ lines: [linea("Zapatos", 1, 60)], installments: cuotas, ...layawayOver }),
    ...over,
  });
  // Noon in Caracas.
  const el = (dia) => new Date(`${dia}T16:00:00Z`);

  const hoy = N.planLayawayInstallmentNotices([fila()], el("2026-12-16"));
  const a = hoy.notices[0];
  check("A11. 5 días antes de la cuota 1 sale el aviso (misma regla que el fiado)", hoy.notices.length === 1 && a.dueDay === "2026-12-21", JSON.stringify(a?.params));
  check(
    "A11b. «cuota 1 de 3», «21 de diciembre», falta $20,000, queda $60,000",
    a?.params.installment === "cuota 1 de 3" && a?.params.due_date === "21 de diciembre" && a?.params.installment_due === "$20,000" && a?.params.remaining === "$60,000",
    JSON.stringify(a?.params),
  );
  check("A12. el día antes y el día después de esa fecha no sale nada", N.planLayawayInstallmentNotices([fila()], el("2026-12-15")).notices.length === 0 && N.planLayawayInstallmentNotices([fila()], el("2026-12-17")).notices.length === 0);

  const pagada = N.planLayawayInstallmentNotices([fila({}, { payments: [pago("USD", 20)] })], el("2026-12-16"));
  check("A13. una cuota ya cubierta por un abono no avisa", pagada.notices.length === 0);
  const media = N.planLayawayInstallmentNotices([fila({}, { payments: [pago("USD", 5)] })], el("2026-12-16"));
  check("A13b. media cuota pagada: avisa lo que falta de ESA cuota, $15,000, y queda $55,000", media.notices[0]?.params.installment_due === "$15,000" && media.notices[0]?.params.remaining === "$55,000", JSON.stringify(media.notices[0]?.params));
  // $80 with $20 down: the three $20 installments are the $60 left AFTER the initial payment, as
  // `create_layaway` requires (`cuotas_no_cuadran`). Until 2026-12-09 this row used the $60
  // layaway above with a $20 initial payment on top, a calendar the database refuses; it passed
  // while installments were walked with «payments after the initial one» and broke once they
  // are walked with what is missing (`installment-status.ts`), which is the honest failure.
  const inicial = N.planLayawayInstallmentNotices(
    [fila({}, { lines: [linea("Zapatos", 1, 80)], payments: [pago("USD", 20, { is_initial: true })] })],
    el("2026-12-16"),
  );
  check(
    "A13c. el abono inicial NO cubre la cuota 1 (el calendario reparte lo que falta después de él)",
    inicial.notices.length === 1 && inicial.notices[0]?.params.installment_due === "$20,000" && inicial.notices[0]?.params.remaining === "$60,000",
    `${inicial.notices.length} aviso · ${JSON.stringify(inicial.notices[0]?.params ?? null)}`,
  );

  const tope = N.planLayawayInstallmentNotices([fila({ ultimo_aviso: "2026-12-13T14:00:00Z" })], el("2026-12-16"));
  check("A14. un aviso de cuota (de fiado o de apartado) hace 3 días: se espera (tope semanal compartido)", tope.notices.length === 0 && tope.heldByWeeklyCap === 1);
  const siete = N.planLayawayInstallmentNotices([fila({ ultimo_aviso: "2026-12-09T23:30:00Z" })], el("2026-12-16"));
  check("A14b. el aviso fue hace 7 días de calendario del negocio: ya puede salir", siete.notices.length === 1);

  const dos = N.planLayawayInstallmentNotices(
    [fila({ layaway_id: "a" }), fila({ layaway_id: "b", client_id: "cliente-2" }, { id: "otro", installments: cuotas.map((c) => ({ ...c, amount: c.amount })) })],
    el("2026-12-16"),
  );
  check("A15. dos apartados con el mismo teléfono y el mismo día: sale uno solo", dos.notices.length === 1 && dos.heldBySharedPhone === 1);

  const una = N.planLayawayInstallmentNotices(
    [fila({}, { deadline: "2026-12-21", installments: [{ number: 1, due_date: "2026-12-21", currency: "USD", amount: 60 }] })],
    // 20 days, one installment → 5 days before.
    el("2026-12-16"),
  );
  check("A16. con una sola cuota dice «pago», no «cuota 1 de 1»", una.notices[0]?.params.installment === "pago", una.notices[0]?.params.installment);

  const mixta = N.planLayawayInstallmentNotices(
    [fila({}, {
      lines: [linea("Zapatos", 1, 60), linea("Cartera", 1, 15, "EUR")],
      installments: [...cuotas, ...cuotas.map((c) => ({ ...c, currency: "EUR", amount: 5 }))],
    })],
    el("2026-12-16"),
  );
  check("A17. cuota en dos monedas: «$20,000 y €5,000», queda «$60,000 y €15,000»", mixta.notices[0]?.params.installment_due === "$20,000 y €5,000" && mixta.notices[0]?.params.remaining === "$60,000 y €15,000", JSON.stringify(mixta.notices[0]?.params));

  const pagado = N.planLayawayInstallmentNotices([fila({}, { payments: [pago("USD", 60)] })], el("2026-12-16"));
  const cancelado = N.planLayawayInstallmentNotices([fila({}, { status: "cancelled" })], el("2026-12-16"));
  check("A18. un apartado pagado entero o cancelado no recibe aviso de cuota", pagado.notices.length === 0 && cancelado.notices.length === 0);
}

// ── A'. The owner's switch and box (frames 1d-1g, 28-28c) and the delivery's title ────────────
{
  const st = (over = {}) => ({ plan: "max", switchedOn: true, trialEndsLabel: null, paused: false, ...over });
  check("A19. Max y encendidas: el pago dice «Ya tienes activas…» (1d)", S.layawayNoticesBox(st()) === "active");
  check("A20. prueba y encendidas: «…durante tu prueba gratis» (1e)", S.layawayNoticesBox(st({ plan: "trial" })) === "trial");
  check("A21. con el plan pero apagadas: la casilla sin marcar (1g)", S.layawayNoticesBox(st({ switchedOn: false })) === "off" && S.layawayNoticesBox(st({ plan: "trial", switchedOn: false })) === "off");
  check("A22. sin el plan: la casilla abre el aviso de Max (1f), aunque la columna diga true", S.layawayNoticesBox(st({ plan: "none" })) === "upsell" && S.layawayNoticesEffectiveOn(st({ plan: "none" })) === false);
  check("A23. cuenta pausada o sin leer: el pago no dibuja nada", S.layawayNoticesBox(st({ paused: true })) === null && S.layawayNoticesBox(null) === null);
  check("A24. el interruptor de Mi negocio: encendido solo con el plan y la columna", S.layawayNoticesEffectiveOn(st()) && !S.layawayNoticesEffectiveOn(st({ switchedOn: false })));
  // 23:59:59 of 31 Dec in Caracas is 03:59:59 UTC on 1 Jan: a UTC date would say «1 de enero».
  check("A25. la fecha de fin de la prueba se escribe en el día del negocio", S.trialEndsLabel("2027-01-01T03:59:59Z", "VE") === "31 de diciembre", S.trialEndsLabel("2027-01-01T03:59:59Z", "VE"));
  check("A26. la entrega se titula «Apartado entregado» / «Plan separe entregado»", layawayDeliveredLabel("VE") === "Apartado entregado" && layawayDeliveredLabel("CO") === "Plan separe entregado");
}

// ── A''. «Le enviamos a María el resumen por WhatsApp» (frame 2): only when it is true ─────────
{
  const sale = (row, justCreated, eligible) => N.createdNoticeShows({ row, justCreated, eligible });
  check("A27. T1 enviado (ok true) o en camino (ok null): la pantalla de éxito lo dice", sale({ ok: true }, false, false) && sale({ ok: null }, true, false));
  check("A28. T1 rechazado por Kapso (ok false): no lo dice, aunque el apartado sea nuevo", !sale({ ok: false }, true, true));
  check("A29. sin envío todavía y recién creado: lo dice solo si la base dice que va a salir", sale(null, true, true) && !sale(null, true, false));
  check("A30. sin envío y con más de dos minutos (apartado viejo, cliente sin aceptar): no lo dice", !sale(null, false, true));
}

// ── B. The whole path in dev ────────────────────────────────────────────────
console.log("\n── B. El camino entero en dev, con Kapso interceptado ──\n");

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

async function asOwner(ownerId) {
  const { data: u } = await admin.auth.admin.getUserById(ownerId);
  const { data: link, error: eL } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const { data: s, error: eV } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}

const MARK = "ZZ QA avisos apartado";
const TEL = "5841299243";
const inicio = new Date().toISOString();
const clientIds = [];
const productIds = [];
const layawayIds = [];
const phones = [];
const sendIds = [];
const saleIds = [];
let dueñoConInterruptor = null;

const dayIn = (tz, d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const cuerpoDe = (m) => (m?.template?.components ?? []).find((c) => c.type === "body")?.parameters ?? [];
const botonDe = (m) => (m?.template?.components ?? []).find((c) => c.type === "button");

try {
  const { error: e0 } = await admin.rpc("layaway_notices_blocked_reason", { p_owner: "00000000-0000-0000-0000-000000000000" });
  if (e0) {
    check("B0. la migración 243 está en dev", false, `falta: ${e0.message}`);
    throw new Error("sin_243");
  }
  check("B0. la migración 243 está en dev", true);

  // A VE owner who may send them (trial or Max, switch on, not paused).
  const { data: candidatos } = await admin.from("owners").select("id, business_name, layaway_whatsapp_notices").eq("country", "VE").order("created_at").limit(60);
  let dueño = null;
  const motivos = {};
  for (const o of candidatos ?? []) {
    const { data: m } = await admin.rpc("layaway_notices_blocked_reason", { p_owner: o.id });
    motivos[m ?? "ok"] = (motivos[m ?? "ok"] ?? 0) + 1;
    if (m === null && !dueño) dueño = o;
  }
  console.log(`   Motivos entre ${candidatos?.length ?? 0} dueños VE de dev: ${JSON.stringify(motivos)}`);
  if (!dueño) throw new Error("ningún dueño VE de dev puede mandar avisos de apartado (prueba o Max)");
  console.log(`   Dueño: ${dueño.business_name}\n`);
  const db = await asOwner(dueño.id);

  // Setup with the service key: two clients (one with consent, one without) and a product.
  const nuevoCliente = async (sufijo, tel, permiso) => {
    await admin.from("client_whatsapp_consents").delete().eq("phone", tel);
    const { data, error } = await admin.from("clients").insert({ owner_id: dueño.id, name: `${MARK} ${sufijo}`, whatsapp: tel }).select("id").single();
    if (error) throw new Error(`cliente: ${error.message}`);
    clientIds.push(data.id);
    phones.push(tel);
    if (permiso) {
      await admin.rpc("record_owner_declared_whatsapp_consent", { p_client_id: data.id, p_owner_id: dueño.id, p_consent_text: "QA apartado acepta.", p_source: "owner_movement_form" });
    }
    return data.id;
  };
  const conPermiso = await nuevoCliente("María", `${TEL}1`, true);
  const sinPermiso = await nuevoCliente("Pedro", `${TEL}2`, false);
  const { data: prod, error: eP } = await admin.from("products").insert({ owner_id: dueño.id, name: `${MARK} zapatos`, base_currency: "USD", price_retail: 60, stock_opening: 20 }).select("id").single();
  if (eP) throw new Error(`producto: ${eP.message}`);
  productIds.push(prod.id);

  const hoy = dayIn("America/Caracas");
  const crear = async (clientId, { cuotas, deadline, inicial = 20 }) => {
    const { data, error } = await db.rpc("create_layaway", {
      p_client_id: clientId,
      p_deadline: deadline,
      p_installments: cuotas.length,
      p_retentions: [{ currency: "USD", percent: 10, amount: 6 }],
      p_description: null,
      p_photo_path: null,
      p_catalog_order_id: null,
      p_lines: [{ product_id: prod.id, name: `${MARK} Zapatos deportivos`, quantity: 1, unit_price: 60, currency: "USD", tier: "retail" }],
      p_installment_rows: cuotas,
      p_initial_payment: inicial ? { currency: "USD", amount: inicial, entry_currency: "USD", entry_amount: inicial, payment_method: "cash" } : null,
    });
    if (error) throw new Error(`create_layaway: ${error.message}`);
    const id = data[0].layaway_id;
    layawayIds.push(id);
    return id;
  };
  const abonar = (layawayId, amount) =>
    db.rpc("add_layaway_payment", {
      p_layaway_id: layawayId, p_currency: "USD", p_amount: amount, p_entry_currency: "USD", p_entry_amount: amount,
      p_rate_used: null, p_payment_method: "cash", p_photo_path: null, p_description: null,
    });

  // ── T1 ──
  const ap1 = await crear(conPermiso, {
    deadline: addDays(hoy, 40),
    cuotas: [
      { number: 1, due_date: addDays(hoy, 20), currency: "USD", amount: 20 },
      { number: 2, due_date: addDays(hoy, 40), currency: "USD", amount: 20 },
    ],
  });

  const apagado = await N.sendLayawayCreated(ap1);
  check("B1. con WHATSAPP_CLIENT_NOTICES apagado no sale nada", apagado.estado === "omitido" && apagado.motivo === "desactivado" && interceptados.length === 0, JSON.stringify(apagado));
  process.env.WHATSAPP_CLIENT_NOTICES = "on";

  const r1 = await N.sendLayawayCreated(ap1);
  const m1 = interceptados.at(-1);
  check("B2. T1 sale al crear el apartado", r1.estado === "enviado" && m1?.template?.name === "layaway_created", JSON.stringify(r1));
  const p1 = cuerpoDe(m1);
  check(
    "B3. T1 lleva los nombres y el orden que aprobó Meta",
    JSON.stringify(p1.map((p) => p.parameter_name)) === JSON.stringify(PLANTILLAS_ESPERADAS.layaway_created.cuerpo),
    p1.map((p) => `${p.parameter_name}=${p.text}`).join(" | "),
  );
  const { data: link } = await admin.from("share_links").select("token").eq("client_id", conPermiso).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const boton1 = botonDe(m1);
  check("B4. el botón lleva el enlace del cliente, sin parameter_name", problemaDelBoton("layaway_created", boton1) === null && boton1?.parameters?.[0]?.text?.startsWith(`${link?.token}/w/`) && /\/w\/[A-Za-z0-9_-]{12}$/.test(boton1?.parameters?.[0]?.text ?? ""), problemaDelBoton("layaway_created", boton1) ?? `token ${link?.token}`);
  check("B5. sale por el número de CLIENTES", m1?.__url.includes(PHONE_ID_CLIENTS) && !m1?.__url.includes(PHONE_ID_OWNERS));
  check(
    "B6. T1 con los datos del apartado real: abonado $20,000 (33,3 %), retiene $6,000",
    p1.find((p) => p.parameter_name === "paid")?.text === "$20,000, el 33,3 % del total en dólares" &&
      p1.find((p) => p.parameter_name === "cancellation_terms")?.text === "el negocio retiene $6,000, el 10 % del total, nunca más de lo que hayas abonado",
  );
  const { data: fila1 } = await admin.from("whatsapp_sends").select("id, ok, reminder, client_id, audience").eq("period_key", `apartado:${ap1}:creado`).maybeSingle();
  if (fila1) sendIds.push(fila1.id);
  check("B7. queda en whatsapp_sends: cliente, no recordatorio, ok", fila1?.ok === true && fila1?.reminder === false && fila1?.client_id === conPermiso && fila1?.audience === "client", JSON.stringify(fila1));
  const otraVez = await N.sendLayawayCreated(ap1);
  check("B8. el mismo apartado no recibe T1 dos veces", otraVez.estado === "omitido" && otraVez.motivo === "ya_enviado", JSON.stringify(otraVez));

  // ── Who may not receive them ──
  const apSin = await crear(sinPermiso, { deadline: addDays(hoy, 30), cuotas: [{ number: 1, due_date: addDays(hoy, 30), currency: "USD", amount: 40 }] });
  const rSin = await N.sendLayawayCreated(apSin);
  check("B9. un cliente sin permiso de WhatsApp no recibe nada", rSin.estado === "omitido" && rSin.motivo === "no_consent", JSON.stringify(rSin));

  // Frame 2's sentence, read against the real send log and the real target.
  const ahora = new Date().toISOString();
  const haceUnaHora = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  check(
    "B9b. la pantalla de éxito dice «Le enviamos…» con T1 enviado, también días después",
    (await N.layawayCreatedNoticeShown(ap1, dueño.id, ahora)) && (await N.layawayCreatedNoticeShown(ap1, dueño.id, haceUnaHora)),
  );
  check(
    "B9c. y no lo dice con un cliente sin permiso, ni recién creado",
    !(await N.layawayCreatedNoticeShown(apSin, dueño.id, ahora)),
  );
  check(
    "B9d. ni con el envío de otro dueño: lo busca por el dueño de la sesión",
    !(await N.layawayCreatedNoticeShown(ap1, "00000000-0000-4000-8000-000000000999", haceUnaHora)),
  );

  dueñoConInterruptor = dueño.id;
  await admin.from("owners").update({ layaway_whatsapp_notices: false }).eq("id", dueño.id);
  const apagadoPorEl = await admin.rpc("layaway_notice_target", { p_layaway_id: ap1 });
  check("B10. con el interruptor de Mi negocio apagado: «switched_off»", apagadoPorEl.data?.reason === "switched_off", JSON.stringify(apagadoPorEl.data?.reason));
  await admin.from("owners").update({ layaway_whatsapp_notices: true }).eq("id", dueño.id);
  dueñoConInterruptor = null;

  const { data: pagoPlan } = await admin.from("owners").select("id").eq("country", "VE").limit(200);
  let sinPlan = null;
  for (const o of pagoPlan ?? []) {
    const { data: m } = await admin.rpc("layaway_notices_blocked_reason", { p_owner: o.id });
    if (m === "no_plan") { sinPlan = o.id; break; }
  }
  check("B11. un negocio que paga un plan sin avisos (no Max) contesta «no_plan»", sinPlan !== null, sinPlan ? "encontrado en dev" : "no hay ninguno en dev para probarlo");

  // ── T3 ──
  const antes = await N.sendLayawayReady(ap1, null);
  check("B12. T3 no sale mientras falte dinero", antes.estado === "omitido" && antes.motivo === "no_esta_pagado", JSON.stringify(antes));
  const { data: medio } = await abonar(ap1, 15);
  check("B13. un abono que no lo completa: add_layaway_payment dice fully_paid = false", medio?.[0]?.fully_paid === false);
  const { data: final } = await abonar(ap1, 25);
  check("B14. el abono que lo completa: fully_paid = true (lo que dispara T3)", final?.[0]?.fully_paid === true);
  const r3 = await N.sendLayawayReady(ap1, final?.[0]?.payment_id ?? null);
  const m3 = interceptados.at(-1);
  const p3 = cuerpoDe(m3);
  check("B15. T3 sale con el pago completo", r3.estado === "enviado" && m3?.template?.name === "layaway_ready_for_pickup", JSON.stringify(r3));
  check(
    "B16. T3: orden aprobado, abonó $25,000, abonado $60,000, el producto",
    JSON.stringify(p3.map((p) => p.parameter_name)) === JSON.stringify(PLANTILLAS_ESPERADAS.layaway_ready_for_pickup.cuerpo) &&
      p3.find((p) => p.parameter_name === "payment_amount")?.text === "$25,000" &&
      p3.find((p) => p.parameter_name === "paid")?.text === "$60,000" &&
      p3.find((p) => p.parameter_name === "products")?.text === `${MARK} Zapatos deportivos (1)`,
    p3.map((p) => `${p.parameter_name}=${p.text}`).join(" | "),
  );
  check("B17. el botón de T3 también pasa", problemaDelBoton("layaway_ready_for_pickup", botonDe(m3)) === null);
  const r3b = await N.sendLayawayReady(ap1, null);
  check("B18. T3 tampoco sale dos veces", r3b.estado === "omitido" && r3b.motivo === "ya_enviado");

  // ── T4 ──
  // Deadline in 8 days, two installments: 8 ÷ 2 × 0,25 = 1 → the notice goes the day before #1.
  const ap4 = await crear(conPermiso, {
    deadline: addDays(hoy, 8),
    inicial: 0,
    cuotas: [
      { number: 1, due_date: addDays(hoy, 1), currency: "USD", amount: 30 },
      { number: 2, due_date: addDays(hoy, 8), currency: "USD", amount: 30 },
    ],
  });
  const { data: cand, error: eC } = await admin.rpc("whatsapp_layaway_cuotas_candidatas");
  check("B19. el apartado nuevo está entre los candidatos de T4", !eC && (cand ?? []).some((c) => c.layaway_id === ap4), eC?.message);
  const mios = (cand ?? []).filter((c) => c.layaway_id === ap4);
  const plan = N.planLayawayInstallmentNotices(mios, new Date());
  check("B20. el plan lo avisa hoy: «cuota 1 de 2», $30,000", plan.notices[0]?.params.installment === "cuota 1 de 2" && plan.notices[0]?.params.installment_due === "$30,000", JSON.stringify(plan.notices[0]?.params));
  check("B21. los candidatos no traen el apartado ya pagado entero", !(cand ?? []).some((c) => c.layaway_id === ap1));

  // The fiado's notice this week holds it (T-tope).
  const { data: previo } = await admin.from("whatsapp_sends").insert({
    owner_id: dueño.id, template: "installment_due_soon", period_key: `qa:apartado:${ap4}`, audience: "client", recipient: `${TEL}1`,
    client_id: conPermiso, reminder: true, ok: true, sent_at: new Date(Date.now() - 2 * 864e5).toISOString(),
  }).select("id").single();
  if (previo) sendIds.push(previo.id);
  const { data: cand2 } = await admin.rpc("whatsapp_layaway_cuotas_candidatas");
  const plan2 = N.planLayawayInstallmentNotices((cand2 ?? []).filter((c) => c.layaway_id === ap4), new Date());
  check("B22. un aviso de cuota de FIADO hace 2 días frena el del apartado (tope compartido)", plan2.notices.length === 0 && plan2.heldByWeeklyCap === 1);
  const { data: fiadoCand, error: eF } = await admin.rpc("whatsapp_cuotas_candidatas");
  check("B23. la función de candidatos del fiado sigue respondiendo después de la 243", !eF && Array.isArray(fiadoCand), eF?.message);
  await admin.from("whatsapp_sends").delete().eq("id", previo.id);

  // The real cron pass: only our layaway's send is kept as evidence; others in dev are cleaned below.
  const antesCron = interceptados.length;
  const resumen = await N.sendLayawayInstallmentNotices(new Date());
  const m4 = interceptados.slice(antesCron).find((m) => m.to === `${TEL}1`);
  const p4 = cuerpoDe(m4);
  check("B24. la pasada del cron manda T4 a este cliente", m4?.template?.name === "layaway_installment_due", JSON.stringify(resumen));
  check(
    "B25. T4: orden aprobado y botón",
    JSON.stringify(p4.map((p) => p.parameter_name)) === JSON.stringify(PLANTILLAS_ESPERADAS.layaway_installment_due.cuerpo) &&
      problemaDelBoton("layaway_installment_due", botonDe(m4)) === null,
    p4.map((p) => `${p.parameter_name}=${p.text}`).join(" | "),
  );
  const { data: fila4 } = await admin.from("whatsapp_sends").select("reminder").eq("period_key", `apartado:${ap4}:cuota:${addDays(hoy, 1)}`).maybeSingle();
  check("B26. T4 cuenta como recordatorio (tope de 20 por negocio y día)", fila4?.reminder === true);
  const resumen2 = await N.sendLayawayInstallmentNotices(new Date());
  check("B27. una segunda pasada el mismo día no repite", !interceptados.slice(antesCron + (resumen.enviados ?? 0)).some((m) => m.to === `${TEL}1`), JSON.stringify(resumen2));

  // ── Who can call what ──
  const { error: eAnon } = await anon.rpc("layaway_notice_target", { p_layaway_id: ap1 });
  const { error: eOwner } = await db.rpc("layaway_notice_target", { p_layaway_id: ap1 });
  const { error: eGate } = await db.rpc("whatsapp_send_begin", { p_owner_id: dueño.id, p_template: "x", p_period_key: "qa:x" });
  check("B28. ni un visitante ni el dueño pueden llamar a las funciones nuevas ni a la puerta de envío", !!eAnon && !!eOwner && !!eGate);
  const { data: enlace } = await anon.rpc("get_shared_layaways", { p_token: link?.token });
  const mio = (enlace ?? []).find((l) => l.id === ap1);
  check("B29. el enlace del cliente sigue contestando lo mismo (líneas, abonos, cuotas, retenciones)", !!mio && mio.lines.length === 1 && mio.payments.length === 3 && mio.retentions.length === 1 && Array.isArray(mio.installments));

  // ── 244: the notices' plan, and the delivery's sale on the client's link ──
  const { data: planDe, error: ePlan } = await admin.rpc("layaway_notices_plan", { p_owner: dueño.id });
  if (ePlan) {
    check("B30. la migración 244 está en dev", false, `falta: ${ePlan.message}`);
  } else {
    check("B30. el dueño que puede mandar tiene plan «max» o «trial»", planDe === "max" || planDe === "trial", planDe);
    const { data: sinNada } = await admin.rpc("layaway_notices_plan", { p_owner: "00000000-0000-0000-0000-000000000000" });
    check("B31. un dueño sin suscripción contesta «none»", sinNada === "none", sinNada);
    // Every owner the blocked reason calls `no_plan` reads `none`, and the reverse.
    let desacuerdos = 0;
    for (const o of (candidatos ?? []).slice(0, 25)) {
      const [{ data: r }, { data: p }] = await Promise.all([
        admin.rpc("layaway_notices_blocked_reason", { p_owner: o.id }),
        admin.rpc("layaway_notices_plan", { p_owner: o.id }),
      ]);
      if (r !== "paused" && r !== "switched_off" && (r === "no_plan") !== (p === "none")) desacuerdos++;
    }
    check("B32. la casilla y el envío leen la misma decisión del plan (25 dueños de dev)", desacuerdos === 0, `${desacuerdos} desacuerdos`);
    const { error: eOwnerPlan } = await db.rpc("layaway_notices_plan", { p_owner: dueño.id });
    check("B33. el dueño no puede preguntar el plan con su sesión (solo el servidor)", !!eOwnerPlan);
    const { data: lineasAp1 } = await admin.from("layaway_lines").select("id").eq("layaway_id", ap1);
    const { data: entrega, error: eEnt } = await db.rpc("deliver_layaway", { p_layaway_id: ap1, p_line_ids: (lineasAp1 ?? []).map((l) => l.id), p_charges: [] });
    const ventaEntrega = entrega?.[0]?.sale_id ?? null;
    if (ventaEntrega) saleIds.push(ventaEntrega);
    const { data: enlace2 } = await anon.rpc("get_shared_layaways", { p_token: link?.token });
    const entregado = (enlace2 ?? []).find((l) => l.id === ap1);
    check("B34. el enlace del cliente trae la venta de la entrega (sale_ids)", !eEnt && !!ventaEntrega && Array.isArray(entregado?.sale_ids) && entregado.sale_ids.includes(ventaEntrega), eEnt?.message ?? JSON.stringify(entregado?.sale_ids));
    const parsed = parseSharedLayaways(enlace2 ?? [], dayIn("America/Caracas")).find((l) => l.id === ap1);
    check("B35. el parser lo pasa a saleIds para el historial", !!parsed && parsed.saleIds.includes(ventaEntrega));
  }
} catch (e) {
  if (e.message !== "sin_243") check("B. el camino entero corrió sin romperse", false, e.message);
} finally {
  if (dueñoConInterruptor) await admin.from("owners").update({ layaway_whatsapp_notices: true }).eq("id", dueñoConInterruptor);
  // Every layaway send written while this suite ran, by id: ours and any the cron pass wrote for
  // other dev layaways (intercepted, never delivered, but their rows would block a later test).
  const { data: escritos } = await admin
    .from("whatsapp_sends")
    .select("id")
    .gte("sent_at", inicio)
    .in("template", ["layaway_created", "layaway_ready_for_pickup", "layaway_installment_due"]);
  for (const s of [...(escritos ?? []), ...sendIds.map((id) => ({ id }))]) await admin.from("whatsapp_sends").delete().eq("id", s.id);
  // A delivery's sale first: it points at its layaway (`sales.layaway_id`).
  for (const id of saleIds) {
    await admin.from("sale_payments").delete().eq("sale_id", id);
    await admin.from("sale_lines").delete().eq("sale_id", id);
    await admin.from("sales").delete().eq("id", id);
  }
  for (const id of layawayIds) await admin.from("layaways").delete().eq("id", id);
  for (const id of productIds) await admin.from("products").delete().eq("id", id);
  for (const id of clientIds) {
    await admin.from("share_links").delete().eq("client_id", id);
    await admin.from("clients").delete().eq("id", id);
  }
  for (const tel of phones) await admin.from("client_whatsapp_consents").delete().eq("phone", tel);
  console.log(`\nLimpieza: ${layawayIds.length} apartados, ${clientIds.length} clientes, ${(escritos ?? []).length} envíos borrados.`);
}

const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos} de ${filas.length} pasan. Mensajes interceptados: ${interceptados.length}, ninguno llegó a Kapso.`);
process.exit(fallos ? 1 : 0);
