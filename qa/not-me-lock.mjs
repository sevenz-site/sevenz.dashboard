// qa:cierre-no-fui-yo — after «No fui yo», nothing of the app answers until the password changes.
//
// Walks EVERY screen under app/(app), read from disk, and every server action of the build, so a new
// one enters this suite on its own. Two sessions: the one that was open when the owner tapped, and one
// made outside the app by somebody who has the password, which is the case that reached the data.
//
// Needs `next start` of a build (action ids come from its manifest). DEV only, localhost only.
// Creates one throw-away business and removes it; QA_KEEP=1 leaves it.
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const root = new URL("../", import.meta.url);
const env = Object.fromEntries(
  readFileSync(new URL(".env.local", root), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh") || !/^http:\/\/localhost(:\d+)?$/.test(BASE)) {
  console.error("ME NIEGO A CORRER: esta suite solo habla con localhost y la base dev.");
  process.exit(1);
}
const LOCK = "/cuenta/clave-nueva";
const SECRET = `ZzClienteSecreto${Date.now().toString(36)}`;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, noSession);

const rows = [];
const check = (name, ok, detail = "") => {
  rows.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${detail}`}`);
};
const must = (r, what) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};
// Six at a time: one by one the walk takes minutes, all at once the server queues them.
async function each(list, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await fn(queue.shift()); }));
}

async function signIn(email, { expired = false } = {}) {
  const jar = new Map();
  const c = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (s) => s.forEach(({ name, value }) => jar.set(name, value)) },
  });
  const link = must(await svc.auth.admin.generateLink({ type: "magiclink", email }), "link");
  const { session } = must(await c.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }), "otp");
  if (!expired) return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  // The same session with its access token due: the proxy renews it while it asks both questions.
  const name = [...jar.keys()].find((k) => /auth-token(\.0)?$/.test(k)).replace(/\.0$/, "");
  const value = `base64-${Buffer.from(JSON.stringify({ ...session, expires_at: 1, expires_in: 0 })).toString("base64url")}`;
  const parts = value.match(/.{1,3180}/g);
  return parts.map((p, i) => `${parts.length > 1 ? `${name}.${i}` : name}=${p}`).join("; ");
}

const at = (r) => (r.headers.get("location") ?? "").replace(BASE, "").split("?")[0];
async function open(path, cookie, rsc = false) {
  const r = await fetch(BASE + path, { headers: { cookie, "sec-fetch-site": "same-origin", ...(rsc ? { rsc: "1" } : { accept: "text/html" }) }, redirect: "manual" });
  return { r, text: await r.text() };
}
async function act(path, id, cookie, extra = {}) {
  const r = await fetch(BASE + path, {
    method: "POST", redirect: "manual", body: "[]",
    headers: { cookie, origin: BASE, "sec-fetch-site": "same-origin", "next-action": id, accept: "text/x-component", "content-type": "text/plain;charset=UTF-8", ...extra },
  });
  return { r, text: await r.text() };
}

// Every page of the app, with its parameters filled in.
const pages = [];
(function walk(dir, path) {
  for (const e of readdirSync(new URL(dir, root), { withFileTypes: true })) {
    if (e.isDirectory()) walk(`${dir}${encodeURIComponent(e.name)}/`, e.name.startsWith("(") ? path : `${path}/${e.name}`);
    else if (e.name === "page.tsx") pages.push(path || "/");
  }
})("app/(app)/", "");

const manifest = JSON.parse(readFileSync(new URL(".next/server/server-reference-manifest.json", root), "utf8")).node;
const actions = Object.entries(manifest).map(([id, a]) => ({ id, name: a.exportedName, file: a.filename, worker: Object.keys(a.workers)[0] }));
const readers = actions.filter((a) => a.name === "catalogueForReadings");

let owner = null;
try {
  const email = `qa-not-me-lock-${Date.now().toString(36)}@sevenz-qa.test`;
  owner = must(await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ No fui yo", country: "VE", first_name: "QA", last_name: "Cierre" } }), "user").user.id;
  must(await svc.from("owners").update({ onboarding_completed_at: new Date().toISOString() }).eq("id", owner), "owner");
  const client = must(await svc.from("clients").insert({ owner_id: owner, name: SECRET, document_country: "VE" }).select("id").single(), "client").id;
  must(await svc.from("products").insert({ owner_id: owner, name: SECRET, price_retail: 1, base_currency: "USD" }), "product");
  const fill = (p) => p.replace(/\[[^\]]+\]/g, client);

  const before = await signIn(email);
  const c1 = await open("/clients", before);
  check("1. control: sin bloqueo, la dueña ve a su cliente", c1.r.status === 200 && c1.text.includes(SECRET), `${c1.r.status}`);
  check("1b. control: y «elige una contraseña nueva» la devuelve a Inicio", at((await open(LOCK, before)).r) === "/dashboard");
  const reader = readers[0];
  const c2 = reader ? await act("/productos/crear-con-ai", reader.id, before) : null;
  check("1c. control: una acción que lee el catálogo contesta con él", !!c2 && c2.text.includes(SECRET), `${c2?.r.status}`);

  const token = randomBytes(24).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  must(await svc.rpc("create_not_me_token", { p_owner_id: owner, p_token_hash: hash, p_ttl_hours: 1 }), "token");
  check("2. «No fui yo» se consume", must(await svc.rpc("consume_not_me_token", { p_token_hash: hash }), "consume").ok === true);
  check("2b. la sesión que estaba abierta va a entrar", at((await open("/clients", before)).r) === "/login");

  const thief = await signIn(email);
  const leaks = [];
  await each(pages.flatMap((p) => [[p, false], [p, true]]), async ([p, rsc]) => {
    const x = await open(fill(p), thief, rsc);
    if (at(x.r) !== LOCK || x.text.includes(SECRET)) leaks.push(`${p}${rsc ? " (navegando)" : ""} ${x.r.status} ${at(x.r)}`);
  });
  check(`3. ninguna de las ${pages.length} pantallas contesta, ni al navegar`, pages.length > 30 && leaks.length === 0, leaks.slice(0, 5).join(" · "));

  const routes = ["/api/reportes/movimientos", "/api/reportes/cierre", "/api/reportes/catalogo", "/api/reportes/asistente", "/api/extract", "/api/extract-productos", "/api/read-spreadsheet", "/api/usdt"];
  const openRoutes = [];
  await each(routes, async (p) => { const x = await fetch(BASE + p, { method: p.includes("reportes") || p.includes("usdt") ? "GET" : "POST", headers: { cookie: thief, origin: BASE, "sec-fetch-site": "same-origin" }, redirect: "manual" }); if (x.status !== 403) openRoutes.push(`${p} ${x.status}`); });
  check(`4. ni las ${routes.length} descargas y lecturas con sesión`, openRoutes.length === 0, openRoutes.join(" · "));

  const ran = [];
  await each(actions, async (a) => { const x = await act("/dashboard", a.id, thief); if (!(x.r.headers.get("x-action-redirect") ?? "").startsWith(LOCK)) ran.push(`${a.name} ${x.r.status}`); });
  check(`5. ni las ${actions.length} acciones del servidor`, actions.length > 100 && ran.length === 0, ran.slice(0, 5).join(" · "));

  // The doors the lock leaves open, used to carry an action of another screen.
  const carried = [];
  for (const p of [LOCK, "/login", "/reset-password", "/", "/s/no-existe", "/forgot-password"])
    for (const extra of [{}, { "x-action-forwarded": "1" }]) {
      const x = await act(p, reader.id, thief, extra);
      if (x.text.includes(SECRET)) carried.push(`${p}${extra["x-action-forwarded"] ? " (reenviada)" : ""}`);
    }
  check("6. ni colando una acción por una pantalla que sí abre", carried.length === 0, carried.join(" · "));

  const gate = await open(LOCK, thief);
  check("7. lo único que se ve es «elige una contraseña nueva»", gate.r.status === 200 && gate.text.includes("elige una contraseña nueva") && !gate.text.includes(SECRET), `${gate.r.status}`);

  must(await svc.rpc("clear_must_reset_password", { p_owner_id: owner }), "clear");
  const after = await open("/clients", await signIn(email));
  check("8. con la contraseña cambiada, la dueña vuelve a su app", after.r.status === 200 && after.text.includes(SECRET), `${after.r.status}`);
  const due = await open("/clients", await signIn(email, { expired: true }));
  check("9. y una sesión que se renueva en esa misma visita también entra, con su ficha nueva", due.r.status === 200 && due.text.includes(SECRET) && /auth-token/.test(due.r.headers.get("set-cookie") ?? ""), `${due.r.status} ${at(due.r)}`);
} finally {
  if (owner && process.env.QA_KEEP !== "1") {
    const { error } = await svc.auth.admin.deleteUser(owner);
    check("10. limpieza: el negocio de prueba se fue", !error, error?.message);
  }
}
console.log(`\n${rows.filter(Boolean).length}/${rows.length} pasan.`);
process.exit(rows.every(Boolean) ? 0 : 1);
