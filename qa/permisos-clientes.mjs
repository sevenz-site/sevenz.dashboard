// PL-52 phase 2, block «Clientes», against DEV (vzqppwrwnmlbrxizskdh): every client action
// called the way the browser calls it, with an EMPLOYEE'S session, first without its
// permission and then with it; then the same writes straight to the database (migration 277).
// Each refusal has its positive control, so a broken action cannot pass as a closed one.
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
const IDS = join(tmpdir(), "sevenz-qa-permisos-clientes.json");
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
  const email = `zz-permcli-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: `ZZ PermCli ${tag} ${stamp}`, country: "VE", first_name: "Marta", last_name: "González" },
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
  const email = `zz-permcli-${first.toLowerCase()}-${stamp}-${randomBytes(2).toString("hex")}@sevenz-qa.test`;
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
const MANIFEST = new URL(process.env.QA_MANIFIESTO === "build" ? "../.next/server/server-reference-manifest.json" : "../.next/dev/server/server-reference-manifest.json", import.meta.url);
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
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

const C = "app/(app)/clients/[id]/actions.ts#";
const N = "app/(app)/clients/nuevo/actions.ts#";

try {
  const { data: led } = await svc.from("schema_migrations").select("key").eq("key", "277_employee_permissions_clients").maybeSingle();
  if (!led) throw new Error("La 277 no está en DEV");

  const marta = await newOwner("marta");
  await setPlan(marta.id, "activa", "pro");
  await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", marta.id);
  const luis = await addMember(marta.id, "Luis", "active");
  const luisId = (await svc.from("business_members").select("user_id").eq("id", luis.id).single()).data.user_id;
  const grant = async (...keys) => {
    const { error } = await svc.from("business_members").update({ permissions: ["clients.view", ...keys] }).eq("id", luis.id);
    if (error) throw error;
  };
  const newClient = async (name, extra = {}) => {
    const { data, error } = await svc.from("clients").insert({
      owner_id: marta.id, name, document_id: String(10000000 + Math.floor(Math.random() * 8e7)), document_country: "VE", whatsapp: "584140001111", ...extra,
    }).select("id, document_id").single();
    if (error) throw error;
    return data;
  };
  const row = async (id) => (await svc.from("clients").select("*").eq("id", id).maybeSingle()).data;
  const pedro = await newClient("Pedro");
  const ana = await newClient("Ana");
  await svc.from("movements").insert({ client_id: ana.id, created_by: marta.id, type: "charge", amount: 77, currency: "USD", source: "manual" });
  // Another shop, for the isolation rows.
  const rival = await newOwner("rival");
  const { data: foreign } = await svc.from("clients").insert({ owner_id: rival.id, name: "Ajeno", document_country: "VE" }).select("id").single();

  const martaC = cookieOf(await session(marta.email));
  const luisS = await session(luis.email);
  const luisC = cookieOf(luisS);
  const asLuis = asUser(luisS);
  // Compile the screens that carry the actions.
  await Promise.all(["/clients/nuevo", `/clients/${pedro.id}`, "/papelera"].map((p) => get(p, martaC)));
  await get("/equipo/perfil", luisC);

  // ── 1. One permission per action: refused without it, done with it ────────
  const denied = (r) => /No tienes el permiso|Solo el dueño/.test(JSON.stringify(r.value ?? "") + r.text);
  const edit = (over = {}) => act(C + "updateClient", [{ error: null, success: false }, form({ client_id: pedro.id, name: "Pedro Editado", whatsapp: "584149999999", document_id: pedro.document_id, document_type: "V", ...over })], luisC);

  await grant("clients.bad_payer", "clients.trash", "clients.create");
  let r = await edit();
  check("Editar sin «Editar clientes»: rechazado y el WhatsApp sigue", denied(r) && (await row(pedro.id)).whatsapp === "584140001111", JSON.stringify(r.value));
  await grant("clients.edit");
  r = await edit();
  check("Editar con el permiso: guarda", r.value?.success === true && (await row(pedro.id)).name === "Pedro Editado", JSON.stringify(r.value));

  // Ana's document on Pedro: the answer names Ana, and her $77 must not travel.
  // Looked for as a VALUE (`:77`), not anywhere in the text: her random document number can start
  // with 77 («77932716», 2026-12-28), and that failed this row with the balance correctly null.
  const OWED_77 = /:\s*77(\.0+)?\b/;
  r = await edit({ document_id: ana.document_id });
  check("Cédula repetida sin «Ver saldo»: nombra a Ana y no manda lo que debe", r.value?.duplicados?.[0]?.name === "Ana" && r.value.duplicados[0].balance_usd === null && !OWED_77.test(r.text), JSON.stringify(r.value));
  await grant("clients.edit", "clients.balance");
  r = await edit({ document_id: ana.document_id });
  check("La misma con «Ver saldo»: sí lo dice", r.value?.duplicados?.[0]?.balance_usd === 77, JSON.stringify(r.value?.duplicados?.[0]));

  await grant();
  r = await act(C + "flagClient", [{ error: null, success: false }, form({ client_id: pedro.id, reason: "no paga" })], luisC);
  check("Mala paga sin el permiso: rechazado", denied(r) && (await row(pedro.id)).is_flagged === false);
  await grant("clients.bad_payer");
  r = await act(C + "flagClient", [{ error: null, success: false }, form({ client_id: pedro.id, reason: "no paga" })], luisC);
  check("Mala paga con el permiso: marca", r.value?.success === true && (await row(pedro.id)).is_flagged === true, JSON.stringify(r.value));
  r = await act(C + "unflagClient", [pedro.id], luisC);
  check("Y la quita", r.value?.error === null && (await row(pedro.id)).is_flagged === false, JSON.stringify(r.value));

  await grant();
  r = await act(C + "trashClient", [pedro.id], luisC);
  check("Papelera sin el permiso: rechazado", denied(r) && (await row(pedro.id)).trashed_at === null);
  await grant("clients.trash");
  r = await act(C + "trashClient", [pedro.id], luisC);
  check("Papelera con el permiso: lo manda", r.value?.error === null && (await row(pedro.id)).trashed_at !== null, JSON.stringify(r.value));
  const hides = (await svc.from("client_hides").select("action").eq("client_id", pedro.id)).data ?? [];
  check("Y queda en el registro de la papelera", hides.some((h) => h.action === "trashed"), JSON.stringify(hides));
  r = await act(C + "hideClientPermanently", [pedro.id], luisC);
  check("Ocultar para siempre: solo el dueño, aun con «papelera»", denied(r) && (await row(pedro.id)).deleted_at === null, JSON.stringify(r.value));
  r = await act(C + "restoreClient", [pedro.id], luisC);
  check("Restaurar con el permiso", r.value?.error === null && (await row(pedro.id)).trashed_at === null, JSON.stringify(r.value));

  await grant("clients.whatsapp_off");
  r = await act(C + "setClientWhatsappNotices", [pedro.id, true], luisC);
  check("Activar avisos teniendo solo «Desactivar»: rechazado", denied(r), JSON.stringify(r.value));
  const rawOn = await asLuis.rpc("record_owner_declared_whatsapp_consent", { p_client_id: pedro.id, p_owner_id: marta.id, p_consent_text: "x", p_source: "owner_client_profile" });
  check("Y la base también lo rechaza si se la llama directo", rawOn.data !== true, JSON.stringify(rawOn.data ?? rawOn.error?.code));
  await grant("clients.whatsapp_on");
  r = await act(C + "setClientWhatsappNotices", [pedro.id, true], luisC);
  check("Activar avisos con el permiso", r.value?.error === null, JSON.stringify(r.value));
  r = await act(C + "setClientWhatsappNotices", [pedro.id, false], luisC);
  check("Desactivar teniendo solo «Activar»: rechazado", denied(r), JSON.stringify(r.value));
  await grant("clients.whatsapp_off");
  r = await act(C + "setClientWhatsappNotices", [pedro.id, false], luisC);
  check("Desactivar con el permiso", r.value?.error === null, JSON.stringify(r.value));

  // ── 2. Registering ────────────────────────────────────────────────────────
  const count = async () => (await svc.from("clients").select("id", { count: "exact", head: true }).eq("owner_id", marta.id)).count;
  const alta = (extra = {}) => act(N + "registrarCliente", [form({ name: "Nueva", document_id: String(90000000 + Math.floor(Math.random() * 9e6)), document_type: "V", whatsapp: "584140002222", ...extra })], luisC);
  const before = await count();
  await grant();
  r = await alta();
  check("Registrar cliente sin el permiso: rechazado, nadie nuevo", denied(r) && (await count()) === before, JSON.stringify(r.value));
  await grant("clients.create");
  r = await alta();
  const nid = r.value?.clientId;
  check("Registrar con el permiso: queda en el negocio de Marta", r.value?.ok === true && (await row(nid))?.owner_id === marta.id, JSON.stringify(r.value));
  const n1 = await count();
  r = await alta({ deuda_monto: "50", deuda_moneda: "USD" });
  check("Con deuda antigua y sin «Fiados»: rechazado sin crear al cliente", denied(r) && (await count()) === n1, JSON.stringify(r.value));
  await grant("clients.create", "clients.balance", "catalog.view", "sales.credit");
  r = await alta({ deuda_monto: "50", deuda_moneda: "USD" });
  const debt = r.value?.ok ? (await svc.from("movements").select("amount, created_by, is_old_debt, running_balance").eq("client_id", r.value.clientId).maybeSingle()).data : null;
  check("Con «Fiados»: guarda la deuda a nombre de Luis", Number(debt?.amount) === 50 && debt.created_by === luisId && debt.is_old_debt === true && Number(debt.running_balance) === 50, JSON.stringify(debt ?? r.value));

  // ── 3. Straight to the database, skipping the app ─────────────────────────
  await grant("clients.bad_payer");
  const d1 = await asLuis.from("clients").update({ whatsapp: "584140000666" }).eq("id", ana.id).select("id");
  check("Directo: con «mala paga» no cambia el WhatsApp de Ana", (await row(ana.id)).whatsapp === "584140001111", d1.error?.code ?? `${d1.data?.length} filas`);
  const d2 = await asLuis.from("clients").update({ deleted_at: new Date().toISOString() }).eq("id", ana.id).select("id");
  check("Directo: no oculta a Ana para siempre", (await row(ana.id)).deleted_at === null, d2.error?.code ?? `${d2.data?.length} filas`);
  await grant("clients.edit", "clients.trash", "clients.bad_payer", "clients.create", "sales.credit");
  const d3 = await asLuis.from("clients").update({ owner_id: rival.id }).eq("id", ana.id).select("id");
  check("Directo: no se lleva a Ana a otro negocio", (await row(ana.id)).owner_id === marta.id, d3.error?.code);
  await asLuis.from("clients").delete().eq("id", ana.id);
  check("Directo: no borra la fila de Ana", (await row(ana.id)) !== null);
  const d5 = await asLuis.from("movements").insert({ client_id: ana.id, created_by: luisId, type: "payment", amount: 10, currency: "USD", source: "manual" });
  check("Directo: todavía no escribe abonos (siguiente bloque)", Boolean(d5.error), d5.error?.code);
  await asLuis.from("clients").update({ name: "Robado" }).eq("id", foreign.id);
  check("Directo: no toca al cliente de otro negocio", (await row(foreign.id)).name === "Ajeno");
  r = await act(C + "trashClient", [foreign.id], luisC);
  check("Por la app: tampoco al de otro negocio", (await row(foreign.id)).trashed_at === null, JSON.stringify(r.value));

  // ── 4. Marta keeps doing everything ───────────────────────────────────────
  r = await act(C + "flagClient", [{ error: null, success: false }, form({ client_id: pedro.id, reason: "x" })], martaC, "/clients");
  const r2 = await act(C + "unflagClient", [pedro.id], martaC, "/clients");
  const r3 = await act(C + "trashClient", [pedro.id], martaC, "/clients");
  const r4 = await act(C + "hideClientPermanently", [pedro.id], martaC, "/clients");
  check("Marta marca, quita, manda a la papelera y oculta para siempre",
    r.value?.success === true && r2.value?.error === null && r3.value?.error === null && r4.value?.error === null && (await row(pedro.id)).deleted_at !== null,
    JSON.stringify([r.value, r2.value, r3.value, r4.value]));
  r = await act(N + "registrarCliente", [form({ name: "De Marta", document_id: "91234567", document_type: "V", whatsapp: "", deuda_monto: "20", deuda_moneda: "EUR" })], martaC, "/clients");
  check("Marta registra un cliente con deuda antigua", r.value?.ok === true, JSON.stringify(r.value));

  // ── 5. Removed: the next action already fails ─────────────────────────────
  await svc.from("business_members").update({ status: "removed", removed_at: new Date().toISOString() }).eq("id", luis.id);
  r = await act(C + "flagClient", [{ error: null, success: false }, form({ client_id: ana.id, reason: "x" })], luisC);
  check("Luis quitado del equipo: su siguiente acción no hace nada", (await row(ana.id)).is_flagged === false, JSON.stringify(r.value));
} catch (e) {
  check("La suite llegó al final", false, e.message);
} finally {
  for (const id of users) {
    await svc.from("business_members").delete().or(`owner_id.eq.${id},user_id.eq.${id}`);
    await svc.from("business_job_titles").delete().eq("owner_id", id);
    await svc.from("clients").delete().eq("owner_id", id);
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
