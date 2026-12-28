// qa:miembros-pantallas -- PL-52 phase 0, decision D32 (2026-12-11), DEV only.
//
// Phase 0 moves every screen and read route to the business id
// (`ctx.ownerId`) and, until phase 2 gives each one its permission, closes all
// of them to employees (`requirePageContext` in lib/auth/session-context.ts).
// qa:miembros-cimientos proves that in the database; this proves it in the
// running app, through real cookies, because the worst case of phase 0 is not
// in SQL: it is a screen that reads with the business id and draws the
// owner's clients for her cashier.
//
// What it proves, against a server started from this checkout:
//   - the owner still reaches every screen and download, with her data in it
//     (the positive control: a door that refuses everyone proves nothing);
//   - an active employee gets "not found" on every one of them, and the HTML
//     that reaches his phone carries NONE of the owner's data;
//   - the report downloads answer an employee 404;
//   - a suspended employee is refused the same way.
//
//   QA_BASE_URL=http://localhost:3103 npm run qa:miembros-pantallas
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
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
// Kept outside the repo so a run that dies before cleanup leaves its ids on disk.
const IDS = join(tmpdir(), "sevenz-qa-miembros-pantallas.json");
const users = [];
const stamp = Date.now().toString().slice(-6);
// A name that exists nowhere else, so finding it in a page is proof of a leak.
const SECRET_NAME = `Clienta Secreta ${stamp}`;

function remember(id) { users.push(id); writeFileSync(IDS, JSON.stringify(users)); }

// The cookie the app itself writes (pattern of scripts/ayuda/daemon.mjs).
async function cookieFor(email) {
  const login = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { data: lk, error: el } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  if (el) throw el;
  const { data: s, error } = await login.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
  if (error) throw error;
  const v = "base64-" + Buffer.from(JSON.stringify(s.session), "utf8").toString("base64url");
  const MAX = 3180;
  const parts = v.length <= MAX
    ? [[`sb-${REF}-auth-token`, v]]
    : Array.from({ length: Math.ceil(v.length / MAX) }, (_, i) => [`sb-${REF}-auth-token.${i}`, v.slice(i * MAX, (i + 1) * MAX)]);
  // The marker the proxy writes after a sign-in, so it is not set again on every request.
  return [...parts.map(([n, val]) => `${n}=${val}`), "sz_signed_in=1"].join("; ");
}

async function get(path, cookie) {
  const r = await fetch(BASE + path, { headers: { cookie }, redirect: "manual" });
  const t = await r.text();
  // `notFound()` inside a streamed page can answer 200; Next always marks it noindex.
  const notFound = r.status === 404 || /name="robots" content="noindex"/.test(t);
  return { status: r.status, notFound, leak: t.includes(SECRET_NAME), location: r.headers.get("location") };
}

const rows = [];
function check(test, ok, note = "") {
  rows.push({ test, ok, note });
  console.log(`${ok ? "✅" : "❌"} ${test}${note ? ` · ${note}` : ""}`);
}

try {
  try { await fetch(BASE + "/login", { redirect: "manual" }); }
  catch { console.error(`No hay servidor en ${BASE}. Arráncalo desde esta copia y pon QA_BASE_URL.`); process.exit(1); }
  const { data: ledger } = await svc.from("schema_migrations").select("key").eq("key", "262_business_members_foundations");
  if (!ledger?.length) { console.error("La 262 no está en DEV: córrela primero."); process.exit(1); }

  // The owner, with one client whose name only this run knows.
  const aEmail = `zz-pantallas-duena-${stamp}@sevenz-qa.test`;
  const { data: a, error: ea } = await svc.auth.admin.createUser({
    email: aEmail, email_confirm: true,
    user_metadata: { business_name: `ZZ Pantallas ${stamp}`, country: "VE", first_name: "Marta" },
  });
  if (ea) throw ea;
  remember(a.user.id);
  const { data: cli, error: ec } = await svc.from("clients")
    .insert({ owner_id: a.user.id, name: SECRET_NAME }).select("id").single();
  if (ec) throw ec;

  // The employee, through the phase 1 order: team row, then the invite with its key.
  const mEmail = `zz-pantallas-cajero-${stamp}@sevenz-qa.test`;
  const { data: row, error: er } = await svc.from("business_members").insert({
    owner_id: a.user.id, first_name: "Luis", last_name: "Herrera", email: mEmail, status: "invited",
  }).select("id, invite_key").single();
  if (er) throw er;
  const { data: inv, error: ei } = await svc.auth.admin.generateLink({
    type: "invite", email: mEmail, options: { data: { sevenz_invite_key: row.invite_key } },
  });
  if (ei) throw ei;
  remember(inv.user.id);
  // Every permission he could ever have: phase 0 must refuse him anyway.
  const { error: eu } = await svc.from("business_members").update({
    status: "active", activated_at: new Date().toISOString(),
    permissions: ["clients.view", "clients.balance", "sales.view_all", "reports.view", "reports.download"],
  }).eq("id", row.id);
  if (eu) throw eu;

  const ownerCookie = await cookieFor(aEmail);
  const memberCookie = await cookieFor(mEmail);

  const screens = [
    "/dashboard", "/clients", `/clients/${cli.id}`, "/reportes", "/malas-pagas", "/papelera",
    "/productos", "/productos/ordenes", "/productos/promociones", "/apartados", "/profile",
    "/profile/datos", "/profile/metodos-de-pago", "/profile/tasa-y-decimales", "/profile/notificaciones",
    "/profile/codigos-de-barras", "/profile/seguridad",
    "/import", "/ventas/nueva", "/clients/nuevo", "/productos/nuevo", "/productos/personalizar",
    `/abonos/nuevo?cliente=${cli.id}`,
  ];
  const downloads = [
    "/api/reportes/movimientos", "/api/reportes/cierre?que=dia", "/api/reportes/catalogo?que=inventario",
    "/api/reportes/asistente",
  ];

  // The owner first: if she cannot get in, the employee's refusals mean nothing.
  for (const p of screens) {
    const r = await get(p, ownerCookie);
    check(`Dueña: ${p} abre`, r.status === 200 && !r.notFound, `HTTP ${r.status}${r.location ? ` → ${r.location}` : ""}`);
  }
  const ownerClient = await get(`/clients/${cli.id}`, ownerCookie);
  check("Dueña: su cliente sale en su ficha", ownerClient.leak);
  for (const p of downloads) {
    const r = await get(p, ownerCookie);
    // A brand-new business has nothing to export, so 303 to /reportes?export=error
    // is the normal answer; what would mean "refused" is 401, 404 or /login.
    const refused = r.status === 404 || r.status === 401 || (r.location ?? "").includes("/login");
    check(`Dueña: ${p} la deja pasar`, !refused, `HTTP ${r.status}${r.location ? ` → ${r.location.replace(BASE, "")}` : ""}`);
  }

  for (const p of screens) {
    const r = await get(p, memberCookie);
    // Phase 0 answered 404. Since phase 1 (2026-12-17) an employee is sent to
    // his own screens under /equipo instead: closed either way, and the
    // leak check below is what proves no owner data came along.
    const closed = r.notFound || (r.status >= 300 && r.status < 400 && (r.location ?? "").startsWith("/equipo/"));
    check(`Empleado: ${p} cerrada`, closed, `HTTP ${r.status}${r.location ? ` → ${r.location}` : ""}`);
    check(`Empleado: ${p} sin datos de la dueña en el HTML`, !r.leak);
  }
  for (const p of downloads) {
    const r = await get(p, memberCookie);
    check(`Empleado: ${p} responde 404`, r.status === 404, `HTTP ${r.status}`);
  }

  // Suspended: still refused (and the database already shows him nothing).
  await svc.from("business_members").update({ status: "suspended" }).eq("id", row.id);
  for (const p of ["/dashboard", `/clients/${cli.id}`]) {
    const r = await get(p, memberCookie);
    check(`Suspendido: ${p} sin datos de la dueña`, !r.leak && (r.notFound || r.status === 307 || r.status === 303), `HTTP ${r.status}${r.location ? ` → ${r.location}` : ""}`);
  }
} finally {
  for (const id of users) {
    await svc.from("business_members").delete().or(`owner_id.eq.${id},user_id.eq.${id}`);
    await svc.from("clients").delete().eq("owner_id", id);
    await svc.from("product_categories").delete().eq("owner_id", id);
    for (const t of ["subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error) console.log("limpieza", id, error.message);
  }
  console.log("limpieza: ok");
}
const failed = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - failed}/${rows.length} pasan`);
process.exitCode = rows.length && !failed ? 0 : 1;
