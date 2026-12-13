// WHAT THE SESSION COOKIES LOOK LIKE ON THE WIRE, AND WHAT THE PROXY DOES WITHOUT THEM.
//
// Owner's decisions of 2026-12-08: the session cookie HttpOnly, Secure (on https),
// SameSite=Strict and 72 hours without use; `sz_device` the same 72 hours, renewed with use,
// and Strict; a page opened from another site gets one same-site reload instead of the
// sign-in screen; and a session that closed on its own says so on /login.
//
// Measured on the `Set-Cookie` headers the dev server actually sends, not on our own
// constants: `@supabase/ssr` 0.12.4 overwrote `maxAge` with 400 days whatever we passed
// (lib/supabase/cookie-options.ts), and only reading the header shows that.
//
// What this cannot see: whether a real browser honours Strict on a link from another site
// (`Sec-Fetch-Site` is set by hand here), and `Secure`, which a production build adds and
// `next dev` on http does not. Both are rows of the browser check, not of this suite.
//
// Dev only (vzqppwrwnmlbrxizskdh), against `npm run dev` on localhost. Creates one
// throw-away owner and deletes it at the end.
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createClient } from "@supabase/supabase-js";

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
const COOKIE = `sb-${REF}-auth-token`;
const IDLE = 72 * 3600;

const filas = [];
const check = (n, ok, d = "") => { filas.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  — ${d}` : ""}`); };

// A page visit, the way a browser makes one: these two headers are what `isPageVisit` reads.
const PAGE = { Accept: "text/html", "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate" };

// Node's `fetch` (undici) overwrites `Sec-Fetch-Mode` with `cors` whatever is passed, so a
// request that must look like a navigation goes through `node:http`, which sends the headers
// as given. Only what the bounce rows read: status, headers, body.
function rawFetch(url, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: {
            get: (n) => { const v = res.headers[n.toLowerCase()]; return Array.isArray(v) ? v.join(", ") : (v ?? null); },
            getSetCookie: () => res.headers["set-cookie"] ?? [],
          },
          text: async () => body,
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function cookieHeader(session) {
  const value = "base64-" + Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const MAX = 3180;
  return value.length <= MAX
    ? `${COOKIE}=${value}`
    : Array.from({ length: Math.ceil(value.length / MAX) }, (_, i) => `${COOKIE}.${i}=${value.slice(i * MAX, (i + 1) * MAX)}`).join("; ");
}

function parseSetCookies(res) {
  return res.headers.getSetCookie().map((raw) => {
    const [pair, ...attrs] = raw.split(";").map((s) => s.trim());
    const i = pair.indexOf("=");
    const a = Object.fromEntries(attrs.map((x) => { const j = x.indexOf("="); return j < 0 ? [x.toLowerCase(), true] : [x.slice(0, j).toLowerCase(), x.slice(j + 1)]; }));
    return { name: pair.slice(0, i), value: pair.slice(i + 1), a };
  });
}

const stamp = Date.now().toString().slice(-6);
const email = `zz-cookies-${stamp}@sevenz-qa.test`;
let ownerId = null;

try {
  const { data: u, error } = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "ZZ Cookies", country: "VE" } });
  if (error) throw error;
  ownerId = u.user.id;
  const { data: link } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  const { data: v, error: eOtp } = await anon().auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eOtp) throw eOtp;

  // 1. A session whose access token reads as expired makes the proxy refresh it, which is
  //    the moment @supabase/ssr writes the cookie. That write is what is measured.
  const stale = { ...v.session, expires_at: Math.floor(Date.now() / 1000) - 60 };
  const r1 = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: { ...PAGE, Cookie: cookieHeader(stale) } });
  const set1 = parseSetCookies(r1);
  const auth = set1.filter((c) => c.name.startsWith(COOKIE) && c.value);
  check("El proxy renueva la sesión y escribe la cookie", auth.length > 0, `HTTP ${r1.status}, ${auth.length} trozo(s)`);
  for (const c of auth) {
    check(`${c.name}: HttpOnly`, c.a.httponly === true);
    check(`${c.name}: SameSite=Strict`, String(c.a.samesite).toLowerCase() === "strict", `SameSite=${c.a.samesite}`);
    check(`${c.name}: 72 h (Max-Age ${IDLE})`, Number(c.a["max-age"]) === IDLE, `Max-Age=${c.a["max-age"]}`);
    check(`${c.name}: Path=/`, c.a.path === "/");
  }

  // 2. `sz_device` and the «had a session» marker, on that same page visit.
  const device = set1.find((c) => c.name === "sz_device");
  check("sz_device se escribe en la primera página con sesión", Boolean(device?.value));
  if (device) {
    check("sz_device: HttpOnly", device.a.httponly === true);
    check("sz_device: SameSite=Strict", String(device.a.samesite).toLowerCase() === "strict", `SameSite=${device.a.samesite}`);
    check(`sz_device: 72 h (Max-Age ${IDLE})`, Number(device.a["max-age"]) === IDLE, `Max-Age=${device.a["max-age"]}`);
  }
  const marker = set1.find((c) => c.name === "sz_signed_in");
  check("sz_signed_in=1 se escribe con sesión", marker?.value === "1");
  if (marker) check("sz_signed_in: HttpOnly y Strict", marker.a.httponly === true && String(marker.a.samesite).toLowerCase() === "strict");

  // 3. Sliding: a later page with the device cookie renews it with the SAME value.
  const fresh = auth.length ? auth.map((c) => `${c.name}=${c.value}`).join("; ") : cookieHeader(v.session);
  const r3 = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: { ...PAGE, Cookie: `${fresh}; sz_device=${device?.value}; sz_signed_in=1` } });
  const set3 = parseSetCookies(r3);
  const renewed = set3.find((c) => c.name === "sz_device");
  check("sz_device se renueva con el mismo valor en cada página", renewed?.value === device?.value && Number(renewed?.a["max-age"]) === IDLE, `HTTP ${r3.status}`);
  check("sz_signed_in no se reescribe si ya está", !set3.some((c) => c.name === "sz_signed_in"));
  // A background fetch (not a page) does not renew anything.
  const r3b = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: { Accept: "*/*", "Sec-Fetch-Dest": "empty", Cookie: `${fresh}; sz_device=${device?.value}` } });
  check("Una petición que no es página no toca sz_device", !parseSetCookies(r3b).some((c) => c.name === "sz_device"));
  // ...but it does leave the «had a session» marker when it is missing: after signing in,
  // the app moves through the router and may not load a document again for days (found by
  // the v0.16.1 checklist: the notice did not show after a sign-in with no page reload).
  const r3c = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: { Accept: "text/x-component", RSC: "1", "Sec-Fetch-Dest": "empty", Cookie: `${fresh}; sz_device=${device?.value}` } });
  const marker3c = parseSetCookies(r3c).find((c) => c.name === "sz_signed_in");
  check("sz_signed_in=1 también se escribe en una petición del router (sin recargar la página)", marker3c?.value === "1" && marker3c.a.httponly === true && String(marker3c.a.samesite).toLowerCase() === "strict", `HTTP ${r3c.status}`);

  // 4. The cross-site bounce.
  const r4 = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site" } });
  const body4 = await r4.text();
  check("Desde otro sitio y sin cookie: una recarga, no el login", r4.status === 200 && /http-equiv="refresh" content="0"/.test(body4), `HTTP ${r4.status}`);
  check("La recarga no se guarda en caché", (r4.headers.get("cache-control") ?? "").includes("no-store"));
  const r4b = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "same-origin" } });
  check("La recarga (same-origin) sin sesión va al login: no hay bucle", r4b.status === 307 && (r4b.headers.get("location") ?? "").includes("/login"), `HTTP ${r4b.status} → ${r4b.headers.get("location")}`);
  const r4c = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site", Cookie: fresh } });
  check("Desde otro sitio CON cookie (navegador con Lax antiguo): pasa normal", r4c.status === 200 && !/http-equiv="refresh"/.test(await r4c.text()), `HTTP ${r4c.status}`);
  const r4d = await rawFetch(`${BASE}/dashboard`, { method: "POST", headers: { "Sec-Fetch-Site": "cross-site" } });
  check("Un POST desde otro sitio no recibe la recarga", r4d.status !== 200 || !/http-equiv="refresh"/.test(await r4d.text()), `HTTP ${r4d.status}`);
  // The browser pane of the Claude desktop app navigates with `dest=empty` and `mode=navigate`;
  // a check on `dest` let it through to /login on 2026-12-08.
  const r4f = await rawFetch(`${BASE}/dashboard`, { headers: { Accept: "text/html", "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "cross-site" } });
  check("Una navegación con dest=empty (panel de Claude) también rebota", r4f.status === 200 && /http-equiv="refresh"/.test(await r4f.text()), `HTTP ${r4f.status}`);
  const r4g = await rawFetch(`${BASE}/dashboard`, { headers: { Accept: "text/html", "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "cross-site" } });
  check("Un fetch() desde otro sitio no recibe la recarga", r4g.status !== 200 || !/http-equiv="refresh"/.test(await r4g.text()), `HTTP ${r4g.status}`);
  // 4b. At most one reload. A browser that called the reload `cross-site` too would loop
  // without this; here that second request is made by hand, with the mark the first one left.
  const mark4 = parseSetCookies(r4).find((c) => c.name === "sz_reloaded");
  check("La recarga deja su marca: sz_reloaded=1, HttpOnly, Lax, 10 segundos", mark4?.value === "1" && mark4.a.httponly === true && String(mark4.a.samesite).toLowerCase() === "lax" && Number(mark4.a["max-age"]) === 10, JSON.stringify(mark4?.a ?? null));
  const isGone = (c) => Boolean(c) && (c.value === "" || String(c.a.expires ?? "").includes("1970") || Number(c.a["max-age"]) === 0);
  const r4h = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site", Cookie: "sz_reloaded=1" } });
  const body4h = await r4h.text();
  check("Con la marca, otra llegada «cross-site» NO recarga: va al login (no hay bucle)", r4h.status === 307 && (r4h.headers.get("location") ?? "").includes("/login") && !/http-equiv="refresh"/.test(body4h), `HTTP ${r4h.status} → ${r4h.headers.get("location")}`);
  check("…y ahí la marca se queda, para que el salto al login tampoco recargue", !parseSetCookies(r4h).some((c) => c.name === "sz_reloaded"));
  const r4i = await rawFetch(`${BASE}/login`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site", Cookie: "sz_reloaded=1" } });
  check("El login, con la marca y «cross-site», se dibuja sin recargar", r4i.status === 200 && !/http-equiv="refresh"/.test(await r4i.text()), `HTTP ${r4i.status}`);
  const r4j = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "same-origin", Cookie: `${fresh}; sz_reloaded=1` } });
  check("La recarga que llega bien (same-origin, con sesión) entra y borra la marca", r4j.status === 200 && isGone(parseSetCookies(r4j).find((c) => c.name === "sz_reloaded")), `HTTP ${r4j.status}`);
  const r4k = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "same-origin", Cookie: "sz_reloaded=1" } });
  check("La recarga que llega bien y sin sesión va al login y borra la marca", r4k.status === 307 && isGone(parseSetCookies(r4k).find((c) => c.name === "sz_reloaded")), `HTTP ${r4k.status}`);
  const r4m = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site", Cookie: `${fresh}; sz_reloaded=1` } });
  check("«cross-site» con sesión y con la marca: entra, y la marca no se toca", r4m.status === 200 && !parseSetCookies(r4m).some((c) => c.name === "sz_reloaded"), `HTTP ${r4m.status}`);
  const r4e = await rawFetch(`${BASE}/s/no-existe-zz`, { headers: { ...PAGE, "Sec-Fetch-Site": "cross-site" } });
  check("El enlace del cliente /s/ no rebota (no usa sesión)", !/http-equiv="refresh"/.test(await r4e.text()), `HTTP ${r4e.status}`);

  // 4c. Opening the installed app from its icon (v0.18.1). Android sends that first request
  // without the Strict cookie and with `Sec-Fetch-Site: none`, not `cross-site`; until
  // 2026-12-11 it went straight to /login with the session alive.
  const r4n = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "none" } });
  check("Abrir la app desde el icono (none) sin cookie: una recarga, no el login", r4n.status === 200 && /http-equiv="refresh" content="0"/.test(await r4n.text()) && parseSetCookies(r4n).find((c) => c.name === "sz_reloaded")?.value === "1", `HTTP ${r4n.status}`);
  const r4o = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "none", Cookie: fresh } });
  check("none CON sesión (dirección escrita, marcador): entra sin recargar", r4o.status === 200 && !/http-equiv="refresh"/.test(await r4o.text()), `HTTP ${r4o.status}`);
  const r4p = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "none", Cookie: "sz_reloaded=1" } });
  check("none con la marca: va al login sin recargar, y la marca se queda", r4p.status === 307 && (r4p.headers.get("location") ?? "").includes("/login") && !parseSetCookies(r4p).some((c) => c.name === "sz_reloaded"), `HTTP ${r4p.status} → ${r4p.headers.get("location")}`);
  const r4q = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "same-site" } });
  check("same-site sin cookie (otro subdominio nuestro) no recarga: va al login", r4q.status === 307 && (r4q.headers.get("location") ?? "").includes("/login"), `HTTP ${r4q.status}`);
  const r4r = await rawFetch(`${BASE}/dashboard`, { headers: { ...PAGE, "Sec-Fetch-Site": "none", Cookie: "sz_signed_in=1" } });
  check("none sin sesión pero con el marcador: también recarga primero (el aviso sale después)", r4r.status === 200 && /http-equiv="refresh"/.test(await r4r.text()), `HTTP ${r4r.status}`);

  // 5. «Por seguridad, tu sesión se cerró».
  const r5 = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: { ...PAGE, Cookie: "sz_signed_in=1" } });
  const loc5 = r5.headers.get("location") ?? "";
  check("Sin sesión y con la marca: /login?sesion=cerrada", r5.status === 307 && loc5.includes("/login?sesion=cerrada"), `→ ${loc5}`);
  const del5 = parseSetCookies(r5).find((c) => c.name === "sz_signed_in");
  check("…y la marca se borra (el aviso sale una vez)", Boolean(del5) && (del5.value === "" || del5.a.expires?.includes("1970") || Number(del5.a["max-age"]) === 0));
  const r5b = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: PAGE });
  check("Sin sesión y sin la marca: /login a secas", r5b.status === 307 && !(r5b.headers.get("location") ?? "").includes("sesion="), `→ ${r5b.headers.get("location")}`);
  const r5c = await fetch(`${BASE}/login?sesion=cerrada`, { headers: PAGE });
  check("La pantalla de entrar lleva el aviso", (await r5c.text()).includes("Por seguridad, tu sesión se cerró."));
} catch (e) {
  check("La suite terminó sin errores", false, e instanceof Error ? e.message : String(e));
} finally {
  if (ownerId) {
    const { error } = await svc.auth.admin.deleteUser(ownerId);
    console.log(error ? `No se pudo borrar el dueño de prueba ${ownerId}: ${error.message}` : "Dueño de prueba borrado.");
  }
}

const malas = filas.filter((ok) => !ok).length;
console.log(`\n${filas.length - malas}/${filas.length} pasan`);
process.exit(malas ? 1 : 0);
