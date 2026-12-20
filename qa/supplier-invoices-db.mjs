// DEV, WITH DATABASE (CT-197, migration 285): an invoice kept with its photo, read and corrected with
// the OWNER'S session (grants and policies, not the service key), closed to his employee and to
// another business. Creates two throwaway shops and an employee, and deletes them.
//
// Run: npm run qa:supplier-invoices-db   (needs .env.local pointing at dev)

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
const { saveInvoice } = await import("../lib/suppliers/save-invoice.ts");
const { loadInvoice, loadSuppliers } = await import("../lib/suppliers/load.ts");
const { normalizeReading } = await import("../lib/products/ai-reading.ts");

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
  const email = `zz-facturas-${k}-${Date.now()}@sevenz-qa.test`;
  const { user } = bien(await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ Facturas ${k}`, country: "VE", first_name: "ZZ" } }));
  users.push(user.id);
  return { id: user.id, email, db: await sesion(email) };
};
// 1x1 JPEG headers are enough: nothing decodes them here.
const foto = (n) => `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, Date.now() % 251, 0xff, 0xd9]).toString("base64")}`;
let i = 0;
const leer = (x) => normalizeReading(x, () => `l${++i}`);
const factura = (over = {}) => leer({ tipo: "factura", comprobante: { numero: "00123", fecha: "2026-03-14", moneda: "USD", total: 572 }, proveedor: { nombre: "Distribuidora Andina, C.A.", telefono: "0414-1234567" }, compra: { cajero: "Luis", garantia: "6 días", factura_fiscal: true, iva: "con_iva", monto_iva: 72 }, productos: [{ nombre: "Nevera", texto_crudo: "NEVERA", cantidad: 1, costo_unitario: 500, costo_total: 500 }], ...over });
const enDisco = async (id) => (bien(await svc.storage.from("attachments").list(`${id}/facturas`)) ?? []).length;

try {
  const [A, B] = await Promise.all([negocio("a"), negocio("b")]);
  const guardar = (o, reading, image) => saveInvoice({ ownerId: o.id, userId: o.id, reading, image });

  const f1 = foto(1);
  const r1 = await guardar(A, factura(), f1);
  check("1a. guarda la factura", "id" in (r1 ?? {}), r1);
  const una = await loadInvoice(A.db, A.id, r1.id);
  check("1b. el DUEÑO la lee con su sesión, entera", una?.cashier === "Luis" && una.warranty === "6 días" && una.document_total === 572 && una.is_fiscal === true && una.tax_treatment === "taxed" && una.lines.length === 1, una);
  check("1c. su foto está en su carpeta privada", una?.photo_paths.length === 1 && una.photo_paths[0].startsWith(`${A.id}/facturas/`) && (await enDisco(A.id)) === 1);
  check("1d. y no se abre sin firma", !(await fetch(svc.storage.from("attachments").getPublicUrl(una.photo_paths[0]).data.publicUrl)).ok);

  const r1b = await guardar(A, factura(), f1);
  const r2 = await guardar(A, factura({ compra: { plazo_devoluciones: "15 días" }, productos: [{ nombre: "Cable", texto_crudo: "CABLE", cantidad: 2, costo_unitario: 10, costo_total: 20 }] }), foto(2));
  const dos = await loadInvoice(A.db, A.id, r1.id);
  check("2a. la misma foto y la segunda hoja quedan en UNA factura", r1b.id === r1.id && r2.id === r1.id && dos.photo_paths.length === 2 && dos.lines.length === 2 && dos.return_deadline === "15 días", dos);
  const ticket = leer({ tipo: "ticket", comprobante: { total: 10 }, proveedor: {}, productos: [] });
  const f3 = foto(3);
  const t1 = await guardar(A, ticket, f3), t2 = await guardar(A, ticket, f3), t3 = await guardar(A, ticket, foto(4));
  check("2b. un ticket sin número: misma foto, una; otra foto, otra", t1.id === t2.id && t3.id !== t1.id);
  const par = await Promise.all([5, 6].map((n) => guardar(A, factura({ comprobante: { numero: "777" } }), foto(n))));
  check("2c. dos hojas a la vez no se pisan", par.every((p) => "id" in p) && par[0].id === par[1].id && (await loadInvoice(A.db, A.id, par[0].id)).photo_paths.length === 2, par);

  const lista = await loadSuppliers(A.db, A.id);
  check("3a. Proveedores: Andina con 2 facturas y «Sin proveedor» al final con 2", lista.length === 2 && lista[0].invoices.length === 2 && lista[1].key === null && lista[1].invoices.length === 2, lista);

  const suya = await A.db.from("supplier_records").update({ warranty: "6 meses", corrected_fields: ["warranty"] }).eq("id", r1.id).select("id");
  check("4a. el dueño corrige con su sesión", suya.data?.length === 1, suya.error);
  await guardar(A, factura(), foto(7));
  check("4b. otra foto de esa factura no deshace la corrección", (await loadInvoice(A.db, A.id, r1.id)).warranty === "6 meses");
  const choque = await A.db.from("supplier_records").update({ document_key: "00123" }).eq("id", par[0].id).select("id");
  check("4c. dos facturas no pueden quedar con el mismo número", choque.error?.code === "23505", choque);

  check("5a. otro negocio no la lee", (await loadInvoice(B.db, A.id, r1.id)) === null);
  const ajena = await B.db.from("supplier_records").update({ warranty: "HACKED" }).eq("id", r1.id).select("id");
  const borra = await B.db.from("supplier_records").delete().eq("id", r1.id).select("id");
  check("5b. ni la corrige ni la borra", !ajena.data?.length && !borra.data?.length && (await loadInvoice(A.db, A.id, r1.id)).warranty === "6 meses");
  const regalo = await A.db.from("supplier_records").update({ owner_id: B.id }).eq("id", r1.id).select("id");
  check("5c. ni se le puede pasar a otro negocio", regalo.error != null || !regalo.data?.length, regalo);

  // An employee who may create products but not see suppliers: he reads invoices, never opens one.
  const email = `zz-facturas-emp-${Date.now()}@sevenz-qa.test`;
  const fila = bien(await svc.from("business_members").insert({ owner_id: A.id, first_name: "ZZ", last_name: "Emp", email, whatsapp: "584141112288", permissions: ["catalog.view", "catalog.create"], status: "invited", invited_by: A.id, invite_expires_at: new Date(Date.now() + 864e5).toISOString() }).select("id, invite_key").single());
  const inv = bien(await svc.auth.admin.generateLink({ type: "invite", email, options: { data: { sevenz_invite_key: fila.invite_key } } }));
  users.unshift(inv.user.id);
  bien(await svc.auth.admin.updateUserById(inv.user.id, { email_confirm: true }));
  bien(await svc.from("business_members").update({ status: "active", activated_at: new Date().toISOString(), invite_expires_at: null }).eq("id", fila.id));
  const emp = await sesion(email);
  const leidas = async () => (await emp.from("supplier_records").select("id")).data?.length ?? 0;
  check("6a. un empleado sin «Proveedores» no ve facturas", (await leidas()) === 0);
  bien(await svc.from("business_members").update({ permissions: ["catalog.view", "catalog.create", "reports.suppliers", "reports.view"] }).eq("id", fila.id));
  check("6b. con ese permiso sí las ve", (await leidas()) === 4, await leidas());
  const eu = await emp.from("supplier_records").update({ warranty: "HACKED" }).eq("id", r1.id).select("id");
  const ed = await emp.from("supplier_records").delete().eq("id", r1.id).select("id");
  check("6c. pero no corrige ni borra", !eu.data?.length && !ed.data?.length);

  const fuera = await A.db.from("supplier_records").delete().eq("id", r1.id).select("id");
  check("7a. el dueño borra la suya", fuera.data?.length === 1 && (await loadInvoice(A.db, A.id, r1.id)) === null, fuera.error);
} catch (e) {
  malas++;
  console.log("FAIL  la suite se detuvo  —", e?.message ?? e);
} finally {
  for (const id of users) {
    const files = (await svc.storage.from("attachments").list(`${id}/facturas`)).data ?? [];
    if (files.length) await svc.storage.from("attachments").remove(files.map((f) => `${id}/facturas/${f.name}`));
    for (const t of ["supplier_records", "business_members", "subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error) { malas++; console.log("FAIL  limpieza:", id, error.message); }
  }
}
console.log(`\n${malas ? `${malas} FALLO(S)` : "TODO PASA"} · ${total} comprobaciones`);
process.exit(malas ? 1 : 0);
