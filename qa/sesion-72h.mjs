// THE 72-HOUR INACTIVITY TIMEOUT, MEASURED BY WAITING IT OUT (2026-12-08).
//
// Supabase Auth «Inactivity timeout» = 72 h (owner's decision of 2026-12-08, set in DEV that
// day). Nothing short of waiting proves it, so this suite runs in three steps, days apart:
//
//   node qa/sesion-72h.mjs preparar     two throw-away owners sign in, now
//   node qa/sesion-72h.mjs mantener     ~48 h later: only the CONTROL owner uses his session
//   node qa/sesion-72h.mjs comprobar    >72 h after preparar: the idle owner must be out,
//                                       the control owner (idle only ~24 h) must still be in
//
// The control is what makes «out» mean «72 h idle» and not «refresh broke»: both sessions
// come from the same sign-in path, and only the one left alone past 72 h may fail.
//
// The refresh tokens live OUTSIDE the repo (~/.sevenz-qa/sesion-72h.json): they are live
// DEV sessions and must never be committed. Dev only (vzqppwrwnmlbrxizskdh); no `npm run
// dev` needed, it talks to Supabase Auth directly. `comprobar` deletes both owners.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const REF = "vzqppwrwnmlbrxizskdh";
const IDLE_HOURS = 72;
const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(REF)) {
  console.error(`Esta suite solo corre contra la rama dev (${REF}).`);
  process.exit(1);
}
const DIR = join(homedir(), ".sevenz-qa");
const STATE = join(DIR, "sesion-72h.json");
const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = () => createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const hours = (iso) => ((Date.now() - Date.parse(iso)) / 3_600_000).toFixed(1);
const caracas = (d = new Date()) => d.toLocaleString("es-VE", { timeZone: "America/Caracas" });
const load = () => {
  if (!existsSync(STATE)) { console.error(`No hay ninguna prueba en curso (${STATE}). Empieza con «preparar».`); process.exit(1); }
  return JSON.parse(readFileSync(STATE, "utf8"));
};
const save = (s) => { mkdirSync(DIR, { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 2)); };

async function refresh(owner) {
  const { data, error } = await anon().auth.refreshSession({ refresh_token: owner.refreshToken });
  if (error || !data.session) return { ok: false, error: error?.message ?? "sin sesión" };
  owner.refreshToken = data.session.refresh_token;
  owner.lastActivity = new Date().toISOString();
  return { ok: true };
}

async function signIn(tag, label) {
  const email = `zz-72h-${tag}-${Date.now().toString().slice(-6)}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ 72h ${label}`, country: "VE" } });
  if (error) throw new Error(`createUser: ${error.message}`);
  const { data: link } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  const { data: v, error: e2 } = await anon().auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (e2) throw new Error(`verifyOtp: ${e2.message}`);
  const now = new Date().toISOString();
  return { id: data.user.id, email, refreshToken: v.session.refresh_token, signedInAt: now, lastActivity: now };
}

const step = process.argv[2];
if (step === "preparar") {
  if (existsSync(STATE)) {
    console.error(`Ya hay una prueba en curso (${STATE}). Termínala con «comprobar» antes de empezar otra.`);
    process.exit(1);
  }
  const idle = await signIn("inactivo", "inactivo");
  const control = await signIn("control", "control");
  // Both sessions must refresh right now, or a later failure proves nothing.
  const a = await refresh(idle), b = await refresh(control);
  save({ preparedAt: new Date().toISOString(), idle, control });
  console.log(`${a.ok && b.ok ? "PASS" : "FAIL"}  las dos sesiones se renuevan al empezar  — inactivo: ${a.ok ? "ok" : a.error}; control: ${b.ok ? "ok" : b.error}`);
  console.log(`Preparado el ${caracas()} (hora de Venezuela). Estado en ${STATE}.`);
  console.log(`«mantener» desde ${caracas(new Date(Date.now() + 47 * 3_600_000))}; «comprobar» desde ${caracas(new Date(Date.now() + (IDLE_HOURS + 0.5) * 3_600_000))}.`);
  process.exitCode = a.ok && b.ok ? 0 : 1;
} else if (step === "mantener") {
  const s = load();
  const r = await refresh(s.control);
  save(s);
  console.log(`${r.ok ? "PASS" : "FAIL"}  el dueño de control sigue dentro a las ${hours(s.preparedAt)} h y renueva su sesión  — ${r.ok ? "ok" : r.error}`);
  console.log(`El dueño inactivo NO se toca: lleva ${hours(s.idle.lastActivity)} h sin uso.`);
  process.exitCode = r.ok ? 0 : 1;
} else if (step === "comprobar") {
  const s = load();
  const idleFor = Number(hours(s.idle.lastActivity));
  if (idleFor < IDLE_HOURS + 0.25) {
    console.error(`Demasiado pronto: el inactivo lleva ${idleFor} h sin uso y hacen falta más de ${IDLE_HOURS}. No se toca nada.`);
    process.exit(1);
  }
  const controlIdle = hours(s.control.lastActivity);
  const kept = s.control.lastActivity !== s.control.signedInAt && Number(controlIdle) < IDLE_HOURS;
  const b = await refresh(s.control);
  const a = await refresh(s.idle);
  const filas = [
    [kept, `el control se usó en medio («mantener» corrió) y lleva ${controlIdle} h sin uso`, kept ? "" : "sin esto, la fila del inactivo no prueba nada"],
    [b.ok, "CONTROL: el dueño que usó la app hace menos de 72 h sigue dentro", b.ok ? "" : b.error],
    [b.ok && kept ? !a.ok : false, `el dueño que lleva ${idleFor} h sin usar la app queda fuera`, a.ok ? "¡renovó!" : a.error],
  ];
  for (const [ok, n, d] of filas) console.log(`${ok ? "PASS" : (b.ok && kept ? "FAIL" : "SIN PROBAR")}  ${n}${d ? `  — ${d}` : ""}`);
  for (const o of [s.idle, s.control]) { await svc.from("owners").delete().eq("id", o.id); await svc.auth.admin.deleteUser(o.id); }
  writeFileSync(STATE + `.terminado-${Date.now()}`, JSON.stringify({ ...s, idle: { ...s.idle, refreshToken: null }, control: { ...s.control, refreshToken: null }, result: filas.map(([ok, n]) => ({ ok, n })) }, null, 2));
  (await import("node:fs")).unlinkSync(STATE);
  const ok = filas.every(([o]) => o);
  console.log(`\n${filas.filter(([o]) => o).length}/${filas.length} pasan. Los dos dueños de prueba se borraron.`);
  process.exitCode = ok ? 0 : 1;
} else {
  console.error("Uso: node qa/sesion-72h.mjs preparar | mantener | comprobar");
  process.exit(1);
}
