// EVERY PUSH MUST SHOW WITH THE APP CLOSED (owner's rule of 2026-12-18, CLAUDE.md).
//
// DEV ONLY (vzqppwrwnmlbrxizskdh). Nothing leaves this computer towards a phone: the HTTPS
// request web-push makes is intercepted, and what is checked is the header it would carry.
//
// Three things, because any one of them breaks the rule in silence:
//   1. every kind, of every group, goes out with `Urgency: high` (Android holds `normal` while
//      the phone rests: the 2026-12-18 fault, invisible to every other suite);
//   2. nobody sends a push outside lib/push/send.ts;
//   3. the service worker shows the notice with NO window open.
import https from "node:https";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
process.env.NEXT_PUBLIC_MIXPANEL_TOKEN = "";
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};

// ── 1. The header each kind carries ───────────────────────────────────────
const KINDS = [
  ["catalog_order", "orders"], ["client_notice_failed", "orders"], ["morning_summary", "summaries"],
  ["day_close", "summaries"], ["week_close", "summaries"], ["month_close", "summaries"],
  ["no_sales", "summaries"], ["future_stock_notice", "stock"],
];
const captured = [];
const realRequest = https.request;
https.request = (options, cb) => {
  if (options?.hostname !== "qa-push.invalid") return realRequest(options, cb);
  captured.push(options.headers);
  const req = new EventEmitter();
  req.write = () => true;
  req.end = () => {
    const res = new EventEmitter();
    res.statusCode = 201;
    res.headers = {};
    cb(res);
    setImmediate(() => res.emit("end"));
  };
  return req;
};
const { sendPushToOwner } = await import("../lib/push/send.ts");
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const tag = Date.now().toString(36);
let owner = null;
try {
  const { data: u, error } = await admin.auth.admin.createUser({
    email: `zz-push-urgencia-${tag}@example.com`, email_confirm: true,
    user_metadata: { business_name: `ZZ QA urgencia ${tag}`, first_name: "Rosa", last_name: "QA", country: "VE" },
  });
  if (error) throw new Error(`createUser: ${error.message}`);
  owner = u.user.id;
  const { error: de } = await admin.from("push_subscriptions").insert({
    owner_id: owner, endpoint: `https://qa-push.invalid/zz-${tag}`,
    p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg",
  });
  if (de) throw new Error(`push_subscriptions: ${de.message}`);
  for (const [kind, group] of KINDS) {
    const before = captured.length;
    const r = await sendPushToOwner(owner, { kind, group, title: "ZZ", body: "ZZ", url: "/dashboard" });
    const h = captured[before];
    check(`1. ${kind} (${group}) sale con urgencia alta`, captured.length === before + 1 && h?.Urgency === "high" && r.sent === 1, `Urgency: ${h?.Urgency}`);
  }
} catch (e) {
  check("sin excepción", false, e instanceof Error ? e.message : String(e));
} finally {
  if (owner) {
    await admin.from("push_sends").delete().eq("owner_id", owner);
    await admin.from("push_subscriptions").delete().eq("owner_id", owner);
    await admin.auth.admin.deleteUser(owner);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", owner);
    check("4. limpieza: no queda nada de la prueba en dev", count === 0);
  }
}

// ── 2. One door ───────────────────────────────────────────────────────────
const users = execFileSync("git", ["grep", "-l", "--untracked", "web-push\"", "--", "app", "lib", "components"], { encoding: "utf8" }).trim().split("\n");
check("2. solo lib/push/send.ts envía push", users.length === 1 && users[0] === "lib/push/send.ts", users.join(", "));

// ── 3. The worker shows it with no window open ────────────────────────────
for (const [kind] of KINDS) {
  const handlers = {};
  const shown = [];
  const self = {
    addEventListener: (n, f) => { handlers[n] = f; },
    registration: { showNotification: async (t, o) => { shown.push([t, o]); } },
    clients: { matchAll: async () => [], claim() {}, openWindow: async () => {} },
    skipWaiting() {}, location: { origin: "https://app.sevenz.site" },
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, caches: {}, URL, fetch, Response, console });
  let waited;
  handlers.push({ data: { json: () => ({ title: "Negocio · ZZ", body: "ZZ", kind, tag: kind }) }, waitUntil: (p) => { waited = p; } });
  await waited;
  check(`3. ${kind}: se muestra sin ninguna ventana abierta`, shown.length === 1 && shown[0][0] === "Negocio · ZZ" && !shown[0][1].silent);
  // A stock notice that replaces another one rings again; the rest keep replacing in silence, and
  // `renotify` without a tag makes the browser throw and show nothing.
  if (kind === KINDS[0][0]) {
    const show = async (payload) => { handlers.push({ data: { json: () => payload }, waitUntil: (p) => { waited = p; } }); await waited; return shown.at(-1)[1].renotify; };
    const got = [await show({ title: "a", tag: "stock-1", renotify: true }), await show({ title: "a", tag: "x" }), await show({ title: "a", renotify: true })];
    check("3b. un aviso de inventario vuelve a sonar al reemplazar al anterior; sin etiqueta, no lo pide", got.join() === "true,false,false", got.join());
  }
}

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan`);
process.exit(fallos ? 1 : 0);
