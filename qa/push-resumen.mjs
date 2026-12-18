// THE MORNING SUMMARY PUSH: WHO GETS IT, WHEN, AND WHAT IT SAYS (MS-5, migration 269).
//
// DEV ONLY (vzqppwrwnmlbrxizskdh). Needs migration 269 in dev.
//
// Part 1 is pure: `morningDecision` fed every edge the owner's rules name -- the 7:00-8:59
// window in Venezuela and in Colombia, once a day, paused, being deleted, days without
// registering (6, 7, 14 on Tuesday and not, 15 with and without WhatsApp), Monday and Thursday
// giving way to the WhatsApp, and the text: two currencies, one, pesos, singular, zero.
//
// Part 2 builds one throw-away business in dev with a fake device, reads
// `push_morning_targets()` and checks every figure against what was written, runs the real
// batch restricted to that business (so no real phone in dev is reached), and checks the
// push_sends row it leaves. The fake device's endpoint is unreachable, so nothing is delivered
// anywhere. Everything it writes is removed at the end.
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
// No Mixpanel from a test run: `Push Sent` would be filed under a throw-away owner.
process.env.NEXT_PUBLIC_MIXPANEL_TOKEN = "";
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};

const { morningDecision, morningBody, sendMorningSummaries } = await import("../lib/push/morning-summary.ts");

// ── 1. PURE ───────────────────────────────────────────────────────────────
// 2026-12-15 is a Tuesday. Venezuela is UTC-4, Colombia UTC-5, neither changes hour.
const at = (iso) => new Date(iso);
const TUE_VE_0730 = at("2026-12-15T11:30:00Z");
const libro = (due, oc = 0, oa = 0) => ({ due, overdue_count: oc, overdue_amount: oa });
const base = (o = {}) => ({
  owner_id: "x", business_name: "Bodega QA", country: "VE", paused: false, whatsapp_active: true,
  days_since_record: 0, ledgers: { USD: libro(340, 2, 120), EUR: libro(55, 1, 30) }, open_orders: 1, last_summary_at: null, ...o,
});
const ctx = { whatsappToday: false, leaving: false };
const why = (d) => ("skip" in d ? d.skip : "envía");

{
  const d = morningDecision(base(), TUE_VE_0730, ctx, 3);
  check("1. el texto del frame 5, tal cual", d.body === "Por cobrar: $340,000 y €55,000. Vencidos: 2 clientes por $120,000 y 1 cliente por €30,000. 1 pedido por atender.", d.body);
  check("1b. el título lleva el negocio", d.title === "Bodega QA · Resumen de la mañana", d.title);
}
check("2a. 6:59 en Venezuela: todavía no", why(morningDecision(base(), at("2026-12-15T10:59:00Z"), ctx, 3)) === "fuera_de_hora");
check("2b. 7:00 en Venezuela: sale", why(morningDecision(base(), at("2026-12-15T11:00:00Z"), ctx, 3)) === "envía");
check("2c. 8:59 en Venezuela: todavía sale (reintento)", why(morningDecision(base(), at("2026-12-15T12:59:00Z"), ctx, 3)) === "envía");
check("2d. 9:00 en Venezuela: ya no", why(morningDecision(base(), at("2026-12-15T13:00:00Z"), ctx, 3)) === "fuera_de_hora");
check("2e. 6:30 en Colombia (7:30 en Venezuela): todavía no", why(morningDecision(base({ country: "CO" }), TUE_VE_0730, ctx, 3)) === "fuera_de_hora");
check("2f. 7:30 en Colombia: sale", why(morningDecision(base({ country: "CO", ledgers: { COP: libro(150000, 1, 50000) } }), at("2026-12-15T12:30:00Z"), ctx, 3)) === "envía");
check("3a. ya salió hoy: no repite", why(morningDecision(base({ last_summary_at: "2026-12-15T11:02:00Z" }), TUE_VE_0730, ctx, 3)) === "ya_enviado");
check("3b. el de ayer a las 23:00 (ya hoy en UTC) no cuenta como de hoy",
  why(morningDecision(base({ last_summary_at: "2026-12-15T03:00:00Z" }), TUE_VE_0730, ctx, 3)) === "envía");
check("4a. cuenta pausada: no", why(morningDecision(base({ paused: true }), TUE_VE_0730, ctx, 3)) === "cuenta_pausada");
check("4b. cuenta pedida a borrar: no", why(morningDecision(base(), TUE_VE_0730, { ...ctx, leaving: true }, 3)) === "cuenta_por_borrar");
const WED = at("2026-12-16T11:30:00Z");
check("5a. 6 días sin registrar, miércoles: sale", why(morningDecision(base({ days_since_record: 6 }), WED, ctx, 3)) === "envía");
check("5b. 7 días sin registrar, miércoles: no", why(morningDecision(base({ days_since_record: 7 }), WED, ctx, 3)) === "poco_uso");
check("5c. 14 días sin registrar, martes: sale", why(morningDecision(base({ days_since_record: 14 }), TUE_VE_0730, ctx, 3)) === "envía");
check("5d. 15 días con WhatsApp activo, martes: no", why(morningDecision(base({ days_since_record: 15 }), TUE_VE_0730, ctx, 3)) === "poco_uso");
check("5e. 20 días SIN WhatsApp, miércoles: sale (decisión del 2026-12-13, «Diario»)",
  why(morningDecision(base({ days_since_record: 20, whatsapp_active: false }), WED, ctx, 3)) === "envía");
check("5f. nunca registró nada (null) y tiene cifras: sale", why(morningDecision(base({ days_since_record: null }), WED, ctx, 3)) === "envía");
const MON = at("2026-12-14T11:30:00Z");
const THU = at("2026-12-17T11:30:00Z");
check("6a. lunes con su WhatsApp hoy: cede", why(morningDecision(base(), MON, { ...ctx, whatsappToday: true }, 3)) === "cede_whatsapp");
check("6b. jueves con su WhatsApp hoy: cede", why(morningDecision(base(), THU, { ...ctx, whatsappToday: true }, 3)) === "cede_whatsapp");
check("6c. lunes sin WhatsApp hoy: sale", why(morningDecision(base(), MON, ctx, 3)) === "envía");
check("6d. lunes sin los WhatsApp activos: sale", why(morningDecision(base({ whatsapp_active: false }), MON, { ...ctx, whatsappToday: true }, 3)) === "envía");
check("7a. todo en cero: no sale", why(morningDecision(base({ ledgers: {}, open_orders: 0 }), TUE_VE_0730, ctx, 3)) === "sin_cifras");
check("7b. solo un libro, sin vencidos ni pedidos", morningBody(base({ ledgers: { USD: libro(50) }, open_orders: 0 }), 3) === "Por cobrar: $50,000.",
  morningBody(base({ ledgers: { USD: libro(50) }, open_orders: 0 }), 3));
check("7c. solo pedidos, en plural", morningBody(base({ ledgers: {}, open_orders: 3 }), 3) === "3 pedidos por atender.");
// formatCurrency writes a no-break space after «$»; compared with a plain one here.
const plain = (t) => t?.replace(/\u00a0/g, " ");
check("7d. pesos colombianos, con el formato de la app y del WhatsApp (formatCurrency)", plain(morningBody(base({ country: "CO", ledgers: { COP: libro(150000, 1, 50000) }, open_orders: 0 }), 3)) === "Por cobrar: $ 150.000,00. Vencidos: 1 cliente por $ 50.000,00.",
  morningBody(base({ country: "CO", ledgers: { COP: libro(150000, 1, 50000) }, open_orders: 0 }), 3));
check("7e. sin nombre de negocio: «Tu negocio»", morningDecision(base({ business_name: "  " }), TUE_VE_0730, ctx, 3).title === "Tu negocio · Resumen de la mañana");

// ── 2. AGAINST DEV ────────────────────────────────────────────────────────
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const tag = Date.now().toString(36);
const usuarios = [];
const clientes = [];
const pedidos = [];
const dias = (n) => new Date(Date.now() - n * 86400000).toISOString();

try {
  const { data: u, error: ue } = await admin.auth.admin.createUser({
    email: `zz-push-resumen-${tag}@example.com`, email_confirm: true,
    user_metadata: { business_name: `ZZ QA push ${tag}`, first_name: "Rosa", last_name: "QA", country: "VE" },
  });
  if (ue) throw new Error(`createUser: ${ue.message}`);
  const A = u.user.id;
  usuarios.push(A);
  await admin.from("owners").update({ country: "VE", whatsapp: null, whatsapp_opt_in_at: null }).eq("id", A);

  const cliente = async (n) => {
    const { data, error } = await admin.from("clients").insert({ owner_id: A, name: `ZZ QA push ${n}` }).select("id").single();
    if (error) throw new Error(`clients: ${error.message}`);
    clientes.push(data.id);
    return data.id;
  };
  const mov = async (c, o) => {
    const { error } = await admin.from("movements").insert({ client_id: c, source: "manual", description: "ZZ QA push", ...o });
    if (error) throw new Error(`movements: ${error.message}`);
    await admin.rpc("recalc_client_running_balance", { p_client_id: c });
  };
  // ana overdue in both books; beto USD not yet due; caro paid in full; the newest record is 3 days old.
  const ana = await cliente("ana");
  await mov(ana, { type: "charge", amount: 100, currency: "USD", plazo_dias: 10, created_at: dias(20) });
  await mov(ana, { type: "charge", amount: 30, currency: "EUR", plazo_dias: 5, created_at: dias(10) });
  const beto = await cliente("beto");
  // 3.5 days, not 3: the local clock can run seconds ahead of the database's, and an exact
  // 3 days then floors to 2.
  await mov(beto, { type: "charge", amount: 50, currency: "USD", plazo_dias: 30, created_at: dias(3.5) });
  const caro = await cliente("caro");
  await mov(caro, { type: "charge", amount: 40, currency: "USD", plazo_dias: 10, created_at: dias(15) });
  await mov(caro, { type: "payment", amount: 40, currency: "USD", created_at: dias(4) });
  for (const status of ["new", "registered"]) {
    const { data: o, error } = await admin.from("catalog_orders").insert({
      owner_id: A, customer_name: "ZZ QA", customer_document: "1234567", customer_whatsapp: "584121112233", customer_whatsapp_raw: "04121112233", status,
    }).select("id").single();
    if (error) throw new Error(`catalog_orders: ${error.message}`);
    pedidos.push(o.id);
  }
  // A device whose push service does not exist: the send fails, nothing is delivered anywhere.
  const { error: de } = await admin.from("push_subscriptions").insert({
    owner_id: A, endpoint: `https://127.0.0.1:9/zz-qa-push-${tag}`, p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg",
  });
  if (de) throw new Error(`push_subscriptions: ${de.message}`);

  const { data: rows, error: te } = await admin.rpc("push_morning_targets");
  if (te) throw new Error(`push_morning_targets: ${te.message}`);
  const r = rows.find((x) => x.owner_id === A);
  check("10. el negocio desechable está en la lista (tiene un aparato vivo)", Boolean(r));
  check("11a. por cobrar en dólares: 100 + 50 (caro pagó todo)", Number(r.ledgers.USD?.due) === 150, String(r.ledgers.USD?.due));
  check("11b. y en euros, por su lado: 30", Number(r.ledgers.EUR?.due) === 30, String(r.ledgers.EUR?.due));
  check("11c. vencidos: ana en cada libro, beto no", Number(r.ledgers.USD?.overdue_count) === 1 && Number(r.ledgers.USD?.overdue_amount) === 100
    && Number(r.ledgers.EUR?.overdue_count) === 1, JSON.stringify(r.ledgers));
  check("11d. pedidos por atender: el nuevo sí, el registrado no", Number(r.open_orders) === 1, String(r.open_orders));
  check("11e. días sin registrar: el más reciente fue hace 3 y medio", Number(r.days_since_record) === 3, String(r.days_since_record));
  check("11f. sin WhatsApp activo", r.whatsapp_active === false);
  check("11g. ningún resumen enviado todavía", r.last_summary_at === null);

  // The same figures the WhatsApp reads, from the same judge.
  const { data: ws } = await admin.rpc("whatsapp_ledger_states", { p_owner_id: A });
  const usdDue = (ws ?? []).filter((x) => x.ledger === "USD").reduce((s, x) => s + Number(x.balance), 0);
  check("12. cuadra con whatsapp_ledger_states (el juez del WhatsApp y de los chips)", Math.round(usdDue * 100) / 100 === Number(r.ledgers.USD?.due), String(usdDue));

  const x1 = await anon.rpc("push_morning_targets");
  check("13. nadie más que el servidor puede leerla (anon: 42501)", x1.error?.code === "42501", x1.error?.code ?? "sin error");

  // The real batch, at 7:30 in Venezuela today, only for this business.
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
  const siete = new Date(`${hoy}T11:30:00Z`);
  const res1 = await sendMorningSummaries(siete, [A]);
  const { data: s1 } = await admin.from("push_sends").select("kind, push_group, title, body, url, status").eq("owner_id", A);
  check("14a. el lote lo intenta: una fila en push_sends", s1?.length === 1, JSON.stringify(res1));
  check("14b. con el texto del frame", s1?.[0]?.body === "Por cobrar: $150,00 y €30,00. Vencidos: 1 cliente por $100,00 y 1 cliente por €30,00. 1 pedido por atender.", s1?.[0]?.body);
  check("14c. título, tipo y destino", s1?.[0]?.title === `ZZ QA push ${tag} · Resumen de la mañana` && s1?.[0]?.kind === "morning_summary"
    && s1?.[0]?.push_group === "summaries" && s1?.[0]?.url === "/dashboard", JSON.stringify(s1?.[0]));
  check("14d. el aparato falso no recibe nada (status failed)", s1?.[0]?.status === "failed", s1?.[0]?.status);

  // A failed send does not count as sent: the next call inside the window tries again.
  await sendMorningSummaries(new Date(siete.getTime() + 20 * 60000), [A]);
  const { count: c2 } = await admin.from("push_sends").select("id", { count: "exact", head: true }).eq("owner_id", A);
  check("15. un envío fallido se reintenta en la siguiente llamada", c2 === 2, String(c2));

  // Once one reached a device, the day is done.
  await admin.from("push_sends").update({ status: "sent" }).eq("owner_id", A);
  const res3 = await sendMorningSummaries(new Date(siete.getTime() + 40 * 60000), [A]);
  check("16. con uno entregado, el día ya no repite", res3.saltados.ya_enviado === 1 && res3.enviados === 0, JSON.stringify(res3));
} catch (e) {
  check("sin excepción", false, e instanceof Error ? e.message : String(e));
} finally {
  for (const id of usuarios) {
    await admin.from("push_sends").delete().eq("owner_id", id);
    await admin.from("push_subscriptions").delete().eq("owner_id", id);
  }
  if (pedidos.length) await admin.from("catalog_orders").delete().in("id", pedidos);
  for (const id of clientes) {
    await admin.from("movements").delete().eq("client_id", id);
    await admin.from("clients").delete().eq("id", id);
  }
  for (const id of usuarios) await admin.auth.admin.deleteUser(id);
  const { count } = usuarios.length ? await admin.from("owners").select("id", { count: "exact", head: true }).in("id", usuarios) : { count: 0 };
  check("20. limpieza: no queda nada de la prueba en dev", count === 0, `dueños ${count}`);
}

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan`);
process.exit(fallos ? 1 : 0);
