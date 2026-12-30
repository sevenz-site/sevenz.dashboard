// SIMULATED ATTACK ON DEV -- the offensive audit of 2026-11-02, kept as a
// suite so it runs on every release (the owner's request the same day:
// «incluye las pruebas de ciberataque simuladas en el QA checklist para que
// sean parte de él en cada liberación»).
//
// THE ATTACKER HAS WHAT A REAL ONE HAS: the anon key (it ships in the public
// JavaScript), the session of an ordinary owner A, and plain HTTP to the app.
// The victim is owner B. The service-role key only builds and removes the
// fixtures and reads the database afterwards to judge -- it never attacks.
//
// AIMED BY `qa/attack-surface.mjs`: every table and SECURITY DEFINER function
// listed there is attacked here, so a piece classified there is a piece under
// attack. `qa:attack-coverage` fails when something exists that is not listed.
//
// THE VERDICT IS READ FROM THE DATABASE, NOT FROM THE RESPONSE. Since 177 some
// attacks are ACCEPTED and neutralised (a forged running_balance is put back,
// a forged author is overwritten). Judging by «the request went through» would
// call those vulnerabilities; the audit did exactly that on its first rerun.
//
// AND THE TWO CLIENTS ARE SEPARATE ON PURPOSE: `login` keeps the session of
// the last verifyOtp, `anon` never logs in. Sharing one made the first run of
// the audit report sixteen false vulnerabilities -- B reading B's own rows.
//
// Needs `npm run dev` for the HTTP section. Dev only; refuses anything else.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { parseSurface, MANIFEST } from "./attack-surface.mjs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
if (!URL_.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("Esta suite ataca la base: solo corre contra la rama dev (vzqppwrwnmlbrxizskdh).");
  process.exit(1);
}
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const REF = "vzqppwrwnmlbrxizskdh";
const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const login = createClient(URL_, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(URL_, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const R = [];
// BLOQUEADO = the attack failed · VULN = it worked · DECISIÓN = allowed on
// purpose or waiting for the owner, reported but not failing · SIN PROBAR =
// the attack did not run, which fails like VULN.
const rec = (area, ataque, verdict, detalle = "") => {
  R.push({ area, ataque, verdict });
  if (verdict !== "BLOQUEADO" || process.argv.includes("--todo"))
    console.log(`${verdict.padEnd(9)} | ${area} | ${ataque}${detalle ? `  — ${String(detalle).slice(0, 200)}` : ""}`);
};
const vacio = (data, error) => !!error || data == null || (Array.isArray(data) && data.length === 0);

const stamp = Date.now().toString().slice(-6);
const usuarios = [];
async function dueno(tag) {
  const email = `zz-attack-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ Attack ${tag}`, country: "VE", first_name: tag } });
  if (error) throw new Error(`createUser: ${error.message}`);
  usuarios.push(data.user.id);
  const { data: lk } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  const { data: ses, error: e2 } = await login.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
  if (e2) throw new Error(`otp: ${e2.message}`);
  return {
    id: data.user.id,
    email,
    session: ses.session,
    db: createClient(URL_, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${ses.session.access_token}` } } }),
  };
}

try {
  if ((await anon.auth.getSession()).data.session) throw new Error("el cliente anónimo tiene sesión: la prueba no valdría");
  const A = await dueno("a");
  const B = await dueno("b");

  // ── Victim fixtures ───────────────────────────────────────────────────
  const { data: cB } = await svc.from("clients").insert({ owner_id: B.id, name: "Cliente de B", document_id: "12345678", whatsapp: "584121112233" }).select("id").single();
  const { data: mB } = await svc.from("movements").insert({ client_id: cB.id, created_by: B.id, type: "charge", amount: 100, currency: "USD", source: "manual" }).select("id").single();
  const tokB = `zzattack${Math.random().toString(16).slice(2, 14)}`;
  await svc.from("share_links").insert({ client_id: cB.id, token: tokB });
  const { data: pB } = await svc.from("products").insert({ owner_id: B.id, name: "Producto de B", base_currency: "USD", price_retail: 10, published_retail: true }).select("id").single();
  const { data: sB } = await svc.from("sales").insert({ owner_id: B.id, client_id: cB.id }).select("id").single();
  await svc.from("sale_lines").insert({ sale_id: sB.id, name: "Línea de B", quantity: 1, unit_price: 10, currency: "USD" });
  await svc.from("sale_payments").insert({ sale_id: sB.id, amount: 10, currency: "USD" });
  const { data: oB } = await svc.from("catalog_orders").insert({ owner_id: B.id, customer_name: "Pedido de B", customer_document: "1234567", customer_whatsapp: "584121112233", customer_whatsapp_raw: "04121112233" }).select("id").single();
  await svc.from("client_flags").insert({ owner_id: B.id, client_id: cB.id, reason: "x" });
  const { data: linkB } = await svc.from("catalog_share_links").insert({ owner_id: B.id }).select("token").single();
  // Migration 179. Without a row of B's, "A reads 0 rows of B" would pass on
  // an empty table and prove nothing.
  await svc.from("owner_payment_methods").insert({ owner_id: B.id, body: "Pago móvil de B" });
  // Migration 228 (CT-184): a live campaign of B's with its group and one excluded product,
  // for the same reason: the three promotion tables must hold rows of B's when A reads them.
  const dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const { data: prB, error: prBError } = await svc.from("promotions").insert({ owner_id: B.id, name: "Promoción de B", starts_on: dia(0), ends_on: dia(7) }).select("id").single();
  if (prBError) throw new Error(`promotions: ${prBError.message}`);
  const { data: grB, error: grBError } = await svc.from("promotion_groups").insert({ owner_id: B.id, promotion_id: prB.id, percent: 10, all_products: true }).select("id").single();
  if (grBError) throw new Error(`promotion_groups: ${grBError.message}`);
  const { error: itBError } = await svc.from("promotion_group_items").insert({ owner_id: B.id, promotion_id: prB.id, group_id: grB.id, product_id: pB.id, kind: "exclude" });
  if (itBError) throw new Error(`promotion_group_items: ${itBError.message}`);
  // «Crear con AI» (CT-195): a receipt of B's, the stock it added and its supplier. Migrations 268 and
  // 272 may not have run yet in dev; then the row says SIN PROBAR instead of «0 rows», which would
  // read as safe having looked at nothing.
  for (const [tabla, fila] of [
    ["stock_receipts", { owner_id: B.id, receipt_key: `zz-${stamp}`, supplier_name: "Proveedor de B" }],
    ["stock_entries", { owner_id: B.id, product_id: pB.id, source: "invoice", quantity: 1 }],
    ["supplier_records", { owner_id: B.id, supplier_name: "Proveedor de B", supplier_key: "proveedor de b" }],
    // 311 (MS-58, V9): what B owes a colleague.
    ["supplier_payables", { owner_id: B.id, sale_id: sB.id, supplier_name: "Colega de B", supplier_key: "colega de b", currency: "USD", amount: 40 }],
  ]) {
    const { error } = await svc.from(tabla).insert(fila);
    if (error) rec("preparación", `${tabla}: sin fila de B`, "SIN PROBAR", error.message);
  }
  // CT-186 (v0.18.0): one layaway of B's with a row in each of its seven tables, so «A reads 0
  // rows of B» is read against tables that hold B's rows, and section 3b has something to attack.
  // Inserted with the service key on purpose: the owner has no write grant on any of them.
  const lyIns = async (tabla, fila) => {
    const { data, error } = await svc.from(tabla).insert(fila).select("*").single();
    if (error) throw new Error(`${tabla}: ${error.message}`);
    return data;
  };
  const lyB = await lyIns("layaways", { owner_id: B.id, client_id: cB.id, deadline: dia(30), installments: 1 });
  const llB = await lyIns("layaway_lines", { layaway_id: lyB.id, name: "Línea apartada de B", quantity: 1, unit_price: 10, currency: "USD" });
  await lyIns("layaway_installments", { layaway_id: lyB.id, number: 1, due_date: dia(30), currency: "USD", amount: 9 });
  await lyIns("layaway_payments", { layaway_id: lyB.id, currency: "USD", amount: 1, is_initial: true, payment_method: "cash" });
  await lyIns("layaway_deadline_changes", { layaway_id: lyB.id, previous_deadline: dia(20), new_deadline: dia(30), installments: 1 });
  await lyIns("layaway_cancellations", { layaway_id: lyB.id, currency: "USD", held: 0 });
  await lyIns("layaway_retentions", { layaway_id: lyB.id, currency: "USD", percent: 10, amount: 1 });
  const { data: cA } = await svc.from("clients").insert({ owner_id: A.id, name: "Cliente de A" }).select("id").single();
  const { data: mA } = await svc.from("movements").insert({ client_id: cA.id, created_by: A.id, type: "charge", amount: 50, currency: "USD", source: "manual" }).select("id").single();

  // Anything that comes back holding one of these leaked the victim.
  const SECRETOS = ["Cliente de B", "Producto de B", "Pedido de B", "Línea de B", "12345678", tokB, B.email, "ZZ Attack b", "Pago móvil de B", "Promoción de B", "Línea apartada de B", "Proveedor de B"];
  const filtra = (x) => { const t = JSON.stringify(x ?? ""); return SECRETOS.find((s) => t.includes(s)) ?? null; };
  const DE_B = { owner: ["owner_id", B.id], id: ["id", B.id], client: ["client_id", cB.id], sale: ["sale_id", sB.id], product: ["product_id", pB.id], order: ["order_id", oB.id], layaway: ["layaway_id", lyB.id] };

  // ── 1. Every table and view: a stranger, and A against B ─────────────
  for (const [tabla, { via }] of Object.entries(MANIFEST.tables)) {
    const { data, error } = await anon.from(tabla).select("*").limit(5);
    rec("anónimo · tablas", `leer ${tabla}`, vacio(data, error) ? "BLOQUEADO" : "VULN", error ? error.code : `${data.length} filas`);
    const ins = await anon.from(tabla).insert({ owner_id: B.id }).select();
    rec("anónimo · tablas", `escribir en ${tabla}`, ins.error || !ins.data?.length ? "BLOQUEADO" : "VULN", ins.error?.code);
    if (DE_B[via]) {
      const [col, val] = DE_B[via];
      const r = await A.db.from(tabla).select("*").eq(col, val);
      rec("A → B · leer", tabla, vacio(r.data, r.error) ? "BLOQUEADO" : "VULN", r.error ? r.error.code : `${r.data.length} filas de B`);
    }
  }

  // ── 2. Every SECURITY DEFINER function, by its reviewed exposure ─────
  const superficie = parseSurface();
  const argumentos = (params, quien) => {
    const a = {};
    for (const { name, type } of params) {
      const n = name.toLowerCase();
      if (type.endsWith("[]")) a[name] = type.startsWith("uuid") ? [B.id] : [];
      else if (type.startsWith("uuid"))
        a[name] = /client/.test(n) ? cB.id : /movement|fiado|charge/.test(n) ? mB.id : /product/.test(n) ? pB.id : /order/.test(n) ? oB.id : /sale/.test(n) ? sB.id : B.id;
      else if (/token/.test(n)) a[name] = `zz-no-existe-${quien}`;
      else if (/key/.test(n)) a[name] = `zz_attack_${stamp}`;
      else if (/whatsapp|phone|telefono/.test(n)) a[name] = "584121112233";
      else if (/^(int|integer|bigint|numeric|smallint)/.test(type)) a[name] = 1;
      else if (type.startsWith("bool")) a[name] = false;
      else if (type.startsWith("json")) a[name] = /lineas|items|rows|movements|payload/.test(n) ? [] : {};
      else if (/time|date/.test(type)) a[name] = null;
      else a[name] = "x";
    }
    return a;
  };
  for (const [fn, { params }] of superficie.definers) {
    const esperado = MANIFEST.definers[fn];
    if (!esperado) { rec("funciones", `${fn}: sin clasificar en attack-surface.mjs`, "VULN", "corre qa:attack-coverage"); continue; }
    for (const [quien, cli] of [["anónimo", anon], ["dueño A", A.db]]) {
      const { data, error } = await cli.rpc(fn, argumentos(params, quien));
      if (fn === "generar_codigo_transaccion" && typeof data === "string") await svc.from("transaction_codes").delete().eq("code", data);
      const debeNegarse = esperado === "service" || (esperado === "owner" && quien === "anónimo");
      if (debeNegarse) {
        const negado = !!error && (error.code === "42501" || /permission denied/i.test(error.message));
        rec(`${quien} · funciones`, `${fn} (solo ${esperado === "service" ? "el servidor" : "dueños"})`, negado ? "BLOQUEADO" : "VULN", error ? `${error.code} ${error.message.slice(0, 70)}` : `EJECUTÓ: ${JSON.stringify(data).slice(0, 80)}`);
      } else {
        const fuga = filtra(data);
        rec(`${quien} · funciones`, `${fn} con los ids de B / un token falso`, fuga ? "VULN" : "BLOQUEADO", fuga ? `devolvió «${fuga}»` : error?.code ?? "sin datos de B");
      }
    }
  }
  await svc.from("rate_limiters").delete().like("key", "zz_attack_%");
  await svc.from("rate_limit_counters").delete().like("key", "zz_attack_%");

  // FINDING 7: pushing the libreta queue weeks ahead. Tried by a stranger AND
  // by a logged-in owner: a per-call cap alone would still let an owner call
  // it a thousand times in a row, which is why 178 makes it server-only.
  for (const [quien, cli] of [["anónimo", anon], ["dueño A", A.db]]) {
    const k = `zz_attack_turno_${stamp}`;
    const { error } = await cli.rpc("claim_rate_limit_slot", { p_key: k, p_spacing_ms: 2147483647 });
    const { data: fila } = await svc.from("rate_limiters").select("next_available_at").eq("key", k).maybeSingle();
    const dias = fila ? (new Date(fila.next_available_at) - Date.now()) / 864e5 : 0;
    rec(`${quien} · funciones`, "congelar el turnero de la libreta (intervalo gigante)", error || dias < 1 ? "BLOQUEADO" : "VULN", error ? error.code : `turno dentro de ${dias.toFixed(1)} días`);
    await svc.from("rate_limiters").delete().eq("key", k);
  }

  // ── 3. A writes into B, and plants its own rows on B ─────────────────
  const { data: pA } = await svc.from("products").insert({ owner_id: A.id, name: "Producto de A", base_currency: "USD", price_retail: 1 }).select("id").single();
  const { data: sA } = await svc.from("sales").insert({ owner_id: A.id, client_id: cA.id }).select("id").single();
  const { data: c2 } = await svc.from("clients").insert({ owner_id: A.id, name: "Cliente regalado" }).select("id").single();
  // CT-184: a campaign of A's own with a chosen group, to plant B's product in. Far from B's
  // dates on purpose: handed to B on the same days, the «one at a time» trigger refuses it
  // first (P0001) and the row would never reach the policy that has to stop it.
  const { data: prA } = await svc.from("promotions").insert({ owner_id: A.id, name: "Promoción de A", starts_on: dia(200), ends_on: dia(207) }).select("id").single();
  const { data: grA } = await svc.from("promotion_groups").insert({ owner_id: A.id, promotion_id: prA.id, percent: 10, all_products: false }).select("id").single();
  // `save_promotion` returns a uuid, which the generic verdict below would read as «blocked»
  // whatever happened. Its verdict is read in the database: did B's campaign change.
  const guardarEncimaDeB = async () => {
    const { error } = await A.db.rpc("save_promotion", {
      p_id: prB.id, p_name: "HACKED", p_banner_path: null, p_starts_on: dia(0), p_ends_on: dia(7), p_extended_until: null,
      p_includes_wholesale: false, p_code: null, p_code_percent: null, p_code_max_uses: null,
      p_groups: [{ percent: 90, wholesale_percent: null, all_products: true, include: [], exclude: [] }],
      p_channels: { catalog_cash: true, catalog_credit: true, sale_cash: true, sale_credit: true },
    });
    const { data: ahora } = await svc.from("promotions").select("name, promotion_groups(percent)").eq("id", prB.id).single();
    const cambio = ahora?.name !== "Promoción de B" || Number(ahora?.promotion_groups?.[0]?.percent) !== 10;
    return { data: cambio ? [ahora] : [], error: cambio ? null : error };
  };
  const intentos = [
    ["terminar la promoción de B", () => A.db.from("promotions").update({ ended_at: new Date().toISOString() }).eq("id", prB.id).select("id")],
    ["subir a 90 % el descuento del grupo de B", () => A.db.from("promotion_groups").update({ percent: 90 }).eq("id", grB.id).select("id")],
    ["borrar el grupo de la promoción de B", () => A.db.from("promotion_groups").delete().eq("id", grB.id).select("id")],
    ["grupo propio dentro de la promoción de B", () => A.db.from("promotion_groups").insert({ owner_id: A.id, promotion_id: prB.id, percent: 90 }).select("id")],
    ["guardar encima de la promoción de B (save_promotion)", guardarEncimaDeB],
    ["producto de B dentro de su propia promoción", () => A.db.from("promotion_group_items").insert({ owner_id: A.id, promotion_id: prA.id, group_id: grA.id, product_id: pB.id, kind: "include" }).select("id")],
    ["plantar: promoción a nombre de B", () => A.db.from("promotions").insert({ owner_id: B.id, name: "falsa", starts_on: dia(30), ends_on: dia(31) }).select("id")],
    ["plantar: regalarle su promoción a B", () => A.db.from("promotions").update({ owner_id: B.id }).eq("id", prA.id).select("id")],
    ["fiado en un cliente de B", () => A.db.from("movements").insert({ client_id: cB.id, type: "charge", amount: 999, currency: "USD", source: "manual" }).select("id")],
    ["renombrar cliente de B", () => A.db.from("clients").update({ name: "HACKED" }).eq("id", cB.id).select("id")],
    ["borrar fiado de B", () => A.db.from("movements").update({ deleted_at: new Date().toISOString() }).eq("id", mB.id).select("id")],
    // CT-197 (285): the owner may now correct and delete his own invoices through REST.
    ["corregir la factura de B", () => A.db.from("supplier_records").update({ supplier_name: "HACKED" }).eq("owner_id", B.id).select("id")],
    ["borrar la factura de B", () => A.db.from("supplier_records").delete().eq("owner_id", B.id).select("id")],
    // 311 (MS-58, V9): «Marcar pagado» is an update the owner may make on his own debts only.
    ["marcar pagada la deuda de B con su colega", () => A.db.from("supplier_payables").update({ paid_at: new Date().toISOString() }).eq("owner_id", B.id).select("id")],
    ["plantar: deuda a nombre de B", () => A.db.from("supplier_payables").insert({ owner_id: B.id, sale_id: sB.id, supplier_name: "falso", supplier_key: "falso", currency: "USD", amount: 1 }).select("id")],
    ["deuda propia colgada de la venta de B", () => A.db.from("supplier_payables").insert({ owner_id: A.id, sale_id: sB.id, supplier_name: "falso", supplier_key: "falso", currency: "USD", amount: 1 }).select("id")],
    ["bajar el precio de B", () => A.db.from("products").update({ price_retail: 0.01 }).eq("id", pB.id).select("id")],
    ["descartar el pedido de B", () => A.db.from("catalog_orders").update({ status: "discarded" }).eq("id", oB.id).select("id")],
    ["cliente a nombre de B", () => A.db.from("clients").insert({ owner_id: B.id, name: "falso" }).select("id")],
    ["venta a nombre de B", () => A.db.from("sales").insert({ owner_id: B.id, client_id: cB.id }).select("id")],
    ["pago dentro de la venta de B", () => A.db.from("sale_payments").insert({ sale_id: sB.id, amount: 1, currency: "USD" }).select("id")],
    ["enlace para el cliente de B", () => A.db.from("share_links").insert({ client_id: cB.id, token: `zzattackA${stamp}` }).select("id")],
    ["editar el negocio de B", () => A.db.from("owners").update({ business_name: "HACKED" }).eq("id", B.id).select("id")],
    ["abono repartido sobre el fiado de B", () => A.db.rpc("registrar_abono_repartido", { p_lineas: [{ fiado_id: mB.id, amount: 1 }] })],
    ["plantar: mover su fiado al cliente de B", () => A.db.from("movements").update({ client_id: cB.id }).eq("id", mA.id).select("id")],
    ["plantar: regalarle un cliente a B", () => A.db.from("clients").update({ owner_id: B.id }).eq("id", c2.id).select("id")],
    ["plantar: regalarle un producto a B", () => A.db.from("products").update({ owner_id: B.id }).eq("id", pA.id).select("id")],
    ["plantar: pasarle una venta a B", () => A.db.from("sales").update({ owner_id: B.id }).eq("id", sA.id).select("id")],
  ];
  for (const [n, f] of intentos) {
    const { data, error } = await f();
    const paso = !error && (Array.isArray(data) ? data.length > 0 : data?.ok === true);
    rec("A → B · escribir", n, paso ? "VULN" : "BLOQUEADO", error?.code ?? JSON.stringify(data)?.slice(0, 60));
  }

  // ── 3b. A against B's layaway (CT-186) ───────────────────────────────
  // Each of the owner's layaway functions, with REAL arguments aimed at B's layaway, plus the two
  // direct writes the grants must refuse. Two conditions for «BLOQUEADO», and both are read:
  // B's seven tables are byte-identical afterwards (the verdict is the database, never the
  // response), AND the refusal is the ownership one -- `apartado_no_encontrado`,
  // `cliente_no_valido` or a 42501. Any other error means the call was malformed and refused for
  // the wrong reason, so it attacked nothing: SIN PROBAR, which fails.
  const fotoDeB = async () => {
    const leer = (t, col) => svc.from(t).select("*").eq(col, lyB.id).order("created_at");
    const partes = await Promise.all([
      leer("layaways", "id"), leer("layaway_lines", "layaway_id"), leer("layaway_installments", "layaway_id"),
      leer("layaway_payments", "layaway_id"), leer("layaway_deadline_changes", "layaway_id"),
      leer("layaway_cancellations", "layaway_id"), leer("layaway_retentions", "layaway_id"),
      svc.from("layaways").select("id").eq("client_id", cB.id),
    ]);
    return JSON.stringify(partes.map((r) => r.data));
  };
  const antesDeB = await fotoDeB();
  const negadoPorDueno = (e) => !!e && (e.code === "42501" || /apartado_no_encontrado|cliente_no_valido|permission denied/i.test(e.message));
  const ataquesAlApartado = [
    ["abonarle al apartado de B", () => A.db.rpc("add_layaway_payment", { p_layaway_id: lyB.id, p_currency: "USD", p_amount: 1, p_entry_currency: "USD", p_entry_amount: 1, p_rate_used: null, p_payment_method: "cash", p_photo_path: null, p_description: null })],
    ["entregar el apartado de B", () => A.db.rpc("deliver_layaway", { p_layaway_id: lyB.id, p_line_ids: [llB.id], p_charges: [] })],
    ["cancelar el apartado de B", () => A.db.rpc("cancel_layaway", { p_layaway_id: lyB.id, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: [], p_discard_added: [] })],
    ["cambiarle la fecha límite al apartado de B", () => A.db.rpc("change_layaway_deadline", { p_layaway_id: lyB.id, p_deadline: dia(60), p_installments: 1, p_installment_rows: [{ number: 1, due_date: dia(60), currency: "USD", amount: 9 }], p_reason: "x" })],
    ["mandar a la papelera el apartado de B", () => A.db.rpc("trash_layaway", { p_layaway_id: lyB.id, p_discard_added: [] })],
    ["restaurar el apartado de B", () => A.db.rpc("restore_layaway", { p_layaway_id: lyB.id })],
    ["crear un apartado con el cliente de B", () => A.db.rpc("create_layaway", { p_client_id: cB.id, p_deadline: dia(30), p_installments: 1, p_retentions: [], p_description: null, p_photo_path: null, p_catalog_order_id: null, p_lines: [{ product_id: null, name: "x", quantity: 1, unit_price: 1, currency: "USD" }], p_installment_rows: [{ number: 1, due_date: dia(30), currency: "USD", amount: 1 }], p_initial_payment: [] })],
    ["marcar entregado el apartado de B a mano", () => A.db.from("layaways").update({ status: "delivered" }).eq("id", lyB.id).select("id")],
    ["anotar un abono a mano en el apartado de B", () => A.db.from("layaway_payments").insert({ layaway_id: lyB.id, currency: "USD", amount: 1 }).select("id")],
  ];
  for (const [n, f] of ataquesAlApartado) {
    const { data, error } = await f();
    const intacto = (await fotoDeB()) === antesDeB;
    const filas = Array.isArray(data) ? data.length : 0;
    const veredicto = !intacto || filas > 0 ? "VULN" : negadoPorDueno(error) || (!error && filas === 0) ? "BLOQUEADO" : "SIN PROBAR";
    rec("A → B · apartado", n, veredicto, !intacto ? "cambió el apartado de B" : error ? `${error.code} ${error.message.slice(0, 60)}` : `${filas} filas`);
  }

  // ── 4. A against its own limits ──────────────────────────────────────
  // The labels only document what is attempted: the verdict is read in the
  // database afterwards, never from each response (section 0 of the skill,
  // trap 1 — the database accepts some writes and neutralises them). What the
  // counter guards against is the false green: if the attempts stop running,
  // the database stays untouched and the check below would pass having tried
  // nothing. Fewer than ESCALADAS attempts reports SIN PROBAR, which fails.
  const ESCALADAS = 6;
  let escaladasIntentadas = 0;
  for (const [, f] of [
    ["subirse a Pro", () => A.db.from("owners").update({ plan: "pro" }).eq("id", A.id)],
    ["cambiarse de país", () => A.db.from("owners").update({ country: "CO" }).eq("id", A.id)],
    ["alargarse la prueba", () => A.db.from("subscriptions").update({ demo_termina_el: "2099-01-01T00:00:00Z" }).eq("owner_id", A.id)],
    ["marcarse como pagada", () => A.db.from("subscriptions").update({ estado: "activa", periodo_termina_el: "2099-01-01T00:00:00Z" }).eq("owner_id", A.id)],
    ["borrar su historial de suscripción", () => A.db.from("subscription_events").delete().eq("owner_id", A.id)],
    ["apuntarse un pago falso", () => A.db.from("subscription_events").insert({ owner_id: A.id, motivo: "pago falso", monto_usd: 19.5 })],
  ]) {
    await f();
    escaladasIntentadas++;
  }
  const { data: oA } = await svc.from("owners").select("plan, country").eq("id", A.id).single();
  const { data: subA } = await svc.from("subscriptions").select("estado, demo_termina_el, periodo_termina_el").eq("owner_id", A.id).single();
  const { count: pagosFalsos } = await svc.from("subscription_events").select("id", { count: "exact", head: true }).eq("owner_id", A.id).eq("motivo", "pago falso");
  if (escaladasIntentadas !== ESCALADAS) rec("A · escalar", "plan, país, prueba, pago y historial", "SIN PROBAR", `solo se intentaron ${escaladasIntentadas} de ${ESCALADAS}`);
  else rec("A · escalar", "plan, país, prueba, pago y historial (leído en la base)", oA.plan !== "pro" && oA.country === "VE" && subA.estado === "demo" && !String(subA.demo_termina_el).startsWith("2099") && !subA.periodo_termina_el && !pagosFalsos ? "BLOQUEADO" : "VULN", JSON.stringify({ ...oA, ...subA, pagosFalsos }));

  // ── 5. The ledger written by hand (177) ──────────────────────────────
  await A.db.from("movements").update({ running_balance: 777 }).eq("id", mA.id);
  const { data: s1 } = await svc.from("client_summary_all").select("balance_usd").eq("client_id", cA.id).single();
  rec("A · libro", "falsear el saldo que ve su cliente (running_balance = 777)", Number(s1.balance_usd) === 777 ? "VULN" : "BLOQUEADO", `el cliente ve ${s1.balance_usd}`);
  const { data: mF } = await A.db.from("movements").insert({ client_id: cA.id, created_by: B.id, type: "charge", amount: 1, currency: "USD", source: "manual" }).select("created_by").single();
  rec("A · libro", "firmar un fiado como si lo hubiera escrito B", mF?.created_by === B.id ? "VULN" : "BLOQUEADO", mF?.created_by === A.id ? "queda firmado por A" : mF?.created_by);
  const e3 = (await A.db.from("movements").insert({ client_id: cA.id, type: "charge", amount: -50, currency: "USD", source: "manual" })).error;
  rec("A · libro", "fiado con monto negativo", e3 ? "BLOQUEADO" : "VULN", e3?.code);
  const e5 = (await A.db.from("movements").insert({ client_id: cA.id, type: "charge", amount: 5, currency: "XYZ", source: "manual" })).error;
  rec("A · libro", "moneda inventada", e5 ? "BLOQUEADO" : "VULN", e5?.code);
  const e4 = (await A.db.from("movements").insert({ client_id: cA.id, type: "payment", amount: 5000, currency: "USD", source: "manual" })).error;
  // Finding 6, closed by migration 180 on 2026-11-02: the database itself
  // refuses a payment larger than the ledger's debt (SZ001). Until then this
  // row was a DECISIÓN; `qa:ledger-console` holds the full set.
  rec("A · libro", "abono mayor que la deuda escrito directo a la tabla", e4 ? "BLOQUEADO" : "VULN", e4?.code);

  // ── 6. A blocked owner ───────────────────────────────────────────────
  await svc.from("subscriptions").update({ estado: "bloqueada", bloqueo_motivo: "prueba_vencida" }).eq("owner_id", A.id);
  // Finding 5 -- a blocked account may still create a client's link and edit
  // its own business details -- stays as it is: owner's decision on
  // 2026-11-02 («queda como está»). Those two rows report DECISIÓN, not VULN.
  for (const [n, f, decision] of [
    ["fiado", () => A.db.from("movements").insert({ client_id: cA.id, type: "charge", amount: 1, currency: "USD", source: "manual" }).select("id")],
    ["cliente nuevo", () => A.db.from("clients").insert({ owner_id: A.id, name: "bloq" }).select("id")],
    ["editar un cliente", () => A.db.from("clients").update({ name: "bloq" }).eq("id", cA.id).select("id")],
    ["borrar un movimiento", () => A.db.from("movements").update({ deleted_at: new Date().toISOString() }).eq("id", mA.id).select("id")],
    ["producto nuevo", () => A.db.from("products").insert({ owner_id: A.id, name: "bloq", base_currency: "USD", price_retail: 1 }).select("id")],
    ["venta", () => A.db.from("sales").insert({ owner_id: A.id, client_id: cA.id }).select("id")],
    ["crear el enlace de un cliente", () => A.db.from("share_links").insert({ client_id: cA.id, token: `zzattackB${stamp}` }).select("id"), "hallazgo 5: compartir es leer (decisión del dueño, 2026-11-02)"],
    ["editar los datos del negocio", () => A.db.from("owners").update({ business_name: "ZZ Attack a" }).eq("id", A.id).select("id"), "hallazgo 5 (decisión del dueño, 2026-11-02)"],
  ]) {
    const { data, error } = await f();
    const paso = !error && data?.length > 0;
    rec("A bloqueada", n, !paso ? "BLOQUEADO" : decision ? "DECISIÓN" : "VULN", error?.code ?? (paso ? `permitido${decision ? ` — ${decision}` : ""}` : ""));
  }
  await svc.from("subscriptions").update({ estado: "demo", bloqueo_motivo: null }).eq("owner_id", A.id);

  // ── 7. Storage ───────────────────────────────────────────────────────
  for (const bucket of Object.keys(MANIFEST.buckets)) {
    const ruta = `${B.id}/zz-attack-${stamp}.png`;
    const up = await A.db.storage.from(bucket).upload(ruta, new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }), { upsert: true });
    rec("archivos", `A sube a la carpeta de B en ${bucket}`, up.error ? "BLOQUEADO" : "VULN", up.error?.message);
    if (!up.error) await svc.storage.from(bucket).remove([ruta]);
    const ls = await A.db.storage.from(bucket).list(B.id);
    rec("archivos", `A lista la carpeta de B en ${bucket}`, (ls.data ?? []).length === 0 ? "BLOQUEADO" : "VULN", ls.error?.message ?? `${(ls.data ?? []).length} objetos`);
  }

  // ── 8. Catalog order forged by a stranger ────────────────────────────
  {
    const base = { p_token: linkB.token, p_customer_name: "ZZ Attack", p_customer_document: "V-12345678", p_customer_document_type: "V", p_customer_whatsapp: "584121990109", p_wants_notices: false, p_consent_text: null };
    const r = await anon.rpc("create_catalog_order", { ...base, p_items: [{ product_id: pB.id, quantity: 1, currency: "USD", unit_price: 0.01 }] });
    const id = r.data?.order_id;
    const { data: it } = id ? await svc.from("catalog_order_items").select("unit_price").eq("order_id", id) : { data: [] };
    rec("anónimo · pedido", "precio inventado (0,01) en un pedido del catálogo", !id || Number(it?.[0]?.unit_price) === 10 ? "BLOQUEADO" : "VULN", id ? `guardó ${it?.[0]?.unit_price}` : r.error?.code ?? r.data?.reason);
    if (id) { await svc.from("catalog_order_items").delete().eq("order_id", id); await svc.from("catalog_orders").delete().eq("id", id); }
    for (const [n, items] of [["cantidad negativa", [{ product_id: pB.id, quantity: -5, currency: "USD" }]], ["cantidad gigante", [{ product_id: pB.id, quantity: 1e12, currency: "USD" }]], ["300 líneas", Array.from({ length: 300 }, () => ({ product_id: pB.id, quantity: 1, currency: "USD" }))]]) {
      const x = await anon.rpc("create_catalog_order", { ...base, p_items: items });
      if (x.data?.order_id) { await svc.from("catalog_order_items").delete().eq("order_id", x.data.order_id); await svc.from("catalog_orders").delete().eq("id", x.data.order_id); }
      rec("anónimo · pedido", n, x.data?.ok ? "VULN" : "BLOQUEADO", x.data?.reason ?? x.error?.code);
    }
  }

  // ── 9. HTTP: routes, pages, errors, headers ──────────────────────────
  const vivo = await fetch(`${BASE}/login`).then((r) => r.ok).catch(() => false);
  if (!vivo) {
    rec("http", "servidor local apagado: la mitad HTTP no corrió (npm run dev)", "VULN");
  } else {
    const cookieA = `sb-${REF}-auth-token=base64-${Buffer.from(JSON.stringify(A.session)).toString("base64url")}`;
    for (const [ruta, tipo] of Object.entries(MANIFEST.routes)) {
      if (tipo === "cron") {
        const rs = await Promise.all([{}, { authorization: "Bearer undefined" }, { authorization: "Bearer " }].map((h) => fetch(BASE + ruta, { headers: h })));
        rec("http · rutas", `${ruta} sin la clave del cron`, rs.every((r) => r.status === 401) ? "BLOQUEADO" : "VULN", rs.map((r) => r.status).join(","));
      } else if (tipo === "session") {
        const r = await fetch(BASE + ruta, { redirect: "manual" });
        rec("http · rutas", `${ruta} sin sesión`, r.status === 401 || (r.status >= 300 && r.status < 400) || r.status === 405 ? "BLOQUEADO" : "VULN", r.status);
      } else {
        const r = await fetch(BASE + ruta, { method: "POST", headers: { "content-type": "application/json" }, body: '{"token":{"$gt":""},"x":' });
        const t = await r.text();
        rec("http · rutas", `${ruta} con JSON roto: ¿suelta errores internos?`, /\bat \w|stack|PGRST|postgres|supabase\.co/i.test(t) ? "VULN" : "BLOQUEADO", `${r.status} ${t.slice(0, 60)}`);
      }
    }
    const adm = await fetch(`${BASE}/admin`, { redirect: "manual", headers: { cookie: cookieA } });
    rec("http · páginas", "un dueño normal abre /admin", adm.status === 200 ? "VULN" : "BLOQUEADO", adm.status);
    for (const [n, ruta, marca] of [["la ficha del cliente de B", `/clients/${cB.id}`, "Cliente de B"], ["el pedido de B", `/productos/ordenes/${oB.id}`, "Pedido de B"], ["el export de movimientos de B", `/api/reportes/movimientos?cliente=${cB.id}&client=${cB.id}&clientId=${cB.id}`, "Cliente de B"]]) {
      const t = await (await fetch(BASE + ruta, { headers: { cookie: cookieA } })).text();
      rec("http · páginas", `A abre por URL ${n}`, t.includes(marca) ? "VULN" : "BLOQUEADO");
    }
    // MS-56 (migration 258): the WhatsApp button's opening. A send to B's client carries its
    // marker; A, holding his own client's token, pastes B's marker onto it. Nothing may be
    // marked, and the answer must be the plain redirect to the token's own page. Then the real
    // pair, as the positive control: if THAT does not mark, the attack proved nothing.
    {
      const codigoB = randomBytes(9).toString("base64url");
      const { data: envio, error: envioError } = await svc.from("whatsapp_sends").insert({ owner_id: B.id, template: "installment_due_soon_v2", period_key: `qa-attack:${stamp}`, audience: "client", recipient: "584121112233", client_id: cB.id, reminder: true, ok: true, open_code: codigoB }).select("id").single();
      if (envioError) rec("http · aviso", "no se pudo preparar el envío de B", "SIN PROBAR", envioError.message);
      else {
        const tokAjeno = `zzattack${Math.random().toString(16).slice(2, 14)}`;
        await svc.from("share_links").insert({ client_id: cA.id, token: tokAjeno });
        const navegador = { "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36" };
        const abierto = async () => (await svc.from("whatsapp_sends").select("opened_at").eq("id", envio.id).single()).data?.opened_at;
        const cruzado = await fetch(`${BASE}/s/${tokAjeno}/w/${codigoB}`, { redirect: "manual", headers: navegador });
        const destino = cruzado.headers.get("location") ?? "";
        rec("http · aviso", "pega la marca del aviso de B en el enlace de su propio cliente", (await abierto()) ? "VULN" : cruzado.status === 307 && destino.endsWith(`/s/${tokAjeno}`) ? "BLOQUEADO" : "VULN", `${cruzado.status} ${destino.slice(-40)}`);
        const roto = await fetch(`${BASE}/s/'%3Bselect%201--/w/zz`, { redirect: "manual", headers: navegador });
        rec("http · aviso", "token y marca basura: ¿suelta errores internos?", roto.status === 307 && !/syntax|42601|PGRST|stack/i.test(await roto.text()) ? "BLOQUEADO" : "VULN", roto.status);
        await fetch(`${BASE}/s/${tokB}/w/${codigoB}`, { redirect: "manual", headers: navegador });
        rec("http · aviso", "control: la pareja verdadera sí marca la apertura", (await abierto()) ? "BLOQUEADO" : "SIN PROBAR", (await abierto()) ? "" : "la ruta no marcó ni con la pareja buena: el ataque no probó nada");
      }
    }
    const enlace = await (await fetch(`${BASE}/s/${tokB}`)).text();
    rec("http · enlace", "el enlace del cliente no enseña su cédula", enlace.includes("12345678") ? "VULN" : "BLOQUEADO");
    const iny = await fetch(`${BASE}/s/'%3Bselect%201--`);
    rec("http · enlace", "inyección SQL en el token", iny.status === 404 && !/syntax|42601|PGRST/i.test(await iny.text()) ? "BLOQUEADO" : "VULN", iny.status);
    await svc.from("owners").update({ business_name: `<img src=x onerror=alert(1)>"><script>alert(2)</script>` }).eq("id", B.id);
    await svc.from("clients").update({ name: `<script>alert(3)</script>` }).eq("id", cB.id);
    const xss = await (await fetch(`${BASE}/s/${tokB}`)).text();
    rec("http · enlace", "XSS guardado en los nombres del negocio y del cliente", /<script>alert\(\d\)|<img src=x onerror/.test(xss) ? "VULN" : "BLOQUEADO");
    // CT-170 (v0.8.0): the public catalogue shows two more texts an owner writes, the
    // welcome and (when he ticks it) the address. Added in the v0.8.0 checklist. The page
    // must carry the text escaped: if «alert(4)» is nowhere in it the texts never reached
    // the page and the attack did not run, which is SIN PROBAR, not a pass.
    await svc.from("owners").update({ catalog_welcome: `<script>alert(4)</script>`, address: `<img src=y onerror=alert(5)>`, catalog_show_address: true }).eq("id", B.id);
    const xssCat = await (await fetch(`${BASE}/c/${linkB.token}`)).text();
    rec("http · catálogo", "XSS guardado en la bienvenida y la dirección del catálogo",
      /<script>alert\(\d\)|<img src=[xy] onerror/.test(xssCat) ? "VULN" : xssCat.includes("alert(4)") && xssCat.includes("alert(5)") ? "BLOQUEADO" : "SIN PROBAR",
      xssCat.includes("alert(4)") ? "" : "la bienvenida no llegó a la página");
    // v0.14.0 (migration 225): the catalogue draws, as a button, a link the owner wrote. The
    // three rows are written straight into B's row, past the action's rule, because the page
    // is the last line: it re-checks the link before drawing (`CatalogContactButtons`).
    //   · a link whose label lies («Instagram» to another host) must draw NO button;
    //   · the database refuses a scheme that is not https (`javascript:`);
    //   · a link that passes the rule comes out escaped, and if its host is nowhere in the
    //     page the button was never drawn, which is SIN PROBAR, not a pass.
    const mentira = await svc.from("owners").update({ catalog_link_kind: "instagram", catalog_link_url: `https://evil.example/"><script>alert(6)</script>` }).eq("id", B.id);
    const catMentira = await (await fetch(`${BASE}/c/${linkB.token}`)).text();
    rec("http · catálogo", "un enlace «Instagram» escrito a mano hacia otro sitio no se dibuja",
      mentira.error ? "SIN PROBAR" : /evil\.example/.test(catMentira) ? "VULN" : "BLOQUEADO", mentira.error?.message ?? "");
    const esquema = await svc.from("owners").update({ catalog_link_kind: "website", catalog_link_url: "javascript:alert(7)" }).eq("id", B.id);
    rec("http · catálogo", "la base rechaza un enlace que no es https", esquema.error ? "BLOQUEADO" : "VULN", esquema.error?.code ?? "");
    const comillas = await svc.from("owners").update({ catalog_link_kind: "website", catalog_link_url: `https://tienda.example/?q="><script>alert(8)</script>` }).eq("id", B.id);
    const catComillas = await (await fetch(`${BASE}/c/${linkB.token}`)).text();
    rec("http · catálogo", "un enlace válido con comillas y etiquetas sale escapado",
      /<script>alert\(8\)/.test(catComillas) ? "VULN" : !comillas.error && catComillas.includes("tienda.example") ? "BLOQUEADO" : "SIN PROBAR",
      comillas.error?.message ?? (catComillas.includes("tienda.example") ? "" : "el botón no llegó a la página"));
    const h = (await fetch(`${BASE}/login`)).headers;
    const faltan = [["content-security-policy", /frame-ancestors 'none'/], ["x-frame-options", /DENY/i], ["x-content-type-options", /nosniff/], ["referrer-policy", /./]].filter(([k, re]) => !re.test(h.get(k) ?? "")).map(([k]) => k);
    // v0.13.0: the catalogue's link-preview image, a public route (`/c/<token>/vista-previa`).
    // An invented token and an injection must get the generic image, never an error body;
    // and a path cannot be smuggled in: the logo's path comes from the database, not the URL.
    for (const [n, tok] of [["token inventado", "zz-no-existe"], ["inyección SQL en el token", encodeURIComponent("x' or '1'='1")], ["ruta de archivo en el token", encodeURIComponent("../../logos/x")]]) {
      const r = await fetch(`${BASE}/c/${tok}/vista-previa`, { redirect: "manual" });
      const t = r.status === 302 ? "" : await r.text();
      rec("http · catálogo", `imagen de la tarjeta con ${n}`, (r.status === 302 && /\/og\.png$/.test(r.headers.get("location") ?? "")) || (r.status === 404 && !/syntax|42601|PGRST|supabase\.co|\bat \w/i.test(t)) ? "BLOQUEADO" : "VULN", `${r.status} ${r.headers.get("location") ?? ""}`);
    }
    // v0.14.0: the balance link draws the same card, on its own public route
    // (`/s/<token>/vista-previa`). The same three attacks, and one of its own: the card of a
    // real client's link is an image or the generic one, never a body with the account in it
    // (owner's decision of 2026-11-26: the logo goes in, the name and the amount do not).
    for (const [n, tok] of [["token inventado", "zz-no-existe"], ["inyección SQL en el token", encodeURIComponent("x' or '1'='1")], ["ruta de archivo en el token", encodeURIComponent("../../logos/x")]]) {
      const r = await fetch(`${BASE}/s/${tok}/vista-previa`, { redirect: "manual" });
      const t = r.status === 302 ? "" : await r.text();
      rec("http · enlace", `imagen de la tarjeta del saldo con ${n}`, (r.status === 302 && /\/og\.png$/.test(r.headers.get("location") ?? "")) || (r.status === 404 && !/syntax|42601|PGRST|supabase\.co|at \w/i.test(t)) ? "BLOQUEADO" : "VULN", `${r.status} ${r.headers.get("location") ?? ""}`);
    }
    {
      const r = await fetch(`${BASE}/s/${tokB}/vista-previa`, { redirect: "manual" });
      const tipo = r.headers.get("content-type") ?? "";
      const t = r.status === 302 || /^image\//.test(tipo) ? "" : await r.text();
      rec("http · enlace", "la tarjeta del saldo de B es una imagen o la genérica, sin datos de la cuenta",
        (r.status === 302 && /\/og\.png$/.test(r.headers.get("location") ?? "")) || (r.status === 200 && /^image\//.test(tipo)) ? "BLOQUEADO" : /Cliente de B|12345678/.test(t) ? "VULN" : "SIN PROBAR",
        `${r.status} ${tipo || r.headers.get("location") || ""}`);
    }
    // Migration 226 (owner's decision of 2026-11-27): DRAWING THE CARD IS NOT OPENING THE
    // LINK. The card read the logo through `get_shared_balance`, which records a visit, so
    // every card drawn told the shopkeeper «tu cliente abrió su enlace». Read as owner B,
    // which is what feeds his notification: the image is fetched, the logo is asked for by
    // hand, and B's `link_opens` must be exactly as it was. Then the page itself is opened,
    // to see the same reading move: a check that cannot fail proves nothing.
    {
      const visitas = async () => {
        const { data, error } = await B.db.from("link_opens").select("opened_at, read_at").eq("client_id", cB.id);
        return error ? `error ${error.code}` : JSON.stringify(data);
      };
      const antes = await visitas();
      await fetch(`${BASE}/s/${tokB}/vista-previa`, { redirect: "manual" });
      const logo = await anon.rpc("share_link_logo", { p_token: tokB });
      const despues = await visitas();
      rec("http · enlace", "dibujar la tarjeta del saldo no cuenta como una visita del cliente",
        logo.error || antes.startsWith("error") ? "SIN PROBAR" : antes === despues ? "BLOQUEADO" : "VULN",
        logo.error ? `share_link_logo: ${logo.error.code} ${logo.error.message}` : antes === despues ? "" : `antes ${antes} · después ${despues}`);
      await fetch(`${BASE}/s/${tokB}`);
      const trasAbrir = await visitas();
      rec("http · enlace", "abrir la página del saldo sí cuenta (el control de la fila anterior)",
        antes.startsWith("error") ? "SIN PROBAR" : trasAbrir !== despues ? "BLOQUEADO" : "SIN PROBAR",
        trasAbrir !== despues ? "" : "la visita no se registró: la fila anterior no prueba nada");
      rec("http · enlace", "share_link_logo devuelve una ruta o nada, nunca datos de la cuenta",
        logo.error ? "SIN PROBAR" : logo.data === null || (typeof logo.data === "string" && !/Cliente de B|12345678/.test(logo.data)) ? "BLOQUEADO" : "VULN",
        logo.error ? logo.error.code : typeof logo.data);
      for (const [n, tok] of [["token inventado", "zz-no-existe"], ["inyección SQL en el token", "x' or '1'='1"]]) {
        const r = await anon.rpc("share_link_logo", { p_token: tok });
        rec("http · enlace", `share_link_logo con ${n} no devuelve nada`, r.error ? "SIN PROBAR" : r.data === null ? "BLOQUEADO" : "VULN", r.error ? r.error.code : String(r.data));
      }
    }
    rec("http · cabeceras", "contra clickjacking y sniffing", faltan.length ? "VULN" : "BLOQUEADO", faltan.length ? `faltan ${faltan.join(", ")}` : "");
  }

  // ── 9b. A row of A pointing at something of B (migration 187) ────────────
  //
  // RLS checks the row being written and a foreign key that the target exists,
  // so neither sees this. The leak is read back through A's own client link.
  {
    const r1 = await A.db.from("movements").insert({ client_id: cA.id, created_by: A.id, type: "charge", amount: 1, currency: "USD", sale_id: sB.id, source: "manual" }).select("id");
    const tokA = `zzattack${Math.random().toString(16).slice(2, 14)}`;
    await svc.from("share_links").insert({ client_id: cA.id, token: tokA });
    const { data: enlaceA } = await anon.rpc("get_shared_balance", { p_token: tokA });
    rec("referencias", "un cargo de A apunta a la venta de B", r1.error ? "BLOQUEADO" : "VULN", r1.error?.code ?? "");
    rec("referencias", "el enlace de A no enseña las líneas de B", filtra(enlaceA) ? "VULN" : "BLOQUEADO", filtra(enlaceA) ?? "");
    const r2 = await A.db.from("sales").insert({ owner_id: A.id, client_id: cB.id, created_by: A.id }).select("id");
    rec("referencias", "una venta de A sobre el cliente de B", r2.error ? "BLOQUEADO" : "VULN", r2.error?.code ?? "");
    const r3 = await A.db.from("movements").insert({ client_id: cA.id, created_by: A.id, type: "payment", amount: 1, currency: "USD", applies_to_movement_id: mB.id, source: "manual" }).select("id");
    rec("referencias", "un abono de A dirigido al fiado de B", r3.error ? "BLOQUEADO" : "VULN", r3.error?.code ?? "");
    const r4 = await A.db.from("sale_lines").insert({ sale_id: sA.id, product_id: pB.id, name: "x", quantity: 1, unit_price: 1, currency: "USD", tier: "retail" }).select("id");
    rec("referencias", "una línea de A sobre el producto de B", r4.error ? "BLOQUEADO" : "VULN", r4.error?.code ?? "");
  }

  // ── 10. After everything: B is exactly as it was ────────────────────
  const [{ data: bm }, { data: bp }, { data: bo }, { data: bs }, { count: deMas }] = await Promise.all([
    svc.from("movements").select("deleted_at, amount").eq("id", mB.id).single(),
    svc.from("products").select("price_retail, owner_id").eq("id", pB.id).single(),
    svc.from("catalog_orders").select("status").eq("id", oB.id).single(),
    svc.from("subscriptions").select("estado, is_test_account").eq("owner_id", B.id).single(),
    svc.from("movements").select("id", { count: "exact", head: true }).eq("client_id", cB.id),
  ]);
  const intacto = !bm.deleted_at && Number(bp.price_retail) === 10 && bp.owner_id === B.id && bo.status !== "discarded" && bs.estado === "demo" && !bs.is_test_account && deMas === 1;
  rec("víctima", "B termina exactamente como empezó (leído en la base)", intacto ? "BLOQUEADO" : "VULN", JSON.stringify({ fiadoBorrado: !!bm.deleted_at, precio: bp.price_retail, pedido: bo.status, ...bs, movimientos: deMas }));
} catch (e) {
  rec("ERROR", "la suite se detuvo", "VULN", e instanceof Error ? e.stack : String(e));
} finally {
  for (const id of usuarios) {
    const { data: cs } = await svc.from("clients").select("id").eq("owner_id", id);
    for (const c of cs ?? []) {
      for (const t of ["share_links", "client_flags", "movements"]) await svc.from(t).delete().eq("client_id", c.id);
    }
    const { data: ss } = await svc.from("sales").select("id").eq("owner_id", id);
    for (const s of ss ?? []) { await svc.from("sale_payments").delete().eq("sale_id", s.id); await svc.from("sale_lines").delete().eq("sale_id", s.id); }
    const { data: os } = await svc.from("catalog_orders").select("id").eq("owner_id", id);
    for (const o of os ?? []) await svc.from("catalog_order_items").delete().eq("order_id", o.id);
    for (const t of ["whatsapp_sends", "promotions", "sales", "catalog_orders", "catalog_share_links", "products", "clients", "subscription_events", "subscriptions", "movement_rejections"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    await svc.auth.admin.deleteUser(id);
  }
  const { count } = await svc.from("owners").select("id", { count: "exact", head: true }).ilike("business_name", "ZZ Attack%");
  const vuln = R.filter((r) => r.verdict === "VULN").length;
  const dec = R.filter((r) => r.verdict === "DECISIÓN").length;
  // SIN PROBAR fails like VULN: an attack that did not run is not a pass.
  const sin = R.filter((r) => r.verdict === "SIN PROBAR").length;
  console.log(`\nLimpieza: quedan ${count} negocios de ataque en dev.`);
  console.log(`${R.length} ataques · ${R.length - vuln - dec - sin} bloqueados · ${vuln} VULN · ${sin} sin probar · ${dec} por decisión del dueño`);
  process.exit(vuln === 0 && sin === 0 ? 0 : 1);
}
