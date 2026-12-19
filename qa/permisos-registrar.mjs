// PL-52 phase 2, blocks «Registrar» and «Transacciones», against DEV (vzqppwrwnmlbrxizskdh):
// selling, fiado, abono, notebook, deleting, restoring and returns, called the way the browser
// calls them with an EMPLOYEE'S session, first without the permission and then with it; then the
// same writes straight to the database (migration 280). Each refusal has its positive control.
//
// Before 280 has run it does only what does not need it: the app's own refusals and that the
// owner keeps working. It says so, and exits non-zero, so that half a run never reads as a pass.
// Needs the dev server of THIS folder (it reads its action manifest): QA_BASE_URL.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire(process.cwd() + "/package.json");
const { createClient } = require("@supabase/supabase-js");

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
const REF = "vzqppwrwnmlbrxizskdh";
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes(REF)) { console.error("NO ES DEV: me niego a correr"); process.exit(1); }
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const IDS = join(tmpdir(), "sevenz-qa-permisos-registrar.json");
const users = [];
const stamp = Date.now().toString().slice(-6);
const remember = (id) => { users.push(id); writeFileSync(IDS, JSON.stringify(users)); };

const rows = [];
function check(test, ok, note = "") {
  rows.push({ test, ok, note });
  console.log(`${ok ? "✅" : "❌"} ${test}${note ? ` · ${note}` : ""}`);
}

async function session(email) {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { data: lk, error: el } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  if (el) throw el;
  const { data: s, error } = await c.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
  if (error) throw error;
  return s.session;
}
function cookieOf(s) {
  const v = "base64-" + Buffer.from(JSON.stringify(s), "utf8").toString("base64url");
  const MAX = 3180;
  const parts = v.length <= MAX
    ? [[`sb-${REF}-auth-token`, v]]
    : Array.from({ length: Math.ceil(v.length / MAX) }, (_, i) => [`sb-${REF}-auth-token.${i}`, v.slice(i * MAX, (i + 1) * MAX)]);
  return [...parts.map(([n, val]) => `${n}=${val}`), "sz_signed_in=1"].join("; ");
}
function asUser(s) {
  return createClient(URL_, ANON, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${s.access_token}` } } });
}
async function get(path, cookie) {
  const r = await fetch(BASE + path, { headers: cookie ? { cookie } : {}, redirect: "manual" });
  // React separates adjacent text pieces with <!-- --> in server HTML, so
  // «{live} de {cap}» arrives as «2<!-- --> de <!-- -->2». Read it as shown.
  const t = (await r.text()).replace(/<!-- -->/g, "");
  const notFound = r.status === 404 || /name="robots" content="noindex"/.test(t);
  return { status: r.status, notFound, text: t, location: (r.headers.get("location") ?? "").replace(BASE, "") };
}
// A redirect from a server component streams as 200 with a meta refresh / NEXT_REDIRECT marker.
function landed(r) {
  if (r.location) return r.location;
  const m = r.text.match(/NEXT_REDIRECT;(?:replace|push);([^;"\\]+);/);
  return m ? m[1] : null;
}

async function newOwner(tag) {
  const email = `zz-permreg-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: `ZZ PermReg ${tag} ${stamp}`, country: "VE", first_name: "Marta", last_name: "González" },
  });
  if (error) throw error;
  remember(data.user.id);
  return { id: data.user.id, email };
}
// Like the admin's plan change (058/062): the subscription takes the plan's
// limits along with its code. Changing only plan_code would leave the copy
// made at signup (team_members 0) in charge.
async function setPlan(ownerId, estado, plan) {
  const { data: p } = await svc.from("plans").select("limites").eq("code", plan).single();
  const patch = { estado, plan_code: plan, limites: p.limites };
  if (estado === "demo") patch.demo_termina_el = new Date(Date.now() + 30 * 86400000).toISOString();
  const { error } = await svc.from("subscriptions").update(patch).eq("owner_id", ownerId);
  if (error) throw error;
}
async function addMember(ownerId, first, status = "invited") {
  const email = `zz-permreg-${first.toLowerCase()}-${stamp}-${randomBytes(2).toString("hex")}@sevenz-qa.test`;
  const { data: row, error } = await svc.from("business_members").insert({
    owner_id: ownerId, first_name: first, last_name: "Prueba", email, status: "invited",
    permissions: ["clients.view"],
  }).select("id, invite_key").single();
  if (error) {
    if (status === "active") throw new Error(`No pude crear a ${first}: ${error.message}`);
    return { error };
  }
  if (status === "invited") {
    // As issueInviteLink does: an invitation always carries a 48 h link. One
    // without it reads as «Invitación vencida», which is right for it.
    await svc.from("business_member_invite_links").upsert({ member_id: row.id, token: randomBytes(32).toString("base64url") });
    await svc.from("business_members").update({ invite_expires_at: new Date(Date.now() + 48 * 3600000).toISOString() }).eq("id", row.id);
  }
  if (status === "active") {
    const { data: inv, error: ei } = await svc.auth.admin.generateLink({
      type: "invite", email, options: { data: { sevenz_invite_key: row.invite_key } },
    });
    if (ei) throw ei;
    remember(inv.user.id);
    await svc.auth.admin.updateUserById(inv.user.id, { email_confirm: true });
    const { error: eu } = await svc.from("business_members")
      .update({ status: "active", activated_at: new Date().toISOString() }).eq("id", row.id);
    if (eu) throw eu;
  }
  return { id: row.id, email };
}

// ── Calling an action exactly like the browser does (as qa/attack-actions.mjs) ──
const { encodeReply } = require("next/dist/compiled/react-server-dom-webpack/client.edge");
// `QA_MANIFIESTO=build` when the server is a `next start`, as in attack-actions: its action ids are other.
const MANIFEST = new URL(
  process.env.QA_MANIFIESTO === "build" ? "../.next/server/server-reference-manifest.json" : "../.next/dev/server/server-reference-manifest.json",
  import.meta.url,
);
function actionId(key) {
  if (!existsSync(MANIFEST)) return null;
  const m = JSON.parse(readFileSync(MANIFEST, "utf8")).node;
  return Object.entries(m).find(([, v]) => `${v.filename}#${v.exportedName}`.replace(/\\/g, "/") === key)?.[0] ?? null;
}
function valorDeLaAccion(texto) {
  const filas = texto.split("\n");
  const raiz = filas.find((l) => l.startsWith("0:"));
  const ref = raiz && /"a":"\$@([0-9a-f]+)"/.exec(raiz)?.[1];
  if (!ref) return new Error(texto.slice(0, 120) || "respuesta vacía");
  const propias = filas.filter((l) => l.startsWith(`${ref}:`) && !l.startsWith(`${ref}:D`));
  const ultima = propias.at(-1);
  if (!ultima) return new Error("sin valor");
  if (ultima.startsWith(`${ref}:E`)) return new Error(ultima.slice(ref.length + 2, 160));
  const cuerpo = ultima.slice(ref.length + 1);
  if (cuerpo === "\"$undefined\"") return undefined;
  try { return JSON.parse(cuerpo); } catch { return cuerpo; }
}

async function act(key, args, cookie, page = "/equipo/perfil") {
  const id = actionId(key);
  if (!id) throw new Error(`acción no compilada: ${key}`);
  const body = await encodeReply(args);
  const headers = { "next-action": id, accept: "text/x-component", origin: BASE, cookie };
  if (typeof body === "string") headers["content-type"] = "text/plain;charset=UTF-8";
  const r = await fetch(BASE + page, { method: "POST", headers, body, redirect: "manual" });
  const text = await r.text();
  return { status: r.status, value: valorDeLaAccion(text), text };
}

const V = "app/(app)/ventas/actions.ts#";
const A = "app/(app)/abonos/actions.ts#";
const D = "app/(app)/dashboard/actions.ts#";
const R = "app/(app)/devoluciones/actions.ts#";
const I = "app/(app)/import/actions.ts#";

try {
  const { data: led } = await svc.from("schema_migrations").select("key").eq("key", "280_employee_permissions_sales").maybeSingle();
  const has280 = Boolean(led);

  const marta = await newOwner("marta");
  await setPlan(marta.id, "activa", "pro");
  await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", marta.id);
  const luis = await addMember(marta.id, "Luis", "active");
  const luisId = (await svc.from("business_members").select("user_id").eq("id", luis.id).single()).data.user_id;
  const grant = async (...keys) => {
    const { error } = await svc.from("business_members").update({ permissions: keys }).eq("id", luis.id);
    if (error) throw error;
  };
  const one = async (q) => { const { data, error } = await q; if (error) throw error; return data; };
  const newClient = (owner, name, extra = {}) => one(svc.from("clients").insert({
    owner_id: owner, name, document_id: String(10000000 + Math.floor(Math.random() * 8e7)), document_country: "VE", ...extra,
  }).select("id, document_id").single());
  const newProduct = (owner, name, price) => one(svc.from("products").insert({
    owner_id: owner, name, base_currency: "USD", price_retail: price, stock_opening: 100, cost: 4, cost_currency: "USD",
  }).select("id").single());
  const pedro = await newClient(marta.id, "Pedro");
  const rice = await newProduct(marta.id, "ZZ Arroz", 10);
  const rival = await newOwner("rival");
  const foreign = await newClient(rival.id, "Ajeno");

  const [martaS, luisS] = await Promise.all([session(marta.email), session(luis.email)]);
  const martaC = cookieOf(martaS), luisC = cookieOf(luisS);
  const asMarta = asUser(martaS), asLuis = asUser(luisS);
  // Compile the screens that carry the actions, two at a time: the dev server shares this machine.
  await Promise.all(["/ventas/nueva", "/import"].map((p) => get(p, martaC)));
  await Promise.all([`/clients/${pedro.id}`, "/notificaciones"].map((p) => get(p, martaC)));

  const denied = (r) => /No tienes el permiso|Solo el dueño/.test(JSON.stringify(r.value ?? "") + r.text);
  const says = (r) => JSON.stringify(r.value ?? null).slice(0, 170);
  const line = (q = 1) => ({ productId: rice.id, quantity: q, currency: "USD" });
  const pay = (amount) => ({ currency: "USD", amount });
  const credit = { currency: "USD", plazoDias: 15, cuotas: null };
  const sell = (over, cookie = luisC) => act(V + "registrarVenta", [{ clientId: pedro.id, lineas: [line()], pagos: [pay(10)], credito: [], ...over }], cookie, "/ventas/nueva");
  const sales = async () => (await svc.from("sales").select("id", { count: "exact", head: true }).eq("owner_id", marta.id)).count;
  const sale = (id) => one(svc.from("sales").select("id, created_by, deleted_at, client_id").eq("id", id).maybeSingle());
  const mov = (id) => one(svc.from("movements").select("*").eq("id", id).maybeSingle());
  const balance = async (id) => Number((await one(svc.from("client_summary").select("balance_usd").eq("client_id", id).maybeSingle()))?.balance_usd ?? 0);
  const stock = async () => Number((await one(svc.from("products").select("stock_opening").eq("id", rice.id).single())).stock_opening);
  const notices = async (ids) => one(svc.from("movement_deletions").select("*").in("movement_id", ids));
  const saleNotices = async (id) => one(svc.from("sale_deletions").select("*").eq("sale_id", id));
  const directed = (fiadoId, monto, cookie = luisC) => act(A + "registrarAbonoDirigido", [{ fiadoId, monto, monedaTecleada: "USD" }], cookie, "/clients");
  const CASH = ["catalog.view", "sales.cash"];
  const CREDIT = ["clients.view", "clients.balance", "catalog.view", "sales.credit"];
  const SEES = ["clients.view", "clients.balance", "clients.transactions"];

  // ── 1. Marta keeps doing everything (needs no 280) ────────────────────────
  let r = await sell({}, martaC);
  check("Marta vende de contado", r.value?.ok === true, says(r));
  const cashOfMarta = r.value?.saleId;
  r = await sell({ pagos: [pay(4)], credito: [credit] }, martaC);
  const fiadoOfMarta = r.value?.fiado?.[0]?.movementId;
  check("Marta fía $6", r.value?.ok === true && (await balance(pedro.id)) === 6, says(r));
  // The payment, detail and return screens hang from a fiado, so they can only be compiled now.
  await Promise.all([`/abonos/nuevo/${fiadoOfMarta}/monto`, `/transacciones/${fiadoOfMarta}`].map((p) => get(p, martaC)));
  await Promise.all([`/abonos/nuevo?cliente=${pedro.id}`, `/ventas/${cashOfMarta}`].map((p) => get(p, martaC)));
  r = await directed(fiadoOfMarta, 2, martaC);
  check("Marta registra un abono de $2", r.value?.ok === true && (await balance(pedro.id)) === 4, says(r));
  r = await act(D + "deleteMovement", [r.value?.movementId], martaC, "/clients");
  check("Marta lo elimina", r.value?.error === null && (await balance(pedro.id)) === 6, says(r));
  r = await act(V + "eliminarVenta", [cashOfMarta], martaC, "/clients");
  const martasNotice = (await saleNotices(cashOfMarta))[0];
  check("Marta elimina su venta: un aviso, escrito por la app", r.value?.ok === true && (await saleNotices(cashOfMarta)).length === 1, says(r));
  r = await act(V + "restaurarVenta", [martasNotice?.id], martaC, "/notificaciones");
  check("Y la restaura", r.value?.ok === true && (await sale(cashOfMarta)).deleted_at === null, says(r));

  // ── 2. Refused by the app without the permission (needs no 280) ───────────
  const before = await sales();
  await grant("catalog.view", ...CREDIT);
  r = await sell({});
  check("Contado teniendo solo «Fiados»: rechazado", denied(r) && (await sales()) === before, says(r));
  await grant(...CASH, "clients.view");
  r = await sell({ pagos: [pay(4)], credito: [credit] });
  check("Dejar $6 fiados teniendo solo «Contado»: rechazado", denied(r) && (await sales()) === before, says(r));
  r = await sell({ lineas: [], sinProducto: { montos: [pay(5)] }, pagos: [pay(5)] });
  check("Venta sin producto sin su permiso: rechazado", denied(r) && (await sales()) === before, says(r));
  await grant(...CASH);
  r = await sell({});
  check("Contado a Pedro sin «Ver clientes»: rechazado", denied(r) && (await sales()) === before, says(r));
  await grant(...CASH, ...CREDIT);
  r = await directed(fiadoOfMarta, 1);
  check("Abono sin su permiso: rechazado", denied(r) && (await balance(pedro.id)) === 6, says(r));
  r = await act(A + "registrarAbonoRepartido", [{ clienteId: pedro.id, libro: "USD", montoTecleado: 1, monedaTecleada: "USD" }], luisC, "/clients");
  check("Abono repartido sin su permiso: rechazado", denied(r) && (await balance(pedro.id)) === 6, says(r));
  r = await act(V + "eliminarVenta", [cashOfMarta], luisC, "/clients");
  check("Eliminar una venta sin su permiso: rechazado", denied(r) && (await sale(cashOfMarta)).deleted_at === null, says(r));
  r = await act(D + "deleteMovement", [fiadoOfMarta], luisC, "/clients");
  check("Eliminar un fiado sin su permiso: rechazado", denied(r) && (await mov(fiadoOfMarta)).deleted_at === null, says(r));
  const riceLine = (await one(svc.from("sale_lines").select("id, sale_id").eq("sale_id", (await mov(fiadoOfMarta)).sale_id))) [0];
  const giveBack = { movementId: fiadoOfMarta, lineId: riceLine.id, quantity: 1, fiados: [], aFavor: 0, efectivo: 4 };
  r = await act(R + "registrarDevolucion", [giveBack], luisC, "/clients");
  check("Devolución sin su permiso: rechazado", denied(r) && (await balance(pedro.id)) === 6, says(r));
  const page = (over = {}) => ({ client_id: pedro.id, client_name: "Pedro", type: "charge", amount: 3, description: null, document_id: null, whatsapp: null, currency: "USD", ...over });
  r = await act(I + "confirmImport", [[page()]], luisC, "/clients");
  check("Libreta sin su permiso: rechazado", denied(r) && (await balance(pedro.id)) === 6, says(r));
  const ai = await fetch(`${BASE}/api/extract`, { method: "POST", headers: { cookie: luisC, "content-type": "application/json" }, body: "{}" });
  check("Leer la libreta con IA sin su permiso: 403, no gasta la cuota", ai.status === 403, String(ai.status));
  const post = (path, cookie, body) => fetch(BASE + path, { method: "POST", headers: cookie ? { cookie } : {}, body, redirect: "manual" });
  const csv = "Nombre,Precio\nHarina,2\n";
  const sheet = [await post("/api/read-spreadsheet", luisC, csv), await post("/api/read-spreadsheet", martaC, csv)];
  const rows = (await sheet[1].json()).sheets?.[0]?.rows?.length;
  check("Leer un Excel: Luis sin «Crear productos» 403, Marta sí", sheet[0].status === 403 && sheet[1].status === 200 && rows > 0, `${sheet.map((x) => x.status)} · ${rows} filas`);
  // An empty body, so that the owner's control does not spend the AI's quota.
  const photo = [await post("/api/extract-productos", luisC, "{}"), await post("/api/extract-productos", martaC, "{}")];
  check("Leer una factura con IA: Luis 403, a Marta no la frena el permiso", photo[0].status === 403 && photo[1].status === 400, photo.map((x) => x.status).join());
  await grant("clients.view");
  r = await act(V + "datosDelCliente", [pedro.id], luisC, "/clients");
  check("Los datos de Pedro sin «Ver saldo»: no viaja lo que debe", !r.value?.saldo?.USD && !/"USD":6/.test(r.text), says(r));
  r = await act(V + "cuentaDelCliente", [pedro.id], luisC, "/clients");
  check("«Ver cuenta de…» sin «Ver transacciones»: vacía", r.value?.fila === null, says(r).slice(0, 60));
  r = await act(D + "getOrCreateShareLink", [pedro.id], luisC, "/clients");
  check("El enlace del cliente sin «Ver saldo»: rechazado", denied(r), says(r));
  await grant(...SEES);
  r = await act(V + "cuentaDelCliente", [pedro.id], luisC, "/clients");
  check("Con «Ver transacciones»: la cuenta sí, el puntaje no", r.value?.fila !== null && r.value?.puntaje === null, says(r).slice(0, 60));

  if (!has280) throw new Error("La 280 no está en DEV: faltan las filas de la base y todo lo que Luis SÍ puede hacer");

  // ── 3. Done with the permission ───────────────────────────────────────────
  await grant(...CASH);
  r = await act(V + "resolverMostrador", [], luisC, "/equipo/perfil");
  const walkIn = r.value?.id;
  check("Mostrador: Luis lo abre sin poder crear clientes", Boolean(walkIn), says(r));
  r = await sell({ clientId: walkIn, lineas: [line(2)], pagos: [pay(20)] });
  const luisCash = r.value?.saleId;
  check("Luis vende de contado a Mostrador, a su nombre", r.value?.ok === true && (await sale(luisCash)).created_by === luisId, says(r));
  r = await act(V + "resumenDeVenta", [luisCash], luisC, "/equipo/perfil");
  check("Y ve el resumen de SU venta", r.value?.ok === true, says(r).slice(0, 60));
  r = await act(V + "resumenDeVenta", [cashOfMarta], luisC, "/equipo/perfil");
  check("El de una venta de Marta, no", r.value?.ok === false, says(r));
  await svc.from("clients").update({ trashed_at: new Date().toISOString() }).eq("id", walkIn);
  r = await act(V + "resolverMostrador", [], luisC, "/equipo/perfil");
  check("Mostrador en la papelera: vuelve solo para vender", r.value?.id === walkIn && (await one(svc.from("clients").select("trashed_at").eq("id", walkIn).single())).trashed_at === null, says(r));
  await grant(...CASH, "sales.no_product");
  r = await sell({ clientId: walkIn, lineas: [], sinProducto: { montos: [pay(5)] }, pagos: [pay(5)] });
  check("Venta sin producto con su permiso", r.value?.ok === true, says(r));

  // The promotion function knew only the owner: without 280 Luis would charge $10.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date());
  const { data: promo, error: ep } = await asMarta.rpc("save_promotion", {
    p_id: null, p_name: "ZZ 30", p_banner_path: null, p_starts_on: today, p_ends_on: today, p_extended_until: null,
    p_includes_wholesale: false, p_code: null, p_code_percent: null, p_code_max_uses: null,
    p_groups: [{ percent: 30, all_products: true, include: [], exclude: [] }],
    p_channels: { catalog_cash: true, catalog_credit: true, sale_cash: true, sale_credit: true },
  });
  if (ep) throw ep;
  r = await sell({ clientId: walkIn, pagos: [pay(7)] });
  const promoLine = r.value?.saleId ? (await one(svc.from("sale_lines").select("unit_price, list_price, promo_percent, unit_cost").eq("sale_id", r.value.saleId)))[0] : null;
  check("Con la promoción activa, Luis cobra $7 y no $10", Number(promoLine?.unit_price) === 7 && Number(promoLine?.promo_percent) === 30, JSON.stringify(promoLine ?? r.value));
  check("Y la venta guarda el costo del día aunque Luis no lo vea", Number(promoLine?.unit_cost) === 4 && !/unit_cost|"cost"/.test(r.text));
  await svc.from("promotions").update({ ended_at: new Date().toISOString() }).eq("id", promo);

  await grant(...CREDIT);
  const start = await balance(pedro.id);
  r = await sell({ pagos: [pay(4)], credito: [credit] });
  const luisFiado = r.value?.fiado?.[0]?.movementId;
  const luisFiadoSale = r.value?.saleId;
  check("Luis fía $6 a Pedro, a su nombre", r.value?.ok === true && (await mov(luisFiado)).created_by === luisId && (await balance(pedro.id)) === start + 6, says(r));
  r = await act(D + "getOrCreateShareLink", [pedro.id], luisC, "/clients");
  check("El enlace de Pedro con «Ver saldo»: lo crea", Boolean(r.value?.token), says(r));
  // Halfway through, as migration 181 provokes it in DEV: nothing may be left, and he cannot erase.
  const beforeFault = [await sales(), await balance(pedro.id), await stock()].join();
  r = await sell({ pagos: [pay(4)], credito: [{ ...credit, description: "QA PROVOCAR FALLO" }] });
  check("Si su venta falla a medias, no queda nada: ni venta, ni deuda, ni inventario", r.value?.ok === false && [await sales(), await balance(pedro.id), await stock()].join() === beforeFault, says(r));
  // An order he registers, sealed by the server; and the two ways in that only the server has.
  const order = await one(svc.from("catalog_orders").insert({ owner_id: marta.id, customer_name: "ZZ Pedido", customer_document: "1234567", customer_whatsapp: "584140000999", customer_whatsapp_raw: "04140000999" }).select("id").single());
  await one(svc.from("catalog_order_items").insert({ order_id: order.id, product_id: rice.id, product_name: "ZZ Arroz", quantity: 1, unit_price: 10, currency: "USD", tier: "retail" }).select("id"));
  await grant(...CASH, "clients.view");
  r = await sell({ pedidoId: order.id });
  check("La venta de un pedido sin «Registrar pedidos»: rechazada", denied(r), says(r));
  await grant(...CASH, "clients.view", "orders.view", "orders.register");
  r = await sell({ pedidoId: order.id });
  const orderSale = r.value?.saleId;
  check("Con él, el pedido queda apuntando a su venta", r.value?.ok === true && (await one(svc.from("catalog_orders").select("sale_id").eq("id", order.id).single())).sale_id === orderSale, says(r));
  const undo = await asLuis.rpc("undo_half_saved_sale", { p_sale: orderSale, p_by: luisId });
  check("Directo: no puede deshacer su venta con la función del servidor", Boolean(undo.error) && (await sale(orderSale)) !== null, undo.error?.code);
  const seal = await asLuis.rpc("seal_catalog_order", { p_owner: marta.id, p_order: order.id, p_sale: null, p_status: "new" });
  check("Directo: ni cambiar el sello de un pedido", Boolean(seal.error), seal.error?.code);
  await grant(...SEES, "transactions.delete");
  r = await act(V + "eliminarVenta", [orderSale], luisC, "/clients");
  const unsealed = await one(svc.from("catalog_orders").select("sale_id, status").eq("id", order.id).single());
  check("Elimina esa venta y el pedido vuelve a quedar por registrar", r.value?.ok === true && unsealed.sale_id === null && unsealed.status === "new", JSON.stringify(unsealed));
  await grant(...CREDIT, "sales.payment");
  r = await directed(luisFiado, 2);
  const luisAbono = r.value?.movementId;
  check("Luis registra un abono de $2, a su nombre", r.value?.ok === true && (await mov(luisAbono)).created_by === luisId && (await balance(pedro.id)) === start + 4, says(r));
  r = await act(A + "registrarAbonoRepartido", [{ clienteId: pedro.id, libro: "USD", montoTecleado: start + 1, monedaTecleada: "USD" }], luisC, "/clients");
  const split = r.value?.groupId ? await one(svc.from("movements").select("id, created_by").eq("payment_group_id", r.value.groupId)) : [];
  check("Un abono repartido entre dos fiados, los dos a su nombre", r.value?.ok === true && split.length === 2 && split.every((m) => m.created_by === luisId) && (await balance(pedro.id)) === 3, says(r));

  // ── 4. Deleting leaves the notice, with the name (D12) ────────────────────
  await grant(...SEES, "transactions.delete");
  const shelf = await stock();
  r = await act(V + "eliminarVenta", [luisCash], luisC, "/clients");
  let n = await saleNotices(luisCash);
  check("Luis elimina su venta de contado: UN aviso, con su nombre", r.value?.ok === true && n.length === 1 && n[0].deleted_by === luisId && n[0].owner_id === marta.id, JSON.stringify(n[0] ?? r.value));
  check("Y las 2 unidades vuelven", (await stock()) === shelf + 2);
  r = await act(V + "restaurarVenta", [n[0]?.id], luisC, "/clients");
  n = await saleNotices(luisCash);
  check("La restaura y el aviso queda cerrado", r.value?.ok === true && (await sale(luisCash)).deleted_at === null && n[0].restored_at !== null, says(r));
  r = await act(D + "deleteMovement", [split[0]?.id], luisC, "/clients");
  let m = await notices(split.map((x) => x.id));
  check("Elimina el abono repartido: las dos líneas y UN solo aviso", r.value?.error === null && m.length === 1 && m[0].deleted_by === luisId && (await balance(pedro.id)) === start + 4, JSON.stringify([r.value, m.length]));
  r = await act(D + "restoreMovement", [m[0]?.movement_id], luisC, "/clients");
  m = await notices(split.map((x) => x.id));
  check("Lo restaura entero y el aviso queda cerrado", r.value?.error === null && m.every((x) => x.restored_at) && (await balance(pedro.id)) === 3, says(r));
  r = await act(D + "deleteMovement", [luisFiado, { conAbonos: true }], luisC, "/clients");
  check("Elimina un fiado con sus abonos: el fiado deja su aviso", r.value?.error === null && (await notices([luisFiado])).length === 1, says(r));
  check("Y no hay otro por la venta", (await saleNotices(luisFiadoSale)).length === 0);

  // ── 5. Returns and the notebook ───────────────────────────────────────────
  await grant(...SEES, "transactions.returns");
  const fresh = await newClient(marta.id, "Rosa");
  const rosaSale = (await sell({ clientId: fresh.id, pagos: [], credito: [credit] }, martaC)).value;
  const rosaFiado = rosaSale.fiado[0].movementId;
  const rosaLine = (await one(svc.from("sale_lines").select("id").eq("sale_id", rosaSale.saleId)))[0];
  r = await act(R + "registrarDevolucion", [{ movementId: rosaFiado, lineId: rosaLine.id, quantity: 1, fiados: [], aFavor: 0, efectivo: 0 }], luisC, "/clients");
  const ret = await one(svc.from("sale_returns").select("id, owner_id, created_by").eq("client_id", fresh.id).maybeSingle());
  check("Luis registra una devolución: del negocio de Marta y a su nombre", r.value?.ok === true && ret?.owner_id === marta.id && ret.created_by === luisId && (await balance(fresh.id)) === 0, says(r));
  const retMov = r.value?.movementId;
  if (retMov) {
  r = await act(D + "deleteMovement", [retMov], luisC, "/clients");
  check("Eliminarla pide el otro permiso", denied(r) && (await mov(retMov)).deleted_at === null, says(r));
  const direct = await asLuis.rpc("eliminar_devolucion", { p_movement_id: retMov });
  check("Y la base también lo pide si se la llama directo", direct.data?.code === "sin_permiso", JSON.stringify(direct.data ?? direct.error));
  await grant(...SEES, "transactions.delete");
  r = await act(D + "deleteMovement", [retMov], luisC, "/clients");
  m = await notices([retMov]);
  check("Con él la elimina: un aviso con su nombre", r.value?.error === null && m.length === 1 && m[0].deleted_by === luisId && (await balance(fresh.id)) === 10, says(r));
  }

  await grant(...CREDIT, "clients.create", "sales.payment", "sales.import_notebook");
  const rosa0 = await balance(fresh.id);
  r = await act(I + "confirmImport", [[page({ client_id: fresh.id, client_name: "Rosa" }), page({ client_id: null, client_name: "ZZ De Libreta", document_id: "77123456", amount: 8 })]], luisC, "/clients");
  const fromBook = await one(svc.from("clients").select("id, owner_id").eq("owner_id", marta.id).eq("name", "ZZ De Libreta").maybeSingle());
  const bookMovs = await one(svc.from("movements").select("created_by").eq("client_id", fromBook?.id ?? fresh.id).eq("source", "photo_import"));
  check("Luis sube una libreta: en el negocio de Marta y a su nombre", r.value?.imported === 2 && fromBook?.owner_id === marta.id && bookMovs.every((x) => x.created_by === luisId) && (await balance(fresh.id)) === rosa0 + 3, says(r));
  r = await act(I + "confirmImport", [[page({ client_id: fresh.id, client_name: "Rosa", whatsapp: "584140000666" })]], luisC, "/clients");
  check("Ponerle un WhatsApp a Rosa por la libreta pide «Editar clientes»", denied(r) && (await one(svc.from("clients").select("whatsapp").eq("id", fresh.id).single())).whatsapp === null, says(r));

  // ── 6. Straight to the database, skipping the app ─────────────────────────
  const raw = (o) => asLuis.from("sales").insert({ owner_id: marta.id, client_id: pedro.id, created_by: luisId, ...o }).select("id").maybeSingle();
  await grant("clients.view");
  check("Directo: sin permiso no escribe una venta", Boolean((await raw({})).error));
  await grant(...CASH, "clients.view");
  check("Directo: no vende a nombre de Marta", Boolean((await raw({ created_by: marta.id })).error));
  check("Directo: no vende en otro negocio", Boolean((await raw({ owner_id: rival.id, client_id: foreign.id })).error));
  const s1 = (await raw({})).data?.id;
  check("Directo: la suya sí (control)", Boolean(s1));
  const noProduct = await asLuis.from("sale_lines").insert({ sale_id: s1, name: "x", quantity: 1, unit_price: 1, currency: "USD" });
  check("Directo: una línea sin producto pide su permiso", Boolean(noProduct.error), noProduct.error?.code);
  const others = await asLuis.from("sale_payments").insert({ sale_id: rosaSale.saleId, currency: "USD", amount: 1, entry_currency: "USD", entry_amount: 1 });
  check("Directo: no añade un pago a la venta de Marta", Boolean(others.error), others.error?.code);
  const debt = await asLuis.from("movements").insert({ client_id: pedro.id, created_by: luisId, type: "charge", amount: 5, currency: "USD", source: "manual", sale_id: s1 });
  check("Directo: con «Contado» no escribe una deuda", Boolean(debt.error), debt.error?.code);
  await asLuis.from("sales").delete().eq("id", s1);
  check("Directo: no borra del todo ni su propia venta recién hecha", (await sale(s1)) !== null);
  await asLuis.from("sales").update({ deleted_at: new Date().toISOString() }).eq("id", s1);
  check("Directo: sin «Eliminar» tampoco la manda a la papelera", (await sale(s1)).deleted_at === null);
  await grant(...CREDIT);
  const loose = await asLuis.from("movements").insert({ client_id: pedro.id, created_by: luisId, type: "charge", amount: 5, currency: "USD", source: "manual" });
  check("Directo: un fiado suelto, sin su venta, no entra", Boolean(loose.error), loose.error?.code);
  await grant(...SEES, "transactions.delete");
  await asLuis.from("sales").update({ deleted_at: new Date().toISOString() }).eq("id", s1);
  n = await saleNotices(s1);
  check("Directo: con «Eliminar» la elimina y el aviso sale IGUAL", (await sale(s1)).deleted_at !== null && n.length === 1 && n[0].deleted_by === luisId);
  await asLuis.from("sale_deletions").update({ restored_at: new Date().toISOString(), read_at: new Date().toISOString() }).eq("id", n[0]?.id);
  await asLuis.from("sale_deletions").delete().eq("id", n[0]?.id);
  n = await saleNotices(s1);
  check("Directo: no puede cerrar, leer ni quitar el aviso de Marta", n.length === 1 && n[0].restored_at === null && n[0].read_at === null);
  const tamper = await asLuis.from("movements").update({ amount: 1 }).eq("id", rosaFiado);
  check("Directo: no cambia el monto de un fiado", Number((await mov(rosaFiado)).amount) === 10, tamper.error?.code);
  const alien = await asLuis.from("movements").select("id").eq("client_id", foreign.id);
  check("Directo: no lee nada del otro negocio", (alien.data ?? []).length === 0);

  // ── 7. Marta sees it, and the books add up ────────────────────────────────
  r = await act("app/(app)/actions.ts#getNotifications", [], martaC, "/notificaciones");
  check("La campana de Marta enseña lo que Luis eliminó", Array.isArray(r.value) && r.value.some((x) => x.kind === "sale_deleted" && x.saleId === s1), `${r.value?.length} avisos`);
  const live = await one(svc.from("movements").select("client_id, type, amount").in("client_id", [pedro.id, fresh.id]).is("deleted_at", null));
  for (const [name, id] of [["Pedro", pedro.id], ["Rosa", fresh.id]]) {
    const sum = live.filter((x) => x.client_id === id).reduce((t, x) => t + (x.type === "charge" ? 1 : -1) * Number(x.amount), 0);
    check(`El saldo de ${name} es la suma de sus movimientos`, Math.abs(sum - (await balance(id))) < 0.005, `${sum} y ${await balance(id)}`);
  }

  // ── 8. Removed: the next action already fails ─────────────────────────────
  await svc.from("business_members").update({ status: "removed", removed_at: new Date().toISOString() }).eq("id", luis.id);
  const last = await sales();
  r = await sell({ clientId: walkIn });
  check("Luis quitado del equipo: su siguiente venta no entra", r.value?.ok !== true && (await sales()) === last, says(r));
} catch (e) {
  check("La suite llegó al final", false, e.message);
} finally {
  for (const id of users) {
    await svc.from("business_members").delete().or(`owner_id.eq.${id},user_id.eq.${id}`);
    await svc.from("business_job_titles").delete().eq("owner_id", id);
    const { data: cs } = await svc.from("clients").select("id").eq("owner_id", id);
    for (const t of ["sale_returns", "sale_deletions", "movement_deletions"]) await svc.from(t).delete().eq("owner_id", id);
    if (cs?.length) await svc.from("movements").delete().in("client_id", cs.map((c) => c.id));
    for (const t of ["sales", "catalog_orders", "promotions", "stock_alerts", "products", "clients"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("product_categories").delete().eq("owner_id", id);
    for (const t of ["subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error && error.status !== 404) console.log("limpieza", id, error.message);
  }
  console.log("limpieza: ok");
}
const failed = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - failed}/${rows.length} pasan`);
process.exitCode = rows.length && !failed ? 0 : 1;
