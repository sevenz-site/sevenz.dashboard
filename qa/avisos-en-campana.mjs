// qa:avisos-campana — MS-56, migration 258: the automatic WhatsApp notices to clients in the
// owner's bell, and «✓ abrió su saldo desde el aviso».
//
// What it proves, in dev only:
//   1. Stamping a send stores its marker and the parameters the client read.
//   2. The owner sees his row THROUGH HIS OWN SESSION (CLAUDE.md: a service-key suite cannot
//      see a missing grant), and another business does not see it.
//   3. The button's route: a browser opens it, a link-preview bot does not, a marker on the
//      wrong client's token does not, and every case ends on the client's balance.
//   4. Unread: a new row counts, the bell marks it seen, and the client's later open makes it
//      count again (one row that changes, owner's decision of 2026-12-11).
//   5. A refused send (the red row) is listed, and can never be «opened».
//
// Needs the dev server running (QA_BASE_URL, default http://localhost:3000) for step 3.
// It sends nothing to Meta: the rows are written directly, as a send would leave them.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);

const DEV_REF = "vzqppwrwnmlbrxizskdh";
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
if (ref !== DEV_REF) {
  console.error(`ME NIEGO A CORRER. .env.local apunta a "${ref}", no a la rama dev (${DEV_REF}).`);
  process.exit(1);
}
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

async function asOwner(email) {
  const { data: link, error: eL } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const { data: s, error: eV } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}

const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const created = [];
const code = () => randomBytes(9).toString("base64url");

async function insertSend(ownerId, clientId, phone, ok) {
  const { data, error } = await admin
    .from("whatsapp_sends")
    .insert({
      owner_id: ownerId,
      template: "installment_due_soon_v2",
      period_key: `qa-avisos-campana:${randomBytes(6).toString("hex")}`,
      audience: "client",
      recipient: phone,
      client_id: clientId,
      reminder: true,
      ok,
    })
    .select("id")
    .single();
  if (error) throw new Error(`insert whatsapp_sends: ${error.message}`);
  created.push(data.id);
  return data.id;
}

async function row(id) {
  const { data } = await admin.from("whatsapp_sends").select("open_code, body_params, opened_at, owner_read_at").eq("id", id).single();
  return data;
}

async function hit(token, marker, agent) {
  const res = await fetch(`${BASE}/s/${token}/w/${marker}`, { redirect: "manual", headers: { "user-agent": agent } });
  return { status: res.status, location: res.headers.get("location") ?? "" };
}

const BROWSER = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const PREVIEW = "WhatsApp/2.24.25.80 A";

try {
  const email = env.QA_OWNER_EMAIL;
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const owner = users.users.find((u) => u.email === email);
  if (!owner) throw new Error("QA_OWNER_EMAIL no existe en dev");

  // Two clients of the QA owner, each with a share token.
  const { data: clients } = await admin
    .from("clients")
    .select("id, name, share_links(token)")
    .eq("owner_id", owner.id)
    .is("deleted_at", null)
    .limit(50);
  const withToken = (clients ?? []).filter((c) => (Array.isArray(c.share_links) ? c.share_links[0] : c.share_links)?.token);
  if (withToken.length < 2) throw new Error("El dueño de QA necesita dos clientes con enlace");
  const tokenOf = (c) => (Array.isArray(c.share_links) ? c.share_links[0] : c.share_links).token;
  const [pedro, maria] = withToken;

  // ── 1. Stamping ──
  const sendId = await insertSend(owner.id, pedro.id, "+580000000001", true);
  const marker = code();
  const params = { client_name: pedro.name, installment: "cuota 2 de 4", installment_due: "$20,00", due_date: "12 de diciembre", amount_due: "$60,00", business_name: "QA" };
  const { error: noteError } = await admin.rpc("whatsapp_send_note", { p_id: sendId, p_open_code: marker, p_body_params: params });
  const stamped = await row(sendId);
  check("1. El envío guarda su marca y lo que leyó el cliente", !noteError && stamped?.open_code === marker && stamped?.body_params?.installment_due === "$20,00", noteError?.message);

  // ── 2. The owner's own session ──
  const ownerClient = await asOwner(email);
  const { data: list, error: listError } = await ownerClient.rpc("owner_client_notices", { p_limit: 50 });
  const mine = (list ?? []).find((r) => r.id === sendId);
  check("2a. El dueño ve su fila, con su sesión", !listError && mine?.unread === true && mine?.client_name === pedro.name, listError?.message);

  const { error: noteAsOwner } = await ownerClient.rpc("whatsapp_send_note", { p_id: sendId, p_open_code: code(), p_body_params: {} });
  check("2b. El dueño no puede escribir la marca (solo el servidor)", Boolean(noteAsOwner));

  // A FRESH client: `anon` above signed in through verifyOtp and now carries the owner's
  // session, which made this check fail on its first run with the function correctly closed.
  const noSession = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { error: anonError } = await noSession.rpc("owner_client_notices", { p_limit: 50 });
  check("2c. Sin sesión no se lee nada", anonError?.code === "42501", anonError?.code);

  const { data: others } = await admin.from("owners").select("id").neq("id", owner.id).limit(20);
  let otherEmail = null;
  for (const o of others ?? []) {
    const u = users.users.find((x) => x.id === o.id);
    if (u?.email) { otherEmail = u.email; break; }
  }
  if (otherEmail) {
    const other = await asOwner(otherEmail);
    const { data: otherList } = await other.rpc("owner_client_notices", { p_limit: 200 });
    check("2d. Otro negocio no ve la fila", !(otherList ?? []).some((r) => r.id === sendId));
  } else {
    check("2d. Otro negocio no ve la fila", false, "no hay otro dueño con correo en dev");
  }

  // ── 4a. The bell marks it seen ──
  await ownerClient.rpc("owner_mark_client_notices_read");
  const { data: count0 } = await ownerClient.rpc("owner_unread_client_notices", { p_cap: 10 });
  const afterRead = await row(sendId);
  check("4a. Al abrir la campana queda vista", afterRead?.owner_read_at !== null && typeof count0 === "number");

  // ── 3. The button's route ──
  const bot = await hit(tokenOf(pedro), marker, PREVIEW);
  check("3a. La vista previa de WhatsApp no cuenta como apertura", (await row(sendId)).opened_at === null && bot.status === 307, `status ${bot.status}`);

  const wrong = await hit(tokenOf(maria), marker, BROWSER);
  check("3b. La marca en el enlace de otro cliente no cuenta", (await row(sendId)).opened_at === null && wrong.location.endsWith(`/s/${tokenOf(maria)}`), wrong.location);

  // So the open falls clearly after the read (both are now(); a same-millisecond tie is possible).
  await new Promise((r) => setTimeout(r, 1100));
  const real = await hit(tokenOf(pedro), marker, BROWSER);
  const opened = await row(sendId);
  check("3c. El cliente que toca el botón queda registrado y cae en su saldo", opened.opened_at !== null && real.status === 307 && real.location.endsWith(`/s/${tokenOf(pedro)}`), `${real.status} ${real.location}`);

  const again = await hit(tokenOf(pedro), marker, BROWSER);
  check("3d. Un segundo toque no cambia la hora de la primera apertura", (await row(sendId)).opened_at === opened.opened_at && again.status === 307);

  const junk = await hit(tokenOf(pedro), "no-es-una-marca", BROWSER);
  check("3e. Una marca inválida igual lleva al saldo, sin error", junk.status === 307 && junk.location.endsWith(`/s/${tokenOf(pedro)}`));

  // ── 4b. The open brings it back ──
  const { data: list2 } = await ownerClient.rpc("owner_client_notices", { p_limit: 50 });
  const back = (list2 ?? []).find((r) => r.id === sendId);
  check("4b. La apertura la vuelve a marcar sin leer, en la misma fila", back?.unread === true && back?.opened_at !== null && (list2 ?? []).filter((r) => r.id === sendId).length === 1);

  // ── 5. The red row ──
  const failedId = await insertSend(owner.id, maria.id, "+580000000002", false);
  const failedMarker = code();
  await admin.rpc("whatsapp_send_note", { p_id: failedId, p_open_code: failedMarker, p_body_params: params });
  const { data: list3 } = await ownerClient.rpc("owner_client_notices", { p_limit: 50 });
  check("5a. El aviso que no llegó sale en la lista, como fallido", (list3 ?? []).some((r) => r.id === failedId && r.ok === false));
  await hit(tokenOf(maria), failedMarker, BROWSER);
  check("5b. Un aviso que no llegó nunca queda como «abierto»", (await row(failedId)).opened_at === null);
} catch (e) {
  check("La suite corrió entera", false, e instanceof Error ? e.message : String(e));
} finally {
  if (created.length) await admin.from("whatsapp_sends").delete().in("id", created);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed} de ${results.length} pasan.`);
  process.exit(failed ? 1 : 0);
}
