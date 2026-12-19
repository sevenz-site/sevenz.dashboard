// PL-52 phase 2, block «Pedidos y apartados», against DEV (vzqppwrwnmlbrxizskdh): registering,
// trimming, discarding and restoring an order; creating, paying, delivering, cancelling, moving,
// deleting and restoring a layaway. Called the way the browser calls them with an EMPLOYEE'S
// session, first without the permission and then with it; then straight to the database
// (migration 282). Each refusal has its positive control.
//
// Before 282 has run it does only what does not need it, says so, and exits non-zero.
// Needs the dev server of THIS folder (it reads its action manifest): QA_BASE_URL.
import { act, addMember, asUser, check, cleanUp, cookieOf, finish, get, newOwner, session, setPlan, svc } from "./empleado-kit.mjs";

const O = "app/(app)/productos/ordenes/actions.ts#";
const L = "app/(app)/apartados/actions.ts#";
const V = "app/(app)/ventas/actions.ts#";

try {
  const { data: led } = await svc.from("schema_migrations").select("key").eq("key", "282_employee_permissions_orders_layaways").maybeSingle();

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
  const newClient = (owner, name) => one(svc.from("clients").insert({
    owner_id: owner, name, document_id: String(10000000 + Math.floor(Math.random() * 8e7)), document_country: "VE",
  }).select("id, document_id").single());
  const newProduct = (owner, name, currency, price) => one(svc.from("products").insert({
    owner_id: owner, name, base_currency: currency, price_retail: price, stock_opening: 100, cost: 4, cost_currency: currency,
  }).select("id").single());
  const pedro = await newClient(marta.id, "Pedro");
  const rice = await newProduct(marta.id, "ZZ Arroz", "USD", 10);
  const ham = await newProduct(marta.id, "ZZ Jamón", "EUR", 20);
  const rival = await newOwner("rival");
  await setPlan(rival.id, "activa", "pro");

  const newOrder = async (owner, ...currencies) => {
    const o = await one(svc.from("catalog_orders").insert({
      owner_id: owner, customer_name: "ZZ Pedido", customer_document: "1234567", customer_whatsapp: "584140000999", customer_whatsapp_raw: "04140000999",
    }).select("id").single());
    const items = await one(svc.from("catalog_order_items").insert(currencies.map((c) => ({
      order_id: o.id, product_id: c === "EUR" ? ham.id : rice.id, product_name: `ZZ ${c}`, quantity: 1, unit_price: c === "EUR" ? 20 : 10, currency: c, tier: "retail",
    }))).select("id, currency"));
    return { id: o.id, items };
  };
  const order = (id) => one(svc.from("catalog_orders").select("*").eq("id", id).single());
  const lay = (id) => one(svc.from("layaways").select("*").eq("id", id).maybeSingle());

  const [martaS, luisS, rivalS] = await Promise.all([session(marta.email), session(luis.email), session(rival.email)]);
  const martaC = cookieOf(martaS), luisC = cookieOf(luisS), rivalC = cookieOf(rivalS);
  const asLuis = asUser(luisS);

  const compile = await newOrder(marta.id, "USD");
  // One at a time: the first compile of each screen is what loads this machine. A screen that did
  // not open is named, because without it its actions do not exist and every row below would lie.
  for (const p of ["/ventas/nueva", `/productos/ordenes/${compile.id}`, `/productos/ordenes/${compile.id}/registrar`, `/productos/ordenes/${compile.id}/registrar/cliente`, `/productos/ordenes/${compile.id}/registrar/confirmar?moneda=USD`]) {
    const opened = await get(p, martaC);
    if (opened.status !== 200) throw new Error(`no abrió ${p.replace(compile.id, "<pedido>")}: ${opened.status} ${opened.location}`);
  }

  const denied = (r) => /No tienes (el )?permiso|Solo el dueño/.test(JSON.stringify(r.value ?? "") + r.text);
  const says = (r) => JSON.stringify(r.value ?? null).slice(0, 170);
  const ficha = (over = {}) => ({ fichaId: pedro.id, name: "", documentId: "", documentType: null, whatsapp: "", address: "", consienteWhatsapp: false, ...over });
  const money = (amount, over = {}) => ({ amount, entryCurrency: null, entryAmount: null, plazo: "15", cuotas: "1", usarPrevista: false, photoPath: null, description: "", ...over });
  const register = (id, over = {}, cookie = luisC) => act(O + "registrarPedidoComoVenta", [{ pedidoId: id, moneda: "USD", pago: money(10), editadas: {}, cliente: ficha(), ...over }], cookie, "/ventas/nueva");
  const o = (fn, args, cookie = luisC) => act(O + fn, args, cookie, "/ventas/nueva");
  const l = (fn, entrada, cookie = luisC) => act(L + fn, [entrada], cookie, "/ventas/nueva");
  const draft = { plazoDias: 30, cuotas: 2, retencion: { tipo: "porcentaje", porcentaje: 10 }, abono: null, photoPath: null, descripcion: "" };
  const setAside = (over = {}, cookie = luisC) => act(V + "crearApartado", [{
    clientId: pedro.id, lineas: [{ productId: rice.id, quantity: 2, currency: "USD" }], plazoDias: 30, cuotas: 2,
    retencion: { tipo: "porcentaje", porcentaje: 10 }, abonoInicial: null, ...over,
  }], cookie, "/ventas/nueva");
  const pay = (id, amount, cookie = luisC, over = {}) => l("abonarApartado", { layawayId: id, currency: "USD", amount, paymentMethod: "cash", ...over }, cookie);
  const lineIds = async (id) => (await one(svc.from("layaway_lines").select("id").eq("layaway_id", id))).map((x) => x.id);
  const paid = async (id) => (await one(svc.from("layaway_payments").select("amount").eq("layaway_id", id))).reduce((t, x) => t + Number(x.amount), 0);
  const count = async (t, col = "owner_id", v = marta.id) => (await svc.from(t).select("id", { count: "exact", head: true }).eq(col, v)).count;
  const balance = async () => Number((await one(svc.from("client_summary").select("balance_usd").eq("client_id", pedro.id).maybeSingle()))?.balance_usd ?? 0);
  const stock = async () => Number((await one(svc.from("products").select("stock_opening").eq("id", rice.id).single())).stock_opening);

  const REGISTER = ["clients.view", "catalog.view", "sales.cash", "orders.view", "orders.register"];
  const CREATE = ["clients.view", "catalog.view", "layaways.view", "layaways.create"];
  const MANAGE = [...CREATE, "layaways.manage"];

  // ── 1. Marta keeps doing everything (needs no 282) ────────────────────────
  const m1 = await newOrder(marta.id, "USD", "EUR");
  let r = await register(m1.id, {}, martaC);
  check("Marta registra los dólares de un pedido; los euros quedan pendientes", r.value?.ok === true && r.value.pendientes.join() === "EUR", says(r));
  r = await o("quitarMonedaDelPedido", [m1.id, "EUR"], martaC);
  check("Marta quita los euros y el pedido se cierra", r.value?.pedidoCerrado === true && (await order(m1.id)).status === "registered", says(r));
  const m2 = await newOrder(marta.id, "USD");
  r = await o("descartarPedido", [m2.id], martaC);
  check("Marta descarta un pedido", r.value?.ok === true && (await order(m2.id)).status === "discarded", says(r));
  r = await o("restaurarPedido", [m2.id], martaC);
  check("Y lo restaura", r.value?.ok === true && (await order(m2.id)).status === "new", says(r));
  r = await setAside({}, martaC);
  const martasLay = r.value?.layawayId;
  check("Marta aparta $20", r.value?.ok === true, says(r));
  await Promise.all([`/apartados/${martasLay}`, "/papelera"].map((p) => get(p, martaC)));
  r = await pay(martasLay, 5, martaC);
  check("Marta recibe un abono de $5", r.value?.ok === true && (await paid(martasLay)) === 5, says(r));

  // ── 2. Refused by the app without the permission (needs no 282) ───────────
  const target = await newOrder(marta.id, "USD", "EUR");
  const usdItem = target.items.find((x) => x.currency === "USD").id;
  const before = [await count("sales"), await count("layaways"), await count("clients")].join();
  const same = async () => [await count("sales"), await count("layaways"), await count("clients")].join() === before;
  await grant("orders.view", "clients.view", "catalog.view", "sales.cash");
  r = await register(target.id);
  check("Registrar un pedido sin su permiso: rechazado", denied(r) && (await same()), says(r));
  // Refused under the same boxes, so they can go together.
  await Promise.all([["quitarLineaDelPedido", [target.id, usdItem]], ["quitarMonedaDelPedido", [target.id, "EUR"]], ["restaurarMonedaDelPedido", [target.id, "EUR"]], ["descartarPedido", [target.id]], ["restaurarPedido", [m2.id]]].map(async ([fn, args]) => {
    const x = await o(fn, args);
    check(`${fn} sin permiso: rechazado`, denied(x) && (await order(target.id)).status === "new", says(x));
  }));
  await grant(...REGISTER);
  r = await register(target.id, { pago: money(4) });
  check("Dejar $6 fiados de un pedido sin «Fiados»: rechazado", denied(r) && (await same()), says(r));
  r = await register(target.id, { cliente: ficha({ fichaId: null, name: "Nueva", documentId: "20111222", documentType: "V" }) });
  check("Pedido de un cliente nuevo sin «Registrar clientes»: rechazado", denied(r) && (await same()), says(r));
  r = await register(target.id, { pago: money(0, { apartado: draft }) });
  check("Apartar un pedido sin «Crear apartados»: rechazado", denied(r) && (await same()), says(r));
  r = await setAside();
  check("Apartar sin su permiso: rechazado", denied(r) && (await same()), says(r));
  const lines = await lineIds(martasLay);
  await grant("clients.view", "catalog.view", "layaways.view");
  r = await pay(martasLay, 1);
  check("Abono de un apartado sin su permiso: rechazado", denied(r) && (await paid(martasLay)) === 5, says(r));
  await grant(...CREATE);
  const cancelAll = (id, held) => ({ layawayId: id, cancelledBy: "client", settlement: [{ currency: "USD", refunded: held, retained: 0, toCredit: 0, refundMethod: "cash" }] });
  const soon = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  await Promise.all([["entregarApartado", { layawayId: martasLay, lineIds: lines }], ["cancelarApartado", cancelAll(martasLay, 5)], ["cambiarFechaLimite", { layawayId: martasLay, deadline: soon, cuotas: 2 }], ["eliminarApartado", { layawayId: martasLay }], ["restaurarApartado", { layawayId: martasLay }]].map(async ([fn, entrada]) => {
    const res = await l(fn, entrada);
    const x = await lay(martasLay);
    check(`${fn} teniendo solo «Crear apartados»: rechazado`, denied(res) && x.status === "open" && x.deleted_at === null, says(res));
  }));
  r = await setAside({ pedidoId: target.id });
  check("Apartar un pedido sin «Registrar pedidos»: rechazado", denied(r) && (await same()), says(r));
  r = await act(L + "cambiarAvisosDeApartado", [false, "settings"], luisC, "/ventas/nueva");
  check("Apagar los avisos de apartado: solo Marta", denied(r) && (await one(svc.from("owners").select("layaway_whatsapp_notices").eq("id", marta.id).single())).layaway_whatsapp_notices !== false, says(r));
  r = await act(L + "leerAvisosDeApartado", [], luisC, "/ventas/nueva");
  check("Luis lee si el cliente recibe avisos", typeof r.value?.plan === "string", says(r));

  if (!led) throw new Error("La 282 no está en DEV: faltan las filas de la base y todo lo que Luis SÍ puede hacer");

  // ── 3. Orders, with the permission ────────────────────────────────────────
  await grant(...REGISTER);
  r = await o("quitarMonedaDelPedido", [target.id, "EUR"]);
  const gone = async () => (await one(svc.from("catalog_order_items").select("id").eq("order_id", target.id).is("deleted_at", null))).length;
  check("Luis quita los euros del pedido", r.value?.ok === true && (await gone()) === 1, says(r));
  r = await o("restaurarMonedaDelPedido", [target.id, "EUR"]);
  check("Y los devuelve", r.value?.ok === true && (await gone()) === 2, says(r));
  r = await register(target.id);
  const luisSale = r.value?.saleId;
  check("Luis registra los dólares, a su nombre; el pedido sigue abierto", r.value?.ok === true && (await one(svc.from("sales").select("created_by").eq("id", luisSale).single())).created_by === luisId && (await order(target.id)).registered_at === null, says(r));
  r = await register(target.id, { moneda: "EUR", pago: money(20) });
  check("Registra los euros y el pedido queda registrado", r.value?.ok === true && (await order(target.id)).status === "registered" && (await order(target.id)).sale_id === luisSale, says(r));
  const n2 = await newOrder(marta.id, "USD");
  await grant(...REGISTER, "clients.create");
  const clientsBefore = await count("clients");
  const fresh = { cliente: ficha({ fichaId: null, name: "Rosa", documentId: String(21000000 + Math.floor(Math.random() * 8e6)), documentType: "V" }) };
  r = await register(n2.id, { ...fresh, pago: money(10, { description: "QA PROVOCAR FALLO" }) });
  check("Si la venta falla a medias, el cliente nuevo no queda", r.value?.ok === false && !denied(r) && (await count("clients")) === clientsBefore, says(r));
  r = await register(n2.id, fresh);
  check("Y repetido, entra con el mismo documento", r.value?.ok === true && (await count("clients")) === clientsBefore + 1, says(r));
  const n3 = await newOrder(marta.id, "USD");
  await grant("orders.view", "orders.discard");
  r = await o("descartarPedido", [n3.id]);
  check("Luis descarta un pedido y la base anota que fue él", r.value?.ok === true && (await order(n3.id)).status === "discarded" && (await order(n3.id)).discarded_by === luisId, says(r));
  r = await o("restaurarPedido", [n3.id]);
  check("Lo restaura", r.value?.ok === true && (await order(n3.id)).status === "new" && (await order(n3.id)).discarded_by === null, says(r));

  // ── 4. Layaways, with the permission ──────────────────────────────────────
  await grant(...CREATE);
  const s0 = await stock();
  r = await setAside({ abonoInicial: { currency: "USD", amount: 5, paymentMethod: "cash" } });
  const l1 = r.value?.layawayId;
  check("Luis aparta con abono inicial, a su nombre", r.value?.ok === true && (await lay(l1)).created_by === luisId && (await lay(l1)).owner_id === marta.id && (await stock()) === s0 - 2, says(r));
  r = await setAside({ photoPath: `${rival.id}/x.jpg` });
  check("Con la foto de otro negocio: rechazado", r.value?.ok === false, says(r));
  r = await pay(l1, 5);
  const authors = await one(svc.from("layaway_payments").select("created_by").eq("layaway_id", l1));
  check("Recibe un abono, a su nombre", r.value?.ok === true && (await paid(l1)) === 10 && authors.every((x) => x.created_by === luisId), says(r));
  await grant(...MANAGE);
  r = await l("cambiarFechaLimite", { layawayId: l1, deadline: soon, cuotas: 2 });
  const moved = await one(svc.from("layaway_deadline_changes").select("created_by").eq("layaway_id", l1));
  check("Cambia la fecha límite, a su nombre", r.value?.ok === true && (await lay(l1)).deadline === soon && moved[0]?.created_by === luisId, says(r));
  const l1Lines = await lineIds(l1);
  const delivery = { layawayId: l1, lineIds: l1Lines, fiados: [{ currency: "USD", plazoDias: 15, cuotas: 1 }] };
  const owes = await balance();
  r = await l("entregarApartado", delivery);
  check("Entregar debiendo $10 sin «Fiados»: rechazado", denied(r) && (await lay(l1)).status === "open" && (await balance()) === owes, says(r));
  const back = await asLuis.rpc("deliver_layaway", { p_layaway_id: l1, p_line_ids: l1Lines, p_charges: [{ currency: "USD", plazo_dias: 15 }] });
  check("Directo a la base: tampoco", /sin_permiso/.test(back.error?.message ?? "") && (await lay(l1)).status === "open", back.error?.message);
  await grant(...MANAGE, "clients.balance", "sales.credit");
  r = await l("entregarApartado", delivery);
  const left = await one(svc.from("movements").select("created_by, amount").eq("sale_id", r.value?.saleId ?? l1));
  check("Con «Fiados»: entrega y quedan $10, a su nombre", r.value?.ok === true && (await balance()) === owes + 10 && left[0]?.created_by === luisId, says(r));
  await grant(...MANAGE);
  r = await setAside({ abonoInicial: { currency: "USD", amount: 5, paymentMethod: "cash" } });
  const l2 = r.value?.layawayId;
  const s2 = await stock();
  r = await l("cancelarApartado", cancelAll(l2, 5));
  const canc = await one(svc.from("layaway_cancellations").select("created_by, refunded").eq("layaway_id", l2));
  check("Cancela y devuelve $5, a su nombre; los productos vuelven", r.value?.ok === true && (await lay(l2)).status === "cancelled" && canc[0]?.created_by === luisId && (await stock()) === s2 + 2, says(r));
  // An order set aside, deleted and restored: its seal follows, written by the server.
  const n4 = await newOrder(marta.id, "USD");
  await grant(...MANAGE, "sales.cash", "orders.view", "orders.register");
  r = await register(n4.id, { pago: money(0, { apartado: draft }) });
  const l3 = r.value?.layawayId;
  check("Luis aparta un pedido y queda registrado", r.value?.ok === true && Boolean(l3) && (await order(n4.id)).status === "registered", says(r));
  await grant(...MANAGE);
  r = await l("eliminarApartado", { layawayId: l3 });
  check("Elimina el apartado: la base anota quién, y el pedido vuelve a estar pendiente", r.value?.ok === true && (await lay(l3)).deleted_by === luisId && (await order(n4.id)).status === "new", says(r));
  r = await l("restaurarApartado", { layawayId: l3 });
  check("Lo restaura y el pedido vuelve a quedar registrado", r.value?.ok === true && (await lay(l3)).deleted_at === null && (await lay(l3)).deleted_by === null && (await order(n4.id)).status === "registered", says(r));

  // ── 5. Straight to the database ───────────────────────────────────────────
  const n5 = await newOrder(marta.id, "USD");
  const touch = async (patch) => { const x = await asLuis.from("catalog_orders").update(patch).eq("id", n5.id).select("id"); return x.error?.code ?? `${x.data?.length} filas`; };
  await grant("orders.view");
  let d = await touch({ status: "discarded" });
  check("Directo: con solo «Ver pedidos» no cambia ninguno", (await order(n5.id)).status === "new", d);
  await grant("orders.view", "orders.discard");
  d = await touch({ status: "registered", registered_at: new Date().toISOString() });
  check("Directo: con «Descartar» no lo registra", (await order(n5.id)).registered_at === null, d);
  await grant(...REGISTER);
  d = await touch({ status: "discarded" });
  check("Directo: con «Registrar» no lo descarta", (await order(n5.id)).status === "new", d);
  d = await touch({ customer_name: "Otro" });
  check("Directo: nadie cambia lo que escribió el cliente", (await order(n5.id)).customer_name === "ZZ Pedido", d);
  await grant("orders.view", "orders.discard");
  d = await touch({ status: "discarded", discarded_by: marta.id });
  check("Directo: descartarlo a nombre de Marta no cuela", (await order(n5.id)).discarded_by === luisId, d);
  d = await asLuis.from("catalog_orders").delete().eq("id", n5.id).select("id");
  check("Directo: no borra un pedido", (await count("catalog_orders", "id", n5.id)) === 1, d.error?.code ?? `${d.data?.length} filas`);
  d = await asLuis.from("catalog_order_items").update({ deleted_at: new Date().toISOString() }).eq("order_id", n5.id).select("id");
  check("Directo: ni le quita productos sin «Registrar pedidos»", (await one(svc.from("catalog_order_items").select("deleted_at").eq("order_id", n5.id)))[0].deleted_at === null, d.error?.code ?? `${d.data?.length} filas`);
  await grant("clients.view", "layaways.view");
  const fns = [
    ["add_layaway_payment", { p_layaway_id: martasLay, p_currency: "USD", p_amount: 1, p_entry_currency: "USD", p_entry_amount: 1, p_rate_used: null, p_payment_method: "cash", p_photo_path: null, p_description: null }],
    ["cancel_layaway", { p_layaway_id: martasLay, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: [], p_discard_added: null }],
    ["change_layaway_deadline", { p_layaway_id: martasLay, p_deadline: soon, p_installments: 1, p_installment_rows: [], p_reason: null }],
    ["trash_layaway", { p_layaway_id: martasLay, p_discard_added: null }],
    ["restore_layaway", { p_layaway_id: martasLay }],
    ["create_layaway", { p_client_id: pedro.id, p_deadline: soon, p_installments: 1, p_retentions: [], p_description: null, p_photo_path: null, p_catalog_order_id: null, p_lines: [], p_installment_rows: [], p_initial_payment: null }],
  ];
  for (const [fn, args] of fns) {
    d = await asLuis.rpc(fn, args);
    check(`Directo: ${fn} sin permiso, rechazado`, /sin_permiso/.test(d.error?.message ?? ""), d.error?.message);
  }
  d = await asLuis.rpc("undo_new_client", { p_owner: marta.id, p_client: pedro.id });
  check("Directo: la función que deshace clientes es solo del servidor", d.error?.code === "42501", d.error?.code);
  const kept = await svc.rpc("undo_new_client", { p_owner: marta.id, p_client: pedro.id });
  check("Y no se lleva a un cliente que ya tiene algo", kept.data === false && (await count("clients", "id", pedro.id)) === 1, kept.error?.message);

  // ── 6. Another business, and Luis removed ─────────────────────────────────
  await grant(...MANAGE, ...REGISTER, "orders.discard", "sales.credit");
  const alien = await newOrder(rival.id, "USD");
  r = await o("descartarPedido", [alien.id]);
  check("Un pedido de otro negocio: no lo encuentra", r.value?.ok === false && (await order(alien.id)).status === "new", says(r));
  r = await pay(martasLay, 1, rivalC);
  check("Y otro dueño no abona el apartado de Marta", r.value?.ok === false && (await paid(martasLay)) === 5, says(r));
  await svc.from("business_members").update({ status: "removed", removed_at: new Date().toISOString() }).eq("id", luis.id);
  r = await pay(martasLay, 1);
  check("Luis quitado del equipo: su siguiente abono no entra", r.value?.ok !== true && (await paid(martasLay)) === 5, says(r));
  d = await asLuis.rpc("trash_layaway", { p_layaway_id: martasLay, p_discard_added: null });
  check("Ni directo a la base", Boolean(d.error) && (await lay(martasLay)).deleted_at === null, d.error?.message);
} catch (e) {
  check("La suite llegó al final", false, e.message);
} finally {
  await cleanUp();
}
finish();
