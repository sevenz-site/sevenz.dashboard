// DEV, WITH DATABASE (migration 299): stock, cost and price move together through the OWNER'S session,
// each purchase is kept, and neither an employee without «Ver costos» nor another business reads it.
// Creates two throwaway shops and an employee, and deletes them.
//
// Run: npm run qa:purchase-cost-db   (needs .env.local pointing at dev)
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = /^([A-Z_0-9]+)=(.*)$/.exec(l);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!URL_?.includes("vzqppwrwnmlbrxizskdh")) throw new Error("Esta suite solo corre contra dev.");
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const svc = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const { loadPricedProducts, loadProductPurchases, loadSupplierPurchases } = await import("../lib/products/purchases.ts");

let malas = 0, total = 0;
const check = (n, ok, d) => { total++; if (!ok) malas++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${!ok && d !== undefined ? `  — ${JSON.stringify(d)}` : ""}`); };
const bien = ({ data, error }) => { if (error) throw error; return data; };
const users = [];
const sesion = async (email) => {
  const link = bien(await svc.auth.admin.generateLink({ type: "magiclink", email }));
  const c = createClient(URL_, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
  bien(await c.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }));
  return c;
};
const negocio = async (k) => {
  const email = `zz-compras-${k}-${Date.now()}@sevenz-qa.test`;
  const { user } = bien(await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ Compras ${k}`, country: "VE", first_name: "ZZ" } }));
  users.push(user.id);
  return { id: user.id, db: await sesion(email) };
};
const estado = async (id) => {
  const p = bien(await svc.from("products").select("stock_opening, cost, cost_currency, price_retail, price_wholesale, product_price_overrides(tier, currency, amount)").eq("id", id).single());
  return { stock: Number(p.stock_opening), cost: p.cost == null ? null : Number(p.cost), cur: p.cost_currency, r: Number(p.price_retail), w: p.price_wholesale == null ? null : Number(p.price_wholesale), o: p.product_price_overrides.map((x) => Number(x.amount)) };
};

try {
  const [A, B] = await Promise.all([negocio("a"), negocio("b")]);
  const factura = async (o, numero, dia) => bien(await svc.from("supplier_records").insert({ owner_id: o.id, supplier_key: "andina", supplier_name: "Andina", document_kind: "factura", document_number: numero, document_key: numero, document_date: dia, raw_text: [], lines: [], photo_paths: [] }).select("id").single()).id;
  const [f1, f2, ajena] = await Promise.all([factura(A, "1", "2026-11-01"), factura(A, "2", "2026-12-20"), factura(B, "9", "2026-12-20")]);
  const cafe = bien(await svc.from("products").insert({ owner_id: A.id, name: "ZZ Café", base_currency: "USD", base_currency_retail: "USD", base_currency_wholesale: "USD", price_retail: 13, price_wholesale: 12, margin_retail_pct: 30, margin_wholesale_pct: 20, cost: 10, cost_currency: "USD", stock_opening: 20, published_retail: true, published_wholesale: false }).select("id").single()).id;
  bien(await svc.from("product_price_overrides").insert({ product_id: cafe, tier: "retail", currency: "EUR", amount: 13 }));
  const sumar = (db, extra) => db.rpc("add_stock_entry", { p_product_id: cafe, p_quantity: 10, p_source: "invoice", p_supplier_name: "Andina", ...extra });

  // The code in production today calls it with its ten arguments.
  const vieja = await sumar(A.db, { p_receipt_key: "andina|1", p_document_number: "1", p_document_date: "2026-11-01", p_currency: "USD", p_unit_cost: 10, p_raw_text: "CAFE" });
  let e = await estado(cafe);
  check("1. la llamada de antes sigue sumando y no toca costo ni precio", Number(vieja.data) === 30 && e.cost === 10 && e.r === 13, [vieja, e]);

  const sube = await sumar(A.db, { p_receipt_key: "andina|2", p_document_number: "2", p_document_date: "2026-12-20", p_currency: "USD", p_unit_cost: 12, p_kept_cost: 12, p_kept_currency: "USD", p_update_cost: true, p_price_retail: 15.6, p_price_wholesale: 14.4, p_invoice_id: f2 });
  e = await estado(cafe);
  check("2. inventario, costo y los dos precios cambian juntos, y $13/€13 se mueve igual", Number(sube.data) === 40 && e.cost === 12 && e.r === 15.6 && e.w === 14.4 && e.o[0] === 15.6, [sube, e]);

  await sumar(A.db, { p_kept_cost: 5, p_kept_currency: "USD", p_update_cost: true, p_price_retail: 6.5 });
  e = await estado(cafe);
  check("3. un precio más bajo no entra aunque se mande", e.cost === 5 && e.r === 15.6 && e.w === 14.4 && e.o[0] === 15.6, e);
  await sumar(A.db, { p_document_date: "2026-10-01", p_kept_cost: 3, p_kept_currency: "USD", p_update_cost: false, p_price_retail: 99, p_invoice_id: f1 });
  e = await estado(cafe);
  check("4. una factura vieja se anota sin tocar costo ni precio", e.cost === 5 && e.r === 15.6 && e.stock === 60, e);
  const robada = await sumar(A.db, { p_kept_cost: 5, p_kept_currency: "USD", p_invoice_id: ajena });
  const filas = bien(await svc.from("stock_entries").select("invoice_id").eq("product_id", cafe));
  check("5. la factura de otro negocio no se enlaza", !robada.error && filas.length === 5 && !filas.some((x) => x.invoice_id === ajena), robada);
  const directo = await A.db.from("stock_entries").insert({ owner_id: A.id, product_id: cafe, source: "invoice", quantity: 1, invoice_id: ajena });
  check("5b. ni escribiéndola directo", directo.error != null);
  const primera = await A.db.from("stock_entries").insert({ owner_id: A.id, product_id: cafe, source: "invoice", quantity: 20, kept_cost: 9, kept_currency: "USD", invoice_id: f1, supplier_name: "Andina", document_date: "2026-09-01" });
  check("5c. la primera compra la escribe el dueño con su sesión", primera.error == null, primera.error);
  const mala = await sumar(A.db, { p_kept_cost: 5, p_kept_currency: "XXX", p_update_cost: true });
  check("6. una moneda inventada no entra, y no suma nada", mala.error != null && (await estado(cafe)).stock === 70, mala);

  const compras = await loadProductPurchases(A.db, A.id, cafe);
  check("7. el dueño ve sus compras, la más nueva primero, con su factura", compras.length === 6 && compras.some((c) => c.invoiceId === f2 && c.cost === 12 && c.day === "2026-12-20") && compras.every((c, i) => i === 0 || compras[i - 1].day >= c.day), compras);
  check("7b. la de antes de este cambio sale con su costo de entonces", compras.some((c) => c.documentNumber === "1" && c.cost === 10));
  check("7c. y también en el proveedor", (await loadSupplierPurchases(A.db, A.id, "andina")).length === 6);
  const precios = (await loadPricedProducts(A.db, A.id, [cafe]))[cafe];
  check("7d. el precio en euros con el mismo número no cuenta como escrito a mano", precios?.retail?.pinned === false && precios.retail.margin === 30 && precios.cost === 5, precios);
  bien(await svc.from("supplier_records").delete().eq("id", f2));
  const sin = (await loadProductPurchases(A.db, A.id, cafe)).find((c) => c.documentNumber === "2");
  check("8. al borrar la factura, la compra queda con su proveedor y sin enlace", sin?.invoiceId === null && sin.supplierName === "Andina" && sin.cost === 12, sin);

  check("9. otro negocio no ve las compras ni suma", (await loadProductPurchases(B.db, A.id, cafe)).length === 0 && (await sumar(B.db, {})).error != null && (await estado(cafe)).stock === 70);
  const email = `zz-compras-emp-${Date.now()}@sevenz-qa.test`;
  const fila = bien(await svc.from("business_members").insert({ owner_id: A.id, first_name: "ZZ", last_name: "Emp", email, whatsapp: "584141112277", permissions: ["catalog.view"], status: "invited", invite_expires_at: new Date(Date.now() + 864e5).toISOString() }).select("id, invite_key").single());
  const inv = bien(await svc.auth.admin.generateLink({ type: "invite", email, options: { data: { sevenz_invite_key: fila.invite_key } } }));
  users.unshift(inv.user.id);
  bien(await svc.auth.admin.updateUserById(inv.user.id, { email_confirm: true }));
  bien(await svc.from("business_members").update({ status: "active", activated_at: new Date().toISOString(), invite_expires_at: null }).eq("id", fila.id));
  const emp = await sesion(email);
  const ve = async () => (await emp.from("stock_entries").select("id")).data?.length ?? 0;
  check("10. un empleado sin «Ver costos» no ve las compras", (await ve()) === 0);
  bien(await svc.from("business_members").update({ permissions: ["catalog.view", "catalog.costs"] }).eq("id", fila.id));
  check("10b. con ese permiso sí", (await ve()) === 6, await ve());
} catch (e) {
  malas++;
  console.log("FAIL  la suite se detuvo  —", e?.message ?? e);
} finally {
  for (const id of users) {
    for (const t of ["stock_entries", "stock_receipts", "products", "supplier_records", "business_members", "subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error) { malas++; console.log("FAIL  limpieza:", id, error.message); }
  }
}
console.log(`\n${malas ? `${malas} FALLO(S)` : "TODO PASA"} · ${total} comprobaciones`);
process.exit(malas ? 1 : 0);
