// qa:escrituras-a-la-vez -- concurrent ledger writes on ONE client, DEV only.
//
// PL-52, phase 0. Before migration 261 this broke the balance chain: measured on
// 2026-12-10, 18 broken links of 81 with a fiado and an abono at once, 23 with two
// fiados, 10 with two abonos, 0 one after another. After 261 every scenario must
// end with 0 broken links AND the balance the app shows equal to the sum of the
// movements. Writes go through the OWNER'S session, like the app's direct
// inserts (same RLS, same BEFORE INSERT triggers), not through the service role.
// Since 267 it also checks the other side: a row written with an earlier date
// keeps it instead of being moved to today.
//   npm run qa:escrituras-a-la-vez [rounds]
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

const ROUNDS = Number(process.argv[2] ?? 15);
// Kept outside the repo: if a run dies before cleanup, the ids are still on disk.
const IDS = join(tmpdir(), "sevenz-qa-escrituras-a-la-vez.json");
const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const email = `zz-race-${Date.now().toString().slice(-6)}@sevenz-qa.test`;
const { data: u, error: eu } = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ Carrera", country: "VE", first_name: "Marta" } });
if (eu) throw eu;
const owner = u.user.id;
const ids = { owner, clients: [] };
writeFileSync(IDS, JSON.stringify(ids));

// The owner's own session, no password typed (pattern of qa/pedidos.mjs).
const login = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const { data: lk } = await svc.auth.admin.generateLink({ type: "magiclink", email });
const { data: ses, error: es } = await login.auth.verifyOtp({ type: "magiclink", token_hash: lk.properties.hashed_token });
if (es) throw es;
const as = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
  global: { headers: { Authorization: `Bearer ${ses.session.access_token}` } },
});

async function newClient(name) {
  const { data, error } = await svc.from("clients").insert({ owner_id: owner, name }).select("id").single();
  if (error) throw error;
  ids.clients.push(data.id);
  writeFileSync(IDS, JSON.stringify(ids));
  return data.id;
}

// Same columns the app sends that matter to the ledger; the rate snapshot is a
// fixed figure because the balance chain never reads it.
const row = (client, type, amount) => ({
  client_id: client, created_by: owner, type, amount, currency: "USD", source: "manual",
  rate_mode_used: "BCV_AUTO", exchange_rate_used: 100, official_bcv_rate_at_time: 100,
  rate_usd_at_time: 100, rate_eur_at_time: 110,
});
async function write(client, type, amount) {
  const { error } = await as.from("movements").insert(row(client, type, amount));
  return error ? `${type}: ${error.message}` : null;
}

async function measure(client) {
  const { data: rows, error } = await svc.from("movements")
    .select("id, type, amount, running_balance, created_at")
    .eq("client_id", client).is("deleted_at", null)
    .order("created_at", { ascending: true }).order("id", { ascending: true });
  if (error) throw error;
  let truth = 0, prev = 0, broken = 0;
  for (const r of rows) {
    const delta = r.type === "charge" ? Number(r.amount) : -Number(r.amount);
    truth += delta;
    if (Math.abs(Number(r.running_balance) - (prev + delta)) > 0.0001) broken++;
    prev = Number(r.running_balance);
  }
  // Why each link broke. "same parent": two rows chained onto the same previous
  // balance (nobody waited for the other). "inverted": the row chained onto one
  // whose created_at is LATER than its own (it waited, but its date is when it
  // started, so the date order and the chain order disagree).
  const base = rows.map((r) => +(Number(r.running_balance) - (r.type === "charge" ? Number(r.amount) : -Number(r.amount))).toFixed(4));
  const seen = new Map();
  base.forEach((b) => seen.set(b, (seen.get(b) ?? 0) + 1));
  const sameParent = [...seen.values()].filter((n) => n > 1).reduce((a, n) => a + n - 1, 0);
  let inverted = 0;
  rows.forEach((r, i) => {
    const parent = rows.find((p) => p !== r && Math.abs(Number(p.running_balance) - base[i]) < 0.0001);
    if (parent && new Date(parent.created_at) > new Date(r.created_at)) inverted++;
  });
  const { data: sum } = await svc.from("client_summary").select("balance_usd").eq("client_id", client).maybeSingle();
  const shown = sum ? Number(sum.balance_usd) : NaN;
  // Each broken link with its neighbours, to tell a tie on created_at from a
  // missing wait.
  const detail = [];
  let p2 = 0;
  rows.forEach((r, i) => {
    const delta = r.type === "charge" ? Number(r.amount) : -Number(r.amount);
    if (Math.abs(Number(r.running_balance) - (p2 + delta)) > 0.0001) {
      detail.push(rows.slice(Math.max(0, i - 2), i + 2).map((x) => `${x.created_at} ${x.id.slice(0, 6)} ${x.type} ${x.running_balance}`).join("\n   "));
    }
    p2 = Number(r.running_balance);
  });
  return { rows: rows.length, truth: +truth.toFixed(4), shown, broken, sameParent, inverted, detail };
}

// Each round fires its whole burst at once: separate HTTP requests are separate
// transactions, which is what two phones writing at the same instant are.
async function scenario(label, burst) {
  const client = await newClient(`ZZ ${label}`);
  const seed = await write(client, "charge", 1000); // so every payment fits
  if (seed) throw new Error(seed);
  const errors = [];
  for (let i = 0; i < ROUNDS; i++) {
    const res = await Promise.all(burst.map(([t, a]) => write(client, t, a)));
    errors.push(...res.filter(Boolean));
  }
  const m = await measure(client);
  return { label, ...m, ok: m.broken === 0 && Math.abs(m.shown - m.truth) < 0.0001, errors: errors.slice(0, 3), errorCount: errors.length };
}

// 267: a row written WITH AN EARLIER DATE keeps it. 261 moved it to today, so an old page of the
// notebook loaded onto a client with newer movements came out dated today (found by «Release» on
// 2026-12-12: qa:import 18/19, qa:lecturas-completas 14/17). The service role writes it, as
// import_libreta does from its security definer function; guard 180 refuses a past date from a
// session, which is why the app never sends one.
async function backdated() {
  const client = await newClient("ZZ fecha hacia atrás");
  const seed = await write(client, "charge", 1000);
  if (seed) throw new Error(seed);
  const past = new Date(Date.now() - 20 * 86400000).toISOString();
  const { data, error } = await svc.from("movements")
    .insert({ ...row(client, "payment", 50), created_at: past }).select("created_at").single();
  if (error) throw error;
  const kept = Math.abs(new Date(data.created_at).getTime() - new Date(past).getTime()) < 1000;
  return { label: "fecha hacia atrás se conserva (267)", ok: kept, saved: data.created_at, asked: past };
}

const out = [];
try {
  const bd = await backdated();
  console.log(`${bd.ok ? "✅" : "❌"} ${bd.label}: pedida ${bd.asked}, guardada ${bd.saved}`);
  out.push(await scenario("fiado + abono a la vez", [["charge", 10], ["payment", 5], ["charge", 10], ["payment", 5]]));
  out.push(await scenario("dos fiados a la vez", [["charge", 10], ["charge", 10], ["charge", 10], ["charge", 10]]));
  out.push(await scenario("dos abonos a la vez (control)", [["payment", 5], ["payment", 5], ["payment", 5], ["payment", 5]]));
  out.push(await scenario("uno detrás de otro (control)", [["charge", 10]]));
  for (const r of out) {
    console.log(`${r.ok ? "✅" : "❌"} ${r.label}: ${r.rows} filas, ${r.broken} eslabones rotos, saldo real ${r.truth}, la app enseña ${r.shown}` +
      (r.errorCount ? ` · ${r.errorCount} escrituras rechazadas: ${r.errors.join(" | ")}` : ""));
    if (!r.ok && process.env.QA_DETALLE) console.log(`   mismo padre ${r.sameParent}, invertidos ${r.inverted}\n   ` + r.detail.join("\n   ---\n   "));
  }
  process.exitCode = bd.ok && out.every((r) => r.ok) ? 0 : 1;
} finally {
  for (const c of ids.clients) {
    await svc.from("movements").delete().eq("client_id", c);
    await svc.from("clients").delete().eq("id", c);
  }
  for (const t of ["subscription_events", "subscriptions"]) await svc.from(t).delete().eq("owner_id", owner);
  await svc.from("owners").delete().eq("id", owner);
  const { error } = await svc.auth.admin.deleteUser(owner);
  console.log("limpieza:", error ? error.message : "ok");
}
