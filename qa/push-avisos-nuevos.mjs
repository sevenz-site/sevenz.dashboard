// THE NEW PUSH NOTICES OF 2026-12-22 (migration 291): stock, open orders, and the Monday and
// Thursday push that takes the WhatsApp's place.
//
// DEV ONLY (vzqppwrwnmlbrxizskdh). Needs migrations 291 and 295 in dev.
//
// Part 1 is pure: the words and the edges of `stockNotice`, `openOrdersDecision` and the weekly
// branch of `morningDecision`.
//
// Part 2 builds throw-away businesses in dev with fake devices (an unreachable endpoint, so
// nothing is delivered anywhere) and checks, against the database:
//   - the stock triggers (rule of migration 295): every decrease at or below the number enqueues,
//     an increase never does, out→low on a
//     restock says nothing, a trashed or uncounted product says nothing, raising the number in
//     Reportes enqueues each product that newly falls under it, lowering it enqueues nothing;
//   - the claim: what it returns, and that a notice no longer true is dropped;
//   - the stock switch: a device with it off gets no stock push, and does get the others;
//   - the 3 p.m. orders batch, restricted to its business;
//   - the weekly log: a Monday push logged with its template makes the WhatsApp side see the slot
//     as taken (`monday_by_push`), and the per-number cap does not count it.
// Every business it creates is removed at the end. Real dev owners' queued stock events that
// the claim touches are released again (claimed_at back to null).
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

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};

const { stockNotice, latestPerProduct } = await import("../lib/push/stock.ts");
const { openOrdersDecision, sendOpenOrdersReminders } = await import("../lib/push/open-orders.ts");
const { morningDecision } = await import("../lib/push/morning-summary.ts");
const { sendPushToOwner } = await import("../lib/push/send.ts");
const { mondayPlan, thursdayPlan } = await import("../lib/whatsapp/business-weekly-text.ts");
const { claveSemanal } = await import("../lib/whatsapp/send.ts");

// ── 1. PURE ───────────────────────────────────────────────────────────────
const ev = (o = {}) => ({
  id: "e", owner_id: "o", product_id: "p1", kind: "low", quantity: 3, product_name: "Harina PAN",
  current_kind: "low", business_name: "Bodega QA", country: "VE", paused: false, ...o,
});
const low = stockNotice(ev());
check("1a. por agotarse: título, texto, destino y etiqueta", low?.title === "Bodega QA · Producto por agotarse" && low?.body === "Quedan 3 de Harina PAN."
  && low?.url === "/productos/p1?volver=p-notificaciones" && low?.tag === "stock-p1", JSON.stringify(low));
const out = stockNotice(ev({ kind: "out", current_kind: "out", quantity: 0 }));
check("1b. agotado", out?.title === "Bodega QA · Producto agotado" && out?.body === "Se agotó Harina PAN.", JSON.stringify(out));
check("1c. por agotarse con decimales (1,5 kg)", stockNotice(ev({ quantity: 1.5 }))?.body === "Quedan 1,5 de Harina PAN.", stockNotice(ev({ quantity: 1.5 }))?.body);
check("1d. ya no es verdad (lo repusieron antes del aviso): no sale", stockNotice(ev({ current_kind: null })) === null);
check("1e. era «por agotarse» y ya se agotó: el de por agotarse no sale (sale el de agotado)", stockNotice(ev({ current_kind: "out" })) === null);
check("1f. cuenta pausada: no sale", stockNotice(ev({ paused: true })) === null);
check("1i. el texto dice lo que queda AHORA, no lo del descuento (bajó a 2 y repuso a 4 en el mismo minuto)", stockNotice(ev({ quantity: 2, current_quantity: 4 }))?.body === "Quedan 4 de Harina PAN.");
const lp = latestPerProduct([{ id: 1, product_id: "a" }, { id: 2, product_id: "b" }, { id: 3, product_id: "a" }]);
check("1h. un lote manda solo el último aviso de cada producto (agotado, repuesto y agotado otra vez en el mismo minuto: uno)",
  JSON.stringify(lp.keep.map((x) => x.id).sort()) === "[2,3]" && JSON.stringify(lp.drop.map((x) => x.id)) === "[1]", JSON.stringify(lp));
check("1g. sin nombre de negocio: «Tu negocio»", stockNotice(ev({ business_name: " " }))?.title === "Tu negocio · Producto por agotarse");

// 2026-12-15 is a Tuesday. Venezuela UTC-4, Colombia UTC-5.
const at = (iso) => new Date(iso);
const tgt = (o = {}) => ({ owner_id: "o", business_name: "Bodega QA", country: "VE", paused: false, open_orders: 2, last_reminder_at: null, ...o });
const why = (d) => ("skip" in d ? d.skip : "envía");
check("2a. 14:59 en Venezuela: todavía no", why(openOrdersDecision(tgt(), at("2026-12-15T18:59:00Z"), false)) === "fuera_de_hora");
const d3 = openOrdersDecision(tgt(), at("2026-12-15T19:00:00Z"), false);
check("2b. 15:00 en Venezuela: sale, con su texto", d3.title === "Bodega QA · Pedidos por atender" && d3.body === "Tienes 2 pedidos por atender.", JSON.stringify(d3));
check("2c. 15:59: todavía sale (reintento)", why(openOrdersDecision(tgt(), at("2026-12-15T19:59:00Z"), false)) === "envía");
check("2d. 16:00: ya no", why(openOrdersDecision(tgt(), at("2026-12-15T20:00:00Z"), false)) === "fuera_de_hora");
check("2e. 15:00 en Colombia es 16:00 en Venezuela", why(openOrdersDecision(tgt({ country: "CO" }), at("2026-12-15T20:00:00Z"), false)) === "envía");
check("2f. singular", openOrdersDecision(tgt({ open_orders: 1 }), at("2026-12-15T19:00:00Z"), false).body === "Tienes 1 pedido por atender.");
check("2g. sin pedidos: no sale", why(openOrdersDecision(tgt({ open_orders: 0 }), at("2026-12-15T19:00:00Z"), false)) === "sin_pedidos");
check("2h. ya salió hoy: no repite", why(openOrdersDecision(tgt({ last_reminder_at: "2026-12-15T19:01:00Z" }), at("2026-12-15T19:30:00Z"), false)) === "ya_enviado");
check("2i. salió ayer: hoy sí", why(openOrdersDecision(tgt({ last_reminder_at: "2026-12-14T19:01:00Z" }), at("2026-12-15T19:30:00Z"), false)) === "envía");
check("2j. pausada y por borrar: no", why(openOrdersDecision(tgt({ paused: true }), at("2026-12-15T19:00:00Z"), false)) === "cuenta_pausada"
  && why(openOrdersDecision(tgt(), at("2026-12-15T19:00:00Z"), true)) === "cuenta_por_borrar");

// The weekly branch. 2026-12-14 is a Monday, 2026-12-17 a Thursday; 7:30 in Venezuela.
const libro = (due, oc = 0, oa = 0) => ({ due, overdue_count: oc, overdue_amount: oa });
const mt = (o = {}) => ({
  owner_id: "x", business_name: "Bodega QA", country: "VE", paused: false, whatsapp_active: true,
  days_since_record: 0, ledgers: { USD: libro(340, 2, 120) }, open_orders: 1, last_summary_at: null, ...o,
});
const MON = at("2026-12-14T11:30:00Z");
const THU = at("2026-12-17T11:30:00Z");
const plan = (template, params) => ({ template, params: Object.entries(params).map(([nombre, texto]) => ({ nombre, texto })) });
const lunes = plan("negocio_resumen", { owner_name: "Rosa", amount_due: "$340,00", overdue_summary: "2 clientes por $120,00", sales_summary: "5 ventas por $80,00" });
const w1 = morningDecision(mt(), MON, { whatsappToday: true, weekly: lunes, leaving: false }, 2);
check("3a. lunes con WhatsApp de resumen: sale el push semanal en su lugar", w1.kind === "weekly_monday" && w1.template === "negocio_resumen"
  && w1.periodKey === claveSemanal(MON), JSON.stringify(w1));
check("3b. con las cifras del WhatsApp", w1.title === "Bodega QA · Resumen de tu negocio"
  && w1.body === "Por cobrar: $340,00. Plazos vencidos: 2 clientes por $120,00. Ventas de los últimos 7 días: 5 ventas por $80,00.", w1.body);
check("3c. y abre lo que abre el botón del WhatsApp (Reportes, no una URL completa)", w1.url?.startsWith("/reportes?"), w1.url);
const jueves = plan("atencion_cobros", { owner_name: "Rosa", overdue_summary: "1 cliente por $50,00", due_summary: "Ninguno" });
const w2 = morningDecision(mt(), THU, { whatsappToday: true, weekly: jueves, leaving: false }, 2);
check("3d. jueves de cobros: push semanal de jueves", w2.kind === "weekly_thursday" && w2.body === "Plazos vencidos: 1 cliente por $50,00. Por vencer en 7 días: Ninguno.", JSON.stringify(w2));
const w3 = morningDecision(mt({ days_since_record: 20 }), MON, { whatsappToday: true, weekly: lunes, leaving: false }, 2);
check("3e. el semanal no se calla por poco uso (lo decide la regla del WhatsApp)", w3.kind === "weekly_monday", JSON.stringify(w3));
const w4 = morningDecision(mt(), MON, { whatsappToday: true, weekly: plan("cartera_summary_v2", {}), leaving: false }, 2);
check("3f. plantilla que el push no sustituye (cuenta de prueba): cede al WhatsApp", w4.skip === "cede_whatsapp", JSON.stringify(w4));
check("3g. pausada: nada", morningDecision(mt({ paused: true }), MON, { whatsappToday: true, weekly: lunes, leaving: false }, 2).skip === "cuenta_pausada");
check("3h. fuera de las 7 a 9: nada", morningDecision(mt(), at("2026-12-14T13:30:00Z"), { whatsappToday: true, weekly: lunes, leaving: false }, 2).skip === "fuera_de_hora");
const w5 = morningDecision(mt(), MON, { whatsappToday: false, weekly: null, leaving: false }, 2);
check("3i. lunes sin WhatsApp: el resumen de la mañana de siempre", w5.kind === "morning_summary" && w5.url === "/dashboard", JSON.stringify(w5));

const wt = (o = {}) => ({ monday_used: false, thursday_used: false, phone_slots_used: 0, paused: false, is_test: false, ...o });
check("4a. lunes ya dado por push: el WhatsApp no sale (cede_push)", mondayPlan(wt({ monday_by_push: true }), 2).skip === "cede_push");
check("4b. jueves ya dado por push: el WhatsApp no sale (cede_push)", thursdayPlan(wt({ thursday_by_push: true }), 2).skip === "cede_push");

// ── 2. AGAINST DEV ────────────────────────────────────────────────────────
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const tag = Date.now().toString(36);
const usuarios = [];
const productos = [];
const pedidos = [];
const P256 = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";

async function negocio(nombre, extra = {}) {
  const { data, error } = await admin.auth.admin.createUser({
    email: `zz-push-nuevos-${tag}-${nombre}@example.com`, email_confirm: true,
    user_metadata: { business_name: `ZZ QA avisos ${nombre}`, first_name: "Rosa", last_name: "QA", country: "VE" },
  });
  if (error) throw new Error(`createUser: ${error.message}`);
  usuarios.push(data.user.id);
  await admin.from("owners").update({ country: "VE", whatsapp: null, whatsapp_opt_in_at: null, ...extra }).eq("id", data.user.id);
  return data.user.id;
}
async function aparato(owner, n, extra = {}) {
  const { data, error } = await admin.from("push_subscriptions").insert({
    owner_id: owner, endpoint: `https://127.0.0.1:9/zz-qa-avisos-${tag}-${n}`, p256dh: P256, auth: "tBHItJI5svbpez7KI4CCXg", ...extra,
  }).select("id, stock_alerts").single();
  if (error) throw new Error(`push_subscriptions: ${error.message}`);
  return data;
}
async function producto(owner, nombre, stock) {
  const { data, error } = await admin.from("products").insert({ owner_id: owner, name: `ZZ ${nombre}`, base_currency: "USD", price_retail: 2, stock_opening: stock }).select("id").single();
  if (error) throw new Error(`products: ${error.message}`);
  productos.push(data.id);
  return data.id;
}
const stockA = (id, q) => admin.from("products").update({ stock_opening: q }).eq("id", id);
const eventos = async (owner) => (await admin.from("push_stock_events").select("id, product_id, kind, quantity, threshold, sent_at").eq("owner_id", owner).order("created_at")).data ?? [];
const liberados = [];

try {
  // ── stock triggers ──
  const A = await negocio("inventario"); // threshold 5, the default
  const dev = await aparato(A, "a1");
  check("10. un aparato nuevo nace con los avisos de inventario encendidos", dev.stock_alerts === true, String(dev.stock_alerts));

  const harina = await producto(A, "harina", 20);
  check("11a. crear un producto no avisa", (await eventos(A)).length === 0);
  await stockA(harina, 12);
  check("11b. bajar sin cruzar el número (20 → 12): nada", (await eventos(A)).length === 0);
  await stockA(harina, 4);
  let e = await eventos(A);
  check("11c. cruzar el número (12 → 4): un aviso de por agotarse", e.length === 1 && e[0].kind === "low" && Number(e[0].quantity) === 4 && e[0].threshold === 5, JSON.stringify(e));
  await stockA(harina, 3);
  await stockA(harina, 2);
  await stockA(harina, 1);
  e = await eventos(A);
  check("11d. cada descuento dentro del número avisa (4 → 3 → 2 → 1)", e.map((x) => `${x.kind}${Number(x.quantity)}`).join() === "low4,low3,low2,low1", JSON.stringify(e.map((x) => [x.kind, x.quantity])));
  await stockA(harina, 0);
  e = await eventos(A);
  check("11e. agotarse (1 → 0): un aviso de agotado", e.length === 5 && e[4].kind === "out", JSON.stringify(e.map((x) => x.kind)));
  await stockA(harina, 2);
  check("11f. reponer poco (0 → 2): no dice «por agotarse»", (await eventos(A)).length === 5);
  await stockA(harina, 30);
  await stockA(harina, 5);
  e = await eventos(A);
  check("11g. reponer de verdad y volver a bajar (30 → 5): avisa otra vez", e.length === 6 && e[5].kind === "low", JSON.stringify(e.map((x) => x.kind)));
  await stockA(harina, 30);
  await stockA(harina, 0);
  e = await eventos(A);
  check("11h. de golpe de 30 a 0: solo agotado, no los dos", e.length === 7 && e[6].kind === "out", JSON.stringify(e.map((x) => x.kind)));

  // Its own product: 5, 4, 3, 2, 1 and 0 as the owner wrote it, then two units at once, a
  // restock inside the number and a price edit.
  const pan = await producto(A, "pan", 6);
  const dePan = async () => (await eventos(A)).filter((x) => x.product_id === pan).map((x) => `${x.kind}${Number(x.quantity)}`).join();
  for (const q of [5, 4, 3, 2, 1, 0]) await stockA(pan, q);
  check("11i. el caso del dueño: avisa al quedar 5, 4, 3, 2, 1 y 0", (await dePan()) === "low5,low4,low3,low2,low1,out0", await dePan());
  await admin.from("push_stock_events").delete().eq("product_id", pan);
  await stockA(pan, 5);
  await stockA(pan, 3);
  await stockA(pan, 4);
  await admin.from("products").update({ price_retail: 3, stock_opening: 4 }).eq("id", pan);
  check("11j. vender 2 de una vez (5 → 3) es un aviso; reponer a 4 y cambiar el precio, ninguno", (await dePan()) === "low3", await dePan());
  await admin.from("products").delete().eq("id", pan);

  const arroz = await producto(A, "arroz", null);
  await stockA(arroz, 2);
  check("12a. producto sin inventario que empieza a contarse en 2: no avisa", (await eventos(A)).length === 7);
  const azucar = await producto(A, "azucar", 10);
  await admin.from("products").update({ trashed_at: new Date().toISOString(), stock_opening: 0 }).eq("id", azucar);
  check("12b. producto en la papelera: no avisa", (await eventos(A)).length === 7);

  // Raising the number: one per product that newly falls under it. Lowering: nothing.
  const cafe = await producto(A, "cafe", 8);
  const sal = await producto(A, "sal", 9);
  await producto(A, "aceite", 50);
  const antes = (await eventos(A)).length;
  await admin.from("owners").update({ low_stock_threshold: 10 }).eq("id", A);
  e = (await eventos(A)).slice(antes);
  check("13a. subir el número de 5 a 10 en Reportes: un aviso por cada producto que ahora queda dentro (café 8, sal 9)",
    e.length === 2 && e.every((x) => x.kind === "low" && x.threshold === 10) && new Set(e.map((x) => x.product_id)).size === 2
    && e.some((x) => x.product_id === cafe) && e.some((x) => x.product_id === sal), JSON.stringify(e));
  await admin.from("owners").update({ low_stock_threshold: 3 }).eq("id", A);
  check("13b. bajarlo de 10 a 3: nada", (await eventos(A)).length === antes + 2);
  await admin.from("owners").update({ low_stock_threshold: 0 }).eq("id", A);
  await stockA(cafe, 0);
  check("13c. con el número en 0 («no me avises»): ni el de agotado", (await eventos(A)).length === antes + 2);
  await admin.from("owners").update({ low_stock_threshold: 5 }).eq("id", A);

  const x1 = await anon.from("push_stock_events").select("id").limit(1);
  const x2 = await anon.rpc("push_stock_claim", { p_limit: 1 });
  check("14. nadie más que el servidor llega a la cola (anon)", (x1.error || (x1.data ?? []).length === 0) && x2.error?.code === "42501", `${x1.error?.code ?? (x1.data ?? []).length} · ${x2.error?.code}`);

  // ── the claim ──
  // Make the claim see what the product is now: harina is at 0 (out), so its «low» events are
  // no longer true and its last «out» is.
  //
  // Back to pending first: dev's real clock claims the queue every minute, and with one event per
  // decrease this suite now crosses that minute with rows waiting (15a failed so on 2026-12-27,
  // with 3 left of 9).
  const { data: tomados } = await admin.from("push_stock_events").select("id").eq("owner_id", A).not("claimed_at", "is", null);
  console.log(`      (el reloj de DEV ya había tomado ${tomados?.length ?? 0} avisos de este negocio; se devuelven a la cola)`);
  await admin.from("push_stock_events").update({ claimed_at: null, sent_at: null }).eq("owner_id", A);
  const { data: claimed, error: ce } = await admin.rpc("push_stock_claim", { p_limit: 500 });
  if (ce) throw new Error(`push_stock_claim: ${ce.message}`);
  const mios = (claimed ?? []).filter((r) => r.owner_id === A);
  for (const r of claimed ?? []) if (r.owner_id !== A) liberados.push(r.id);
  check("15a. el reclamo devuelve los avisos pendientes del negocio", mios.length === (await eventos(A)).length, `${mios.length}`);
  const deHarina = mios.filter((r) => r.product_id === harina);
  check("15b. con lo que el producto es AHORA: los de por agotarse de la harina ya no son verdad, su agotado sí",
    deHarina.filter((r) => r.kind === "low").every((r) => stockNotice(r) === null) && deHarina.filter((r) => r.kind === "out").every((r) => stockNotice(r) !== null),
    JSON.stringify(deHarina.map((r) => [r.kind, r.current_kind])));
  check("15c. con el nombre del producto y del negocio", deHarina[0]?.product_name === "ZZ harina" && deHarina[0]?.business_name === `ZZ QA avisos inventario`, JSON.stringify(deHarina[0]));
  const { data: again } = await admin.rpc("push_stock_claim", { p_limit: 500 });
  for (const r of again ?? []) if (r.owner_id !== A) liberados.push(r.id);
  check("15d. reclamado una vez, no se reclama otra (dos relojes a la vez no mandan doble)", !(again ?? []).some((r) => r.owner_id === A));
  await admin.rpc("push_stock_done", { p_ids: mios.map((r) => r.id) });
  check("15e. hecho: todos quedan marcados como enviados", (await eventos(A)).every((x) => x.sent_at));

  // ── the stock switch ──
  const apagado = await aparato(A, "a2", { stock_alerts: false });
  const r1 = await sendPushToOwner(A, { kind: "stock_out", group: "stock", title: "ZZ", body: "ZZ", url: "/productos" });
  const { data: s1 } = await admin.from("push_sends").select("subscription_id").eq("owner_id", A).eq("kind", "stock_out").eq("title", "ZZ"); // dev's real clock may log its own
  check("16a. un aviso de inventario va solo al aparato con el interruptor encendido", s1?.length === 1 && s1[0].subscription_id === dev.id, JSON.stringify({ r1, s1 }));
  await sendPushToOwner(A, { kind: "catalog_order", group: "orders", title: "ZZ", body: "ZZ", url: "/productos/ordenes" });
  const { data: s2 } = await admin.from("push_sends").select("subscription_id").eq("owner_id", A).eq("kind", "catalog_order");
  check("16b. y el apagado sigue recibiendo los demás avisos (un pedido)", s2?.length === 2 && s2.some((x) => x.subscription_id === apagado.id), JSON.stringify(s2));

  // ── 3 p.m. orders ──
  const B = await negocio("pedidos");
  await aparato(B, "b1");
  for (const status of ["new", "new", "registered", "discarded"]) {
    const { data: o, error } = await admin.from("catalog_orders").insert({
      owner_id: B, customer_name: "ZZ QA", customer_document: "1234567", customer_whatsapp: "584121112233", customer_whatsapp_raw: "04121112233", status,
    }).select("id").single();
    if (error) throw new Error(`catalog_orders: ${error.message}`);
    pedidos.push(o.id);
  }
  const { data: ot, error: ote } = await admin.rpc("push_open_orders_targets");
  if (ote) throw new Error(`push_open_orders_targets: ${ote.message}`);
  const rb = (ot ?? []).find((x) => x.owner_id === B);
  check("17a. pedidos por atender: los dos nuevos, no el registrado ni el descartado", Number(rb?.open_orders) === 2, JSON.stringify(rb));
  const x3 = await anon.rpc("push_open_orders_targets");
  check("17b. nadie más que el servidor la lee (anon: 42501)", x3.error?.code === "42501", x3.error?.code ?? "sin error");
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
  const tres = new Date(`${hoy}T19:10:00Z`);
  const ro = await sendOpenOrdersReminders(tres, [B]);
  const { data: so } = await admin.from("push_sends").select("kind, push_group, title, body, url, status").eq("owner_id", B);
  check("17c. el lote de las 3 lo intenta, con su texto y destino", so?.length === 1 && so[0].kind === "open_orders" && so[0].push_group === "orders"
    && so[0].body === "Tienes 2 pedidos por atender." && so[0].url === "/productos/ordenes", JSON.stringify({ ro, so }));
  await admin.from("push_sends").update({ status: "sent" }).eq("owner_id", B);
  const ro2 = await sendOpenOrdersReminders(new Date(tres.getTime() + 20 * 60000), [B]);
  check("17d. con uno entregado, no repite ese día", ro2.saltados.ya_enviado === 1 && ro2.enviados === 0, JSON.stringify(ro2));

  // ── the weekly log ──
  const C = await negocio("semanal", { whatsapp: "584129990001", whatsapp_opt_in_at: new Date().toISOString(), whatsapp_opt_out_at: null });
  const sub = await aparato(C, "c1");
  const semana = claveSemanal(new Date());
  const { data: antesW, error: we } = await admin.rpc("whatsapp_business_weekly_targets", { p_period: semana, p_prev_period: claveSemanal(new Date(Date.now() - 7 * 86400000)) });
  if (we) throw new Error(`whatsapp_business_weekly_targets: ${we.message}`);
  const c0 = (antesW ?? []).find((x) => x.owner_id === C);
  check("18a. antes del push: el lunes libre y sin marca de push", c0 && c0.monday_used === false && c0.monday_by_push === false, JSON.stringify(c0 && { u: c0.monday_used, p: c0.monday_by_push }));
  await admin.from("push_sends").insert({
    owner_id: C, subscription_id: sub.id, kind: "weekly_monday", push_group: "summaries", title: "ZZ", body: "ZZ", url: "/dashboard",
    template: "negocio_estado", period_key: semana, status: "sent",
  });
  const { data: despuesW } = await admin.rpc("whatsapp_business_weekly_targets", { p_period: semana, p_prev_period: claveSemanal(new Date(Date.now() - 7 * 86400000)) });
  const c1 = (despuesW ?? []).find((x) => x.owner_id === C);
  check("18b. con el push del lunes entregado: la cita del lunes cuenta como usada y dada por push", c1?.monday_used === true && c1?.monday_by_push === true, JSON.stringify(c1 && { u: c1.monday_used, p: c1.monday_by_push }));
  check("18c. el tope de dos WhatsApp por número no lo cuenta (un push no es un WhatsApp)", Number(c1?.phone_slots_used) === Number(c0?.phone_slots_used), `${c0?.phone_slots_used} → ${c1?.phone_slots_used}`);
  check("18d. y el plan del WhatsApp de ese lunes cede al push", mondayPlan(c1, 2).skip === "cede_push", JSON.stringify(mondayPlan(c1, 2)));
} catch (err) {
  check("sin excepción", false, err instanceof Error ? err.message : String(err));
} finally {
  if (liberados.length) await admin.from("push_stock_events").update({ claimed_at: null }).in("id", liberados).is("sent_at", null);
  for (const id of usuarios) {
    await admin.from("push_sends").delete().eq("owner_id", id);
    await admin.from("push_subscriptions").delete().eq("owner_id", id);
    await admin.from("push_stock_events").delete().eq("owner_id", id);
  }
  if (pedidos.length) await admin.from("catalog_orders").delete().in("id", pedidos);
  if (productos.length) await admin.from("products").delete().in("id", productos);
  for (const id of usuarios) await admin.auth.admin.deleteUser(id);
  const { count } = usuarios.length ? await admin.from("owners").select("id", { count: "exact", head: true }).in("id", usuarios) : { count: 0 };
  check("20. limpieza: no queda nada de la prueba en dev", count === 0, `dueños ${count}`);
}

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan`);
process.exit(fallos ? 1 : 0);
