// qa:miembros-cimientos -- PL-52 phase 0 (migration 262), DEV only.
//
// Runs with REAL sessions (owner, employee, another owner, anon), never only
// the service role, because what 262 changes is exactly what the service role
// skips: RLS policies (CLAUDE.md, "A qa/ script runs as the service role. The
// owner does not."). What it proves:
//   - an invited employee is tied to their team row and gets no business;
//   - an active employee reads their owner's data and can write nothing;
//   - a suspended employee reads nothing;
//   - the owner reads and writes as before;
//   - another owner and anon see nothing of it;
//   - an owner cannot be put on a team.
//   npm run qa:miembros-cimientos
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
if (!env.NEXT_PUBLIC_SUPABASE_URL.includes("vzqppwrwnmlbrxizskdh")) { console.error("NO ES DEV: me niego a correr"); process.exit(1); }

const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(URL_, ANON, { auth: { persistSession: false } });
// Kept outside the repo so a run that dies before cleanup leaves its ids on disk.
const IDS = join(tmpdir(), "sevenz-qa-miembros-cimientos.json");
const users = [];
const stamp = Date.now().toString().slice(-6);

async function newUser(tag, appMeta) {
  const email = `zz-miembros-${tag}-${stamp}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: `ZZ Miembros ${tag}`, country: "VE", first_name: tag },
    ...(appMeta ? { app_metadata: appMeta } : {}),
  });
  if (error) throw error;
  users.push(data.user.id);
  writeFileSync(IDS, JSON.stringify(users));
  return { id: data.user.id, email };
}

// A session with no password typed (pattern of qa/pedidos.mjs).
async function sessionFor(email) {
  const login = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { data: lk, error: el } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  if (el) throw el;
  const { data, error } = await login.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
  if (error) throw error;
  return createClient(URL_, ANON, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

const rows = [];
function check(test, ok, note = "") {
  rows.push({ test, ok, note });
  console.log(`${ok ? "✅" : "❌"} ${test}${note ? ` · ${note}` : ""}`);
}

try {
  const { data: ledger } = await svc.from("schema_migrations").select("key").eq("key", "262_business_members_foundations");
  if (!ledger?.length) { console.error("La 262 no está en DEV: córrela primero."); process.exit(1); }

  const A = await newUser("duena");
  const B = await newUser("otro");

  // The phase 1 order: the team row first (with its invite_key), then the
  // invite carrying that key. generateLink 'invite' creates the user exactly
  // as inviteUserByEmail does, without sending an email.
  const mEmail = `zz-miembros-cajero-${stamp}@sevenz-qa.test`;
  const { data: mInv, error: em } = await svc.from("business_members").insert({
    owner_id: A.id, first_name: "Luis", last_name: "Herrera", email: mEmail, status: "invited",
  }).select("invite_key").single();
  check("La fila del equipo nace antes que el usuario, con su llave", !em && !!mInv?.invite_key, em?.message ?? "");

  // A stranger who signs up with the invitee's address but no key must NOT
  // join the team. Done on a second waiting row so the real invite below
  // still has a free address.
  const intrusoEmail = `zz-miembros-intruso-${stamp}@sevenz-qa.test`;
  await svc.from("business_members").insert({ owner_id: A.id, first_name: "Ana", last_name: "Rodríguez", email: intrusoEmail, status: "invited" });
  const { data: intr, error: eIn } = await svc.auth.admin.createUser({
    email: intrusoEmail, email_confirm: true, user_metadata: { business_name: "ZZ Intruso", sevenz_invite_key: "00000000-0000-0000-0000-000000000000" },
  });
  if (eIn) throw eIn;
  users.push(intr.user.id);
  writeFileSync(IDS, JSON.stringify(users));
  const { data: intrRow } = await svc.from("business_members").select("user_id").eq("email", intrusoEmail).single();
  const { data: intrOwner } = await svc.from("owners").select("id").eq("id", intr.user.id);
  check("Registrarse con el correo de un invitado, sin su llave, no entra al equipo", intrRow?.user_id === null && intrOwner?.length === 1);

  const { data: inv, error: ei } = await svc.auth.admin.generateLink({ type: "invite", email: mEmail, options: { data: { sevenz_invite_key: mInv.invite_key } } });
  if (ei) throw ei;
  const M = { id: inv.user.id, email: mEmail };
  users.push(M.id);
  writeFileSync(IDS, JSON.stringify(users));

  const { data: mOwner } = await svc.from("owners").select("id").eq("id", M.id);
  const { data: mSub } = await svc.from("subscriptions").select("owner_id").eq("owner_id", M.id);
  check("El empleado nace sin negocio propio", !mOwner?.length && !mSub?.length, `owners ${mOwner?.length ?? "?"}, subscriptions ${mSub?.length ?? "?"}`);
  const { data: mRow } = await svc.from("business_members").select("user_id, invite_key").eq("email", mEmail).single();
  check("Y queda enlazado a su fila del equipo, con la llave gastada", mRow?.user_id === M.id && mRow?.invite_key === null);
  const { data: aOwner } = await svc.from("owners").select("id").eq("id", A.id);
  check("Un registro normal sigue creando su negocio", aOwner?.length === 1);

  // An invite nobody is waiting for keeps creating a business, as before.
  const { data: stray, error: es } = await svc.auth.admin.generateLink({ type: "invite", email: `zz-miembros-suelto-${stamp}@sevenz-qa.test` });
  if (es) throw es;
  users.push(stray.user.id);
  writeFileSync(IDS, JSON.stringify(users));
  const { data: sOwner } = await svc.from("owners").select("id").eq("id", stray.user.id);
  check("Una invitación sin fila esperando sigue creando negocio", sOwner?.length === 1);

  const { data: cli, error: ec } = await svc.from("clients").insert({ owner_id: A.id, name: "ZZ Pedro" }).select("id").single();
  if (ec) throw ec;
  await svc.from("business_members").update({ status: "active" }).eq("user_id", M.id);

  // Since 270 a trial allows 2 people, and Luis and Ana's waiting row fill
  // them: the cap trigger (SZ102) would answer before the one this check is
  // about. Ana's row is done with, so it frees the seat.
  await svc.from("business_members").update({ status: "removed" }).eq("email", intrusoEmail);
  const { error: eb } = await svc.from("business_members").insert({
    owner_id: A.id, user_id: B.id, first_name: "Otro", last_name: "Dueño", email: B.email, status: "active",
  });
  check("Un dueño no puede entrar al equipo de otro", eb?.code === "SZ101", eb ? `${eb.code} ${eb.message}` : "lo aceptó");

  const sA = await sessionFor(A.email);
  const sB = await sessionFor(B.email);
  const sM = await sessionFor(M.email);

  // ── the owner, unchanged ──
  const { data: aCli } = await sA.from("clients").select("id").eq("id", cli.id);
  check("Dueña: lee su cliente", aCli?.length === 1);
  const { data: aNew, error: eaNew } = await sA.from("clients").insert({ owner_id: A.id, name: "ZZ Nuevo de la dueña" }).select("id");
  check("Dueña: crea un cliente", !eaNew && aNew?.length === 1, eaNew?.message ?? "");
  const { data: aUpd } = await sA.from("clients").update({ name: "ZZ Pedro Pérez" }).eq("id", cli.id).select("id");
  check("Dueña: edita su cliente", aUpd?.length === 1);
  const { data: aOwn } = await sA.from("owners").update({ first_name: "duena" }).eq("id", A.id).select("id");
  check("Dueña: edita su negocio", aOwn?.length === 1);
  const { data: aRpc } = await sA.rpc("current_owner_id");
  const { data: aCan } = await sA.rpc("member_can", { p_key: "cualquiera" });
  check("Dueña: current_owner_id y member_can", aRpc === A.id && aCan === true, `${aRpc === A.id ? "id propio" : aRpc}, ${aCan}`);
  const { data: aCtx } = await sA.rpc("my_session_context");
  check("Dueña: my_session_context", aCtx?.length === 1 && aCtx[0].owner_id === A.id && aCtx[0].is_owner === true, JSON.stringify(aCtx?.[0] ?? null).slice(0, 80));
  const { data: aTeam } = await sA.from("business_members").select("user_id");
  check("Dueña: ve a su equipo", aTeam?.length === 2 && aTeam.some((t) => t.user_id === M.id), `${aTeam?.length ?? 0} filas`);

  // ── the active employee: reads the business, writes nothing ──
  const { data: mRpc } = await sM.rpc("current_owner_id");
  const { data: mCan } = await sM.rpc("member_can", { p_key: "registrar_fiados" });
  check("Empleado: su negocio es el de la dueña", mRpc === A.id, String(mRpc));
  check("Empleado: sin permisos, member_can dice que no", mCan === false, String(mCan));
  const { data: mCtx } = await sM.rpc("my_session_context");
  check("Empleado: my_session_context", mCtx?.length === 1 && mCtx[0].owner_id === A.id && mCtx[0].is_owner === false && mCtx[0].first_name === "Luis", JSON.stringify(mCtx?.[0] ?? null).slice(0, 90));
  const { data: mCli } = await sM.from("clients").select("id");
  check("Empleado: lee los clientes del negocio", mCli?.length === 2, `${mCli?.length} filas`);
  const { data: mBiz } = await sM.from("owners").select("id, business_name");
  check("Empleado: lee el negocio (nombre)", mBiz?.length === 1 && mBiz[0].id === A.id);
  const { error: emIns } = await sM.from("clients").insert({ owner_id: A.id, name: "ZZ del cajero" });
  check("Empleado: NO crea clientes", emIns?.code === "42501", emIns ? emIns.code : "lo creó");
  const { data: mUpd } = await sM.from("clients").update({ name: "ZZ cambiado por el cajero" }).eq("id", cli.id).select("id");
  check("Empleado: NO edita clientes", !mUpd?.length, `${mUpd?.length ?? 0} filas`);
  const { data: mDel } = await sM.from("clients").delete().eq("id", cli.id).select("id");
  check("Empleado: NO borra clientes", !mDel?.length, `${mDel?.length ?? 0} filas`);
  const { data: mOwnUpd } = await sM.from("owners").update({ business_name: "ZZ secuestrado" }).eq("id", A.id).select("id");
  check("Empleado: NO edita el negocio", !mOwnUpd?.length, `${mOwnUpd?.length ?? 0} filas`);
  const { error: emMov } = await sM.from("movements").insert({
    client_id: cli.id, type: "charge", amount: 5, currency: "USD", source: "manual",
    rate_mode_used: "BCV_AUTO", exchange_rate_used: 100, official_bcv_rate_at_time: 100, rate_usd_at_time: 100, rate_eur_at_time: 110,
  });
  check("Empleado: NO anota un fiado directo", emMov?.code === "42501", emMov ? emMov.code : "lo anotó");
  // Positive control first: the same insert as the owner must work, or the
  // employee's refusal would prove nothing.
  const { error: eaCat } = await sA.from("product_categories").insert({ owner_id: A.id, name: "ZZ categoría de la dueña" });
  check("Dueña: escribe en una tabla que era «para todo» (control)", !eaCat, eaCat?.message ?? "");
  const { data: mCatRead } = await sM.from("product_categories").select("id");
  check("Empleado: lee esa tabla", mCatRead?.length === 1, `${mCatRead?.length ?? 0} filas`);
  const { error: emCat } = await sM.from("product_categories").insert({ owner_id: A.id, name: "ZZ categoría" });
  check("Empleado: NO escribe en una tabla que era «para todo»", emCat?.code === "42501", emCat?.code ?? "la escribió");
  const { data: mCatDel } = await sM.from("product_categories").delete().eq("owner_id", A.id).select("id");
  check("Empleado: NO borra en una tabla que era «para todo»", !mCatDel?.length, `${mCatDel?.length ?? 0} filas`);
  const { data: mTeam } = await sM.from("business_members").select("user_id");
  check("Empleado: ve solo su propia fila del equipo", mTeam?.length === 1 && mTeam[0].user_id === M.id);
  const { error: emSelf } = await sM.from("business_members").update({ permissions: ["todo"] }).eq("user_id", M.id);
  const { data: mAfter } = await svc.from("business_members").select("permissions").eq("user_id", M.id).single();
  check("Empleado: NO se da permisos a sí mismo", (mAfter?.permissions ?? []).length === 0, emSelf?.code ?? "sin error, sin cambio");

  // ── suspended: reads nothing ──
  await svc.from("business_members").update({ status: "suspended" }).eq("user_id", M.id);
  const { data: sCli } = await sM.from("clients").select("id");
  const { data: sRpc } = await sM.rpc("current_owner_id");
  const { data: sCtx } = await sM.rpc("my_session_context");
  check("Empleado en pausa: no lee nada", !sCli?.length && sRpc === null && !sCtx?.length, `${sCli?.length ?? 0} filas, contexto ${sCtx?.length ?? 0}`);

  // ── outsiders ──
  const { data: bCli } = await sB.from("clients").select("id").eq("id", cli.id);
  check("Otro dueño: no ve el cliente", !bCli?.length);
  const { data: bTeam } = await sB.from("business_members").select("id");
  check("Otro dueño: no ve el equipo ajeno", !bTeam?.length);
  // anon has no grant on clients at all (qa:grants watches it), so the
  // answer is "permission denied", not an empty list. Either way: no rows.
  const { data: nCli, error: enCli } = await anon.from("clients").select("id").eq("id", cli.id);
  check("Sin sesión: no ve el cliente", !nCli?.length, enCli ? enCli.code : "lista vacía");
  const { data: nRpc, error: enRpc } = await anon.rpc("current_owner_id");
  check("Sin sesión: current_owner_id es nulo", !enRpc && nRpc === null, enRpc?.message ?? "");
  const { error: enCtx } = await anon.rpc("my_session_context");
  check("Sin sesión: my_session_context negado", enCtx?.code === "42501", enCtx?.code ?? "respondió");
  const { data: nTeam } = await anon.from("business_members").select("id");
  check("Sin sesión: no ve equipos", !nTeam?.length);
} finally {
  for (const id of users) {
    await svc.from("business_members").delete().or(`owner_id.eq.${id},user_id.eq.${id}`);
    await svc.from("product_categories").delete().eq("owner_id", id);
    await svc.from("clients").delete().eq("owner_id", id);
    for (const t of ["subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", id);
    await svc.from("owners").delete().eq("id", id);
    const { error } = await svc.auth.admin.deleteUser(id);
    if (error) console.log("limpieza", id, error.message);
  }
  console.log("limpieza: ok");
}
process.exitCode = rows.length && rows.every((r) => r.ok) ? 0 : 1;
