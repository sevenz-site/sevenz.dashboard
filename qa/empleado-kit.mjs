// The shared part of the suites that act as an EMPLOYEE (PL-52), against DEV only
// (vzqppwrwnmlbrxizskdh): throwaway accounts, their real sessions, and a server action called the
// way the browser calls it. Extracted from qa/permisos-registrar.mjs, which keeps its own copy.
//
// Import it from a suite inside qa/: each one names its accounts after its own file, and has to
// call cleanUp() in its finally.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
const require = createRequire(process.cwd() + "/package.json");
const { createClient } = require("@supabase/supabase-js");

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
export const REF = "vzqppwrwnmlbrxizskdh";
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes(REF)) { console.error("NO ES DEV: me niego a correr"); process.exit(1); }
export const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const SUITE = basename(process.argv[1] ?? "suite", ".mjs");
const TAG = SUITE.replace(/[^a-z]/g, "").slice(0, 12);
const users = [];
const IDS = join(tmpdir(), `sevenz-qa-${SUITE}.json`);
const stamp = Date.now().toString().slice(-6);
const remember = (id) => { users.push(id); writeFileSync(IDS, JSON.stringify(users)); };

export const rows = [];
export function check(test, ok, note = "") {
  rows.push({ test, ok, note });
  console.log(`${ok ? "✅" : "❌"} ${test}${note ? ` · ${note}` : ""}`);
}

export async function session(email) {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { data: lk, error: el } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  if (el) throw el;
  const { data: s, error } = await c.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
  if (error) throw error;
  return s.session;
}
export function cookieOf(s) {
  const v = "base64-" + Buffer.from(JSON.stringify(s), "utf8").toString("base64url");
  const MAX = 3180;
  const parts = v.length <= MAX
    ? [[`sb-${REF}-auth-token`, v]]
    : Array.from({ length: Math.ceil(v.length / MAX) }, (_, i) => [`sb-${REF}-auth-token.${i}`, v.slice(i * MAX, (i + 1) * MAX)]);
  return [...parts.map(([n, val]) => `${n}=${val}`), "sz_signed_in=1"].join("; ");
}
export function asUser(s) {
  return createClient(URL_, ANON, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${s.access_token}` } } });
}
export async function get(path, cookie) {
  const r = await fetch(BASE + path, { headers: cookie ? { cookie } : {}, redirect: "manual" });
  // React separates adjacent text pieces with <!-- --> in server HTML, so
  // «{live} de {cap}» arrives as «2<!-- --> de <!-- -->2». Read it as shown.
  const t = (await r.text()).replace(/<!-- -->/g, "");
  const notFound = r.status === 404 || /name="robots" content="noindex"/.test(t);
  return { status: r.status, notFound, text: t, location: (r.headers.get("location") ?? "").replace(BASE, "") };
}
// A redirect from a server component streams as 200 with a meta refresh / NEXT_REDIRECT marker.
export function landed(r) {
  if (r.location) return r.location;
  const m = r.text.match(/NEXT_REDIRECT;(?:replace|push);([^;"\\]+);/);
  return m ? m[1] : null;
}

export async function newOwner(tag) {
  const email = `zz-${TAG}-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: `ZZ ${TAG} ${tag} ${stamp}`, country: "VE", first_name: "Marta", last_name: "González" },
  });
  if (error) throw error;
  remember(data.user.id);
  return { id: data.user.id, email };
}
// Like the admin's plan change (058/062): the subscription takes the plan's
// limits along with its code. Changing only plan_code would leave the copy
// made at signup (team_members 0) in charge.
export async function setPlan(ownerId, estado, plan) {
  const { data: p } = await svc.from("plans").select("limites").eq("code", plan).single();
  const patch = { estado, plan_code: plan, limites: p.limites };
  if (estado === "demo") patch.demo_termina_el = new Date(Date.now() + 30 * 86400000).toISOString();
  const { error } = await svc.from("subscriptions").update(patch).eq("owner_id", ownerId);
  if (error) throw error;
}
export async function addMember(ownerId, first, status = "invited") {
  const email = `zz-${TAG}-${first.toLowerCase()}-${stamp}-${randomBytes(2).toString("hex")}@sevenz-qa.test`;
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
export function actionId(key) {
  if (!existsSync(MANIFEST)) return null;
  const m = JSON.parse(readFileSync(MANIFEST, "utf8")).node;
  return Object.entries(m).find(([, v]) => `${v.filename}#${v.exportedName}`.replace(/\\/g, "/") === key)?.[0] ?? null;
}
export function valorDeLaAccion(texto) {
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

export async function act(key, args, cookie, page = "/equipo/perfil") {
  const id = actionId(key);
  if (!id) throw new Error(`acción no compilada: ${key}`);
  const body = await encodeReply(args);
  const headers = { "next-action": id, accept: "text/x-component", origin: BASE, cookie };
  if (typeof body === "string") headers["content-type"] = "text/plain;charset=UTF-8";
  const r = await fetch(BASE + page, { method: "POST", headers, body, redirect: "manual" });
  const text = await r.text();
  return { status: r.status, value: valorDeLaAccion(text), text };
}

// Everything the suite created, by id: the accounts it made and what hangs from them.
export async function cleanUp() {
  for (const id of users) {
    await svc.from("business_members").delete().or(`owner_id.eq.${id},user_id.eq.${id}`);
    await svc.from("business_job_titles").delete().eq("owner_id", id);
    const { data: cs } = await svc.from("clients").select("id").eq("owner_id", id);
    for (const t of ["sale_returns", "sale_deletions", "movement_deletions"]) await svc.from(t).delete().eq("owner_id", id);
    if (cs?.length) await svc.from("movements").delete().in("client_id", cs.map((c) => c.id));
    for (const t of ["sales", "layaways", "catalog_orders", "promotions", "stock_alerts", "products", "clients"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("product_categories").delete().eq("owner_id", id);
    for (const t of ["subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error && error.status !== 404) console.log("limpieza", id, error.message);
  }
  console.log("limpieza: ok");
}

export function finish() {
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - failed}/${rows.length} pasan`);
  process.exitCode = rows.length && !failed ? 0 : 1;
}
