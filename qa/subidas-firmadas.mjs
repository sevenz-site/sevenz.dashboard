// THE THREE SERVER ACTIONS BORN WITH THE HTTPONLY COOKIE, ATTACKED OVER HTTP (2026-12-08).
//
// With the session cookie HttpOnly the browser no longer holds a session, so two jobs it did
// on its own moved to the server:
//   - `signUpload` / `removeUploads` (lib/storage/signed-upload-actions.ts): every logo,
//     cover, banner, product photo, client photo and receipt now goes up with a one-use URL
//     the server signs, and leftovers are removed by the server.
//   - `beginRecoverySession` (app/reset-password/actions.ts): the tokens of a recovery link
//     become the session cookie on the server.
//
// Each attack has its POSITIVE CONTROL, as in qa:attack-actions: the same call with the
// attacker's own path must WORK, or the row is «SIN PROBAR» and never «BLOQUEADO». The
// verdict is read in Storage, not in the response: the victim's file must still be there.
//
// SEEN RED, 2026-12-08: with the own-folder check removed it still passes, because Storage's
// policy refuses the same calls (the second layer, by design). With BOTH removed (no check,
// and a service-role client) rows 1b, 2a and 2b fail. So it proves nothing of another owner
// gets through; it cannot say which of the two layers stopped it.
//
// `qa:attack-coverage` names this suite as the cover of the three actions
// (qa/attack-surface.mjs).
//
// Dev only (vzqppwrwnmlbrxizskdh), against `npm run dev` on localhost. Creates two throw-away
// owners and deletes them, with their files. Do not run it under `timeout`: a killed run
// skips the `finally` that cleans up.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { cookieDeDueno, idDeLaAccion, llamarAccion } from "./server-action.mjs";

const REF = "vzqppwrwnmlbrxizskdh";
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
const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("Esta suite solo corre contra un servidor local (npm run dev).");
  process.exit(1);
}

const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = () => createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const filas = [];
const check = (n, ok, d = "") => { filas.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  — ${d}` : ""}`); };
// A 1×1 PNG: the logos bucket only takes images.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const usuarios = [];
async function dueno(tag) {
  const email = `zz-subidas-${tag}-${Date.now().toString().slice(-6)}@sevenz-qa.test`;
  const { data, error } = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ Subidas ${tag}`, country: "VE" } });
  if (error) throw new Error(`createUser: ${error.message}`);
  usuarios.push(data.user.id);
  return { id: data.user.id, email };
}
const existe = async (bucket, path) => {
  const i = path.lastIndexOf("/");
  const { data } = await svc.storage.from(bucket).list(path.slice(0, i), { search: path.slice(i + 1) });
  return (data ?? []).some((f) => f.name === path.slice(i + 1));
};
// `removeUploads` returns nothing: the call only has to arrive, the verdict is in Storage.
async function llamarSinResultado(pagina, id, cookie, args) {
  const res = await fetch(`${BASE}${pagina}`, {
    method: "POST",
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Cookie: cookie },
    body: JSON.stringify(args),
  });
  await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} llamando a la acción — ¿id equivocado?`);
}

try {
  const vivo = await fetch(`${BASE}/login`, { redirect: "manual" }).then((r) => r.status).catch(() => 0);
  if (!vivo) throw new Error(`no hay nada en ${BASE}: esta suite necesita «npm run dev»`);

  const A = await dueno("a");
  const B = await dueno("b");
  const cookieA = await cookieDeDueno(env, A.id);

  // The victim's file, put there by the service role.
  const victima = `${B.id}/victima.png`;
  await svc.storage.from("logos").upload(victima, PNG, { contentType: "image/png" });
  check("Preparación: el archivo de B existe", await existe("logos", victima));

  // ── 1. signUpload ─────────────────────────────────────────────────────────
  const idSign = await idDeLaAccion(BASE, "/profile/datos", "signUpload", cookieA);
  const idRemove = await idDeLaAccion(BASE, "/profile/datos", "removeUploads", cookieA);
  check("Se encontraron los ids de signUpload y removeUploads en /profile/datos", Boolean(idSign && idRemove));

  const propio = `${A.id}/qa-${Date.now()}.png`;
  const r1 = await llamarAccion(BASE, "/profile/datos", idSign, cookieA, ["logos", propio]);
  const subida = r1.ok ? await anon().storage.from("logos").uploadToSignedUrl(propio, r1.value.token, PNG, { contentType: "image/png" }) : { error: { message: r1.error } };
  const control = r1.ok && !subida.error && (await existe("logos", propio));
  check("1a. CONTROL: A firma y sube en SU carpeta", control, subida.error?.message ?? "");
  const veredicto = (r) => (control ? !r.ok : false);
  const ataques = [
    ["1b. A firma en la carpeta de B: rechazado", ["logos", `${B.id}/x.png`]],
    ["1c. A firma ENCIMA del archivo de B: rechazado", ["logos", victima]],
    ["1d. A sube con «..» hasta la carpeta de B: rechazado", ["logos", `${A.id}/../${B.id}/x.png`]],
    ["1e. A pide un bucket que la app no escribe (comprobantes): rechazado", ["comprobantes", `${A.id}/x.png`]],
    ["1f. A pide la carpeta sin archivo: rechazado", ["logos", `${A.id}/`]],
  ];
  for (const [n, args] of ataques) {
    const r = await llamarAccion(BASE, "/profile/datos", idSign, cookieA, args);
    check(control ? n : n.replace(/rechazado$/, "SIN PROBAR (el control falló)"), veredicto(r), r.ok ? "¡firmó!" : r.error);
  }
  check("1g. El archivo de B sigue intacto tras los intentos de firma", await existe("logos", victima));
  // Without a session the proxy sends the POST to /login before any action runs.
  const sinSesion = await fetch(`${BASE}/profile/datos`, {
    method: "POST",
    redirect: "manual",
    headers: { "Next-Action": idSign, "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify(["logos", `${B.id}/x.png`]),
  });
  const cuerpo = await sinSesion.text();
  check("1h. Sin sesión no se firma nada", !cuerpo.includes('"token"'), `HTTP ${sinSesion.status}`);

  // ── 2. removeUploads ──────────────────────────────────────────────────────
  await llamarSinResultado("/profile/datos", idRemove, cookieA, ["logos", [victima]]);
  check("2a. A borra el archivo de B por su ruta: sigue ahí", await existe("logos", victima));
  await llamarSinResultado("/profile/datos", idRemove, cookieA, ["logos", [`${A.id}/../${victima}`]]);
  check("2b. A borra el archivo de B subiendo con «..»: sigue ahí", await existe("logos", victima));
  await llamarSinResultado("/profile/datos", idRemove, cookieA, ["logos", [propio]]);
  check("2c. CONTROL: A borra SU archivo: desaparece", control && !(await existe("logos", propio)));

  // ── 3. beginRecoverySession ───────────────────────────────────────────────
  const idRec = await idDeLaAccion(BASE, "/reset-password", "beginRecoverySession", "");
  check("Se encontró el id de beginRecoverySession en /reset-password", Boolean(idRec));
  const recuperar = async (args) => {
    const res = await fetch(`${BASE}/reset-password`, {
      method: "POST",
      headers: { "Next-Action": idRec, "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify([args]),
    });
    const texto = await res.text();
    const sesion = (res.headers.getSetCookie?.() ?? []).some((c) => /^sb-[a-z0-9]+-auth-token(\.\d+)?=[^;]+/.test(c) && !/^sb-[^=]+=;/.test(c));
    return { ok: texto.includes('"ok":true'), sesion };
  };
  // A real recovery link for A, followed the way the e-mail does: Supabase answers with the
  // tokens in the hash of its redirect.
  const { data: link } = await svc.auth.admin.generateLink({ type: "recovery", email: A.email, options: { redirectTo: `${BASE}/reset-password` } });
  const redir = await fetch(link.properties.action_link, { redirect: "manual" });
  const hash = new URLSearchParams((redir.headers.get("location") ?? "").split("#")[1] ?? "");
  const rc = await recuperar({ accessToken: hash.get("access_token"), refreshToken: hash.get("refresh_token") });
  check("3a. CONTROL: un enlace de recuperación real abre la sesión, en cookie", rc.ok && rc.sesion, JSON.stringify(rc));
  const inventado = await recuperar({ accessToken: "eyJhbGciOiJIUzI1NiJ9.e30.x", refreshToken: "inventado" });
  check("3b. Fichas inventadas: no hay sesión", rc.ok ? !inventado.ok && !inventado.sesion : false, JSON.stringify(inventado));
  const codigo = await recuperar({ code: "00000000-0000-0000-0000-000000000000" });
  check("3c. Un código inventado: no hay sesión", rc.ok ? !codigo.ok && !codigo.sesion : false, JSON.stringify(codigo));
  const vacio = await recuperar({});
  check("3d. Sin nada y sin cookie: no hay sesión", !vacio.ok && !vacio.sesion, JSON.stringify(vacio));
} catch (e) {
  check("la suite se detuvo", false, e instanceof Error ? e.stack : String(e));
} finally {
  for (const id of usuarios) {
    for (const b of ["logos", "attachments", "client-profile-pictures", "product-photos"]) {
      const { data } = await svc.storage.from(b).list(id, { limit: 100 });
      const paths = (data ?? []).map((f) => `${id}/${f.name}`);
      if (paths.length) await svc.storage.from(b).remove(paths);
    }
    await svc.from("owners").delete().eq("id", id);
    await svc.auth.admin.deleteUser(id);
  }
  const ok = filas.filter(Boolean).length;
  console.log(`\n${ok}/${filas.length} pasan.`);
  process.exitCode = ok === filas.length ? 0 : 1;
}
