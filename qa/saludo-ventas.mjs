// SOLO LA RAMA DEV (vzqppwrwnmlbrxizskdh) — lee .env.local.
//
// THE 8:00 SALES GREETING (MS-58, `lib/sales-chat/greeting.ts`, migration 305).
//
// Part 1 is pure: every edge of `greetingDecision` and `termsAllow`, with fixed clocks. Part 2 runs
// the real batch against DEV for the demo owner only (`onlyOwners`), with Meta's template read
// faked and EVERY CALL TO KAPSO INTERCEPTED: nothing leaves this machine. It writes through the
// real gate (`whatsapp_send_begin`), so the once-a-day key is tested for real, and at the end
// deletes EXACTLY the rows it created, by id.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
process.env.NEXT_PUBLIC_MIXPANEL_TOKEN = "";
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

// Nothing reaches Kapso: its calls are answered here, and counted.
const kapsoCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.includes("api.kapso.ai")) {
    kapsoCalls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.qa-${kapsoCalls.length}` }] }), { status: 200 });
  }
  return realFetch(input, init);
};

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};

const { greetingDecision, termsAllow, greetingDate, sendSalesGreetings, GREETING_TERMS_IN_FORCE } = await import("../lib/sales-chat/greeting.ts");

const at = (iso) => new Date(iso);
// Tuesday 2026-12-29, 8:10 in Venezuela (UTC-4) = 12:10 UTC.
const VE_0810 = at("2026-12-29T12:10:00Z");
const TERMS = "2026-12-01";
const base = (o = {}) => ({
  owner_id: "x", whatsapp: "584140000000", first_name: "Pedro", business_name: "Bodega QA", country: "VE",
  paused: false, accepted_terms_at: "2026-12-10T00:00:00Z", notice_at: null, stopped_at: null, last_on_phone_at: null, ...o,
});
const ctx = { leaving: false, termsInForce: TERMS };
const why = (d) => ("skip" in d ? d.skip : "envía");

// ── Part 1: the decision ────────────────────────────────────────────────────
{
  const d = greetingDecision(base(), VE_0810, ctx);
  check("1. sale con nombre, fecha local y clave del día", !("skip" in d) && d.send.name === "Pedro" && d.send.date === "29 de diciembre" && d.send.periodKey === "2026-12-29", JSON.stringify(d));
}
check("2a. 7:59 en Venezuela: todavía no", why(greetingDecision(base(), at("2026-12-29T11:59:00Z"), ctx)) === "fuera_de_hora");
check("2b. 8:00 en Venezuela: sale", why(greetingDecision(base(), at("2026-12-29T12:00:00Z"), ctx)) === "envía");
check("2c. 8:59 en Venezuela: todavía sale (reintento)", why(greetingDecision(base(), at("2026-12-29T12:59:00Z"), ctx)) === "envía");
check("2d. 9:00 en Venezuela: ya no", why(greetingDecision(base(), at("2026-12-29T13:00:00Z"), ctx)) === "fuera_de_hora");
check("2e. Colombia a las 12:10 UTC son las 7:10: todavía no", why(greetingDecision(base({ country: "CO" }), VE_0810, ctx)) === "fuera_de_hora");
check("2f. Colombia a las 13:10 UTC son las 8:10: sale", why(greetingDecision(base({ country: "CO" }), at("2026-12-29T13:10:00Z"), ctx)) === "envía");
check("3a. ese número ya lo recibió hoy: no sale otra vez", why(greetingDecision(base({ last_on_phone_at: "2026-12-29T12:00:30Z" }), VE_0810, ctx)) === "ya_enviado");
check("3b. lo recibió ayer: hoy sí", why(greetingDecision(base({ last_on_phone_at: "2026-12-28T12:00:30Z" }), VE_0810, ctx)) === "envía");
check("3c. ayer a las 11 p. m. de Venezuela es «hoy» en UTC, pero no en el negocio: sale", why(greetingDecision(base({ last_on_phone_at: "2026-12-29T03:00:00Z" }), VE_0810, ctx)) === "envía");
check("4. tocó «Detener recordatorio»: no sale", why(greetingDecision(base({ stopped_at: "2026-12-20T12:00:00Z" }), VE_0810, ctx)) === "detenido");
check("5a. cuenta pausada: no sale", why(greetingDecision(base({ paused: true }), VE_0810, ctx)) === "cuenta_pausada");
check("5b. cuenta por borrar: no sale", why(greetingDecision(base(), VE_0810, { ...ctx, leaving: true })) === "cuenta_por_borrar");
check("6a. sin fecha de Términos (hoy en el código): nadie lo recibe", why(greetingDecision(base(), VE_0810, { ...ctx, termsInForce: null })) === "sin_terminos");
check("6b. la constante del código sigue en null", GREETING_TERMS_IN_FORCE === null, String(GREETING_TERMS_IN_FORCE));
check("6c. negocio de antes, sin aviso: no sale", why(greetingDecision(base({ accepted_terms_at: "2026-09-01T00:00:00Z" }), VE_0810, ctx)) === "sin_terminos");
check("6d. negocio de antes, avisado: sale", why(greetingDecision(base({ accepted_terms_at: "2026-09-01T00:00:00Z", notice_at: "2026-11-25T00:00:00Z" }), VE_0810, ctx)) === "envía");
check("6e. negocio sin fecha de aceptación y sin aviso: no sale", why(greetingDecision(base({ accepted_terms_at: null }), VE_0810, ctx)) === "sin_terminos");
check("6f. Términos que entran en vigor mañana: hoy nadie", termsAllow(base(), VE_0810, "2026-12-30") === false);
check("7. sin nombre: «hola», nunca «Hola ,»", (() => { const d = greetingDecision(base({ first_name: " ", business_name: null }), VE_0810, ctx); return !("skip" in d) && d.send.name === "hola"; })());
check("8. la fecha se escribe en el calendario del negocio", greetingDate(at("2026-12-29T03:00:00Z"), "VE") === "28 de diciembre", greetingDate(at("2026-12-29T03:00:00Z"), "VE"));

// ── Part 2: the batch, in DEV, for the demo owner only ─────────────────────
const DEMO = "1f66c270-15e7-4eeb-b528-c45deb095d1c";
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: owner } = await supabase.from("owners").select("id, whatsapp, sales_greeting_stopped_at, accepted_terms_at, sales_greeting_notice_at").eq("id", DEMO).single();
if (!owner?.whatsapp) {
  check("9. el dueño demo tiene WhatsApp para la prueba", false, "sin número");
} else {
  const { data: antes } = await supabase.from("whatsapp_sends").select("id").eq("owner_id", DEMO);
  const idsAntes = new Set((antes ?? []).map((r) => r.id));
  const { data: runsAntes } = await supabase.from("sales_greeting_runs").select("id");
  const runsIdsAntes = new Set((runsAntes ?? []).map((r) => r.id));
  const stoppedBefore = owner.sales_greeting_stopped_at;
  const noticeBefore = owner.sales_greeting_notice_at;
  // The demo existed before the Terms: tell it, for the run (restored in `finally`).
  await supabase.from("owners").update({ sales_greeting_stopped_at: null, sales_greeting_notice_at: "2026-12-01T00:00:00Z" }).eq("id", DEMO);
  const now = at(`${new Date().toISOString().slice(0, 10)}T12:10:00Z`);
  const utility = async () => ({ ok: true, template: { status: "APPROVED", category: "UTILITY" } });
  try {
    const marketing = await sendSalesGreetings(now, { onlyOwners: [DEMO], termsInForce: TERMS, readTemplateFn: async () => ({ ok: true, template: { status: "APPROVED", category: "MARKETING" } }) });
    check("9a. si Meta la pasó a Marketing, no sale nada (D63)", marketing.detenido === "plantilla_marketing" && marketing.enviados === 0 && kapsoCalls.length === 0, JSON.stringify(marketing));
    const pending = await sendSalesGreetings(now, { onlyOwners: [DEMO], termsInForce: TERMS, readTemplateFn: async () => ({ ok: true, template: { status: "PENDING", category: "UTILITY" } }) });
    check("9b. sin aprobar, no sale nada", pending.detenido === "plantilla_no_aprobada" && kapsoCalls.length === 0, JSON.stringify(pending));
    const missing = await sendSalesGreetings(now, { onlyOwners: [DEMO], termsInForce: TERMS, readTemplateFn: async () => ({ ok: true, template: null }) });
    check("9c. si la plantilla no existe en Meta, no sale nada", missing.detenido === "plantilla_no_existe" && kapsoCalls.length === 0, JSON.stringify(missing));

    const first = await sendSalesGreetings(now, { onlyOwners: [DEMO], termsInForce: TERMS, readTemplateFn: utility });
    const sent = kapsoCalls.at(-1)?.body?.template;
    const body = sent?.components?.find((c) => c.type === "body")?.parameters ?? [];
    const button = sent?.components?.find((c) => c.type === "button");
    check("10a. Utility y aprobada: sale una", first.enviados === 1 && kapsoCalls.length === 1, JSON.stringify(first));
    check("10b. plantilla sales_day_start, del número de los dueños", sent?.name === "sales_day_start" && kapsoCalls[0].url.includes("1373508439159674"), kapsoCalls[0]?.url);
    check("10c. parámetros con nombre: owner_name y date", body.map((p) => p.parameter_name).join(",") === "owner_name,date", JSON.stringify(body));
    check("10d. el botón lleva al asistente con el formulario (D64), sin parameter_name", button?.parameters?.[0]?.text === "asistente?venta=nueva" && !("parameter_name" in (button?.parameters?.[0] ?? {})), JSON.stringify(button));

    const second = await sendSalesGreetings(at(`${new Date().toISOString().slice(0, 10)}T12:30:00Z`), { onlyOwners: [DEMO], termsInForce: TERMS, readTemplateFn: utility });
    check("11. la siguiente llamada de la mañana no lo manda otra vez", second.enviados === 0 && kapsoCalls.length === 1, JSON.stringify(second));

    await supabase.from("owners").update({ sales_greeting_stopped_at: new Date().toISOString() }).eq("id", DEMO);
    const { data: runs } = await supabase.from("sales_greeting_runs").select("id, stopped").order("id", { ascending: false }).limit(5);
    check("12. cada corrida deja su fila, y las de Meta dicen por qué", (runs ?? []).filter((r) => !runsIdsAntes.has(r.id)).length === 5 && (runs ?? []).some((r) => r.stopped === "plantilla_marketing"), JSON.stringify(runs));
    const { data: health, error: he } = await supabase.rpc("admin_sales_greeting_health");
    check("13. la tarjeta de /admin lee la última corrida", !he && health?.last_ran_at != null, he?.message ?? JSON.stringify(health));
  } finally {
    const { data: despues } = await supabase.from("whatsapp_sends").select("id").eq("owner_id", DEMO);
    const nuevos = (despues ?? []).map((r) => r.id).filter((id) => !idsAntes.has(id));
    if (nuevos.length) await supabase.from("whatsapp_sends").delete().in("id", nuevos);
    const { data: runsDespues } = await supabase.from("sales_greeting_runs").select("id");
    const runsNuevos = (runsDespues ?? []).map((r) => r.id).filter((id) => !runsIdsAntes.has(id));
    if (runsNuevos.length) await supabase.from("sales_greeting_runs").delete().in("id", runsNuevos);
    await supabase.from("owners").update({ sales_greeting_stopped_at: stoppedBefore, sales_greeting_notice_at: noticeBefore }).eq("id", DEMO);
    console.log(`limpieza: ${nuevos.length} envíos y ${runsNuevos.length} corridas de prueba borrados; el dueño demo vuelve como estaba`);
  }
}

const ok = filas.filter(Boolean).length;
console.log(`\n${ok}/${filas.length} ${ok === filas.length ? "PASS" : "FAIL"}`);
process.exit(ok === filas.length ? 0 : 1);
