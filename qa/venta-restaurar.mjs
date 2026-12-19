// CT-105: A DELETED CASH SALE LEAVES ITS NOTICE, AND COMES BACK FROM IT.
//
// Owner's request of 2026-12-10, «Ajústalo para que notifique». Before migration 252, deleting a
// sale with no fiado left nothing in the bell and no way back. This suite drives the real server
// actions over HTTP, as the browser does, with two throwaway owners (A and B) in DEV, and reads
// every verdict in the database.
//
// WHY OVER HTTP AND NOT AGAINST THE TABLES: what can go wrong lives in the actions (which notice
// is written, the order guard, the ownership check of `restaurarVenta`). The table checks that
// RLS and the column grants hold run as the OWNER's session too (rows 9 to 12), because the
// service-role key used for fixtures bypasses both, the lesson of migration 116.
//
// Needs the dev server (`QA_BASE_URL`, default http://localhost:3000), ideally started with
// `scripts/reels/dev-no-sends.mjs` so no Mixpanel event leaves. Dev only. Cleans up after itself.
import { readFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { encodeReply } = require("next/dist/compiled/react-server-dom-webpack/client.edge");

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);
const REF = "vzqppwrwnmlbrxizskdh";
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes(REF)) {
  console.error("ME NIEGO A CORRER: esta suite escribe y solo corre contra la rama dev (vzqppwrwnmlbrxizskdh).");
  process.exit(1);
}
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const MANIFIESTO = new URL(
  process.env.QA_MANIFIESTO === "build" ? "../.next/server/server-reference-manifest.json" : "../.next/dev/server/server-reference-manifest.json",
  import.meta.url,
);
const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const login = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${String(detalle).slice(0, 200)}` : ""}`);
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString().slice(-6);

// ── Sessions: a cookie for the server, a bearer client for the tables ──────
const usuarios = [];
async function sesion(email) {
  const { data: lk } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  const { data: ses, error } = await login.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
  if (error) throw new Error(`otp: ${error.message}`);
  const valor = `base64-${Buffer.from(JSON.stringify(ses.session)).toString("base64url")}`;
  const MAX = 3180;
  const partes =
    valor.length <= MAX
      ? [[`sb-${REF}-auth-token`, valor]]
      : Array.from({ length: Math.ceil(valor.length / MAX) }, (_, i) => [`sb-${REF}-auth-token.${i}`, valor.slice(i * MAX, (i + 1) * MAX)]);
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${ses.session.access_token}` } },
  });
  return { cookie: partes.map(([k, v]) => `${k}=${v}`).join("; "), db };
}
async function dueno(tag) {
  const email = `zz-restaurar-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { business_name: `ZZ Restaurar ${tag}`, country: "VE", first_name: tag },
  });
  if (error) throw new Error(`createUser: ${error.message}`);
  usuarios.push(data.user.id);
  await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", data.user.id);
  return { id: data.user.id, email, ...(await sesion(email)) };
}

// ── Calling an action exactly as the browser does (same as qa:attack-actions) ──
let acciones = {};
function leerManifiesto() {
  if (!existsSync(MANIFIESTO)) return {};
  const m = JSON.parse(readFileSync(MANIFIESTO, "utf8")).node;
  const porClave = {};
  for (const [id, v] of Object.entries(m)) porClave[`${v.filename}#${v.exportedName}`] = { id, paginas: Object.keys(v.workers ?? {}) };
  return porClave;
}
function valorDeLaAccion(texto) {
  const lineas = texto.split("\n");
  const raiz = lineas.find((l) => l.startsWith("0:"));
  const ref = raiz && /"a":"\$@([0-9a-f]+)"/.exec(raiz)?.[1];
  if (!ref) return new Error(texto.slice(0, 160) || "respuesta vacía");
  const propias = lineas.filter((l) => l.startsWith(`${ref}:`) && !l.startsWith(`${ref}:D`));
  const ultima = propias.at(-1);
  if (!ultima) return new Error("sin valor");
  if (ultima.startsWith(`${ref}:E`)) return new Error(ultima.slice(ref.length + 2, 200));
  try {
    return JSON.parse(ultima.slice(ref.length + 1));
  } catch {
    return ultima.slice(ref.length + 1);
  }
}
async function llamar(nombre, args, cookie) {
  const claves = Object.keys(acciones).filter((k) => k.endsWith(`#${nombre}`));
  if (claves.length > 1) throw new Error(`hay ${claves.length} acciones llamadas ${nombre}: ${claves.join(", ")}`);
  const clave = claves[0];
  const a = clave && acciones[clave];
  if (!a) throw new Error(`la acción ${nombre} no está compilada en ${BASE}`);
  const body = await encodeReply(args);
  const headers = { "next-action": a.id, accept: "text/x-component", origin: BASE, cookie };
  if (typeof body === "string") headers["content-type"] = "text/plain;charset=UTF-8";
  const res = await fetch(BASE + a.ruta, { method: "POST", headers, body, redirect: "manual" });
  return valorDeLaAccion(await res.text());
}

// ── Fixtures ────────────────────────────────────────────────────────────────
async function nuevoCliente(owner, name) {
  const { data, error } = await svc
    .from("clients")
    .insert({ owner_id: owner, name, document_id: String(10000000 + Math.floor(Math.random() * 8e7)), document_type: "V" })
    .select("id")
    .single();
  if (error) throw new Error(`clients: ${error.message}`);
  return data.id;
}
async function nuevoProducto(owner, stock) {
  const { data, error } = await svc
    .from("products")
    .insert({ owner_id: owner, name: `ZZ Arroz ${Math.random().toString(16).slice(2, 6)}`, base_currency: "USD", price_retail: 10, stock_opening: stock })
    .select("id")
    .single();
  if (error) throw new Error(`products: ${error.message}`);
  return data.id;
}
// A cash sale as `registrarVenta` leaves it: a line that takes stock and a payment, no movement.
async function ventaDeContado(owner, cliente, producto, { cantidad = 2, pedido = null } = {}) {
  const { data: s, error } = await svc
    .from("sales")
    .insert({ owner_id: owner, client_id: cliente, created_by: owner, catalog_order_id: pedido })
    .select("id")
    .single();
  if (error) throw new Error(`sales: ${error.message}`);
  const { error: eL } = await svc
    .from("sale_lines")
    .insert({ sale_id: s.id, product_id: producto, name: "ZZ Arroz", quantity: cantidad, unit_price: 10, currency: "USD" });
  if (eL) throw new Error(`sale_lines: ${eL.message}`);
  await svc.from("sale_payments").insert({ sale_id: s.id, amount: 10 * cantidad, currency: "USD" });
  return s.id;
}
const stock = async (p) => Number((await svc.from("products").select("stock_opening").eq("id", p).single()).data?.stock_opening);
const borrada = async (s) => (await svc.from("sales").select("deleted_at").eq("id", s).single()).data?.deleted_at != null;
const avisosDe = async (s) => (await svc.from("sale_deletions").select("*").eq("sale_id", s)).data ?? [];

try {
  const A = await dueno("a");
  const B = await dueno("b");
  const cA = await nuevoCliente(A.id, "Pedro Contado");
  const cB = await nuevoCliente(B.id, "Cliente de B");
  const pA = await nuevoProducto(A.id, 10);
  const pB = await nuevoProducto(B.id, 10);

  // Warm-up: compile the pages that carry both actions, then read their ids.
  const s1 = await ventaDeContado(A.id, cA, pA);
  for (const ruta of ["/dashboard", "/ventas/nueva", `/transacciones/venta/${s1}/usd`]) {
    await fetch(BASE + ruta, { headers: { cookie: A.cookie } }).catch(() => null);
  }
  await dormir(1500);
  for (const [clave, v] of Object.entries(leerManifiesto())) {
    const estatica = v.paginas.find((p) => !p.includes("["));
    const ruta = (estatica ?? "app/(app)/dashboard/page").replace(/^app/, "").replace(/\/page$/, "").replace(/\/\([^)]+\)/g, "") || "/";
    acciones[clave] = { id: v.id, ruta };
  }

  // ── 1. Deleting a cash sale leaves ONE notice, with its author, and gives the stock back ──
  check("0. la venta de contado se llevó 2 unidades del inventario (10 → 8)", (await stock(pA)) === 8, `stock ${await stock(pA)}`);
  const r1 = await llamar("eliminarVenta", [s1], A.cookie);
  const avisos1 = await avisosDe(s1);
  check("1a. eliminarVenta responde ok", r1?.ok === true, JSON.stringify(r1));
  check("1b. deja UN aviso en sale_deletions, sin leer y sin restaurar", avisos1.length === 1 && !avisos1[0].read_at && !avisos1[0].restored_at, JSON.stringify(avisos1));
  check("1c. el aviso dice QUIÉN la eliminó (deleted_by = la sesión)", avisos1[0]?.deleted_by === A.id, avisos1[0]?.deleted_by);
  check("1d. el inventario vuelve a 10", (await stock(pA)) === 10, `stock ${await stock(pA)}`);

  // ── 2. A sale WITH a fiado keeps its old notice and does not get a second one ──
  const s2 = await ventaDeContado(A.id, cA, pA, { cantidad: 1 });
  const { data: fiado } = await svc
    .from("movements")
    .insert({ client_id: cA, created_by: A.id, type: "charge", amount: 5, currency: "USD", source: "manual", sale_id: s2 })
    .select("id")
    .single();
  const r2 = await llamar("eliminarVenta", [s2], A.cookie);
  const { data: md } = await svc.from("movement_deletions").select("id").eq("movement_id", fiado.id);
  check("2a. una venta con fiado se elimina", r2?.ok === true, JSON.stringify(r2));
  check("2b. su aviso sigue siendo el del fiado (movement_deletions)", (md ?? []).length === 1);
  check("2c. y NO escribe otro en sale_deletions: la campana no lo dice dos veces", (await avisosDe(s2)).length === 0);

  // ── 3. The bell: counted, listed with its total, and marked read on opening ──
  const cuenta = await llamar("getUnreadNotificationCount", [], A.cookie);
  check("3a. el contador de la campana lo cuenta", typeof cuenta === "number" && cuenta >= 2, String(cuenta));
  const lista = await llamar("getNotifications", [], A.cookie);
  const item = Array.isArray(lista) ? lista.find((n) => n.kind === "sale_deleted" && n.saleId === s1) : null;
  check("3b. la campana trae el aviso «sale_deleted» con el nombre del cliente", item?.clientName === "Pedro Contado", JSON.stringify(item ?? lista).slice(0, 200));
  check("3c. con su total por moneda ($20,00) y el botón Restaurar", item?.totals?.[0]?.amount === 20 && item?.totals?.[0]?.currency === "USD" && item?.canRestore === true && item?.restored === false, JSON.stringify(item));
  check("3d. abrir la campana lo marca leído", (await avisosDe(s1))[0]?.read_at != null);

  // ── 4. Another owner cannot restore it, and nothing moves ──
  const rB = await llamar("restaurarVenta", [avisos1[0].id], B.cookie);
  check("4. B no puede restaurar el aviso de A: rechazado y la venta sigue eliminada", rB?.ok === false && (await borrada(s1)) && (await stock(pA)) === 10, JSON.stringify(rB));

  // ── 5. A paused account cannot restore ──
  const { data: subA } = await svc.from("subscriptions").select("estado").eq("owner_id", A.id).maybeSingle();
  await svc.from("subscriptions").update({ estado: "bloqueada" }).eq("owner_id", A.id);
  const rP = await llamar("restaurarVenta", [avisos1[0].id], A.cookie);
  await svc.from("subscriptions").update({ estado: subA?.estado ?? "prueba" }).eq("owner_id", A.id);
  check("5. una cuenta pausada no restaura", rP?.ok === false && (await borrada(s1)), JSON.stringify(rP));

  // ── 6. A client in the trash refuses, with the sentence that says what to do ──
  await svc.from("clients").update({ trashed_at: new Date().toISOString() }).eq("id", cA);
  const rT = await llamar("restaurarVenta", [avisos1[0].id], A.cookie);
  await svc.from("clients").update({ trashed_at: null }).eq("id", cA);
  check("6. cliente en la papelera: rechazado con «Restáuralo primero»", rT?.ok === false && /papelera/i.test(rT?.error ?? "") && (await borrada(s1)), JSON.stringify(rT));

  // ── 7. The owner restores it: the sale, its stock, and the notice closed ──
  const rA = await llamar("restaurarVenta", [avisos1[0].id], A.cookie);
  check("7a. restaurarVenta responde ok", rA?.ok === true, JSON.stringify(rA));
  check("7b. la venta vuelve a estar viva", !(await borrada(s1)));
  check("7c. el inventario se vuelve a descontar (10 → 8)", (await stock(pA)) === 8, `stock ${await stock(pA)}`);
  check("7d. el aviso queda restaurado", (await avisosDe(s1))[0]?.restored_at != null);
  const rA2 = await llamar("restaurarVenta", [avisos1[0].id], A.cookie);
  check("7e. un segundo toque responde ok y NO descuenta otra vez", rA2?.ok === true && (await stock(pA)) === 8, `stock ${await stock(pA)}`);
  const lista2 = await llamar("getNotifications", [], A.cookie);
  const item2 = Array.isArray(lista2) ? lista2.find((n) => n.kind === "sale_deleted" && n.saleId === s1) : null;
  check("7f. en la campana sale «restaurada» y sin botón", item2?.restored === true && item2?.canRestore === false, JSON.stringify(item2));

  // ── 8. Deleted again: a second notice can open once the first is closed ──
  await llamar("eliminarVenta", [s1], A.cookie);
  check("8. borrarla otra vez abre un aviso nuevo (dos filas, una abierta)", (await avisosDe(s1)).filter((a) => !a.restored_at).length === 1 && (await avisosDe(s1)).length === 2);

  // ── 9-12. The table, as the OWNER's session (RLS and column grants) ──
  const sViva = await ventaDeContado(A.id, cA, pA, { cantidad: 1 });
  const i9 = await A.db.from("sale_deletions").insert({ sale_id: sViva, owner_id: A.id, client_id: cA });
  check("9. nadie planta un aviso de una venta VIVA (política de insert)", i9.error != null, i9.error?.code);
  const sBorradaB = await ventaDeContado(B.id, cB, pB, { cantidad: 1 });
  await svc.from("sales").update({ deleted_at: new Date().toISOString() }).eq("id", sBorradaB);
  const i10 = await A.db.from("sale_deletions").insert({ sale_id: sBorradaB, owner_id: A.id, client_id: cA });
  check("10. A no planta un aviso sobre una venta de B", i10.error != null, i10.error?.code);
  const i11 = await A.db.from("sale_deletions").insert({ sale_id: s1, owner_id: A.id, client_id: cA, deleted_by: B.id });
  check("11. la sesión no puede mandar `deleted_by` (grant por columnas)", i11.error != null, i11.error?.code);
  const avisoA = (await avisosDe(s1)).find((a) => !a.restored_at);
  const u12 = await A.db.from("sale_deletions").update({ sale_id: sViva }).eq("id", avisoA.id);
  const lB = await B.db.from("sale_deletions").select("id").eq("id", avisoA.id);
  check("12a. la sesión no puede cambiar `sale_id` de un aviso", u12.error != null, u12.error?.code);
  check("12b. B no lee los avisos de A", (lB.data ?? []).length === 0 && !lB.error, JSON.stringify(lB));

  // ── 13. An order registered again blocks the old sale's return (both doors) ──
  const { data: pedido } = await svc
    .from("catalog_orders")
    .insert({ owner_id: A.id, customer_name: "ZZ Pedido", customer_document: "1234567", customer_whatsapp: "584121112233", customer_whatsapp_raw: "04121112233" })
    .select("id")
    .single();
  await svc.from("catalog_order_items").insert({ order_id: pedido.id, product_id: pA, product_name: "ZZ Arroz", quantity: 1, unit_price: 10, currency: "USD", tier: "retail" });
  const sPedido = await ventaDeContado(A.id, cA, pA, { cantidad: 1, pedido: pedido.id });
  await llamar("eliminarVenta", [sPedido], A.cookie);
  const avisoPedido = (await avisosDe(sPedido))[0];
  const sOtraVez = await ventaDeContado(A.id, cA, pA, { cantidad: 1, pedido: pedido.id });
  const stockAntes = await stock(pA);
  const rO = await llamar("restaurarVenta", [avisoPedido.id], A.cookie);
  check("13a. pedido vuelto a registrar: la venta vieja NO vuelve", rO?.ok === false && /registrar/i.test(rO?.error ?? "") && (await borrada(sPedido)), JSON.stringify(rO));
  check("13b. y el inventario no se mueve", (await stock(pA)) === stockAntes, `${stockAntes} → ${await stock(pA)}`);

  // the fiado door: same order, a fiado born of the deleted sale
  const { data: fiadoPedido } = await svc
    .from("movements")
    .insert({ client_id: cA, created_by: A.id, type: "charge", amount: 3, currency: "USD", source: "manual", sale_id: sPedido, deleted_at: new Date().toISOString() })
    .select("id")
    .single();
  const rM = await llamar("restoreMovement", [fiadoPedido.id], A.cookie);
  check("13c. restoreMovement tampoco revive la venta de un pedido vuelto a registrar", rM?.error && /registrar/i.test(rM.error) && (await borrada(sPedido)), JSON.stringify(rM));

  // ...and without the second sale it comes back and the order is sealed again
  await svc.from("sales").update({ deleted_at: new Date().toISOString() }).eq("id", sOtraVez);
  const rO2 = await llamar("restaurarVenta", [avisoPedido.id], A.cookie);
  const { data: selloPedido } = await svc.from("catalog_orders").select("status, sale_id, registered_at").eq("id", pedido.id).single();
  check("13d. sin la segunda venta, se restaura", rO2?.ok === true && !(await borrada(sPedido)), JSON.stringify(rO2));
  check("13e. y el pedido vuelve a quedar sellado con ESA venta", selloPedido?.sale_id === sPedido && selloPedido?.registered_at != null, JSON.stringify(selloPedido));

  // ══ 14-20. A FIADO BORN IN A SALE GOES WITH ITS SALE (owner's decision of 2026-12-19) ══
  //
  // Until that day, deleting the fiado left its sale alive: the client at zero, the day's close
  // still counting the sale, the units never back on the shelf, and no row to undo it from.
  const C = await nuevoCliente(A.id, "Beto Fiado");
  const pC = await nuevoProducto(A.id, 10);
  const vivo = async (m) => (await svc.from("movements").select("deleted_at").eq("id", m).single()).data?.deleted_at == null;
  const avisosDeMov = async (m) => (await svc.from("movement_deletions").select("restored_at").eq("movement_id", m)).data ?? [];
  const saldo = async (libro = "balance_usd") => Number((await svc.from("client_summary_all").select(libro).eq("client_id", C).single()).data?.[libro]);
  const mov = async (fila) => {
    const { data, error } = await svc
      .from("movements")
      .insert({ client_id: C, created_by: A.id, source: "manual", currency: "USD", ...fila })
      .select("id, transaction_code")
      .single();
    if (error) throw new Error(`movements: ${error.message}`);
    return data;
  };
  // A sale on credit: lines that take stock, what was collected, and one charge per book.
  const ventaFiada = async ({ cobrado = 0, fiados, layaway = null }) => {
    const { data: s, error } = await svc
      .from("sales")
      .insert({ owner_id: A.id, client_id: C, created_by: A.id, layaway_id: layaway })
      .select("id")
      .single();
    if (error) throw new Error(`sales: ${error.message}`);
    await svc.from("sale_lines").insert({ sale_id: s.id, product_id: pC, name: "ZZ Arroz", quantity: 2, unit_price: 10, currency: "USD" });
    if (cobrado) await svc.from("sale_payments").insert({ sale_id: s.id, amount: cobrado, currency: "USD" });
    const cargos = [];
    for (const [amount, currency] of fiados) cargos.push((await mov({ type: "charge", amount, currency, sale_id: s.id })).id);
    return { id: s.id, cargos };
  };

  // 14. The reported case, through the OLD door: what a tab opened before the deploy still calls.
  const v14 = await ventaFiada({ fiados: [[20, "USD"]] });
  check("14. montaje: debe $20 y quedan 8", (await saldo()) === 20 && (await stock(pC)) === 8, `saldo ${await saldo()} · stock ${await stock(pC)}`);
  const r14 = await llamar("deleteMovement", [v14.cargos[0]], A.cookie);
  check("14a. eliminar el fiado elimina SU VENTA", r14?.error === null && (await borrada(v14.id)) && !(await vivo(v14.cargos[0])), JSON.stringify(r14));
  check("14b. el inventario vuelve a 10 y el cliente queda en $0", (await stock(pC)) === 10 && (await saldo()) === 0, `stock ${await stock(pC)} · saldo ${await saldo()}`);
  check("14c. un solo aviso, el del fiado", (await avisosDeMov(v14.cargos[0])).length === 1 && (await avisosDe(v14.id)).length === 0);
  await llamar("restoreMovement", [v14.cargos[0]], A.cookie);
  check("14d. restaurarlo devuelve la venta, la deuda y el descuento", !(await borrada(v14.id)) && (await saldo()) === 20 && (await stock(pC)) === 8, `saldo ${await saldo()} · stock ${await stock(pC)}`);
  const r14e = await llamar("deleteMovement", [v14.cargos[0]], B.cookie);
  check("14e. otro dueño no puede eliminarlo", Boolean(r14e?.error) && (await vivo(v14.cargos[0])), JSON.stringify(r14e));
  await llamar("eliminarVenta", [v14.id], A.cookie);

  // 15. Two books on credit: gone together, back together from EITHER notice.
  const v15 = await ventaFiada({ fiados: [[7, "USD"], [3, "EUR"]] });
  await llamar("eliminarVenta", [v15.id], A.cookie);
  check("15a. los fiados en $ y en € se van con la venta", !(await vivo(v15.cargos[0])) && !(await vivo(v15.cargos[1])) && (await saldo()) === 0 && (await saldo("balance_eur")) === 0);
  await llamar("restoreMovement", [v15.cargos[1]], A.cookie);
  check("15b. restaurar UNO devuelve los dos", (await vivo(v15.cargos[0])) && (await vivo(v15.cargos[1])) && (await saldo()) === 7 && (await saldo("balance_eur")) === 3, `$${await saldo()} · €${await saldo("balance_eur")}`);
  check("15c. y cierra los dos avisos", [...(await avisosDeMov(v15.cargos[0])), ...(await avisosDeMov(v15.cargos[1]))].every((x) => x.restored_at));

  // 16. One abono split over both books of that sale: one abono to the shopkeeper, one notice.
  const l1 = await mov({ type: "payment", amount: 4, currency: "USD", applies_to_movement_id: v15.cargos[0] });
  const l2 = await mov({ type: "payment", amount: 1, currency: "EUR", applies_to_movement_id: v15.cargos[1], transaction_code: l1.transaction_code });
  check("16. montaje: las dos líneas comparten código", Boolean(l1.transaction_code) && l1.transaction_code === l2.transaction_code);
  await llamar("eliminarVenta", [v15.id, { withPayments: true }], A.cookie);
  const avisos16 = [...(await avisosDeMov(l1.id)), ...(await avisosDeMov(l2.id))];
  check("16a. con la casilla, el abono se va entero y deja UN aviso", !(await vivo(l1.id)) && !(await vivo(l2.id)) && avisos16.length === 1, `avisos ${avisos16.length}`);
  check("16b. y el cliente queda en cero en los dos libros", (await saldo()) === 0 && (await saldo("balance_eur")) === 0, `$${await saldo()} · €${await saldo("balance_eur")}`);
  await llamar("restoreMovement", [v15.cargos[0]], A.cookie);
  check("16c. restaurar la venta NO devuelve el abono: tiene su propio aviso", (await vivo(v15.cargos[1])) && !(await vivo(l1.id)) && (await saldo()) === 7, `saldo ${await saldo()}`);
  const conAviso = (await avisosDeMov(l1.id)).length ? l1.id : l2.id;
  await llamar("restoreMovement", [conAviso], A.cookie);
  check("16d. y ese aviso devuelve las dos líneas", (await vivo(l1.id)) && (await vivo(l2.id)) && (await saldo()) === 3 && (await saldo("balance_eur")) === 2, `$${await saldo()} · €${await saldo("balance_eur")}`);
  await llamar("eliminarVenta", [v15.id, { withPayments: true }], A.cookie);

  // 17. The default: the abono was really handed over, so it stays (decision of 2026-10-23).
  const v17 = await ventaFiada({ cobrado: 5, fiados: [[15, "USD"]] });
  const ab = await mov({ type: "payment", amount: 6, applies_to_movement_id: v17.cargos[0] });
  await llamar("eliminarVenta", [v17.id], A.cookie);
  check("17a. sin la casilla, el abono se queda y descuenta del saldo", (await vivo(ab.id)) && (await saldo()) === -6, `saldo ${await saldo()}`);
  await llamar("restoreMovement", [v17.cargos[0]], A.cookie);
  check("17b. al restaurar, vuelve a deber lo de antes ($9)", (await saldo()) === 9, `saldo ${await saldo()}`);
  const r17 = await llamar("deleteMovement", [v17.cargos[0], { conAbonos: true }], A.cookie);
  check("17c. la puerta vieja también respeta la casilla", r17?.error === null && !(await vivo(ab.id)) && (await borrada(v17.id)) && (await saldo()) === 0, JSON.stringify(r17));

  // 18. CONTROL: a fiado with no sale behind it (old debt, notebook) is only itself.
  const suelto = await mov({ type: "charge", amount: 11 });
  const r18 = await llamar("deleteMovement", [suelto.id], A.cookie);
  check("18. un fiado SIN venta se elimina solo, como antes", r18?.error === null && !(await vivo(suelto.id)) && (await saldo()) === 0, JSON.stringify(r18));

  // 19. CONTROL: a layaway's delivery. A layaway that delivered cannot be deleted, so its sale stays.
  const { data: apartado, error: eAp } = await svc
    .from("layaways")
    .insert({ owner_id: A.id, client_id: C, created_by: A.id, status: "delivered", deadline: "2030-01-01" })
    .select("id")
    .single();
  if (eAp) throw new Error(`layaways: ${eAp.message}`);
  const v19 = await ventaFiada({ fiados: [[8, "USD"]], layaway: apartado.id });
  const r19 = await llamar("deleteMovement", [v19.cargos[0]], A.cookie);
  check("19. la venta de un apartado entregado NO se elimina con su fiado", r19?.error === null && !(await vivo(v19.cargos[0])) && !(await borrada(v19.id)), JSON.stringify(r19));

  // 20. A paused account deletes nothing through the old door either.
  const v20 = await ventaFiada({ fiados: [[9, "USD"]] });
  await svc.from("subscriptions").update({ estado: "bloqueada" }).eq("owner_id", A.id);
  const r20 = await llamar("deleteMovement", [v20.cargos[0]], A.cookie);
  await svc.from("subscriptions").update({ estado: subA?.estado ?? "prueba" }).eq("owner_id", A.id);
  check("20. cuenta pausada: no se elimina nada", Boolean(r20?.error) && (await vivo(v20.cargos[0])) && !(await borrada(v20.id)), JSON.stringify(r20));
} catch (e) {
  check("ERROR: la suite se detuvo", false, e instanceof Error ? e.stack : String(e));
} finally {
  // QA_KEEP=1 deletes nothing and says which throwaway businesses stay in DEV.
  const keep = process.env.QA_KEEP === "1";
  if (keep) console.log(`\nSin limpiar (QA_KEEP=1), negocios de prueba en DEV: ${usuarios.join(", ")}`);
  for (const id of keep ? [] : usuarios) {
    const { data: ss } = await svc.from("sales").select("id").eq("owner_id", id);
    for (const s of ss ?? []) {
      await svc.from("sale_payments").delete().eq("sale_id", s.id);
      await svc.from("sale_lines").delete().eq("sale_id", s.id);
    }
    const { data: cs } = await svc.from("clients").select("id").eq("owner_id", id);
    for (const c of cs ?? []) for (const t of ["movement_deletions", "movements"]) await svc.from(t).delete().eq("client_id", c.id).then(() => null, () => null);
    const { data: os } = await svc.from("catalog_orders").select("id").eq("owner_id", id);
    for (const o of os ?? []) await svc.from("catalog_order_items").delete().eq("order_id", o.id);
    for (const t of ["sale_deletions", "sales", "catalog_orders", "stock_alerts", "products", "clients", "subscription_events", "subscriptions"])
      await svc.from(t).delete().eq("owner_id", id).then(() => null, () => null);
    await svc.from("owners").delete().eq("id", id);
    await svc.auth.admin.deleteUser(id);
  }
  const fallan = filas.filter((f) => !f.pasa).length;
  console.log(`\n${filas.length - fallan}/${filas.length} pasan`);
  process.exit(fallan === 0 ? 0 : 1);
}
