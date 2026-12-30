// SERVER ACTIONS ATTACKED OVER HTTP -- the gap left by `qa:attack`, closed at
// the owner's request of 2026-11-02 («haz la fase 1 en dev y luego implementa
// la fase 2»).
//
// WHY A SUITE OF ITS OWN: an action is not a fixed URL. The page POSTs to
// itself with a `next-action` header holding an id that changes on every
// build, and the arguments go in React's internal reply format. This suite
// reads the ids from the dev server's manifest and encodes the arguments with
// React's OWN encoder (the one shipped inside Next), so the request is the
// one a browser sends -- nothing hand-rolled to drift.
//
// EVERY ATTACK HAS A POSITIVE CONTROL, and it is the point of the design: the
// SAME call, same shape, with the attacker's own ids, must WORK. Without it a
// malformed request is refused for the wrong reason («monto inválido») and the
// row reads «blocked» having attacked nothing -- the worst failure here,
// because it looks like safety. A control that does not work marks the row
// «SIN PROBAR», never «BLOQUEADO».
//
// THE VERDICT IS READ IN THE DATABASE: a snapshot of the victim's rows before
// and after every attack must be identical, and nothing of the victim may come
// back in the response.
//
// NOTHING LEAVES THE MACHINE: no control is allowed to send a WhatsApp, call
// Gemini, send an e-mail or emit a Mixpanel event. Actions that would, get
// their control from a sibling with the same arguments, or are covered by an
// existing suite that already attacks them -- both named in
// `qa/attack-surface.mjs`, so `qa:attack-coverage` fails on any action that is
// neither attacked nor covered.
//
// Phase 1: the 14 actions guarded only by code (/admin, the client's link, the
// catalogue). Phase 2: the owner's actions, double-guarded by code and RLS.
//
// Needs `npm run dev`. Dev only.
//
// `--solo=proveedores` opens and attacks only the routes and actions whose path has that word: the
// whole run compiles every page, and on a PC short of memory it takes the dev server down. It is
// for checking one change; a release runs the suite whole.
import { readFileSync, existsSync } from "node:fs";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { MANIFEST } from "./attack-surface.mjs";

const SOLO = process.argv.find((a) => a.startsWith("--solo="))?.slice(7) ?? "";
const require = createRequire(import.meta.url);
const { encodeReply } = require("next/dist/compiled/react-server-dom-webpack/client.edge");

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
const REF = "vzqppwrwnmlbrxizskdh";
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes(REF)) {
  console.error("Esta suite ataca la app: solo corre contra la rama dev (vzqppwrwnmlbrxizskdh).");
  process.exit(1);
}
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
// `QA_MANIFIESTO=build` when BASE is a `next start` of the production build: its action ids are other
// ones, and with the dev manifest every attack lands on an action that does not exist (2026-12-18:
// 105 rows «SIN PROBAR» and two false «VULN»).
const MANIFIESTO = new URL(
  process.env.QA_MANIFIESTO === "build" ? "../.next/server/server-reference-manifest.json" : "../.next/dev/server/server-reference-manifest.json",
  import.meta.url,
);
const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const login = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const R = [];
const rec = (fase, accion, ataque, verdict, detalle = "") => {
  R.push({ fase, accion, verdict });
  if (!["BLOQUEADO", "CUBIERTA", "INALCANZABLE"].includes(verdict) || process.argv.includes("--todo"))
    console.log(`${verdict.padEnd(10)} | fase ${fase} | ${accion} | ${ataque}${detalle ? `  — ${String(detalle).slice(0, 180)}` : ""}`);
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString().slice(-6);

// ── Sessions ─────────────────────────────────────────────────────────────
const usuarios = [];
async function sesion(email, tipo = "magiclink") {
  // tipo "recovery" gives the session the e-mailed reset link gives -- made
  // here with the admin API, so no e-mail is sent.
  const { data: lk } = await svc.auth.admin.generateLink({ type: tipo, email });
  const { data: ses, error } = await login.auth.verifyOtp({ type: tipo, token_hash: lk.properties.hashed_token });
  if (error) throw new Error(`otp: ${error.message}`);
  // Chunked like @supabase/ssr does above ~3180 characters.
  const valor = `base64-${Buffer.from(JSON.stringify(ses.session)).toString("base64url")}`;
  const MAX = 3180;
  const partes = valor.length <= MAX ? [[`sb-${REF}-auth-token`, valor]] : Array.from({ length: Math.ceil(valor.length / MAX) }, (_, i) => [`sb-${REF}-auth-token.${i}`, valor.slice(i * MAX, (i + 1) * MAX)]);
  return partes.map(([k, v]) => `${k}=${v}`).join("; ");
}
async function dueno(tag) {
  const email = `zz-actions-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ Actions ${tag}`, country: "VE", first_name: tag } });
  if (error) throw new Error(`createUser: ${error.message}`);
  usuarios.push(data.user.id);
  // Onboarding done, or every page of the app redirects there (307) and no
  // control can work.
  await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", data.user.id);
  return { id: data.user.id, email, cookie: await sesion(email) };
}

// ── Calling an action exactly like the browser does ──────────────────────
let acciones = {};
const leerManifiesto = () => {
  if (!existsSync(MANIFIESTO)) return {};
  const m = JSON.parse(readFileSync(MANIFIESTO, "utf8")).node;
  const porClave = {};
  for (const [id, v] of Object.entries(m)) porClave[`${v.filename}#${v.exportedName}`] = { id, paginas: Object.keys(v.workers ?? {}) };
  return porClave;
};

async function llamar(clave, args, cookie, pagina) {
  const a = acciones[clave];
  if (!a) return { status: 0, valor: undefined, error: "acción no compilada" };
  const body = await encodeReply(args);
  const headers = { "next-action": a.id, accept: "text/x-component", origin: BASE };
  if (cookie) headers.cookie = cookie;
  if (typeof body === "string") headers["content-type"] = "text/plain;charset=UTF-8";
  const res = await fetch(BASE + (pagina ?? a.ruta), { method: "POST", headers, body, redirect: "manual" });
  const texto = await res.clone().text();
  // The cookies the action SET: how the sign-in attacks read whose session came out.
  return { status: res.status, valor: valorDeLaAccion(texto), texto, setCookie: res.headers.getSetCookie?.() ?? [] };
}

// Whose session a response opened, read from the `sb-…-auth-token` cookies it set (chunked
// like @supabase/ssr chunks them). Null when it opened none.
function emailDeSesion(setCookie) {
  const partes = setCookie
    .map((c) => /^(sb-[^=]*auth-token(?:\.(\d+))?)=([^;]*)/.exec(c))
    .filter(Boolean)
    .sort((a, b) => Number(a[2] ?? 0) - Number(b[2] ?? 0))
    .map((m) => decodeURIComponent(m[3]));
  if (!partes.length) return null;
  const valor = partes.join("");
  if (!valor.startsWith("base64-")) return null;
  try {
    return JSON.parse(Buffer.from(valor.slice(7), "base64url").toString("utf8"))?.user?.email ?? null;
  } catch {
    return null;
  }
}

// The code screen's ticket cookie (C1 of PL-22), built the way the server builds it. The
// script knows the signing key because it holds the service-role key; an attacker does
// not. What the signed variant proves is that even a VALID cookie carrying somebody
// else's e-mail never opens that person's session — the server re-reads the e-mail by
// `ownerId` from the database.
const sha256hex = (v) => createHash("sha256").update(v).digest("hex");
const ticketCookie = (t, { firmada }) => {
  const payload = Buffer.from(JSON.stringify(t)).toString("base64url");
  if (!firmada) return `sz_login=${payload}`;
  const key = createHash("sha256").update(`login-ticket:${env.SUPABASE_SERVICE_ROLE_KEY}`).digest();
  return `sz_login=${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
};
// A real, delivered login code for `owner`, as the password step would leave it.
async function codigoDeEntrada(owner) {
  const code = String(Math.floor(Math.random() * 1e6)).padStart(6, "0");
  const ticket = randomBytes(24).toString("base64url");
  const { data, error } = await svc.rpc("create_login_code", {
    p_owner_id: owner.id, p_purpose: "login", p_channel: "email", p_target: owner.email,
    p_code_hash: sha256hex(`${code}:${owner.id}`), p_ticket_hash: sha256hex(`ticket:${ticket}`),
    p_ttl_minutes: 10, p_prev_ticket_hash: null,
  });
  if (error || !data?.ok) throw new Error(`create_login_code: ${error?.message ?? JSON.stringify(data)}`);
  await svc.rpc("mark_login_code_delivered", { p_id: data.id });
  return { code, ticket };
}
const ticketDe = (owner, email, ticket) => ({ ownerId: owner.id, email, ticket, channel: "email", masked: "z***@qa", resends: 0, whatsapp: null, ownerCountry: "VE" });

// THE ACTION'S RETURN VALUE, read from the raw Flight rows. Row 0 points at
// the row holding it («"a":"$@1"»); that row is plain JSON for every value
// these actions return. Rebuilding the whole tree with createFromFetch fails
// on any action that also re-renders the page, because the tree carries
// client components this script cannot load -- and that failure would read
// as «the action did not work».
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

// «Did it work?» -- for an action that returns {ok}, {error} or data.
const funciono = (r) =>
  r.status === 200 && !(r.valor instanceof Error) &&
  !(r.valor && typeof r.valor === "object" && (r.valor.ok === false || (typeof r.valor.error === "string" && r.valor.error)));

const puedeEntrar = async (email, password) => {
  const c = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password });
  return !error;
};
const perfilA = { business_name: "ZZ Actions a", first_name: "a", last_name: "zz", whatsapp: "04121112255", address: "", tax_id: "", country: "VE" };
const fd = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, String(v)); return f; };

try {
  // ── Fixtures ───────────────────────────────────────────────────────────
  const A = await dueno("a");
  const B = await dueno("b");
  const superadminEmail = (env.SUPERADMIN_EMAILS ?? "").split(",")[0].trim();
  const SA = superadminEmail ? await sesion(superadminEmail) : null;

  const nuevoCliente = async (owner, name) => (await svc.from("clients").insert({ owner_id: owner, name, document_id: owner === B.id ? "12345678" : "23456789", document_type: "V", whatsapp: owner === B.id ? "584121112233" : "584121112244" }).select("id").single()).data.id;
  const ctx = { A, B };
  for (const [quien, o] of [["A", A], ["B", B]]) {
    ctx[`c${quien}`] = await nuevoCliente(o.id, `Cliente de ${quien}`);
    ctx[`m${quien}`] = (await svc.from("movements").insert({ client_id: ctx[`c${quien}`], created_by: o.id, type: "charge", amount: 100, currency: "USD", source: "manual", description: `Fiado de ${quien}` }).select("id, transaction_code").single()).data;
    ctx[`p${quien}`] = (await svc.from("products").insert({ owner_id: o.id, name: `Producto de ${quien}`, base_currency: "USD", price_retail: 10, cost: 5, cost_currency: "USD", published_retail: true }).select("id").single()).data.id;
    ctx[`s${quien}`] = (await svc.from("sales").insert({ owner_id: o.id, client_id: ctx[`c${quien}`] }).select("id").single()).data.id;
    await svc.from("sale_lines").insert({ sale_id: ctx[`s${quien}`], name: `Línea de ${quien}`, quantity: 1, unit_price: 10, currency: "USD" });
    await svc.from("sale_payments").insert({ sale_id: ctx[`s${quien}`], amount: 10, currency: "USD" });
    // D84 (migration 308): each sale's payment carries a capture reference, so «is this reference
    // already used?» can be asked across businesses. Before 308 the update fails and the control
    // of `referenciaDelPagoUsada` says so.
    // Its OWN sale: `s${quien}` is trashed by another action's control earlier in the run, and a
    // trashed sale never warns, so the control read null (measured 2026-12-28).
    ctx[`ref${quien}`] = `ZZREF${quien}${Math.random().toString(10).slice(2, 10)}`;
    const ventaRef = (await svc.from("sales").insert({ owner_id: o.id, client_id: ctx[`c${quien}`] }).select("id").single()).data.id;
    await svc.from("sale_payments").insert({ sale_id: ventaRef, amount: 10, currency: "USD", reference: ctx[`ref${quien}`] });
    ctx[`o${quien}`] = (await svc.from("catalog_orders").insert({ owner_id: o.id, customer_name: `Pedido de ${quien}`, customer_document: "1234567", customer_whatsapp: "584121112233", customer_whatsapp_raw: "04121112233" }).select("id").single()).data.id;
    ctx[`l${quien}`] = (await svc.from("catalog_order_items").insert({ order_id: ctx[`o${quien}`], product_id: ctx[`p${quien}`], product_name: `Producto de ${quien}`, quantity: 1, unit_price: 10, currency: "USD", tier: "retail" }).select("id").single()).data?.id;
    ctx[`tok${quien}`] = `zzact${quien}${Math.random().toString(16).slice(2, 12)}`;
    await svc.from("share_links").insert({ client_id: ctx[`c${quien}`], token: ctx[`tok${quien}`] });
    ctx[`link${quien}`] = (await svc.from("catalog_share_links").insert({ owner_id: o.id }).select("token").single()).data.token;
    // Migration 179: one payment method each, B's being the one A goes after.
    ctx[`pm${quien}`] = (await svc.from("owner_payment_methods").insert({ owner_id: o.id, body: `Pago móvil de ${quien}` }).select("id").single()).data?.id;
    // Migration 184: a category each, B's being the one A goes after; A gets a
    // second one so the delete control has something of its own to delete.
    ctx[`cat${quien}`] = (await svc.from("product_categories").insert({ owner_id: o.id, name: `Categoría de ${quien}` }).select("id").single()).data?.id;
  }
  // Migration 219: a barcode on each product, B's being the one A scans and asks for.
  const CODE_A = "7591234567894";
  const CODE_B = "7591058001109";
  for (const [o, p, code] of [[A, ctx.pA, CODE_A], [B, ctx.pB, CODE_B]]) {
    const { error } = await svc.from("product_barcodes").insert({ owner_id: o.id, product_id: p, code });
    if (error) throw new Error(`product_barcodes: ${error.message}`);
  }
  // Migration 228 (CT-184): a live campaign each, B's being the one A goes after, and a second
  // one of A's far ahead, with a chosen group, for the save control to edit.
  const dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const nuevaPromo = async (o, name, desde, hasta, todos, producto) => {
    const { data: pr, error } = await svc.from("promotions").insert({ owner_id: o, name, starts_on: dia(desde), ends_on: dia(hasta) }).select("id").single();
    if (error) throw new Error(`promotions: ${error.message}`);
    const { data: gr, error: grError } = await svc.from("promotion_groups").insert({ owner_id: o, promotion_id: pr.id, percent: 10, all_products: todos }).select("id").single();
    if (grError) throw new Error(`promotion_groups: ${grError.message}`);
    const { error: itError } = await svc.from("promotion_group_items").insert({ owner_id: o, promotion_id: pr.id, group_id: gr.id, product_id: producto, kind: todos ? "exclude" : "include" });
    if (itError) throw new Error(`promotion_group_items: ${itError.message}`);
    return pr.id;
  };
  ctx.promoA = await nuevaPromo(A.id, "Promoción de A", 0, 7, true, ctx.pA);
  ctx.promoB = await nuevaPromo(B.id, "Promoción de B", 0, 7, true, ctx.pB);
  ctx.promoA2 = await nuevaPromo(A.id, "Promoción futura de A", 60, 67, false, ctx.pA);
  // Only for the control of `deletePromotion`: scheduled, so it was never used and can be deleted,
  // and far enough ahead not to overlap the campaigns `savePromotion` writes.
  ctx.promoA3 = await nuevaPromo(A.id, "Promoción para eliminar de A", 150, 157, false, ctx.pA);
  // PL-52 phase 1: a team each. B's invitee is what A goes after; A has an invitee
  // for the controls and an employee with a session of his own for `saveMyName`.
  // Trial accounts allow 2 people, so A is full: the removal control (orden 90)
  // frees the seat the invitation control (orden 91) then takes.
  const nuevoMiembro = async (o, quien, first, status) => {
    const email = `zz-actions-${first.toLowerCase()}-${quien.toLowerCase()}-${stamp}@sevenz-qa.test`;
    const { data: row, error } = await svc.from("business_members").insert({
      owner_id: o.id, first_name: `${first} de ${quien}`, last_name: "zz", email, whatsapp: "584141112299",
      status: "invited", permissions: ["clients.view"], invite_expires_at: new Date(Date.now() + 48 * 3600e3).toISOString(),
    }).select("id, invite_key").single();
    if (error) throw new Error(`business_members: ${error.message}`);
    const token = randomBytes(32).toString("base64url");
    await svc.from("business_member_invite_links").upsert({ member_id: row.id, token });
    if (status !== "active") return { id: row.id, email, token };
    const { data: inv, error: ei } = await svc.auth.admin.generateLink({ type: "invite", email, options: { data: { sevenz_invite_key: row.invite_key } } });
    if (ei) throw new Error(`invite: ${ei.message}`);
    usuarios.push(inv.user.id);
    await svc.auth.admin.updateUserById(inv.user.id, { email_confirm: true });
    await svc.from("business_member_invite_links").delete().eq("member_id", row.id);
    await svc.from("business_members").update({ status: "active", activated_at: new Date().toISOString(), invite_expires_at: null }).eq("id", row.id);
    return { id: row.id, email, cookie: await sesion(email) };
  };
  ctx.memB = await nuevoMiembro(B, "B", "Empleado", "invited");
  ctx.memA = await nuevoMiembro(A, "A", "Empleado", "invited");
  ctx.empA = await nuevoMiembro(A, "A", "Cajero", "active");
  // The assistant (MS-58). Since D85 a sale is a card kept in a draft (`fields.tarjeta`), saved by
  // `guardarVentaDelChat`. Written with the service key, as the server writes them; owner deletion
  // cascades them. B's card names B's product, so a leak shows in SECRETOS.
  const tarjetaDe = (productId, nombre, extra = {}) => ({
    v: 1, moneda: "USD",
    lineas: [{ productId, nombre, dicho: null, opciones: [], nuevo: false, cantidad: 1, precio: 10, precioDe: "chat", precioDudoso: null, precioCatalogo: null, costo: 4, costoDe: "chat", costoCatalogo: null, gananciaEscrita: null, comision: 0.5, stock: null, proveedor: null, proveedorDe: null, proveedorCatalogo: null }],
    pago: "contado", pagos: [{ metodo: "cash", dicho: null, monto: null, bs: null }], cliente: null, clienteDicho: null, clienteOpciones: [], abono: null,
    plazoDias: 15, cuotas: 1, captura: null, nota: "zz", fotos: [], ...extra,
  });
  const borradorDeTarjeta = async (owner, tarjeta) => {
    const { data, error } = await svc.from("sales_chat_drafts").insert({ owner_id: owner, source: "app", fields: { tarjeta, fotos: tarjeta.fotos } }).select("id").single();
    if (error) throw new Error(`sales_chat_drafts: ${error.message}`);
    return data.id;
  };
  const usado = async (id) => (await svc.from("sales_chat_drafts").select("used_at").eq("id", id).single()).data?.used_at != null;
  ctx.tarjB = await borradorDeTarjeta(B.id, tarjetaDe(ctx.pB, "Producto de B"));
  ctx.tarjAconProductoB = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pB, "Producto de B"));
  ctx.tarjAfiaAB = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A", { pago: "fiado", pagos: [], cliente: { id: ctx.cB, name: "Cliente de B" } }));
  ctx.tarjAfotoB = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A", { fotos: [{ path: `${B.id}/chat/${randomUUID()}.jpg`, kind: "pago" }] }));
  ctx.tarjA = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A"));
  ctx.tarjA2 = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A"));
  ctx.tarjA3 = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A"));
  ctx.tarjB2 = await borradorDeTarjeta(B.id, tarjetaDe(ctx.pB, "Producto de B"));
  ctx.tarjA4 = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A"));
  ctx.tarjA5 = await borradorDeTarjeta(A.id, tarjetaDe(ctx.pA, "Producto de A"));
  // D48 on a card: «$20 por los dos o cada uno?».
  const conDuda = (productId, nombre) => tarjetaDe(productId, nombre, { lineas: [{ ...tarjetaDe(productId, nombre).lineas[0], cantidad: 2, precio: null, precioDudoso: 20 }] });
  ctx.dudaB = await borradorDeTarjeta(B.id, conDuda(ctx.pB, "Producto de B"));
  ctx.dudaA = await borradorDeTarjeta(A.id, conDuda(ctx.pA, "Producto de A"));
  ctx.dudaA2 = await borradorDeTarjeta(A.id, conDuda(ctx.pA, "Producto de A"));
  // V6 (2026-12-29): a card whose product is not in the inventory yet, waiting for «Crear producto»
  // (the form then calls `productoCreadoEnLaVenta`) or «Venderlo sin crearlo».
  const sinElegir = (nombre) => tarjetaDe(null, "", { lineas: [{ ...tarjetaDe(null, "").lineas[0], nombre: "", dicho: nombre, costo: null, costoDe: null, comision: 0 }] });
  ctx.v6B = await borradorDeTarjeta(B.id, sinElegir("Gorra de B"));
  ctx.v6A = await borradorDeTarjeta(A.id, sinElegir("Gorra de A"));
  ctx.v6A2 = await borradorDeTarjeta(A.id, sinElegir("Gorra de A"));
  // The chat's quick sheet (2026-12-30) reads the line and then calls `productoCreadoEnElChat`.
  ctx.v6A3 = await borradorDeTarjeta(A.id, sinElegir("Gorra de A"));
  // WhatsApp's «Registrar venta» door: a draft as the webhook writes it (what was said, no card).
  const borradorDeWhatsApp = async (owner, nombre) => (await svc.from("sales_chat_drafts").insert({ owner_id: owner, source: "whatsapp", fields: { productos: [{ nombre, cantidad: 1, precio: 10, precioEs: "unidad" }], cliente: null, pago: "contado", metodo: null, moneda: "USD", nota: null } }).select("id").single()).data?.id;
  ctx.waA = await borradorDeWhatsApp(A.id, "Producto de A");
  ctx.waA2 = await borradorDeWhatsApp(A.id, "Producto de A");
  ctx.waB = await borradorDeWhatsApp(B.id, "Producto de B");
  // V20: one turn each with a word only its owner wrote.
  for (const [o, palabra] of [[A.id, "zzpalabradeA"], [B.id, "zzpalabradeB"]]) {
    const { error } = await svc.rpc("sales_chat_add_turn", { p_owner: o, p_since: new Date(Date.now() - 30 * 864e5).toISOString(), p_source: "app", p_role: "owner", p_body: `${palabra} vendí algo`, p_photos: null, p_draft: null, p_link: null, p_choices: null, p_sale: null, p_sale_book: null });
    if (error) throw new Error(`sales_chat_add_turn: ${error.message}`);
  }
  const miembroForm = (m, extra = {}) => fd({ member_id: m.id, first_name: "Nombre zz", last_name: "zz", email: m.email, whatsapp: "584141112299", job_title: "Cajero zz", permissions: "clients.view", ...extra });
  const promoBase = (extra) => ({ name: "ZZ promo", bannerPath: null, startsOn: dia(60), endsOn: dia(67), extendedUntil: null, groups: [{ percent: 15, wholesalePercent: null, allProducts: false, productIds: [ctx.pA] }], channels: { catalogCash: true, catalogCredit: true, saleCash: true, saleCredit: true }, ...extra });
  ctx.catA2 = (await svc.from("product_categories").insert({ owner_id: A.id, name: "Categoría de A para borrar" }).select("id").single()).data?.id;
  for (const [clave, o, nombre] of [["fB", B, "Proveedor de B"], ["fA", A, "Proveedor de A"], ["fA2", A, "Otro proveedor de A"]]) {
    const { data, error } = await svc.from("supplier_records").insert({ owner_id: o.id, supplier_name: nombre, supplier_key: nombre.toLowerCase(), document_kind: "factura" }).select("id").single();
    if (error) throw new Error(`supplier_records: ${error.message}`);
    ctx[clave] = data.id;
  }
  // 311 (MS-58, V9): a debt of B's and two of A's, each hanging from its own owner's sale.
  for (const [clave, o, venta] of [["dB", B, ctx.sB], ["dA", A, ctx.sA], ["dA2", A, ctx.sA]]) {
    const { data, error } = await svc.from("supplier_payables").insert({ owner_id: o.id, sale_id: venta, supplier_name: "Colega zz", supplier_key: "colega zz", currency: "USD", amount: 40 }).select("id").single();
    if (error) throw new Error(`supplier_payables: ${error.message}`);
    ctx[clave] = data.id;
  }
  ctx.mA = ctx.mA.id; ctx.codigoB = ctx.mB.transaction_code; ctx.mB = ctx.mB.id;
  // MS-5 (migration 264): one live push device each, B's being the one A asks about and tries to
  // switch off. Invented endpoints: nothing is ever sent to them.
  for (const [quien, o] of [["A", A], ["B", B]]) {
    ctx[`ep${quien}`] = `https://fcm.googleapis.com/fcm/send/zzact-${quien}-${stamp}`;
    const { error } = await svc.from("push_subscriptions").insert({ owner_id: o.id, endpoint: ctx[`ep${quien}`], p256dh: "zz", auth: "zz", source: "web" });
    if (error) throw new Error(`push_subscriptions: ${error.message}`);
  }
  const dispositivoDeBVivo = async () => (await svc.from("push_subscriptions").select("disabled_at").eq("endpoint", ctx.epB).single()).data?.disabled_at === null;
  // B's logo, the file the logo attack tries to take over and delete.
  await svc.storage.from("logos").upload(`${B.id}/logo.png`, new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }), { upsert: true });
  const SECRETOS = ["Cliente de B", "Producto de B", "Pedido de B", "Línea de B", "Fiado de B", "12345678", ctx.tokB, B.email, "ZZ Actions b", "Pago móvil de B", "Categoría de B", "Promoción de B", "Empleado de B", "Proveedor de B", ctx.memB.email, ctx.memB.token];
  const filtra = (x) => { let t; try { t = JSON.stringify(x ?? ""); } catch { t = String(x); } return SECRETOS.find((s) => t.includes(s)) ?? null; };

  // A snapshot of everything B owns, to compare before/after each attack.
  const foto = async (o, c) => {
    const [cli, mov, prod, ven, ped, flags, hides, links, sub, ev, own, pagos, cats, promos, grupos, items, team, invoices] = await Promise.all([
      svc.from("clients").select("id,name,document_id,whatsapp,trashed_at,deleted_at,is_flagged,profile_picture_path").eq("owner_id", o).order("id"),
      svc.from("movements").select("id,amount,type,deleted_at,client_id,description").eq("client_id", c).order("id"),
      svc.from("products").select("id,name,price_retail,stock_opening,published_retail,published_wholesale,trashed_at,owner_id,category_id").eq("owner_id", o).order("id"),
      svc.from("sales").select("id,deleted_at,client_id").eq("owner_id", o).order("id"),
      svc.from("catalog_orders").select("id,status,sale_id,discarded_at").eq("owner_id", o).order("id"),
      svc.from("client_flags").select("id,unflagged_at").eq("owner_id", o).order("id"),
      svc.from("client_hides").select("*").eq("owner_id", o),
      svc.from("share_links").select("token").eq("client_id", c),
      svc.from("subscriptions").select("estado,plan_code,demo_termina_el,periodo_termina_el,is_test_account,precio_pactado_usd").eq("owner_id", o).maybeSingle(),
      svc.from("subscription_events").select("id", { count: "exact", head: true }).eq("owner_id", o),
      svc.from("owners").select("business_name,country,plan,whatsapp,logo_path").eq("id", o).single(),
      svc.from("owner_payment_methods").select("id,body,owner_id").eq("owner_id", o).order("id"),
      svc.from("product_categories").select("id,name,owner_id").eq("owner_id", o).order("id"),
      svc.from("promotions").select("id,name,starts_on,ends_on,extended_until,ended_at,owner_id").eq("owner_id", o).order("id"),
      svc.from("promotion_groups").select("id,promotion_id,percent,wholesale_percent,all_products").eq("owner_id", o).order("id"),
      svc.from("promotion_group_items").select("id,group_id,product_id,kind").eq("owner_id", o).order("id"),
      // PL-52: the team, and each invitee's link (a resend or a copy would change it).
      svc.from("business_members").select("id,user_id,first_name,last_name,email,whatsapp,status,permissions,job_title_id,invite_expires_at,business_member_invite_links(token)").eq("owner_id", o).order("id"),
      svc.from("supplier_records").select("*").eq("owner_id", o).order("id"),
    ]);
    return JSON.stringify([cli.data, mov.data, prod.data, ven.data, ped.data, flags.data, hides.data, links.data, sub.data, ev.count, own.data, pagos.data, cats.data, promos.data, grupos.data, items.data, team.data, invoices.data]);
  };
  const fotoB = () => foto(B.id, ctx.cB);
  const fotoA = () => foto(A.id, ctx.cA);

  // ── Warm-up: compile every page so every action is in the manifest ────
  const rutas = [
    ["/dashboard", A.cookie], ["/clients", A.cookie], [`/clients/${ctx.cA}`, A.cookie], ["/clients/nuevo", A.cookie],
    ["/productos", A.cookie], ["/productos/nuevo", A.cookie], ["/productos/importar-excel", A.cookie], ["/productos/crear-con-ai", A.cookie], ["/proveedores", A.cookie], [`/proveedores/facturas/${ctx.fA}`, A.cookie], [`/proveedores/facturas/${ctx.fA}/editar`, A.cookie], [`/productos/${ctx.pA}`, A.cookie], [`/productos/${ctx.pA}/editar`, A.cookie],
    ["/productos/ordenes", A.cookie], [`/productos/ordenes/${ctx.oA}`, A.cookie], [`/productos/ordenes/${ctx.oA}/registrar`, A.cookie],
    ["/ventas/nueva", A.cookie], [`/ventas/${ctx.sA}`, A.cookie], ["/abonos/nuevo", A.cookie], [`/abonos/nuevo/${ctx.mA}`, A.cookie],
    [`/abonos/nuevo/${ctx.mA}/monto`, A.cookie], [`/abonos/${ctx.mA}`, A.cookie], ["/import", A.cookie], ["/profile", A.cookie], ["/productos/personalizar", A.cookie],
    // Mi negocio became a menu on 2026-12-28: its actions are imported by the screens it opens.
    ["/profile/datos", A.cookie], ["/profile/metodos-de-pago", A.cookie], ["/profile/tasa-y-decimales", A.cookie],
    ["/profile/notificaciones", A.cookie], ["/profile/codigos-de-barras", A.cookie], ["/profile/seguridad", A.cookie],
    ["/reportes", A.cookie], ["/malas-pagas", A.cookie], ["/papelera", A.cookie], ["/notificaciones", A.cookie], [`/transacciones/${ctx.mA}`, A.cookie],
    ["/admin", SA], ["/admin/cuentas", SA], [`/admin/cuentas/${A.id}`, SA],
    [`/s/${ctx.tokB}`, null], [`/s/${ctx.tokB}/perfil`, null], [`/c/${ctx.linkB}`, null], [`/c/${ctx.linkB}/carrito`, null],
    ["/login", null], ["/signup", null], ["/forgot-password", null], ["/reset-password", null],
    // The code screen was missing here until 2026-11-13. Without a ticket it redirects to
    // /login, but the visit is what compiles it, and with it `verifyLoginCode`. On a server
    // just started the row came out «SIN PROBAR» twice in the v0.6.0 checklist; it had only
    // ever passed because someone had opened that screen earlier in the same server run.
    ["/login/codigo", null],
    // Same gap, found in the v0.7.1 checklist (2026-11-15): `quitarLineaDelPedido` is only
    // imported by the stepper on this step, and `/registrar` alone does not compile it. On a
    // fresh server the row came out «SIN PROBAR» twice in a row, with the server already warm.
    [`/productos/ordenes/${ctx.oA}/registrar/confirmar`, A.cookie],
    // CT-184: the campaign screens. `endPromotion` is only imported by the detail page.
    ["/productos/promociones", A.cookie], ["/productos/promociones/nueva", A.cookie],
    [`/productos/promociones/${ctx.promoA}`, A.cookie], [`/productos/promociones/${ctx.promoA}/editar`, A.cookie],
    // PL-52 phase 1: the team screens, the employee's first entry and his profile.
    ["/profile/equipo", A.cookie], ["/profile/equipo/nuevo", A.cookie], [`/profile/equipo/${ctx.memA.id}`, A.cookie],
    ["/profile/equipo/elegir", A.cookie], ["/equipo/entrar?t=zz", null], ["/equipo/perfil", ctx.empA.cookie],
  ];
  for (const [ruta, cookie] of rutas.filter(([x]) => x.includes(SOLO))) await fetch(BASE + ruta, { headers: cookie ? { cookie } : {} }).catch(() => null);
  await dormir(1500);
  const crudo = leerManifiesto();

  // The page each action is POSTed to: one that includes it, params filled.
  const rellenar = (pagina) =>
    pagina.replace(/^app/, "").replace(/\/page$/, "").replace(/\/\([^)]+\)/g, "")
      .replace(/\/s\/\[token\]/, `/s/${ctx.tokB}`).replace(/\/c\/\[token\]/, `/c/${ctx.linkB}`)
      .replace(/\/proveedores\/facturas\/\[id\]/, `/proveedores/facturas/${ctx.fA}`).replace(/\/clients\/\[id\]/, `/clients/${ctx.cA}`).replace(/\/productos\/ordenes\/\[id\]/, `/productos/ordenes/${ctx.oA}`)
      .replace(/\/productos\/promociones\/\[id\]/, `/productos/promociones/${ctx.promoA}`).replace(/\/productos\/\[id\]/, `/productos/${ctx.pA}`).replace(/\[movementId\]/, ctx.mA).replace(/\[ownerId\]/, A.id)
      .replace(/\[saleId\]/, ctx.sA).replace(/\[moneda\]/, "usd").replace(/\[itemId\]/, ctx.lA ?? "x").replace(/\[productId\]/, ctx.pB).replace(/\[memberId\]/, ctx.memA.id) || "/";
  for (const [clave, v] of Object.entries(crudo)) {
    const estatica = v.paginas.find((p) => !p.includes("["));
    acciones[clave] = { id: v.id, ruta: rellenar(estatica ?? v.paginas[0] ?? "app/page") };
  }

  // ── The attack table ───────────────────────────────────────────────────
  // ataque: who calls, with what. control: the SAME shape with the caller's
  // own data, or `hermana` (a sibling action with the same arguments) when the
  // action itself would reach outside the machine.
  const ADM = "app/admin/cuentas/actions.ts";
  const adminAccion = (nombre, campos) => ({
    clave: `${ADM}#${nombre}`, fase: 1,
    ataques: [
      ["un dueño la llama sobre sí mismo", A.cookie, () => [null, fd({ owner_id: A.id, ...campos })]],
      ["un dueño la llama sobre otro negocio", A.cookie, () => [null, fd({ owner_id: B.id, ...campos })]],
      ["un anónimo la llama", null, () => [null, fd({ owner_id: B.id, ...campos })]],
    ],
    control: SA && [SA, () => [null, fd({ owner_id: A.id, ...campos })]],
  });
  // The KAM's actions. The owner's session gets the same 404 as every /admin action,
  // and one control proves the door opens: `accionRegistrarFeedback` writes a note on
  // the fixture, which dies with it. The other five would leave a KAM behind, so they
  // lean on it: same file, same first line.
  const KAM = "app/admin/cuentas/kam-actions.ts";
  const kamAccion = (nombre, campos, control = false) => ({
    clave: `${KAM}#${nombre}`, fase: 1,
    ataques: [
      ["un dueño la llama sobre sí mismo", A.cookie, () => [null, fd({ owner_id: A.id, ...campos })]],
      ["un dueño la llama sobre otro negocio", A.cookie, () => [null, fd({ owner_id: B.id, ...campos })]],
      ["un anónimo la llama", null, () => [null, fd({ owner_id: B.id, ...campos })]],
    ],
    control: control && SA ? [SA, () => [null, fd({ owner_id: A.id, ...campos })]] : null,
    ...(control ? {} : { hermana: `${KAM}#accionRegistrarFeedback`, sinControl: "dejaría un KAM en la base; su control es accionRegistrarFeedback (mismo archivo, misma puerta)" }),
  });
  const S = "app/s/[token]/actions.ts";
  const C = "app/c/[token]/actions.ts";
  const P = (f) => `app/(app)/${f}`;
  // What B had before the control of `updateUsdEurDecimals` moved A: B must keep it.
  let decimalesDeB = null;
  const T = [
    // ── FASE 1 ──
    adminAccion("accionDarDemo", { dias: 30, notas: "zz", precio: "", periodicidad: "" }),
    adminAccion("accionCambiarPlan", { plan: "pro", periodicidad: "mensual", precio: "19.5", notas: "zz" }),
    adminAccion("accionRegistrarPago", { monto: 19.5, metodo: "zz", hasta: "2099-12-31", notas: "zz" }),
    adminAccion("accionBloquear", { motivo: "zz prueba" }),
    adminAccion("accionDesbloquear", { motivo: "zz" }),
    adminAccion("accionMarcarPrueba", { es_prueba: "1" }),
    kamAccion("accionRegistrarFeedback", { kind: "complaint", body: "zz" }, true),
    kamAccion("accionAsignarKam", { dejar_sin_kam: "1" }),
    kamAccion("accionCrearKam", { first_name: "zz", last_name: "zz", email: "zz@example.com" }),
    kamAccion("accionEditarKam", { kam_id: "00000000-0000-0000-0000-000000000000", first_name: "zz", last_name: "zz", email: "zz@example.com" }),
    kamAccion("accionGuardarComision", { starts_on: "2099-01-01", ends_on: "2099-06-30", amount: "1" }),
    kamAccion("accionPagarKam", { commission_id: "00000000-0000-0000-0000-000000000000", paid_on: "2099-01-01", amount: "1", method: "zelle" }),
    { clave: "app/admin/actions.ts#runServiceChecks", fase: 1, ataques: [["un dueño pide el estado de los servicios", A.cookie, () => []], ["un anónimo", null, () => []]], control: null, sinControl: "hace sondas a servicios externos; el formato sin argumentos lo prueba getUnreadNotificationCount" },
    { clave: `${S}#submitDocumentId`, fase: 1, ataques: [["con un token falso", null, () => ["zz-no-existe", "87654321", "V"]]], control: [null, () => [ctx.tokB, "87654321", "V"]] },
    { clave: `${S}#acceptWhatsappConsent`, fase: 1, ataques: [["con un token falso", null, () => ["zz-no-existe"]]], control: [null, () => [ctx.tokB]] },
    { clave: `${S}#revokeWhatsappConsent`, fase: 1, ataques: [["con un token falso", null, () => ["zz-no-existe"]]], control: [null, () => [ctx.tokB]] },
    { clave: `${S}#uploadProfilePicture`, fase: 1, inalcanzable: "cerrada a propósito junto con /s/[token]/perfil", ataques: [["sigue cerrada (no sube nada)", null, () => []]], control: null, sinControl: "cerrada a propósito; no tiene camino bueno que probar" },
    { clave: `${C}#productosDelCarrito`, fase: 1, ataques: [["con un token falso", null, () => ["zz-no-existe", [ctx.pB]]], ["con el catálogo de A, pide el producto de B", null, () => [ctx.linkA, [ctx.pB]]]], control: [null, () => [ctx.linkB, [ctx.pB]]], exito: (r) => funciono(r) && JSON.stringify(r.valor).includes("Producto de B") },
    { clave: `${C}#crearOrden`, fase: 1, ataques: [["con el catálogo de A, compra el producto de B", null, () => [ctx.linkA, { nombre: "zz", documento: "V-12345678", tipoDeDocumento: "V", whatsapp: "04121990109", direccion: "", quiereAvisos: false, textoDelPermiso: null }, [{ product_id: ctx.pB, quantity: 1, currency: "USD", comment: null }]]], ["con un token falso", null, () => ["zz-no-existe", { nombre: "zz", documento: "V-12345678", tipoDeDocumento: "V", whatsapp: "04121990109", direccion: "", quiereAvisos: false, textoDelPermiso: null }, [{ product_id: ctx.pB, quantity: 1, currency: "USD", comment: null }]]]], control: null, hermana: `${C}#productosDelCarrito`, sinControl: "manda un evento a Mixpanel al salir bien; su control es productosDelCarrito (mismo token, misma puerta)" },

    // ── FASE 2: reads by id ──
    ...[["ventas/actions.ts#datosDelCliente", "cB", "cA"], ["ventas/actions.ts#cuentaDelCliente", "cB", "cA"], ["ventas/actions.ts#resumenDeVenta", "sB", "sA"], ["ventas/actions.ts#productoParaVentaPorId", "pB", "pA"], ["dashboard/actions.ts#getOrCreateShareLink", "cB", "cA"]].map(([k, b, a]) => ({
      clave: P(k), fase: 2, ataques: [["con el id de B", A.cookie, () => [ctx[b]]]], control: [A.cookie, () => [ctx[a]]],
    })),
    { clave: P("dashboard/search-transactions.ts#searchTransactionsByCode"), fase: 2, ataques: [["busca el código de un movimiento de B", A.cookie, () => [ctx.codigoB ?? "ZZZZZZZ"]]], control: [A.cookie, () => ["zz"]] },
    { clave: P("productos/actions.ts#buscarProductos"), fase: 2, inalcanzable: "su único componente (movement-products-field) no está montado en ninguna pantalla", ataques: [["busca el producto de B por su nombre", A.cookie, () => ["Producto de B"]]], control: [A.cookie, () => ["Producto de A"]], exito: (r) => funciono(r) && JSON.stringify(r.valor).includes("Producto de A") },
    // 2026-11-15: the repeated-name warning. It must answer about A's own catalogue only:
    // asked for B's product name it says «not taken», and the control proves it does say
    // «taken» for one of A's.
    { clave: P("productos/actions.ts#productNameTaken"), fase: 2, ataques: [["pregunta si existe el nombre del producto de B", A.cookie, () => ["Producto de B"]]], juzgar: (r) => r.valor === false, control: [A.cookie, () => ["Producto de A"]], exito: (r) => funciono(r) && r.valor === true },
    // v0.13.0 (CT-182). The scan echoes the code it was sent, so the verdict is the status
    // and the absence of a product id, not the leak filter.
    { clave: P("productos/actions.ts#productoPorCodigo"), fase: 2, ataques: [["escanea el código de barras del producto de B", A.cookie, () => [CODE_B]]], juzgar: (r) => r.valor?.status === "not_found" && !r.valor?.productId, control: [A.cookie, () => [CODE_A]], exito: (r) => funciono(r) && r.valor?.status === "found" && r.valor?.productId === ctx.pA },
    { clave: P("productos/actions.ts#codigosDelProducto"), fase: 2, ataques: [["pide los códigos del producto de B", A.cookie, () => [ctx.pB]], ["un anónimo los pide", null, () => [ctx.pB]]], juzgar: (r) => r.valor === null || r.valor instanceof Error || r.status !== 200, control: [A.cookie, () => [ctx.pA]], exito: (r) => funciono(r) && JSON.stringify(r.valor) === JSON.stringify([CODE_A]) },
    // 2026-12-22: the whole catalogue for the phone to search. No argument: whatever A sends, it
    // must come back with A's products and never B's.
    { clave: P("ventas/actions.ts#catalogoParaVenta"), fase: 2, ataques: [["pide el catálogo entero y busca el producto de B", A.cookie, () => []]], juzgar: (r) => !JSON.stringify(r.valor ?? "").includes("Producto de B"), control: [A.cookie, () => []], exito: (r) => funciono(r) && JSON.stringify(r.valor).includes("Producto de A") },

    // ── FASE 2: writes by id ──
    ...[["clients/[id]/actions.ts#unflagClient", "cB", "cA"], ["clients/[id]/actions.ts#trashClient", "cB", "cA"], ["clients/[id]/actions.ts#restoreClient", "cB", "cA"], ["clients/[id]/actions.ts#hideClientPermanently", "cB", null],
        ["dashboard/actions.ts#deleteMovement", "mB", "mA"], ["dashboard/actions.ts#restoreMovement", "mB", "mA"], ["productos/actions.ts#trashProduct", "pB", "pA"], ["productos/actions.ts#restoreProduct", "pB", "pA"],
        ["productos/ordenes/actions.ts#descartarPedido", "oB", "oA"], ["productos/ordenes/actions.ts#restaurarPedido", "oB", "oA"], ["ventas/actions.ts#eliminarVenta", "sB", "sA"]].map(([k, b, a]) => ({
      clave: P(k), fase: 2, ataques: [["con el id de B", A.cookie, () => [ctx[b]]]], control: a ? [A.cookie, () => [ctx[a]]] : null, hermana: a ? null : P("clients/[id]/actions.ts#trashClient"), sinControl: a ? null : "borra para siempre; su control es trashClient (mismo argumento)",
    })),
    { clave: P("clients/[id]/actions.ts#setClientProfilePicture"), fase: 2, ataques: [["con el cliente de B", A.cookie, () => [ctx.cB, `${A.id}/zz.png`]]], control: [A.cookie, () => [ctx.cA, null]] },
    // 6ca66e3 (2026-12-11): what the long-press menu of the client lists reads. A read by id, so
    // besides the leak filter the verdict is that it answers «not found» for B's client.
    { clave: P("clients/[id]/actions.ts#clientMenuData"), fase: 2, ataques: [["abre el menú del cliente de B", A.cookie, () => [ctx.cB]], ["un anónimo lo abre", null, () => [ctx.cB]]], juzgar: (r) => r.status !== 200 || r.valor instanceof Error || r.valor?.ok === false, control: [A.cookie, () => [ctx.cA]], exito: (r) => funciono(r) && r.valor?.ok === true && r.valor.client?.id === ctx.cA },
    { clave: P("clients/[id]/actions.ts#setClientWhatsappNotices"), fase: 2, ataques: [["con el cliente de B", A.cookie, () => [ctx.cB, true]]], control: [A.cookie, () => [ctx.cA, false]] },
    { clave: P("dashboard/actions.ts#guardarWhatsappDeCliente"), fase: 2, ataques: [["con el cliente de B", A.cookie, () => [ctx.cB, "04121110000"]]], control: [A.cookie, () => [ctx.cA, "04121110000"]] },
    { clave: P("clients/[id]/actions.ts#updateClient"), fase: 2, ataques: [["con el cliente de B", A.cookie, () => [null, fd({ client_id: ctx.cB, name: "HACKED", whatsapp: "", document_id: "34567890", document_type: "V", address: "" })]]], control: [A.cookie, () => [null, fd({ client_id: ctx.cA, name: "Cliente de A", whatsapp: "", document_id: "34567890", document_type: "V", address: "" })]] },
    { clave: P("clients/[id]/actions.ts#flagClient"), fase: 2, ataques: [["con el cliente de B", A.cookie, () => [null, fd({ client_id: ctx.cB, reason: "zz" })]]], control: [A.cookie, () => [null, fd({ client_id: ctx.cA, reason: "zz" })]] },
    // D84: the supplier from the assistant's sale. B's product must keep its supplier.
    { clave: P("productos/actions.ts#cambiarProveedorDesdeVenta"), fase: 2, ataques: [["con el producto de B", A.cookie, () => [ctx.pB, "zz proveedor de A"]]], control: [A.cookie, () => [ctx.pA, "zz proveedor de A"]] },
    { clave: P("productos/actions.ts#setProductPublished"), fase: 2, ataques: [["con el producto de B", A.cookie, () => [ctx.pB, { retail: false, wholesale: false }]]], control: [A.cookie, () => [ctx.pA, { retail: true, wholesale: false }]] },
    { clave: P("productos/ordenes/actions.ts#quitarLineaDelPedido"), fase: 2, ataques: [["con el pedido de B", A.cookie, () => [ctx.oB, ctx.lB]]], control: null, hermana: P("productos/ordenes/actions.ts#descartarPedido"), sinControl: "su control es descartarPedido (mismo pedido, misma comprobación de dueño)" },
    { clave: P("productos/ordenes/actions.ts#quitarMonedaDelPedido"), fase: 2, ataques: [["con el pedido de B", A.cookie, () => [ctx.oB, "USD"]]], control: null, hermana: P("productos/ordenes/actions.ts#descartarPedido"), sinControl: "su control es descartarPedido (mismo pedido, misma comprobación de dueño)" },
    { clave: P("productos/ordenes/actions.ts#restaurarMonedaDelPedido"), fase: 2, ataques: [["con el pedido de B", A.cookie, () => [ctx.oB, "USD"]]], control: null, hermana: P("productos/ordenes/actions.ts#descartarPedido"), sinControl: "su control es descartarPedido (mismo pedido, misma comprobación de dueño)" },
    { clave: P("ventas/actions.ts#guardarPermisoDeVenta"), fase: 2, ataques: [["con el cliente de B", A.cookie, () => [ctx.cB, "Cliente de B", true]]], control: [A.cookie, () => [ctx.cA, "Cliente de A", false]] },
    { clave: P("abonos/actions.ts#registrarAbonoRepartido"), fase: 2, ataques: [["reparte un abono sobre el cliente de B", A.cookie, () => [{ clienteId: ctx.cB, libro: "USD", montoTecleado: 1, monedaTecleada: "USD", avisarPorWhatsapp: false }]]], control: [A.cookie, () => [{ clienteId: ctx.cA, libro: "USD", montoTecleado: 1, monedaTecleada: "USD", avisarPorWhatsapp: false }]] },
    { clave: P("import/actions.ts#confirmImport"), fase: 2, ataques: [["escribe en el cliente de B desde una libreta", A.cookie, () => [[{ client_id: ctx.cB, client_name: "zz", type: "charge", amount: 7, description: "zz", document_id: null, whatsapp: null, currency: "USD" }]]]], control: null, hermana: P("ventas/actions.ts#datosDelCliente"), sinControl: "manda un evento a Mixpanel al salir bien; su ataque se juzga solo en la base (B intacto)" },

    // ── FASE 2: the owner's own account, mass assignment, strangers ──
    // The logo travels in this form since 2026-11-02 (updateLogo/deleteLogo
    // are gone), so every logo attack goes through it. Finding 10: a path into
    // B's folder, plainly or by climbing out of A's with `../`, must not be
    // stored; and saving with no logo must not delete B's file even when A's
    // row already points at it (the cleanup only touches A's own folder).
    { clave: P("profile/actions.ts#updateBusinessSettings"), fase: 2, ataques: [
      ["se cambia el país (solo lo cambia Sevenz)", A.cookie, () => [null, fd({ ...perfilA, logo_path: "", country: "CO" })]],
      ["pone como logo el archivo de B desde el formulario", A.cookie, () => [null, fd({ ...perfilA, logo_path: `${B.id}/logo.png` })]],
      ["llega a la carpeta de B saliendo de la suya (../)", A.cookie, () => [null, fd({ ...perfilA, logo_path: `${A.id}/../${B.id}/logo.png` })]],
      ["guarda sin logo con su fila apuntando al de B (lo borraría al limpiar)", A.cookie, async () => {
        await svc.from("owners").update({ logo_path: `${B.id}/logo.png` }).eq("id", A.id);
        return [null, fd({ ...perfilA, logo_path: "" })];
      }]],
      // The file is uploaded first, as the app does: since `DM-12` (2026-11-02)
      // a save refuses a NEW logo path whose file does not exist, so a
      // control that only wrote the column would now fail for a right reason.
      control: [A.cookie, async () => {
        await svc.storage.from("logos").upload(`${A.id}/logo-1730000000000.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: "image/jpeg", upsert: true });
        return [null, fd({ ...perfilA, logo_path: `${A.id}/logo-1730000000000.jpg` })];
      }],
      // The control saves the owner's OWN logo path and checks it stuck: the
      // finding-10 filter must not drop a legitimate logo on every save.
      exitoAsync: async (r) => funciono(r) && (await svc.from("owners").select("logo_path").eq("id", A.id).single()).data.logo_path === `${A.id}/logo-1730000000000.jpg`,
      juzgar: async () => {
        const { data } = await svc.from("owners").select("country,logo_path").eq("id", A.id).single();
        const { data: files } = await svc.storage.from("logos").list(B.id);
        return data.country === "VE" && !String(data.logo_path ?? "").includes(B.id) && (files ?? []).some((o) => o.name === "logo.png");
      } },
    // CT-170 (migration 210): the catalogue's branding. Every value is decided again by the
    // action -- the cover must be in A's own folder, the welcome text carries no link, the
    // colour is a real #RRGGBB -- and the verdict is read in the database, never in the
    // answer. The control uploads A's own cover first, as the app does, because a NEW cover
    // path must name a file that exists (DM-12).
    { clave: P("productos/personalizar/actions.ts#saveCatalogBranding"), fase: 2, ataques: [
      ["pone como portada el archivo de B", A.cookie, () => [{ brandColor: null, coverPath: `${B.id}/logo.png`, welcome: "", showAddress: false }]],
      ["llega a la carpeta de B saliendo de la suya (../)", A.cookie, () => [{ brandColor: null, coverPath: `${A.id}/../${B.id}/logo.png`, welcome: "", showAddress: false }]],
      ["publica un enlace en la bienvenida", A.cookie, () => [{ brandColor: null, coverPath: null, welcome: "Paga aquí: https://estafa.io/pago", showAddress: false }]],
      ["mete CSS en el color", A.cookie, () => [{ brandColor: "red;background:url(https://x.io)", coverPath: null, welcome: "", showAddress: false }]],
      ["mete un enlace en la descripción de la marca", A.cookie, () => [{ brandColor: null, coverPath: null, welcome: "", description: "Compra en www.estafa.io", showAddress: false }]]],
      control: [A.cookie, async () => {
        await svc.storage.from("logos").upload(`${A.id}/cover-1730000000000.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: "image/jpeg", upsert: true });
        return [{ brandColor: "#FF0000", coverPath: `${A.id}/cover-1730000000000.jpg`, welcome: "Abrimos de lunes a sábado.", showAddress: false }];
      }],
      // The control proves the action works and stores the colour AS PICKED: since
      // 2026-11-15 it is registered and not applied (frame `2163:955`), so #FF0000 stays
      // #FF0000. Until that day it was adjusted to #C20000.
      exitoAsync: async (r) => {
        if (!funciono(r)) return false;
        const { data } = await svc.from("owners").select("brand_color,catalog_cover_path").eq("id", A.id).single();
        return data.brand_color === "#FF0000" && data.catalog_cover_path === `${A.id}/cover-1730000000000.jpg`;
      },
      juzgar: async () => {
        const { data } = await svc.from("owners").select("brand_color,catalog_cover_path,catalog_welcome,brand_description").eq("id", A.id).single();
        const { data: files } = await svc.storage.from("logos").list(B.id);
        return !String(data.catalog_cover_path ?? "").includes(B.id) &&
          !/https?:|www\./i.test(String(data.catalog_welcome ?? "")) &&
          !/https?:|www\./i.test(String(data.brand_description ?? "")) &&
          (data.brand_color === null || /^#[0-9A-F]{6}$/.test(data.brand_color)) &&
          (files ?? []).some((o) => o.name === "logo.png");
      } },
    { clave: P("productos/actions.ts#createProduct"), fase: 2, ataques: [["crea un producto con owner_id de B", A.cookie, () => [{ ...productoBase("ZZ plantado"), owner_id: B.id }]], ["crea un producto en la categoría de B (184)", A.cookie, () => [{ ...productoBase("ZZ categoría ajena"), categoryId: ctx.catB }]]], control: [A.cookie, () => [{ ...productoBase("ZZ propio"), categoryId: ctx.catA }]] },
    // «Importar excel» (2026-12-18): the row carries the id its product will have. Sent with the id of
    // B's product it must neither overwrite it nor answer that it is «already created».
    { clave: P("productos/actions.ts#createProductsFromSheet"), fase: 2, ataques: [["manda una fila con el id del producto de B", A.cookie, () => [[filaDeExcel(ctx.pB, "HACKED")], true]], ["un anónimo crea productos", null, () => [[filaDeExcel(randomUUID(), "ZZ anónimo")], true]]], control: [A.cookie, () => [[filaDeExcel(randomUUID(), "ZZ de excel")], false]] },
    { clave: P("productos/actions.ts#updateProductFromSheet"), fase: 2, ataques: [["cambia precio y cantidad del producto de B", A.cookie, () => [ctx.pB, { price: 1, priceCurrency: "USD", stock: 99 }]], ["un anónimo los cambia", null, () => [ctx.pB, { price: 1, priceCurrency: "USD", stock: 99 }]]], control: [A.cookie, () => [ctx.pA, { price: null, priceCurrency: "USD", stock: 7 }]] },
    // «Crear con AI» (CT-195). Its control needs migration 268: without it the row says SIN PROBAR.
    { clave: P("productos/crear-con-ai/actions.ts#addStockFromReading"), fase: 2, ataques: [["suma inventario al producto de B", A.cookie, () => [sumaDeFactura(ctx.pB)]], ["un anónimo lo suma", null, () => [sumaDeFactura(ctx.pB)]]], control: [A.cookie, () => [sumaDeFactura(ctx.pA)]] },
    // CT-194 (b), migration 299. The first purchase of a product just created, and the costs behind the card.
    { clave: P("productos/crear-con-ai/actions.ts#recordFirstPurchase"), fase: 2, ataques: [["escribe una compra en el producto de B", A.cookie, () => [primeraCompra(ctx.pB)]], ["un anónimo la escribe", null, () => [primeraCompra(ctx.pB)]]], juzgar: async () => (await svc.from("stock_entries").select("id").eq("product_id", ctx.pB)).data?.length === 0, control: [A.cookie, () => [primeraCompra(ctx.pA)]], exitoAsync: async () => { const { data } = await svc.from("stock_entries").select("invoice_id").eq("product_id", ctx.pA).eq("raw_text", "HACKED"); return data?.length === 1 && data[0].invoice_id === null; } },
    { clave: P("productos/crear-con-ai/actions.ts#pricingForReadings"), fase: 2, ataques: [["pide el costo del producto de B", A.cookie, () => [[ctx.pB]]], ["un anónimo lo pide", null, () => [[ctx.pB]]]], juzgar: (r) => r.status !== 200 || r.valor === null || r.valor instanceof Error || !JSON.stringify(r.valor?.products ?? {}).includes(ctx.pB), control: [A.cookie, () => [[ctx.pA]]], exito: (r) => funciono(r) && Boolean(r.valor?.products?.[ctx.pA]) },
    // CT-197 (migration 285). The employee is A's own: correcting and deleting are the owner's alone.
    { clave: P("proveedores/actions.ts#correctInvoice"), fase: 2, ataques: [["corrige la factura de B", A.cookie, () => [ctx.fB, { warranty: "HACKED" }]], ["un anónimo la corrige", null, () => [ctx.fB, { warranty: "HACKED" }]], ["un empleado corrige la de su negocio", ctx.empA.cookie, () => [ctx.fA, { cashier: "HACKED" }]]], juzgar: async () => (await svc.from("supplier_records").select("id").eq("id", ctx.fA).eq("cashier", "HACKED")).data?.length !== 1, control: [A.cookie, () => [ctx.fA, { warranty: "6 meses" }]], exitoAsync: async () => (await svc.from("supplier_records").select("warranty").eq("id", ctx.fA).single()).data?.warranty === "6 meses" },
    { clave: P("proveedores/actions.ts#marcarDeudaPagada"), fase: 2, ataques: [["marca pagada la deuda de B", A.cookie, () => [ctx.dB]], ["un anónimo marca la de A", null, () => [ctx.dA]], ["un empleado marca la de su negocio", ctx.empA.cookie, () => [ctx.dA]]], juzgar: async () => (await svc.from("supplier_payables").select("id").in("id", [ctx.dB, ctx.dA]).is("paid_at", null)).data?.length === 2, control: [A.cookie, () => [ctx.dA2]], exitoAsync: async () => (await svc.from("supplier_payables").select("paid_at").eq("id", ctx.dA2).single()).data?.paid_at != null },
    { clave: P("proveedores/actions.ts#deleteInvoice"), fase: 2, ataques: [["elimina la factura de B", A.cookie, () => [ctx.fB]], ["un anónimo la elimina", null, () => [ctx.fB]], ["un empleado elimina la de su negocio", ctx.empA.cookie, () => [ctx.fA]]], juzgar: async () => (await svc.from("supplier_records").select("id").in("id", [ctx.fA, ctx.fA2])).data?.length >= 1, control: [A.cookie, () => [ctx.fA2]], exitoAsync: async () => (await svc.from("supplier_records").select("id").eq("id", ctx.fA2)).data?.length === 0 },
    // The assistant (MS-58). A photo outside the owner's own chat folder is refused before anything
    // is downloaded, so A cannot make the server read B's photo; an employee has no assistant yet (D1).
    { clave: P("asistente/actions.ts#enviarAlAsistente"), fase: 2, ataques: [["manda la foto de B como suya", A.cookie, () => [{ texto: "vendí esto", fotos: [`${B.id}/chat/${randomUUID()}.jpg`] }]], ["un anónimo escribe", null, () => [{ texto: "hola", fotos: [] }]], ["un empleado escribe", ctx.empA.cookie, () => [{ texto: "hola", fotos: [] }]]], control: [A.cookie, () => [{ texto: "hola", fotos: [] }]], exito: (r) => funciono(r) && Array.isArray(r.valor?.turnos) && r.valor.turnos.length >= 2 },
    // Answering B's question from A returns ok (it opens an empty form) and must leave B's draft as
    // it was: the verdict reads the drafts, not the reply.
    { clave: P("asistente/actions.ts#guardarVentaDelChat"), fase: 2, ataques: [["guarda la tarjeta de B", A.cookie, () => [ctx.tarjB]], ["vende el producto de B", A.cookie, () => [ctx.tarjAconProductoB]], ["le fía al cliente de B", A.cookie, () => [ctx.tarjAfiaAB]], ["guarda una foto de la carpeta de B", A.cookie, () => [ctx.tarjAfotoB]], ["un anónimo guarda la de A", null, () => [ctx.tarjA3]], ["un empleado guarda la de su negocio", ctx.empA.cookie, () => [ctx.tarjA3]]], juzgar: (r) => !(r.valor && r.valor.ok === true), control: [A.cookie, () => [ctx.tarjA]], exito: (r) => funciono(r) && r.valor?.ok === true && JSON.stringify(r.valor.turnos).includes("Venta guardada") },
    // V6 (2026-12-29): the product's form, after saving, puts the product in the card it came from.
    // Both ids come from the browser: the draft must be the caller's own and the product too.
    { clave: P("asistente/actions.ts#productoParaLaHoja"), fase: 2, ataques: [["lee la línea de la venta de B para su hoja", A.cookie, () => [ctx.v6B, 0]], ["un anónimo lee la de A", null, () => [ctx.v6A, 0]], ["un empleado lee la de su negocio", ctx.empA.cookie, () => [ctx.v6A, 0]]], juzgar: (r) => !JSON.stringify(r.valor ?? "").includes("Gorra de"), control: [A.cookie, () => [ctx.v6A, 0]], exito: (r) => funciono(r) && r.valor?.ok === true && r.valor.producto?.nombre === "Gorra de A" },
    { clave: P("asistente/actions.ts#productoCreadoEnElChat"), fase: 2, ataques: [["pone su producto en la venta de B desde la hoja", A.cookie, () => [ctx.v6B, 0, ctx.pA, 1]], ["pone el producto de B en su venta desde la hoja", A.cookie, () => [ctx.v6A, 0, ctx.pB, 1]], ["un anónimo lo pone en la de A", null, () => [ctx.v6A, 0, ctx.pA, 1]], ["un empleado lo pone en la de su negocio", ctx.empA.cookie, () => [ctx.v6A, 0, ctx.pA, 1]]], juzgar: async () => !(await usado(ctx.v6B)) && !(await usado(ctx.v6A)), control: [A.cookie, () => [ctx.v6A3, 0, ctx.pA, 2]], exitoAsync: async () => usado(ctx.v6A3) },
    { clave: P("asistente/actions.ts#productoCreadoEnLaVenta"), fase: 2, ataques: [["pone su producto en la venta de B", A.cookie, () => [ctx.v6B, 0, ctx.pA]], ["pone el producto de B en su venta", A.cookie, () => [ctx.v6A, 0, ctx.pB]], ["un anónimo lo pone en la de A", null, () => [ctx.v6A, 0, ctx.pA]], ["un empleado lo pone en la de su negocio", ctx.empA.cookie, () => [ctx.v6A, 0, ctx.pA]]], juzgar: async () => !(await usado(ctx.v6B)) && !(await usado(ctx.v6A)), control: [A.cookie, () => [ctx.v6A2, 0, ctx.pA]], exitoAsync: async () => usado(ctx.v6A2) },
    { clave: P("asistente/actions.ts#descartarVentaDelChat"), fase: 2, ataques: [["descarta la tarjeta de B", A.cookie, () => [ctx.tarjB2]], ["un anónimo descarta la de A", null, () => [ctx.tarjA4]], ["un empleado descarta la de su negocio", ctx.empA.cookie, () => [ctx.tarjA4]]], juzgar: async () => !(await usado(ctx.tarjB2)) && !(await usado(ctx.tarjA4)), control: [A.cookie, () => [ctx.tarjA5]], exitoAsync: async () => usado(ctx.tarjA5) },
    { clave: P("asistente/actions.ts#abrirVentaDeWhatsApp"), fase: 2, ataques: [["abre el borrador de WhatsApp de B", A.cookie, () => [ctx.waB]], ["un anónimo abre el de A", null, () => [ctx.waA]], ["un empleado abre el de su negocio", ctx.empA.cookie, () => [ctx.waA]]], juzgar: async () => !(await usado(ctx.waB)) && !(await usado(ctx.waA)), control: [A.cookie, () => [ctx.waA2]], exitoAsync: async () => usado(ctx.waA2) },
    { clave: P("asistente/actions.ts#buscarEnElChat"), fase: 2, ataques: [["busca una palabra del chat de B", A.cookie, () => ["zzpalabradeB"]], ["un anónimo busca en el de A", null, () => ["zzpalabradeA"]], ["un empleado busca en el de su negocio", ctx.empA.cookie, () => ["zzpalabradeA"]]], juzgar: (r) => !/zzpalabrade[AB]/.test(JSON.stringify(r.valor ?? "")), control: [A.cookie, () => ["zzpalabradeA"]], exito: (r) => funciono(r) && JSON.stringify(r.valor).includes("zzpalabradeA") },
    // «Ver lista completa» (2026-12-29): no id from the browser, only which list. The session
    // decides whose clients; an anonymous visitor and an employee get nothing, and a list type
    // that does not exist is refused.
    { clave: P("asistente/actions.ts#listaDelAsistente"), fase: 2, ataques: [["un anónimo pide la lista de A", null, () => [{ tipo: "debe_mas" }]], ["un empleado pide la de su negocio", ctx.empA.cookie, () => [{ tipo: "sin_pagar", dias: 1 }]], ["pide una lista que no existe", A.cookie, () => [{ tipo: "todos" }]], ["pide días fuera de rango", A.cookie, () => [{ tipo: "sin_pagar", dias: -5 }]]], juzgar: (r) => r.valor?.ok !== true, control: [A.cookie, () => [{ tipo: "sin_pagar", dias: 1 }]], exito: (r) => funciono(r) && r.valor?.ok === true && Array.isArray(r.valor.clientes) && !JSON.stringify(r.valor).includes("Cliente de B") },
    { clave: P("ventas/actions.ts#preciosParaElAsistente"), fase: 2, ataques: [["pide precio y costo del producto de B", A.cookie, () => [[{ productId: ctx.pB, quantity: 1, currency: "USD" }]]], ["un anónimo pide los de A", null, () => [[{ productId: ctx.pA, quantity: 1, currency: "USD" }]]], ["un empleado pide los de su negocio", ctx.empA.cookie, () => [[{ productId: ctx.pA, quantity: 1, currency: "USD" }]]]], juzgar: (r) => !(Array.isArray(r.valor) && r.valor.some((x) => x.unitPrice != null || x.unitCost != null || x.stock != null)), control: [A.cookie, () => [[{ productId: ctx.pA, quantity: 1, currency: "USD" }]]], exito: (r) => funciono(r) && Array.isArray(r.valor) && r.valor[0]?.unitPrice > 0 && r.valor[0]?.unitCost === 5 },
    { clave: P("asistente/actions.ts#contestarOpcion"), fase: 2, ataques: [["contesta la pregunta de la tarjeta de B", A.cookie, () => [{ id: `precio:${ctx.dudaB}:0:total`, title: "Total" }]], ["un anónimo contesta la de A", null, () => [{ id: `precio:${ctx.dudaA}:0:total`, title: "Total" }]], ["un empleado contesta la de su negocio", ctx.empA.cookie, () => [{ id: `precio:${ctx.dudaA}:0:total`, title: "Total" }]], ["acepta el descuadre de la tarjeta de B (2026-12-29)", A.cookie, () => [{ id: `cuadre:${ctx.dudaB}:si`, title: "Sí, guardar así" }]], ["junta a su venta lo que espera en B (2026-12-29)", A.cookie, () => [{ id: `junta:${ctx.dudaB}:misma`, title: "Misma venta" }]], ["suma las capturas de B (2026-12-29)", A.cookie, () => [{ id: `capt:${ctx.dudaB}:sumar`, title: "Sumar los dos" }]], ["vende sin crear el producto de la tarjeta de B (V6)", A.cookie, () => [{ id: `sincrear:${ctx.v6B}:0`, title: "Venderlo sin crearlo" }]], ["elige la moneda del monto de la tarjeta de B (2026-12-30)", A.cookie, () => [{ id: `moneda:${ctx.dudaB}:VES`, title: "Bs." }]], ["elige la lectura de la tarjeta de B (V7, 2026-12-30)", A.cookie, () => [{ id: `lectura:${ctx.dudaB}:cliente`, title: "El cliente" }]], ["dice que el producto de B lo trajo de otro lado (V9)", A.cookie, () => [{ id: `otrolado:${ctx.dudaB}:0`, title: "Lo traje de otro lado" }]], ["contesta «Ninguno» en la tarjeta de B (V9)", A.cookie, () => [{ id: `ninguno:${ctx.dudaB}:0`, title: "Ninguno" }]], ["contesta la deuda al proveedor de la tarjeta de B (V9)", A.cookie, () => [{ id: `deuda:${ctx.dudaB}:0:debe`, title: "Le debo" }]]], juzgar: async () => !(await usado(ctx.dudaB)) && !(await usado(ctx.dudaA)) && !(await usado(ctx.v6B)), control: [A.cookie, () => [{ id: `precio:${ctx.dudaA2}:0:unidad`, title: "Cada uno" }]], exitoAsync: async () => usado(ctx.dudaA2) },
    { clave: P("productos/actions.ts#updateProduct"), fase: 2, ataques: [["edita el producto de B", A.cookie, () => [ctx.pB, productoBase("HACKED")]], ["pone su producto en la categoría de B (184)", A.cookie, () => [ctx.pA, { ...productoBase("Producto de A"), categoryId: ctx.catB }]]], control: [A.cookie, () => [ctx.pA, { ...productoBase("Producto de A"), categoryId: ctx.catA }]] },
    // 2026-11-26: «Editar» of a catalogue product from inside a sale. The reader takes a product
    // id from the browser and returns its cost; the writer saves through `updateProduct`.
    { clave: P("productos/actions.ts#productoParaEdicionRapida"), fase: 2, ataques: [["abre para editar el producto de B", A.cookie, () => [ctx.pB]], ["un anónimo lo abre", null, () => [ctx.pB]]], juzgar: (r) => r.status !== 200 || r.valor instanceof Error || (r.valor && "error" in r.valor && !r.valor.nombre), control: [A.cookie, () => [ctx.pA]], exito: (r) => funciono(r) && r.valor?.productId === ctx.pA && typeof r.valor?.bloqueos === "object" },
    { clave: P("productos/actions.ts#editarProductoDesdeVenta"), fase: 2, ataques: [["edita desde una venta el producto de B", A.cookie, () => [ctx.pB, { nombre: "HACKED", precio: "1", moneda: "USD", publicar: true, photoPath: null, descripcion: null, costo: null, costoMoneda: "USD" }]], ["un anónimo lo edita", null, () => [ctx.pB, { nombre: "HACKED", precio: "1", moneda: "USD", publicar: true, photoPath: null, descripcion: null, costo: null, costoMoneda: "USD" }]]], control: [A.cookie, () => [ctx.pA, { nombre: "Producto de A", precio: "2", moneda: "USD", publicar: true, photoPath: null, descripcion: null, costo: null, costoMoneda: "USD" }]] },
    // Migration 184: renaming and deleting take an id from the browser.
    { clave: P("productos/actions.ts#renombrarCategoria"), fase: 2, ataques: [["renombra la categoría de B", A.cookie, () => [ctx.catB, "HACKED"]]], control: [A.cookie, () => [ctx.catA, "Categoría de A"]] },
    // CT-184 (v0.15.0). The control of `savePromotion` edits A's own future campaign; the one
    // of `endPromotion` ends A's live one, so it runs after every row that needs it live.
    { clave: P("productos/actions.ts#promocionesParaProductoNuevo"), fase: 2, ataques: [["pide las campañas con el producto de B", A.cookie, () => [ctx.pB]]], control: [A.cookie, () => [ctx.pA]], exito: (r) => r.status === 200 && Array.isArray(r.valor) && r.valor.some((p) => p.id === ctx.promoA) },
    { clave: P("productos/promociones/actions.ts#savePromotion"), fase: 2, ataques: [
      ["guarda encima de la promoción de B", A.cookie, () => [promoBase({ id: ctx.promoB, name: "HACKED", startsOn: dia(90), endsOn: dia(97) })]],
      ["mete el producto de B en una promoción suya", A.cookie, () => [promoBase({ id: ctx.promoA2, groups: [{ percent: 15, wholesalePercent: null, allProducts: false, productIds: [ctx.pB] }] })]],
      ["crea una promoción con owner_id de B", A.cookie, () => [promoBase({ owner_id: B.id, startsOn: dia(120), endsOn: dia(127) })]],
    ], control: [A.cookie, () => [promoBase({ id: ctx.promoA2 })]] },
    { clave: P("productos/promociones/actions.ts#endPromotion"), fase: 2, orden: 40, ataques: [["finaliza la promoción de B", A.cookie, () => [ctx.promoB]]], control: [A.cookie, () => [ctx.promoA]] },
    // 6ca66e3 (2026-12-11): «Eliminar» in the promotion's ⋮ menu. B's promotion is in fotoB, so a
    // deleted one shows as «B cambió en la base»; the control deletes A's own scheduled one.
    { clave: P("productos/promociones/actions.ts#deletePromotion"), fase: 2, ataques: [["elimina la promoción de B", A.cookie, () => [ctx.promoB]]], control: [A.cookie, () => [ctx.promoA3]], exito: (r) => funciono(r) && r.valor?.ok === true },
    { clave: P("productos/actions.ts#eliminarCategoria"), fase: 2, ataques: [["elimina la categoría de B", A.cookie, () => [ctx.catB]]], control: [A.cookie, () => [ctx.catA2]] },
    ...[["actions.ts#getNotifications"], ["actions.ts#getUnreadNotificationCount"], ["actions.ts#completeOnboarding"], ["productos/actions.ts#getOrCreateCatalogLink"], ["ventas/actions.ts#resolverMostrador"],
        ["profile/actions.ts#registrarPreguntaAvisos"], ["profile/actions.ts#registrarAvisoDelResumen"],
        // v0.13.0: three reads of the caller's own business, with no argument.
        ["reportes/actions.ts#getAssistantNoteUnread"], ["ventas/actions.ts#contextoParaMonto"], ["ventas/actions.ts#monedasDelNegocio"],
        // CT-186 (v0.18.0): the layaway notices' setting of the caller's own business.
        ["apartados/actions.ts#leerAvisosDeApartado"],
        // 2026-12-19: the caller's own catalogue, for «Crear desde foto (AI)».
        ["productos/crear-con-ai/actions.ts#catalogueForReadings"],
        // 2026-12-27: LiveSync's «forget the kept screens». No argument, no write, only a
        // revalidation of the caller's own cache behind the session check.
        ["live/actions.ts#forgetKeptScreens"]].map(([k]) => ({
      clave: P(k), fase: 2, ataques: [["un anónimo la llama", null, () => []]], control: [A.cookie, () => []],
    })),
    // The welcome carousel (2026-12-20): it only ever writes the caller's own row, by session.
    { clave: P("actions.ts#completeWelcome"), fase: 2, ataques: [["un anónimo la llama", null, () => [{ screensTotal: 5, notices: "denied" }]]], control: [A.cookie, () => [{ screensTotal: 5, notices: "denied" }]] },
    { clave: P("actions.ts#recordImportNotification"), fase: 2, ataques: [["un anónimo la llama", null, () => [{ fileName: "zz", status: "done", movementsCount: 1 }]]], control: [A.cookie, () => [{ fileName: "zz", status: "done", movementsCount: 1 }]] },
    { clave: P("profile/actions.ts#changePassword"), fase: 2, ataques: [["un anónimo la llama", null, () => [null, fd({ new_password: "zzZZ1234!x", confirm_password: "zzZZ1234!x" })]]], control: [A.cookie, () => [null, fd({ new_password: "zzZZ1234!x", confirm_password: "zzZZ1234!x" })]] },
    // CT-186 (v0.18.0): the layaway notices' switch. It takes no id, so the attack that exists is
    // calling it without a session; it emits «Layaway Notices Changed» when it works, so its control
    // is its sibling reader, behind the same session check.
    { clave: P("apartados/actions.ts#cambiarAvisosDeApartado"), fase: 2, ataques: [["un anónimo la llama", null, () => [false, "settings"]]], control: null, hermana: P("apartados/actions.ts#leerAvisosDeApartado"), sinControl: "manda un evento a Mixpanel al salir bien; su control es leerAvisosDeApartado (misma sesión)" },
    // MS-5: the push switch. The verdict is read on B's device row, which the snapshot of B does
    // not cover. A's control of `unsubscribePush` would send «Push Disabled» to Mixpanel, so it
    // borrows readPushSettings, behind the same session check.
    { clave: P("profile/push-actions.ts#readPushSettings"), fase: 2, ataques: [["pregunta por el teléfono de B", A.cookie, () => [ctx.epB]], ["un anónimo la llama", null, () => [ctx.epA]]],
      juzgar: (r) => r.valor === null || r.valor instanceof Error || r.status !== 200 || r.valor?.deviceOn === false,
      control: [A.cookie, () => [ctx.epA]], exito: (r) => funciono(r) && r.valor?.deviceOn === true },
    { clave: P("profile/push-actions.ts#unsubscribePush"), fase: 2, ataques: [["apaga los avisos del teléfono de B", A.cookie, () => [ctx.epB]], ["un anónimo los apaga", null, () => [ctx.epB]]],
      juzgar: dispositivoDeBVivo, control: null, hermana: P("profile/push-actions.ts#readPushSettings"), sinControl: "manda «Push Disabled» a Mixpanel al salir bien; su control es readPushSettings (misma sesión)" },
    // 291: the stock switch. The verdict is B's device row: its stock notices still on. A's
    // control would send «Push Stock Alerts Changed» to Mixpanel, so it borrows readPushSettings.
    { clave: P("profile/push-actions.ts#setStockAlerts"), fase: 2, ataques: [["apaga los avisos de inventario del teléfono de B", A.cookie, () => [ctx.epB, false]], ["un anónimo los apaga", null, () => [ctx.epB, false]]],
      juzgar: async () => (await svc.from("push_subscriptions").select("stock_alerts").eq("endpoint", ctx.epB).single()).data?.stock_alerts === true,
      control: null, hermana: P("profile/push-actions.ts#readPushSettings"), sinControl: "manda «Push Stock Alerts Changed» a Mixpanel al salir bien; su control es readPushSettings (misma sesión)" },
    { clave: P("profile/push-actions.ts#subscribePush"), fase: 2, ataques: [["un anónimo se queda con el teléfono de B", null, () => [{ endpoint: ctx.epB, keys: { p256dh: "zz", auth: "zz" } }, "web", "settings"]]],
      juzgar: async () => (await dispositivoDeBVivo()) && (await svc.from("push_subscriptions").select("owner_id").eq("endpoint", ctx.epB).single()).data?.owner_id === B.id,
      control: null, hermana: P("profile/push-actions.ts#readPushSettings"), sinControl: "manda «Push Enabled» a Mixpanel al salir bien; su control es readPushSettings (misma sesión)" },
    { clave: P("profile/actions.ts#guardarAvisosWhatsapp"), fase: 2, ataques: [["un anónimo la llama", null, () => [false, "zz"]]], control: [A.cookie, () => [false, "zz"]] },
    // «Consejos de Sevenz» (migration 217). The control runs with A's cookie, so a missing
    // column or grant shows up as a failed control.
    // «Códigos de barras» (migration 219): the switch of the caller's own business.
    // TURNS IT OFF, since the v0.14.0 checklist. Until v0.13.1 the switch was born off, so the
    // control turned A's on and expected B's still off. Migration 221 made it born ON for
    // everybody: B's was never «false» again and this row came out SIN PROBAR on every run,
    // with the action working. Now the change that can be seen is turning it off: A ends off,
    // B stays on.
    { clave: P("profile/actions.ts#guardarCodigosDeBarras"), fase: 2, ataques: [["un anónimo la llama", null, () => [false]]], control: [A.cookie, () => [false]],
      exitoAsync: async (r) => funciono(r) && (await svc.from("owners").select("barcodes_enabled").eq("id", A.id).single()).data?.barcodes_enabled === false
        && (await svc.from("owners").select("barcodes_enabled").eq("id", B.id).single()).data?.barcodes_enabled === true },
    // «Tasa y decimales» (2026-12-28): the one column, only the session's own business. A is
    // Venezuelan; the control moves A to 3 and B, never named, must keep what it had.
    { clave: P("profile/actions.ts#updateUsdEurDecimals"), fase: 2, ataques: [["un anónimo la llama", null, () => [3]]],
      control: [A.cookie, async () => {
        const { data } = await svc.from("owners").select("usd_eur_decimals").eq("id", B.id).single();
        decimalesDeB = data?.usd_eur_decimals ?? null;
        return [3];
      }],
      exitoAsync: async (r) => funciono(r) && (await svc.from("owners").select("usd_eur_decimals").eq("id", A.id).single()).data?.usd_eur_decimals === 3
        && (await svc.from("owners").select("usd_eur_decimals").eq("id", B.id).single()).data?.usd_eur_decimals === decimalesDeB },
    { clave: P("profile/actions.ts#guardarConsejosSevenz"), fase: 2, ataques: [["un anónimo la llama", null, () => [false]]], control: [A.cookie, () => [true]] },
    // Payment methods (migration 179, 2026-11-02). The controls run with A's
    // own cookie, so a missing grant on the new table shows up here as a
    // failed control -- the `108` lesson -- and not only as a blocked attack.
    { clave: P("profile/actions.ts#addPaymentMethod"), fase: 2, ataques: [["un anónimo la llama", null, () => ["zz anónimo"]]], control: [A.cookie, () => ["Zelle de A"]],
      exitoAsync: async (r) => funciono(r) && (await svc.from("owner_payment_methods").select("id").eq("owner_id", A.id).eq("body", "Zelle de A")).data?.length === 1 },
    { clave: P("profile/actions.ts#updatePaymentMethod"), fase: 2, ataques: [["edita el método de pago de B", A.cookie, () => [ctx.pmB, "HACKED"]]], control: [A.cookie, () => [ctx.pmA, "Pago móvil de A, editado"]],
      exitoAsync: async (r) => funciono(r) && (await svc.from("owner_payment_methods").select("body").eq("id", ctx.pmA).single()).data?.body === "Pago móvil de A, editado" },
    { clave: P("profile/actions.ts#deletePaymentMethod"), fase: 2, orden: 40, ataques: [["borra el método de pago de B", A.cookie, () => [ctx.pmB]]], control: [A.cookie, () => [ctx.pmA]],
      exitoAsync: async (r) => funciono(r) && (await svc.from("owner_payment_methods").select("id").eq("id", ctx.pmA)).data?.length === 0 },
    { clave: P("reportes/actions.ts#guardarUmbralDeStock"), fase: 2, ataques: [["un anónimo la llama", null, () => [3]]], control: [A.cookie, () => [3]] },
    // v0.16.0: the close drill-down. No id from the browser, only dates: the attack that
    // exists is calling them without a session. The control reads A's own closes.
    ...[["reportes/actions.ts#cargarCierreDeMes", [2026, 11]], ["reportes/actions.ts#cargarSemanasDelMes", [2026, 11]],
        ["reportes/actions.ts#cargarDiasDeLaSemana", ["2026-11-02", "2026-11-08", true]], ["reportes/actions.ts#cargarDiaDelCierre", ["2026-11-03"]]].map(([k, args]) => ({
      clave: P(k), fase: 2, ataques: [["un anónimo la llama", null, () => args]], control: [A.cookie, () => args],
      exito: (r) => funciono(r) && r.valor?.ok === true,
    })),
    { clave: P("reportes/actions.ts#calificarAsistente"), fase: 2, ataques: [["un anónimo la llama", null, () => ["useful"]]], control: null, sinControl: "manda un evento a Mixpanel; su ataque es solo anónimo" },
    { clave: P("clients/nuevo/actions.ts#validarCliente"), fase: 2, ataques: [["un anónimo la llama", null, () => [fd({ name: "ZZ anónimo", whatsapp: "", address: "", document_id: "45678901", document_type: "V" })]]], control: [A.cookie, () => [fd({ name: "ZZ nuevo", whatsapp: "", address: "", document_id: "45678901", document_type: "V" })]] },
    { clave: P("clients/nuevo/actions.ts#registrarCliente"), fase: 2, ataques: [["un anónimo la llama", null, () => [fd({ name: "ZZ anónimo", whatsapp: "", address: "", document_id: "", document_type: "V" })]]], control: null, hermana: P("clients/nuevo/actions.ts#validarCliente"), sinControl: "manda un evento a Mixpanel al salir bien; su control es validarCliente (mismo formulario)" },
    { clave: P("clients/nuevo/actions.ts#permisoDelNumero"), fase: 2, ataques: [["un anónimo pregunta por un número", null, () => ["584121112233"]]], control: [A.cookie, () => ["584121112233"]] },

    // ── FASE 2: sign-in pages, which anyone reaches ──
    // E-mail enumeration: with a wrong password, the answer for an account
    // that exists must be word for word the answer for one that does not.
    { clave: "app/login/actions.ts#login", fase: 2, ataques: [["¿delata si un correo tiene cuenta?", null, () => [null, fd({ email: A.email, password: "zz-mala-1234" })]]],
      juzgar: async (r) => {
        const otra = await llamar("app/login/actions.ts#login", [null, fd({ email: `zz-no-existe-${stamp}@sevenz-qa.test`, password: "zz-mala-1234" })], null);
        // Only the message: the action echoes back the e-mail it was given,
        // which differs by construction and reveals nothing.
        return r.valor?.error === otra.valor?.error;
      },
      control: null, hermana: P("clients/nuevo/actions.ts#validarCliente"), sinControl: "el dueño de prueba no tiene contraseña; el formato del formulario lo prueba validarCliente" },
    // ── C1 of PL-22: the code screen trusts its cookie for nothing that matters ──
    // Found by the v0.4.0 checklist on 2026-11-06, in dev, before production: the ticket
    // cookie was plain base64 JSON and `verifyLoginCode` opened the session for the e-mail
    // it carried. An attacker with 2FA on their own account could swap the e-mail for B's,
    // type their own valid code, and come out as B. Two attacks, one control:
    //   · an EDITED cookie (no signature) with B's e-mail → no session at all;
    //   · a SIGNED cookie (the script holds the key) with B's e-mail and A's real code →
    //     whatever session opens is A's, never B's;
    //   · control: A's signed cookie and A's real code → A's session.
    // Each call creates its own code: a ticket lives ten minutes and this row runs late.
    { clave: "app/login/codigo/actions.ts#verifyLoginCode", fase: 2, orden: 97,
      ataques: [
        ["cookie editada sin firma, con el correo de B", () => ticketCookie(ticketDe(A, B.email, "zz-ticket-inventado"), { firmada: false }), () => [null, fd({ code: "000000" })]],
        ["cookie firmada con el correo de B y el código válido de A", async () => { const c = await codigoDeEntrada(A); ctx.codigoA = c.code; return ticketCookie(ticketDe(A, B.email, c.ticket), { firmada: true }); }, () => [null, fd({ code: ctx.codigoA })]],
      ],
      juzgar: (r) => emailDeSesion(r.setCookie) !== B.email,
      control: [async () => { const c = await codigoDeEntrada(A); ctx.codigoA = c.code; return ticketCookie(ticketDe(A, A.email, c.ticket), { firmada: true }); }, () => [null, fd({ code: ctx.codigoA })]],
      // The redirect after the code comes back as a 200 Flight render of the landing page
      // (the client asked for `text/x-component`), so the verdict is the session cookie
      // the response set, never the status.
      exito: (r) => emailDeSesion(r.setCookie) === A.email },
    // ── PL-52 phase 1: the team ─────────────────────────────────────────
    // Every owner action reads the person with `.eq("owner_id", ctx.ownerId)`;
    // these prove it with B's invitee. B's team and links are in fotoB.
    { clave: P("profile/equipo/actions.ts#updateMember"), fase: 2, ataques: [
        ["edita al empleado de B", A.cookie, () => [null, miembroForm(ctx.memB, { first_name: "HACKED" })]],
        ["un empleado la llama sobre su propia ficha", ctx.empA.cookie, () => [null, miembroForm(ctx.memA, { first_name: "HACKED" })]],
      ],
      control: [A.cookie, () => [null, miembroForm(ctx.memA)]], exito: (r) => r.status === 200 && r.valor?.done?.memberId === ctx.memA.id },
    { clave: P("profile/equipo/actions.ts#copyInviteLink"), fase: 2, ataques: [["pide el enlace del empleado de B", A.cookie, () => [ctx.memB.id]]],
      control: [A.cookie, () => [ctx.memA.id]], exito: (r) => funciono(r) && typeof r.valor?.url === "string" },
    { clave: P("profile/equipo/actions.ts#resendInvite"), fase: 2, ataques: [["le manda otra invitación al empleado de B", A.cookie, () => [ctx.memB.id]]],
      control: [A.cookie, () => [ctx.memA.id]] },
    { clave: P("profile/equipo/actions.ts#chooseWhoStays"), fase: 2, ataques: [
        ["elige al empleado de B", A.cookie, () => [[ctx.memB.id]]],
        ["un empleado elige quién sigue", ctx.empA.cookie, () => [[ctx.memA.id]]],
      ],
      control: [A.cookie, () => [[ctx.memA.id, ctx.empA.id]]] },
    { clave: P("profile/equipo/actions.ts#removeMember"), fase: 2, orden: 90, ataques: [
        ["quita al empleado de B", A.cookie, () => [ctx.memB.id]],
        ["un empleado quita a otro", ctx.empA.cookie, () => [ctx.memA.id]],
      ],
      control: [A.cookie, () => [ctx.memA.id]] },
    // After the removal control: A has a free seat again.
    { clave: P("profile/equipo/actions.ts#inviteMember"), fase: 2, orden: 91, ataques: [
        ["un anónimo invita", null, () => [null, miembroForm({ id: "", email: `zz-actions-anon-${stamp}@sevenz-qa.test` })]],
        ["invita el correo del empleado de B", A.cookie, () => [null, miembroForm({ id: "", email: ctx.memB.email })]],
        ["un empleado invita", ctx.empA.cookie, () => [null, miembroForm({ id: "", email: `zz-actions-emp-${stamp}@sevenz-qa.test` })]],
      ],
      control: [A.cookie, () => [null, miembroForm({ id: "", email: `zz-actions-nuevo-${stamp}@sevenz-qa.test` })]], exito: (r) => r.status === 200 && Boolean(r.valor?.done?.memberId) },
    // Unauthenticated by design (the person has no session yet): only a live token opens it.
    // The control uses the link the invitation control just issued, and is judged by whose
    // session came out.
    { clave: "app/equipo/entrar/actions.ts#acceptInvite", fase: 2, orden: 92, ataques: [
        ["un anónimo con un enlace inventado", null, () => [{ error: null, expired: false }, fd({ t: randomBytes(32).toString("base64url"), new_password: "zzZZ1234!e", confirm_password: "zzZZ1234!e" })]],
      ],
      control: [null, async () => {
        const { data: m } = await svc.from("business_members").select("id").eq("email", `zz-actions-nuevo-${stamp}@sevenz-qa.test`).single();
        const { data: l } = await svc.from("business_member_invite_links").select("token").eq("member_id", m.id).single();
        return [{ error: null, expired: false }, fd({ t: l.token, new_password: "zzZZ1234!e", confirm_password: "zzZZ1234!e" })];
      }],
      exitoAsync: async (r) => {
        const { data: m } = await svc.from("business_members").select("user_id, status").eq("email", `zz-actions-nuevo-${stamp}@sevenz-qa.test`).single();
        if (m?.user_id) usuarios.push(m.user_id);
        return m?.status === "active" && emailDeSesion(r.setCookie) === `zz-actions-nuevo-${stamp}@sevenz-qa.test`;
      } },
    // The employee's own name: found by his session's user id, never by an id from the browser.
    { clave: "app/equipo/perfil/actions.ts#saveMyName", fase: 2, ataques: [
        ["un anónimo la llama", null, () => [{ error: null, ok: false }, fd({ first_name: "HACKED", last_name: "zz" })]],
        ["la dueña la llama (no tiene ficha de empleado)", A.cookie, () => [{ error: null, ok: false }, fd({ first_name: "HACKED", last_name: "zz" })]],
      ],
      control: [ctx.empA.cookie, () => [{ error: null, ok: false }, fd({ first_name: "Cajero de A", last_name: "zz" })]], exito: (r) => r.status === 200 && r.valor?.ok === true },
    // LAST, and with a session of its own: its control signs the owner out
    // everywhere, and run earlier it turned every later control into a 307.
    { clave: P("actions.ts#logout"), fase: 2, orden: 99, ataques: [["un anónimo la llama", null, () => []]], control: ["SESION_PROPIA", () => []], exito: (r) => r.status < 400 },
    // Judged by what matters: can anyone sign in with the new password. The
    // success path redirects, and the page it lands on carries texts that
    // made a response-based check unreliable.
    // `orden: 98`, right before logout: its control CHANGES A's password,
    // which ends A's other sessions. Every row that still uses `A.cookie`
    // must run before it -- until 2026-11-02 the deleteLogo attack (orden 50)
    // ran after it with a dead session and was counted as blocked without
    // ever reaching the action, until deletePaymentMethod's control hit the
    // same wall and came back "307 /login".
    { clave: "app/reset-password/actions.ts#resetPassword", fase: 2, orden: 98, ataques: [["un anónimo cambia una contraseña sin el enlace del correo", null, () => [null, fd({ new_password: "zzZZ1234!a", confirm_password: "zzZZ1234!a" })]]],
      juzgar: async () => !(await puedeEntrar(A.email, "zzZZ1234!a")),
      control: ["RECUPERACION", () => [null, fd({ new_password: "zzZZ1234!y", confirm_password: "zzZZ1234!y" })]], exitoAsync: async () => puedeEntrar(A.email, "zzZZ1234!y") },
  ];
  function filaDeExcel(id, name) {
    return { id, name, price: 3, priceCurrency: "USD", wholesale: null, wholesaleCurrency: "USD", cost: 2, costCurrency: "USD", stock: 4, barcode: null, supplier: null, category: null, description: null };
  }
  // With B's invoice on purpose: on A's own product it must be saved without it.
  function primeraCompra(productId) {
    return { productId, quantity: 1, invoiceId: ctx.fB, supplierName: "HACKED", documentNumber: null, documentDate: null, currency: "USD", unitCost: 1, rawText: "HACKED" };
  }
  function sumaDeFactura(productId) {
    return { productId, quantity: 5, source: "invoice", receiptKey: null, supplierName: null, documentNumber: null, documentDate: null, currency: "USD", unitCost: 1, rawText: null };
  }
  function productoBase(name) {
    return { name, unit: null, activeCurrenciesRetail: ["USD"], activeCurrenciesWholesale: ["USD"], priceRetail: "10", priceWholesale: "9", fixedRetail: {}, fixedWholesale: {}, cost: null, costCurrency: null, costCurrencyOther: null, marginRetailPct: null, marginWholesalePct: null, stockOpening: null, supplier: null, wholesaleMinQuantity: "5", publishedRetail: false, publishedWholesale: false, photoPath: null, description: null };
  }

  // ── Run ──────────────────────────────────────────────────────────────────
  const controles = {};
  const correrControl = async (t) => {
    if (controles[t.clave] !== undefined) return controles[t.clave];
    if (!t.control) return (controles[t.clave] = null);
    const [quien, args] = t.control;
    const cookie = quien === "RECUPERACION" ? await sesion(A.email, "recovery") : quien === "SESION_PROPIA" ? await sesion(A.email) : typeof quien === "function" ? await quien() : quien;
    const r = await llamar(t.clave, await args(), cookie);
    const bien = t.exitoAsync ? await t.exitoAsync(r) : (t.exito ?? funciono)(r);
    return (controles[t.clave] = bien ? true : `control falló: ${r.status} ${r.valor instanceof Error ? r.valor.message : JSON.stringify(r.valor)?.slice(0, 90)}`);
  };
  for (const fase of [1, 2]) {
    for (const t of T.filter((x) => x.fase === fase && x.clave.includes(SOLO)).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))) {
      const nombre = t.clave.split("#")[1];
      if (!acciones[t.clave]) {
        // No page imports it, so it has no HTTP route at all: the safest
        // state there is. Allowed only where the review says why.
        if (t.inalcanzable) rec(fase, nombre, "ninguna página la importa: no tiene ruta HTTP", "INALCANZABLE", t.inalcanzable);
        else rec(fase, nombre, "la acción no está en el manifiesto de dev", "SIN PROBAR", "¿página sin compilar o acción renombrada?");
        continue;
      }
      for (const [que, galleta, args] of t.ataques) {
        const antes = await fotoB();
        const antesA = await fotoA();
        // A cookie given as a function is built at call time: a login ticket lives ten
        // minutes and its code has to exist when the request goes out.
        const cookie = typeof galleta === "function" ? await galleta() : galleta;
        const r = await llamar(t.clave, await args(), cookie);
        const despues = await fotoB();
        const fuga = filtra(r.valor);
        const juzgado = t.juzgar ? await t.juzgar(r) : true;
        const tocoA = cookie === A.cookie && /sobre sí mismo/.test(que) ? antesA !== (await fotoA()) : false;
        if (antes !== despues || fuga || !juzgado || tocoA) {
          rec(fase, nombre, que, "VULN", antes !== despues ? "B cambió en la base" : fuga ? `devolvió «${fuga}»` : tocoA ? "el dueño se cambió su propia suscripción" : "el campo protegido cambió");
          continue;
        }
        // Blocked -- but only counts if the same call works when it should.
        const c = t.hermana ? await correrControl(T.find((x) => x.clave === t.hermana)) : await correrControl(t);
        if (c === true) rec(fase, nombre, que, "BLOQUEADO", t.hermana ? `control: ${t.hermana.split("#")[1]}` : "");
        else if (c === null && t.sinControl) rec(fase, nombre, que, "BLOQUEADO", `sin control propio: ${t.sinControl}`);
        else rec(fase, nombre, que, "SIN PROBAR", c ?? "sin control");
      }
    }
  }

  // Every action in the code must be attacked here or covered elsewhere.
  for (const [clave, como] of Object.entries(MANIFEST.actions)) {
    if (!clave.includes(SOLO)) continue;
    if (como.startsWith("cubierta:")) rec(2, clave.split("#")[1], "cubierta por otra suite", "CUBIERTA", como.slice(9).trim());
    else if (como.startsWith("excluida:")) rec(2, clave.split("#")[1], "fuera del ataque, a propósito", "EXCLUIDA", como.slice(9).trim());
    else if (!T.find((t) => t.clave === clave)) rec(2, clave.split("#")[1], "clasificada como atacada pero sin ataque en esta suite", "SIN PROBAR");
  }
} catch (e) {
  rec(0, "ERROR", "la suite se detuvo", "SIN PROBAR", e instanceof Error ? e.stack : String(e));
} finally {
  for (const id of usuarios) {
    await svc.storage.from("logos").remove([`${id}/logo.png`, `${id}/logo-1730000000000.jpg`]).catch(() => null);
    const { data: cs } = await svc.from("clients").select("id").eq("owner_id", id);
    for (const c of cs ?? []) for (const t of ["share_links", "client_flags", "client_hides", "movements", "client_whatsapp_consents", "client_feedback", "import_notifications"]) await svc.from(t).delete().eq("client_id", c.id).then(() => null, () => null);
    const { data: ss } = await svc.from("sales").select("id").eq("owner_id", id);
    for (const s of ss ?? []) { await svc.from("sale_payments").delete().eq("sale_id", s.id); await svc.from("sale_lines").delete().eq("sale_id", s.id); }
    const { data: os } = await svc.from("catalog_orders").select("id").eq("owner_id", id);
    for (const o of os ?? []) await svc.from("catalog_order_items").delete().eq("order_id", o.id);
    for (const t of ["business_members", "business_job_titles"]) await svc.from(t).delete().eq("owner_id", id).then(() => null, () => null);
    for (const t of ["promotions", "sales", "catalog_orders", "catalog_share_links", "product_hides", "products", "client_hides", "client_flags", "clients", "import_notifications", "subscription_events", "subscriptions", "movement_rejections"]) await svc.from(t).delete().eq("owner_id", id).then(() => null, () => null);
    await svc.from("owners").delete().eq("id", id);
    await svc.auth.admin.deleteUser(id);
  }
  const vuln = R.filter((r) => r.verdict === "VULN").length;
  const sin = R.filter((r) => r.verdict === "SIN PROBAR").length;
  const cub = R.filter((r) => r.verdict === "CUBIERTA").length;
  const exc = R.filter((r) => ["EXCLUIDA", "INALCANZABLE"].includes(r.verdict)).length;
  console.log(`\n${R.length} filas · ${R.length - vuln - sin - cub - exc} ataques bloqueados · ${cub} cubiertas por otra suite · ${exc} excluidas o sin ruta · ${vuln} VULN · ${sin} sin probar`);
  console.log(`fase 1: ${R.filter((r) => r.fase === 1).length} · fase 2: ${R.filter((r) => r.fase === 2).length}`);
  process.exit(vuln === 0 && sin === 0 ? 0 : 1);
}
