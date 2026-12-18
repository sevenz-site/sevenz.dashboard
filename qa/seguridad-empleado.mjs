// PL-52, D8 against DEV (vzqppwrwnmlbrxizskdh): the security of an EMPLOYEE'S own
// account (migration 276). His number and his second factor are his, never the
// owner's; «No fui yo» closes his account and not hers; deleting the business
// takes his login. Needs the dev server: QA_BASE_URL, default localhost:3000.
// Sends nothing: the functions are called directly, never the WhatsApp sender.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash, randomBytes } from "node:crypto";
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
const IDS = join(tmpdir(), "sevenz-qa-seguridad-empleado.json");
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
  const email = `zz-segemp-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: `ZZ SegEmp ${tag} ${stamp}`, country: "VE", first_name: "Marta", last_name: "González" },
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
  const email = `zz-segemp-${first.toLowerCase()}-${stamp}-${randomBytes(2).toString("hex")}@sevenz-qa.test`;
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
const statuses = async (ownerId) => {
  const { data } = await svc.from("business_members").select("first_name, status, suspended_from").eq("owner_id", ownerId).order("first_name");
  return Object.fromEntries((data ?? []).map((r) => [r.first_name, r.suspended_from ? `${r.status}<${r.suspended_from}` : r.status]));
};

const sha = (v) => createHash("sha256").update(v).digest("hex");
const DEVICE = sha("aparato-de-luis");
const TABLES = ["owner_devices", "owner_device_places", "owner_security_tokens", "owner_security_state", "owner_login_codes"];

try {
  const { error: missing } = await svc.rpc("security_account", { p_id: "00000000-0000-0000-0000-000000000000" });
  if (missing) throw new Error("La 276 no está en DEV: " + missing.message);

  const marta = await newOwner("marta");
  await setPlan(marta.id, "activa", "pro");
  await svc.from("owners").update({ whatsapp: "584140000001" }).eq("id", marta.id);
  const luis = await addMember(marta.id, "Luis", "active");
  const luisId = (await svc.from("business_members").select("user_id").eq("id", luis.id).single()).data.user_id;
  await svc.from("business_members").update({ whatsapp: "+58 414-000.00.02" }).eq("id", luis.id);

  // ── 1. Whose account it is ────────────────────────────────────────────────
  const aMarta = (await svc.rpc("security_account", { p_id: marta.id })).data?.[0];
  check("Marta: es la dueña, con su número y su negocio", aMarta?.is_owner === true && aMarta.business_owner_id === marta.id && aMarta.whatsapp === "584140000001", JSON.stringify(aMarta));
  const aLuis = (await svc.rpc("security_account", { p_id: luisId })).data?.[0];
  check("Luis: su propio número en solo dígitos, país y negocio de Marta",
    aLuis?.is_owner === false && aLuis.business_owner_id === marta.id && aLuis.whatsapp === "584140000002" && aLuis.country === "VE" && aLuis.email === luis.email, JSON.stringify(aLuis));
  const nobody = await svc.rpc("security_account", { p_id: "00000000-0000-0000-0000-000000000000" });
  check("Un id que no es de nadie no devuelve cuenta", (nobody.data ?? []).length === 0);

  // ── 2. A new device ───────────────────────────────────────────────────────
  const d1 = (await svc.rpc("register_login_device", { p_owner_id: luisId, p_device_hash: DEVICE, p_browser: "chrome-android", p_country: "VE", p_city: "Caracas" })).data;
  check("Luis, primer aparato: se guarda y el aviso iría a SU número", d1?.ok && d1.first_ever && d1.whatsapp === "584140000002" && d1.email === luis.email, JSON.stringify(d1));
  const d2 = (await svc.rpc("register_login_device", { p_owner_id: luisId, p_device_hash: sha("otro"), p_browser: "firefox", p_country: "CO", p_city: "Cali" })).data;
  check("Luis, otro aparato en otra ciudad: no se reconoce", d2?.ok && d2.known === false && d2.first_ever === false);
  const martaDevices = await svc.from("owner_devices").select("id", { count: "exact", head: true }).eq("owner_id", marta.id);
  check("Los aparatos de Luis no quedan en la cuenta de Marta", martaDevices.count === 0, `${martaDevices.count}`);

  // ── 3. Two steps ──────────────────────────────────────────────────────────
  const g0 = (await svc.rpc("second_factor_gate", { p_email: luis.email.toUpperCase(), p_device_hash: DEVICE })).data;
  check("Entrada de Luis: lo encuentra por su correo, sin dos pasos todavía", g0?.found && g0.owner_id === luisId && g0.second_factor === false && g0.device_known === true, JSON.stringify(g0));
  const on = await svc.rpc("set_second_factor", { p_owner_id: luisId, p_enabled: true });
  const g1 = (await svc.rpc("second_factor_gate", { p_email: luis.email, p_device_hash: sha("nuevo") })).data;
  check("Dos pasos activada por Luis: un aparato nuevo la pide", !on.error && g1?.second_factor === true && g1.device_known === false && g1.whatsapp === "584140000002", on.error?.message ?? JSON.stringify(g1));
  const gm = (await svc.rpc("second_factor_gate", { p_email: marta.email, p_device_hash: null })).data;
  check("La de Marta sigue desactivada: cada uno la suya", gm?.found && gm.owner_id === marta.id && gm.second_factor === false);
  const ticket = sha("ticket:" + randomBytes(8).toString("hex"));
  const made = await svc.rpc("create_login_code", { p_owner_id: luisId, p_purpose: "login", p_code_hash: sha(`482913:${luisId}`), p_channel: "whatsapp", p_target: "584140000002", p_ticket_hash: ticket, p_ttl_minutes: 10 });
  check("Se le puede crear un código a un empleado", !made.error && made.data?.ok === true, made.error?.message ?? JSON.stringify(made.data));

  // ── 4. Over HTTP: what Luis sees ──────────────────────────────────────────
  const luisS = await session(luis.email);
  const mine = await get("/equipo/perfil", cookieOf(luisS));
  const want = ["WhatsApp de la cuenta", "+584140000002", "Verificación en dos pasos", "Activa", "Desactivar"];
  check("«Mi perfil» de Luis: su número y su verificación activa", want.every((x) => mine.text.includes(x)), want.filter((x) => !mine.text.includes(x)).join(" | "));
  check("«Mi perfil» de Luis: el número de Marta no llega en el HTML", !mine.text.includes("584140000001"));

  // ── 5. The session cannot reach any of it ─────────────────────────────────
  const asLuis = asUser(luisS);
  const refused = [];
  for (const t of TABLES) { const r = await asLuis.from(t).select("owner_id").limit(1); refused.push(Boolean(r.error)); }
  check("La sesión de Luis no lee ninguna tabla de seguridad", refused.every(Boolean), refused.join(","));
  const acc = await asLuis.rpc("security_account", { p_id: marta.id });
  check("La sesión de Luis no puede preguntar por la cuenta de Marta", Boolean(acc.error), acc.error?.code);
  const num = await asLuis.from("business_members").update({ whatsapp: "584149999999" }).eq("id", luis.id).select("id");
  const still = (await svc.from("business_members").select("whatsapp").eq("id", luis.id).single()).data.whatsapp;
  check("La sesión de Luis no cambia su número sin pasar por el código", still !== "584149999999", num.error?.code ?? `${num.data?.length} filas`);

  // ── 6. «No fui yo» ────────────────────────────────────────────────────────
  const tok = sha("no-fui-yo-" + stamp);
  const mk = await svc.rpc("create_not_me_token", { p_owner_id: luisId, p_token_hash: tok, p_ttl_hours: 1 });
  const martaS = await session(marta.email);
  const used = (await svc.rpc("consume_not_me_token", { p_token_hash: tok })).data;
  check("«No fui yo» de Luis: cierra su cuenta y devuelve su correo", !mk.error && used?.ok && used.owner_id === luisId && used.email === luis.email, mk.error?.message ?? JSON.stringify(used));
  const martaOk = await asUser(martaS).auth.getUser(martaS.access_token);
  check("«No fui yo» de Luis no toca la sesión de Marta", martaOk.data?.user?.id === marta.id, martaOk.error?.message);
  const luis2 = await session(luis.email);
  const blocked = await get("/equipo/perfil", cookieOf(luis2));
  check("Hasta cambiar la clave, «Mi perfil» lo manda a «elige una contraseña nueva» sin ningún dato",
    landed(blocked) === "/cuenta/clave-nueva" && !blocked.text.includes("584140000002"), `${blocked.status} → ${landed(blocked)}`);
  const gate = await get("/cuenta/clave-nueva", cookieOf(luis2));
  check("Y esa pantalla es la única que se ve", gate.text.includes("elige una contraseña nueva") && !gate.text.includes("584140000002"), `${gate.status}`);
  // The owner's app had the same door with the data underneath (found 2026-12-18).
  const { data: secret } = await svc.from("clients").insert({ owner_id: marta.id, name: "ZzClienteSecreto", document_country: "VE" }).select("id").single();
  await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", marta.id);
  const martaDoors = ["/clients", `/clients/${secret.id}`, "/dashboard"];
  const openDoor = await get("/clients", cookieOf(martaS));
  check("Control: sin bloqueo, Marta ve a su cliente", openDoor.text.includes("ZzClienteSecreto"));
  await svc.from("owner_security_state").upsert({ owner_id: marta.id, must_reset_password: true, reason: "not_me" });
  const leaks = [];
  for (const p of martaDoors) {
    const full = await get(p, cookieOf(martaS));
    const soft = await (await fetch(BASE + p, { headers: { cookie: cookieOf(martaS), rsc: "1" }, redirect: "manual" })).text();
    if (landed(full) !== "/cuenta/clave-nueva" || full.text.includes("ZzClienteSecreto") || soft.includes("ZzClienteSecreto")) leaks.push(p);
  }
  check("Cuenta de la dueña bloqueada: ninguna pantalla lleva a su cliente, ni al navegar", leaks.length === 0, leaks.join(" "));
  await svc.rpc("clear_must_reset_password", { p_owner_id: marta.id });
  await svc.rpc("clear_must_reset_password", { p_owner_id: luisId });
  const back = await get("/equipo/perfil", cookieOf(luis2));
  check("Con la clave nueva, vuelve a su perfil", back.text.includes("WhatsApp de la cuenta"));

  // ── 7. The trial ended: its own words ─────────────────────────────────────
  await svc.from("subscriptions").update({ estado: "demo", demo_termina_el: new Date(Date.now() - 3600000).toISOString() }).eq("owner_id", marta.id);
  const paused = await get("/equipo/sin-acceso", cookieOf(luis2));
  check("Prueba vencida: «La prueba gratis de … terminó», no «tiene que elegir»", paused.text.includes("La prueba gratis de") && paused.text.includes("terminó") && !paused.text.includes("tiene que elegir"), `${paused.status} → ${landed(paused)}`);

  // ── 8. Deleting Marta's account takes Luis's login ────────────────────────
  const { data: req, error: er } = await svc.from("account_deletion_requests").insert({
    owner_id: marta.id, source: "app", scheduled_for: new Date(Date.now() - 60000).toISOString(),
  }).select("id").single();
  if (er) check("Eliminar la cuenta de Marta", false, `no probado: ${er.message}`);
  else {
    await svc.rpc("register_login_device", { p_owner_id: marta.id, p_device_hash: sha("marta"), p_browser: "chrome", p_country: "VE", p_city: "Caracas" });
    const purge = await svc.rpc("admin_purge_account", { p_request_id: req.id, p_admin: "qa" });
    check("Eliminar la cuenta de Marta borra también el acceso de Luis", purge.data?.ok === true && purge.data.deleted?.employee_logins === 1, purge.error?.message ?? JSON.stringify(purge.data));
    const gone = await svc.auth.admin.getUserById(luisId);
    check("Luis ya no existe como usuario", !gone.data?.user);
    const left = await svc.rpc("admin_account_leftovers", { p_owner_id: marta.id });
    check("No queda nada de Marta fuera de lo que se conserva", JSON.stringify(left.data) === "{}", JSON.stringify(left.data));
    await svc.from("account_deletion_requests").delete().eq("id", req.id);
  }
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
