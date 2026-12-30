// DEV, WITH DATABASE (MS-58, V9 and V16, migration 311): a sale line brought from a colleague does
// not touch the stock, and what is owed to him is written, read and marked paid with the OWNER'S
// session (grants and policies, not the service key), hidden from an employee without «Ver costos y
// ganancia», closed to another business, and gone from the list when its sale is deleted.
// Creates two throwaway shops and an employee, and deletes them.
//
// Run: npm run qa:supplier-payables-db   (needs .env.local pointing at dev, and 311 run there)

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
const { loadPayables } = await import("../lib/suppliers/payables.ts");
const { loadSuppliers } = await import("../lib/suppliers/load.ts");
const { totalesPendientes } = await import("../lib/suppliers/debt.ts");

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
  const email = `zz-deudas-${k}-${Date.now()}@sevenz-qa.test`;
  const { user } = bien(await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ Deudas ${k}`, country: "VE", first_name: "ZZ" } }));
  users.push(user.id);
  return { id: user.id, email, db: await sesion(email) };
};
const stock = async (id) => Number(bien(await svc.from("products").select("stock_opening").eq("id", id).single()).stock_opening);

try {
  const [A, B] = await Promise.all([negocio("a"), negocio("b")]);
  const cliente = bien(await svc.from("clients").insert({ owner_id: A.id, name: "ZZ Cliente" }).select("id").single()).id;
  const vans = bien(await svc.from("products").insert({ owner_id: A.id, name: "ZZ Vans Hilary", base_currency: "USD", base_currency_retail: "USD", price_retail: 55, stock_opening: 5, published_retail: true, published_wholesale: false }).select("id").single()).id;

  // 1. The line from elsewhere, written as `registrarVenta` writes it: with the owner's session.
  const venta = bien(await A.db.from("sales").insert({ owner_id: A.id, client_id: cliente }).select("id").single()).id;
  const lineas = bien(await A.db.from("sale_lines").insert([
    { sale_id: venta, product_id: vans, name: "ZZ Vans Hilary", quantity: 1, unit_price: 55, currency: "USD", unit_cost: 40, supplier: "Leonardo", from_elsewhere: true },
  ]).select("id, product_id, stock_taken, from_elsewhere, supplier"));
  check("1a. la línea traída de un colega se guarda con su marca y su proveedor", lineas[0]?.from_elsewhere === true && lineas[0].supplier === "Leonardo", lineas);
  check("1b. y NO descuenta el inventario (sigue en 5, sin stock_taken)", (await stock(vans)) === 5 && bien(await svc.from("sale_lines").select("stock_taken").eq("id", lineas[0].id).single()).stock_taken == null);
  const otra = bien(await A.db.from("sales").insert({ owner_id: A.id, client_id: cliente }).select("id").single()).id;
  bien(await A.db.from("sale_lines").insert({ sale_id: otra, product_id: vans, name: "ZZ Vans Hilary", quantity: 2, unit_price: 55, currency: "USD" }).select("id"));
  check("1c. una venta normal del mismo producto sí descuenta (5 → 3)", (await stock(vans)) === 3, await stock(vans));

  // 2. The debt, as the save writes it.
  const deuda = await A.db.from("supplier_payables").insert({ owner_id: A.id, created_by: A.id, sale_id: venta, sale_line_id: lineas[0].id, supplier_name: "Leonardo", supplier_key: "leonardo", product_name: "ZZ Vans Hilary", currency: "USD", amount: 40 }).select("id").single();
  check("2a. el dueño guarda «Le debo $40,00» con su sesión", !deuda.error && deuda.data?.id, deuda.error);
  const segunda = bien(await A.db.from("supplier_payables").insert({ owner_id: A.id, sale_id: otra, supplier_name: "Leonardo", supplier_key: "leonardo", product_name: "ZZ Vans Old Skool", currency: "EUR", amount: 20 }).select("id").single()).id;
  const leidas = await loadPayables(A.db, A.id);
  check("2b. el dueño las lee: dos, sin pagar, con su enlace a la venta y vuelta al proveedor", leidas.length === 2 && leidas.every((d) => !d.paidAt && d.href.includes("volver=proveedor-leonardo")), leidas);
  const tot = totalesPendientes(leidas);
  check("2c. el total va por libro, nunca sumado: $40 y €20", tot.length === 2 && tot[0].currency === "USD" && tot[0].amount === 40 && tot[1].currency === "EUR" && tot[1].amount === 20, tot);
  const lista = await loadSuppliers(A.db, A.id, { debts: true });
  check("2d. Leonardo sale en Proveedores aunque solo exista por la deuda", lista.some((s) => s.key === "leonardo" && s.debts.length === 2), lista.map((s) => s.key));
  check("2e. sin permiso de costos, Proveedores no las pide", (await loadSuppliers(A.db, A.id)).every((s) => s.debts.length === 0));

  // 3. Another business.
  check("3a. otro negocio no las lee", (await B.db.from("supplier_payables").select("id")).data?.length === 0);
  const ajena = await B.db.from("supplier_payables").update({ paid_at: new Date().toISOString() }).eq("id", deuda.data.id).select("id");
  check("3b. ni las marca pagadas", !ajena.data?.length && !bien(await svc.from("supplier_payables").select("paid_at").eq("id", deuda.data.id).single()).paid_at);
  const plantada = await B.db.from("supplier_payables").insert({ owner_id: A.id, sale_id: venta, supplier_name: "falso", supplier_key: "falso", currency: "USD", amount: 1 }).select("id");
  check("3c. ni le planta una deuda a A", plantada.error != null || !plantada.data?.length, plantada);

  // 4. An employee: reads them only with «Ver costos y ganancia», marks them only with 312's box.
  const email = `zz-deudas-emp-${Date.now()}@sevenz-qa.test`;
  const fila = bien(await svc.from("business_members").insert({ owner_id: A.id, first_name: "ZZ", last_name: "Emp", email, whatsapp: "584141112277", permissions: ["catalog.view"], status: "invited", invite_expires_at: new Date(Date.now() + 864e5).toISOString() }).select("id, invite_key").single());
  const inv = bien(await svc.auth.admin.generateLink({ type: "invite", email, options: { data: { sevenz_invite_key: fila.invite_key } } }));
  users.unshift(inv.user.id);
  bien(await svc.auth.admin.updateUserById(inv.user.id, { email_confirm: true }));
  bien(await svc.from("business_members").update({ status: "active", activated_at: new Date().toISOString(), invite_expires_at: null }).eq("id", fila.id));
  const emp = await sesion(email);
  check("4a. un empleado sin «Ver costos y ganancia» no ve lo que se le debe a un colega", (await emp.from("supplier_payables").select("id")).data?.length === 0);
  bien(await svc.from("business_members").update({ permissions: ["catalog.view", "catalog.costs"] }).eq("id", fila.id));
  check("4b. con ese permiso sí las ve", (await emp.from("supplier_payables").select("id")).data?.length === 2);
  const empMarca = await emp.from("supplier_payables").update({ paid_at: new Date().toISOString() }).eq("id", deuda.data.id).select("id");
  check("4c. pero no las marca pagadas", !empMarca.data?.length);
  // 312 (owner's decision of 2026-12-30): with «Marcar pagado lo que le debes a un proveedor» he can.
  // Runs only once 312 is in the database; until then it fails, which is the point.
  bien(await svc.from("business_members").update({ permissions: ["catalog.view", "catalog.costs", "catalog.supplier_debts"] }).eq("id", fila.id));
  const empPaga = await emp.from("supplier_payables").update({ paid_at: new Date().toISOString(), paid_by: inv.user.id }).eq("id", deuda.data.id).is("paid_at", null).select("id");
  check("4d. con «Marcar pagado lo que le debes a un proveedor» sí la marca (312)", empPaga.data?.length === 1, empPaga.error);
  bien(await svc.from("supplier_payables").update({ paid_at: null, paid_by: null }).eq("id", deuda.data.id).select("id"));

  // 5. «Marcar pagado», with the owner's session.
  const marca = await A.db.from("supplier_payables").update({ paid_at: new Date().toISOString(), paid_by: A.id }).eq("id", deuda.data.id).is("paid_at", null).select("id");
  check("5a. el dueño la marca pagada", marca.data?.length === 1, marca.error);
  const otraVez = await A.db.from("supplier_payables").update({ paid_at: new Date().toISOString() }).eq("id", deuda.data.id).is("paid_at", null).select("id");
  check("5b. un segundo toque no cambia nada", otraVez.data?.length === 0);
  const tras = await loadPayables(A.db, A.id);
  check("5c. sale como pagada y el total baja a €20", tras.find((d) => d.id === deuda.data.id)?.paidAt != null && JSON.stringify(totalesPendientes(tras)) === JSON.stringify([{ currency: "EUR", amount: 20 }]), totalesPendientes(tras));

  // 6. A deleted sale takes its debt out of the list; restored, it comes back.
  bien(await svc.from("sales").update({ deleted_at: new Date().toISOString() }).eq("id", otra).select("id"));
  check("6a. con la venta eliminada, su deuda no sale", !(await loadPayables(A.db, A.id)).some((d) => d.id === segunda));
  bien(await svc.from("sales").update({ deleted_at: null }).eq("id", otra).select("id"));
  check("6b. restaurada, vuelve", (await loadPayables(A.db, A.id)).some((d) => d.id === segunda));
} catch (e) {
  malas++;
  console.log("FAIL  la suite se detuvo  —", e?.message ?? e);
} finally {
  for (const id of users) {
    for (const t of ["supplier_payables", "sales", "products", "clients", "business_members", "subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error) { malas++; console.log("FAIL  limpieza:", id, error.message); }
  }
}
console.log(`\n${malas ? `${malas} FALLO(S)` : "TODO PASA"} · ${total} comprobaciones`);
process.exit(malas ? 1 : 0);
