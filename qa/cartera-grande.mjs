// HOW LONG A BIG BUSINESS WAITS FOR ITS BALANCES (incident of 2026-12-28).
//
//   node qa/cartera-grande.mjs            → builds the business if missing, then times the read
//   node qa/cartera-grande.mjs --clean    → deletes it (cascade through the auth user)
//   CARTERA_CLIENTES=600 node qa/cartera-grande.mjs   → a bigger one (default 300)
//
// WHY IT EXISTS. On 2026-12-28 «Mj» (277 clients) saw «Por cobrar $0,00» and no clients in
// production: `client_summary` was cut by the 8-second statement timeout. Measured that day in
// PRODUCTION, the same read took 0.24 s as an administrator and 2.1 s as the owner. The gap is
// the row-level security of `movements`, evaluated again inside the per-client functions the view
// calls, each time over ALL the owner's clients: the cost grows with the square of the clients.
// A suite that reads as the service role never sees it, so this one reads AS THE OWNER (magic
// link + verifyOtp, the pattern of qa/abono-dirigido.mjs), exactly as Inicio, Clientes and the
// sale do: the rows without `count: "exact"`, and the total from `clients` (countSummaryRows in
// lib/supabase/read-all.ts), both at once. Reportes and Malas pagas read the same way since
// v0.23.1 (lib/reports/facturacion.ts, app/(app)/malas-pagas/page.tsx), so both are checked here too.
//
// MEASURED IN DEV ON 2026-12-28, 300 clients, as the owner: 6.2 s before (count included);
// 3.2 s with migration 304; about 2.1 s with 304 and without the count. As the service role,
// 0.5 s: what is left is row-level security, and it is the next thing to cut.
//
// THE BAR: 2.5 s with 300 clients in DEV (production answers the same read about twice as fast).
// Production's timeout is 8 s, and Inicio, Clientes and the sale can ask at the same moment.
//
// ONLY DEV: it writes a whole business. Every name is invented and there is no phone anywhere.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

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
if (new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0] !== DEV_REF) {
  console.error("ME NIEGO A CORRER: este guion escribe un negocio entero y solo va contra la rama dev.");
  process.exit(1);
}
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const N = Number(process.env.CARTERA_CLIENTES || 300);
const EMAIL = `qa-cartera-${N}@sevenz-qa.test`;
const LIMIT_MS = 2500;

async function findUser() {
  for (let page = 1; page < 20; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const u = data.users.find((x) => x.email === EMAIL);
    if (u) return u;
    if (data.users.length < 200) return null;
  }
  return null;
}

if (process.argv.includes("--clean")) {
  const u = await findUser();
  if (!u) {
    console.log(`no hay negocio ${EMAIL}: nada que borrar`);
    process.exit(0);
  }
  const { error } = await admin.auth.admin.deleteUser(u.id);
  const { count } = await admin.from("clients").select("id", { count: "exact", head: true }).eq("owner_id", u.id);
  console.log(error ? `no se pudo borrar: ${error.message}` : `borrado ${EMAIL}; le quedan ${count} clientes`);
  process.exit(error || count ? 1 : 0);
}

let user = await findUser();
if (!user) {
  const { data, error } = await admin.auth.admin.createUser({ email: EMAIL, email_confirm: true });
  if (error) throw new Error(`createUser: ${error.message}`);
  user = data.user;
}
const ownerId = user.id;
await admin.from("owners").update({ country: "VE", business_name: `QA cartera grande ${N}` }).eq("id", ownerId);

const { count: have } = await admin.from("clients").select("id", { count: "exact", head: true }).eq("owner_id", ownerId);
if ((have ?? 0) < N) {
  console.log(`armando ${N - (have ?? 0)} clientes con 8 movimientos cada uno…`);
  const rows = Array.from({ length: N - (have ?? 0) }, (_, i) => ({ owner_id: ownerId, name: `QA cliente ${(have ?? 0) + i + 1}` }));
  const { data: clients, error } = await admin.from("clients").insert(rows).select("id");
  if (error) throw new Error(`clients: ${error.message}`);
  const day = 86_400_000;
  // Four fiados and four abonos per client, USD and EUR, spread over 60 days and each at its own
  // instant; the chain is recalculated afterwards anyway (CLAUDE.md, «Quien escribe varios
  // movimientos de golpe, recalcula el saldo»).
  for (let i = 0; i < clients.length; i += 50) {
    const batch = clients.slice(i, i + 50);
    const movs = batch.flatMap((c, k) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((j) => ({
        client_id: c.id,
        created_by: ownerId,
        type: j % 2 === 0 ? "charge" : "payment",
        amount: j % 2 === 0 ? 20 + ((k + j) % 7) * 5 : 10,
        currency: j < 4 ? "USD" : "EUR",
        plazo_dias: j % 2 === 0 ? 15 : null,
        created_at: new Date(Date.now() - (60 - j * 7) * day - k * 1000).toISOString(),
      })),
    );
    const { error: e } = await admin.from("movements").insert(movs);
    if (e) throw new Error(`movements: ${e.message}`);
    await Promise.all(batch.map((c) => admin.rpc("recalc_client_running_balance", { p_client_id: c.id })));
  }
}

// Five of them are «mala paga», for the Malas pagas read below. Idempotent: the same five names.
const FLAGGED = 5;
{
  const { error } = await admin
    .from("clients")
    .update({ is_flagged: true })
    .eq("owner_id", ownerId)
    .in("name", Array.from({ length: FLAGGED }, (_, i) => `QA cliente ${i + 1}`));
  if (error) throw new Error(`marcar malas pagas: ${error.message}`);
}

// The owner's own session, no password typed.
const { data: link, error: eLink } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
if (eLink) throw new Error(`generateLink: ${eLink.message}`);
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const { data: ses, error: eOtp } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
if (eOtp) throw new Error(`verifyOtp: ${eOtp.message}`);
const owner = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
  global: { headers: { Authorization: `Bearer ${ses.session.access_token}` } },
});

// Inicio's read, as it is written in app/(app)/dashboard/page.tsx.
async function timeRead() {
  const t = performance.now();
  const [{ data, error }, { count, error: eCount }] = await Promise.all([
    owner
      .from("client_summary")
      .select("*")
      .eq("owner_id", ownerId)
      .order("days_since_payment", { ascending: false })
      .order("client_id")
      .range(0, 999),
    owner
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .is("trashed_at", null)
      .is("deleted_at", null),
  ]);
  const ms = Math.round(performance.now() - t);
  if (error) throw new Error(`client_summary: ${error.message}`);
  if (eCount) throw new Error(`conteo: ${eCount.message}`);
  return { ms, rows: data.length, count };
}
await timeRead(); // warm-up
const runs = [await timeRead(), await timeRead(), await timeRead()];
const median = runs.map((r) => r.ms).sort((a, b) => a - b)[1];
const rowsOk = runs.every((r) => r.rows === N && r.count === N);
console.log(`${rowsOk ? "PASS" : "FAIL"}  el dueño ve sus ${N} clientes (${runs[0].rows} filas, count ${runs[0].count})`);
console.log(`${median <= LIMIT_MS ? "PASS" : "FAIL"}  Inicio lee los saldos de ${N} clientes en ${median} ms como el dueño (tope ${LIMIT_MS} ms; tres lecturas: ${runs.map((r) => r.ms).join(", ")})`);

// Reportes' read, as it is written in lib/reports/facturacion.ts (`leerResumenes`): every row,
// ordered by client, and the total from `clients`. The same bar.
async function timeReportes() {
  const t = performance.now();
  const [{ data, error }, { count, error: eCount }] = await Promise.all([
    owner.from("client_summary").select("*").eq("owner_id", ownerId).order("client_id").range(0, 999),
    owner.from("clients").select("id", { count: "exact", head: true }).eq("owner_id", ownerId).is("trashed_at", null).is("deleted_at", null),
  ]);
  const ms = Math.round(performance.now() - t);
  if (error) throw new Error(`reportes: client_summary: ${error.message}`);
  if (eCount) throw new Error(`reportes: conteo: ${eCount.message}`);
  return { ms, rows: data.length, count };
}
const rep = [await timeReportes(), await timeReportes(), await timeReportes()];
const repMedian = rep.map((r) => r.ms).sort((a, b) => a - b)[1];
const repOk = rep.every((r) => r.rows === N && r.count === N) && repMedian <= LIMIT_MS;
console.log(`${repOk ? "PASS" : "FAIL"}  Reportes lee los saldos de ${N} clientes en ${repMedian} ms como el dueño (tope ${LIMIT_MS} ms; tres lecturas: ${rep.map((r) => r.ms).join(", ")})`);

// Malas pagas' read (app/(app)/malas-pagas/page.tsx): the rows of the view and the count from
// `clients` have to be the same number, or the paged read would stop early or ask once more.
const [{ data: malas, error: eMalas }, { count: malasCount, error: eMalasCount }] = await Promise.all([
  owner.from("client_summary").select("client_id").eq("owner_id", ownerId).eq("is_flagged", true).order("days_since_payment", { ascending: false }).order("client_id").range(0, 999),
  owner.from("clients").select("id", { count: "exact", head: true }).eq("owner_id", ownerId).is("trashed_at", null).is("deleted_at", null).eq("is_flagged", true),
]);
if (eMalas) throw new Error(`malas pagas: client_summary: ${eMalas.message}`);
if (eMalasCount) throw new Error(`malas pagas: conteo: ${eMalasCount.message}`);
const malasOk = malas.length === FLAGGED && malasCount === FLAGGED;
console.log(`${malasOk ? "PASS" : "FAIL"}  Malas pagas: la vista y el conteo por clientes dan lo mismo (${malas.length} filas, count ${malasCount}, esperados ${FLAGGED})`);

process.exit(rowsOk && median <= LIMIT_MS && repOk && malasOk ? 0 : 1);
