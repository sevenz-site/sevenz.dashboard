// PL-52 phase 1 against DEV: the team cap per plan, what a plan change does to
// the team (D2, D29), the pick of who stays, and the screens each person lands
// on (owner, active employee, removed, no plan, the invitation link).
//
// Runs as the service role for the setup and checks the screens with REAL
// sessions of the owner and of the employee (CLAUDE.md: a qa/ script that only
// uses the service key cannot see what the person sees).
//
//   QA_BASE_URL=http://127.0.0.1:3103 npm run qa:equipo-fase1
//
// Creates its own owners and employees (addresses on the reserved .test
// domain, which the app never mails) and deletes them by id at the end.

import { readFileSync, writeFileSync } from "node:fs";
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
const IDS = join(tmpdir(), "sevenz-qa-equipo-fase1.json");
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
  const email = `zz-equipo-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: `ZZ Equipo ${tag} ${stamp}`, country: "VE", first_name: "Marta", last_name: "González" },
  });
  if (error) throw error;
  remember(data.user.id);
  // Since the welcome carousel (2026-12-22) a new owner sees it instead of every screen, so
  // the owner's screen checks of this suite read the carousel. Found on 2026-12-28.
  const { error: e2 } = await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", data.user.id);
  if (e2) throw e2;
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
  const email = `zz-equipo-${first.toLowerCase()}-${stamp}-${randomBytes(2).toString("hex")}@sevenz-qa.test`;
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
// Which of the expected sentences a page lacks, for the note of a failed row.
const lacks = (text, parts) => parts.filter((x) => !text.includes(x)).join(" | ");
const cap = async (id) => (await svc.rpc("team_cap", { p_owner: id })).data;

try {
  try { await fetch(BASE + "/login", { redirect: "manual" }); }
  catch { console.error(`No hay servidor en ${BASE}. Arráncalo desde esta copia y pon QA_BASE_URL.`); process.exit(1); }
  const { data: ledger } = await svc.from("schema_migrations").select("key").eq("key", "275_team_cap_and_invitations");
  if (!ledger?.length) { console.error("La 275 no está en DEV: córrela primero."); process.exit(1); }

  // ── 1. The cap per plan ──────────────────────────────────────────────────
  const a = await newOwner("a");
  check("Tope: prueba gratis = 2", (await cap(a.id)) === 2);
  await setPlan(a.id, "activa", "pro");
  check("Tope: Pro = 2", (await cap(a.id)) === 2);
  await setPlan(a.id, "activa", "max");
  check("Tope: Max = 10", (await cap(a.id)) === 10);
  await setPlan(a.id, "activa", "free");
  check("Tope: gratis = 0", (await cap(a.id)) === 0);
  await setPlan(a.id, "activa", "pro");

  // ── 2. Nobody past the cap ───────────────────────────────────────────────
  const luis = await addMember(a.id, "Luis", "active");
  const ana = await addMember(a.id, "Ana");
  const third = await addMember(a.id, "Carlos");
  check("Tope: la tercera invitación en Pro se rechaza", Boolean(third.error) && third.error.code === "SZ102", third.error?.message ?? "entró");

  // ── 3. Down from Max: everybody out until the owner picks (D2) ──────────
  await setPlan(a.id, "activa", "max");
  const carlos = await addMember(a.id, "Carlos", "active");
  check("Max: entra la tercera persona", !carlos.error, carlos.error?.message ?? "");
  await setPlan(a.id, "activa", "pro");
  let st = await statuses(a.id);
  check("Bajar a Pro con 3: los 3 quedan sin acceso, cada uno con lo que era",
    st.Luis === "suspended<active" && st.Ana === "suspended<invited" && st.Carlos === "suspended<active", JSON.stringify(st));

  // An employee without access sees «en pausa», and the business's data is closed to him.
  const luisS = await session(luis.email);
  const ctxLuis = await asUser(luisS).rpc("my_session_context");
  check("Luis suspendido: su sesión no pertenece a ningún negocio", !ctxLuis.error && (ctxLuis.data ?? []).length === 0, ctxLuis.error?.message ?? "");
  const memLuis = await asUser(luisS).rpc("my_membership");
  check("Luis suspendido: my_membership dice no_plan", memLuis.data?.[0]?.access === "no_plan", JSON.stringify(memLuis.data?.[0]?.access));
  const r9c = await get("/dashboard", cookieOf(luisS));
  check("Luis suspendido: /dashboard lo lleva a «Tu acceso está en pausa»", landed(r9c) === "/equipo/sin-acceso", `${r9c.status} → ${landed(r9c)}`);
  const p9c = await get("/equipo/sin-acceso", cookieOf(luisS));
  check("Luis suspendido: la pantalla 9c sale con el negocio y la dueña",
    p9c.status === 200 && p9c.text.includes("Tu acceso está en pausa") && p9c.text.includes(`ZZ Equipo a ${stamp}`) && p9c.text.includes("Marta"));

  // ── 4. The pick (frame 9) ────────────────────────────────────────────────
  const tooMany = await svc.rpc("choose_team_after_plan_change", { p_owner: a.id, p_members: [luis.id, ana.id, carlos.id] });
  check("Elegir 3 en Pro se rechaza entero", tooMany.error?.code === "SZ102", tooMany.error?.message ?? "pasó");
  const pick = await svc.rpc("choose_team_after_plan_change", { p_owner: a.id, p_members: [luis.id, ana.id] });
  st = await statuses(a.id);
  check("Elegir a Luis y Ana: vuelven como eran, Carlos sigue fuera",
    !pick.error && st.Luis === "active" && st.Ana === "invited" && st.Carlos === "suspended<active", JSON.stringify(st));

  // ── 5. Back to Max: everybody fits, everybody back by themselves (D29) ──
  await setPlan(a.id, "activa", "max");
  st = await statuses(a.id);
  check("Volver a Max: Carlos vuelve solo", st.Carlos === "active" && st.Luis === "active" && st.Ana === "invited", JSON.stringify(st));
  await setPlan(a.id, "activa", "pro");
  await svc.rpc("choose_team_after_plan_change", { p_owner: a.id, p_members: [luis.id, ana.id] });

  // ── 6. The screens, as the owner ─────────────────────────────────────────
  const aS = await session(a.email);
  const ac = cookieOf(aS);
  const prof = await get("/profile", ac);
  // Since 2026-12-28 Mi negocio is a menu: the team is one row, with its count, opening the list.
  check("Dueña: Mi negocio trae la fila «Equipo y permisos» con «2 de 2 personas»",
    prof.status === 200 && prof.text.includes("Equipo y permisos") && prof.text.includes("2 de 2 personas") && prof.text.includes('href="/profile/equipo"'));
  const list = await get("/profile/equipo", ac);
  const listParts = ["Plan Pro: hasta 2 personas además de ti.", "Activo", "Invitación enviada",
    "Tu equipo está completo: 2 de 2 personas en tu plan Pro."];
  check("Dueña: la lista enseña a Luis activo, a Ana invitada y el tope",
    list.status === 200 && !lacks(list.text, listParts), lacks(list.text, listParts));
  check("Dueña: Carlos sale «Sin acceso»", list.text.includes("Sin acceso"));
  const edit = await get(`/profile/equipo/${luis.id}`, ac);
  check("Dueña: «Editar persona» de Luis abre con su nombre", edit.status === 200 && !edit.notFound && edit.text.includes("Quitar del equipo"));
  const nuevoFull = await get("/profile/equipo/nuevo", ac);
  check("Dueña: con el equipo lleno, «Agregar persona» vuelve a la lista", landed(nuevoFull) === "/profile/equipo", `${nuevoFull.status} → ${landed(nuevoFull)}`);
  const elegir = await get("/profile/equipo/elegir", ac);
  check("Dueña: «Elige quién sigue» abre con Carlos esperando", elegir.status === 200 && elegir.text.includes("Elige quién sigue") && elegir.text.includes("Carlos"));

  // Another owner cannot open her team's people.
  const b = await newOwner("b");
  const bS = await session(b.email);
  const foreign = await get(`/profile/equipo/${luis.id}`, cookieOf(bS));
  check("Otro dueño: la ficha de Luis da 404", foreign.notFound, `HTTP ${foreign.status}`);

  // ── 7. The screens, as the active employee ───────────────────────────────
  const luis2 = await session(luis.email);
  const lc = cookieOf(luis2);
  const dash = await get("/dashboard", lc);
  check("Luis activo: /dashboard lo lleva a «Mi perfil»", landed(dash) === "/equipo/perfil", `${dash.status} → ${landed(dash)}`);
  const teamAsLuis = await get("/profile/equipo", lc);
  check("Luis activo: no entra a «Equipo y permisos» (fase 1: solo la dueña)", landed(teamAsLuis) === "/equipo/perfil", `${teamAsLuis.status} → ${landed(teamAsLuis)}`);
  const perfil = await get("/equipo/perfil", lc);
  check("Luis activo: «Mi perfil» con su negocio y su dueña",
    perfil.status === 200 && perfil.text.includes("Mi perfil") && perfil.text.includes(`ZZ Equipo a ${stamp}`) && perfil.text.includes("Marta"));
  check("Luis activo: «Mi perfil» no trae datos del negocio fuera de su nombre", !perfil.text.includes("Por cobrar"));

  // ── 8. The invitation link, with no session ──────────────────────────────
  const { data: link } = await svc.from("business_member_invite_links").select("token").eq("member_id", ana.id).maybeSingle();
  let token = link?.token;
  if (!token) {
    token = randomBytes(32).toString("base64url");
    await svc.from("business_member_invite_links").upsert({ member_id: ana.id, token });
    await svc.from("business_members").update({ invite_expires_at: new Date(Date.now() + 48 * 3600000).toISOString() }).eq("id", ana.id);
  }
  const open = await get(`/equipo/entrar?t=${token}`);
  const openParts = ["Crea tu contraseña", `ZZ Equipo a ${stamp}`, "Ana Prueba"];
  check("Enlace vigente sin sesión: «Crea tu contraseña» con el negocio y su nombre",
    open.status === 200 && !lacks(open.text, openParts),
    `HTTP ${open.status}${open.location ? ` → ${open.location}` : ""} ${lacks(open.text, openParts)}`);
  const bogus = await get(`/equipo/entrar?t=${randomBytes(32).toString("base64url")}`);
  check("Enlace inventado: «Este enlace ya no sirve», sin nombrar el negocio",
    bogus.status === 200 && bogus.text.includes("Este enlace ya no sirve") && !bogus.text.includes(`ZZ Equipo a ${stamp}`));
  await svc.from("business_members").update({ invite_expires_at: new Date(Date.now() - 60000).toISOString() }).eq("id", ana.id);
  const expired = await get(`/equipo/entrar?t=${token}`);
  check("Enlace vencido: «Este enlace ya no sirve»", expired.text.includes("Este enlace ya no sirve") && !expired.text.includes("Crea tu contraseña"));
  const anonRead = await createClient(URL_, ANON, { auth: { persistSession: false } }).from("business_member_invite_links").select("token");
  check("Nadie sin servidor lee los enlaces", Boolean(anonRead.error) || (anonRead.data ?? []).length === 0, anonRead.error?.code ?? "");
  const ownerRead = await asUser(aS).from("business_member_invite_links").select("token");
  check("Ni la dueña lee los enlaces desde el navegador", Boolean(ownerRead.error) || (ownerRead.data ?? []).length === 0, ownerRead.error?.code ?? "");

  // ── 9. Removed (frame 10) ────────────────────────────────────────────────
  const luis3 = await session(luis.email);
  await svc.from("business_members").update({ status: "removed", removed_at: new Date().toISOString() }).eq("id", luis.id);
  const memGone = await asUser(luis3).rpc("my_membership");
  check("Luis quitado: my_membership dice removed", memGone.data?.[0]?.access === "removed", JSON.stringify(memGone.data?.[0]?.access));
  const out = await get("/dashboard", cookieOf(luis3));
  check("Luis quitado: /dashboard lo lleva a «Ya no formas parte de este equipo»", landed(out) === "/equipo/fuera", `${out.status} → ${landed(out)}`);
  const ends = await svc.rpc("end_member_sessions", { p_user: memGone.data?.[0] ? (await svc.from("business_members").select("user_id").eq("id", luis.id).single()).data.user_id : null });
  const after = await get("/equipo/fuera", cookieOf(luis3));
  check("Luis quitado: tras cerrar sus sesiones, su cookie ya no abre nada", !ends.error && (landed(after) === "/login" || after.status === 307), `${after.status} → ${landed(after)}`);

  // ── 10. The trial ends by the clock: no team, without waiting for the cron ─
  const c = await newOwner("c");
  const pepe = await addMember(c.id, "Pepe", "active");
  await svc.from("subscriptions").update({ demo_termina_el: new Date(Date.now() - 3600000).toISOString() }).eq("owner_id", c.id);
  check("Prueba vencida por reloj: tope 0", (await cap(c.id)) === 0);
  const pepeS = await session(pepe.email);
  const pepeCtx = await asUser(pepeS).rpc("my_session_context");
  check("Prueba vencida: el empleado ya no pertenece al negocio", (pepeCtx.data ?? []).length === 0);
  const cS = await session(c.email);
  const cList = await get("/profile/equipo", cookieOf(cS));
  check("Prueba vencida: la lista dice «Tu prueba gratis terminó» y Pepe «Sin acceso»",
    cList.text.includes("Tu prueba gratis terminó") && cList.text.includes("Sin acceso") && cList.text.includes("Plan gratis: sin equipo."));
} finally {
  for (const id of users) {
    await svc.from("business_members").delete().or(`owner_id.eq.${id},user_id.eq.${id}`);
    await svc.from("business_job_titles").delete().eq("owner_id", id);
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
