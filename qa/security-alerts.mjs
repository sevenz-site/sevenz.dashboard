// `new_device_login_alert` AND `account_change_alert`: WHAT LEAVES FOR KAPSO (PL-40).
//
// DEV ONLY (vzqppwrwnmlbrxizskdh), and NOTHING LEAVES FOR KAPSO: `fetch` is intercepted before
// it reaches them and the suite asserts what would have gone. Writes one throw-away business,
// its devices, tokens and `whatsapp_sends` rows, and removes them at the end.
//
// WHY IT EXISTS. Both alerts shipped switched off in v0.4.0, and until 2026-11-09 nothing ran
// the code that builds their message: `qa:new-device` checks the database functions and the
// words, and `qa/plantillas-esperadas.mjs` had a row for each that no suite read. A template
// whose parameters do not match what Meta approved fails whole and in silence (46 receipts on
// 2026-10-15), and for these two the silence is the worst case: the shopkeeper believes the
// account is watched and no alert ever arrives. This runs the real functions, with the
// switches on, and compares the envelope with the approved shape.
//
// `next/headers` only works inside a Next request, so a loader hook swaps it for a stub that
// reads the cookie jar and the headers this suite sets before each sign-in.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { register } from "node:module";
import { createClient } from "@supabase/supabase-js";
import { PLANTILLAS_ESPERADAS } from "./plantillas-esperadas.mjs";

const STUB = "data:text/javascript," + encodeURIComponent(
  "export async function cookies(){return globalThis.__qaRequest.cookies}" +
  "export async function headers(){return globalThis.__qaRequest.headers}",
);
register("data:text/javascript," + encodeURIComponent(
  `export async function resolve(s,c,n){if(s==="next/headers"||s==="next/headers.js")return{url:${JSON.stringify(STUB)},shortCircuit:true};return n(s,c)}`,
));

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
process.env.KAPSO_API_KEY ||= "qa-sin-clave";
process.env.RESEND_API_KEY ||= "qa-sin-clave";
// The suite's accounts live on a reserved .test domain, which the app never mails; every
// Resend call is intercepted below, so here it may (see deliverableEmail in code-text.ts).
process.env.QA_EMAIL_INTERCEPTED = "1";
// The real Kapso path, intercepted: never the dev shortcut that pretends the WhatsApp left.
delete process.env.SECOND_FACTOR_WHATSAPP;
delete process.env.NEW_DEVICE_ALERTS;
delete process.env.ACCOUNT_CHANGE_ALERTS;

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${pasa || !detalle ? "" : `  — ${detalle}`}`);
};

// Everything that is not the database stops here: Kapso, and Mixpanel behind it.
const fetchReal = globalThis.fetch;
const aKapso = [];
let kapsoCaido = false;
// Since 2026-12-28 both alerts and the codes also go by email (owner: «También por correo»).
const aCorreo = [];
let correoCaido = false;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.resend.com")) {
    aCorreo.push(JSON.parse(init.body));
    if (correoCaido) return new Response("caído", { status: 500 });
    return new Response(JSON.stringify({ id: "qa" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (u.includes("kapso.ai")) {
    aKapso.push({ url: u, cuerpo: JSON.parse(init.body) });
    if (kapsoCaido) return new Response("caído", { status: 500 });
    return new Response(JSON.stringify({ messages: [{ id: "qa" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (!u.includes(new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname)) return new Response("{}", { status: 200 });
  return fetchReal(url, init);
};

const { recordLoginDevice } = await import("../lib/security/new-device.ts");
const { notifyAccountChange, sendCode } = await import("../lib/security/second-factor.ts");
const { sentToText } = await import("../lib/security/code-text.ts");
const { DEVICE_COOKIE } = await import("../lib/security/device-text.ts");

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
};
// One sign-in: the cookie the browser brings (or none) and what Vercel says about it.
const signIn = async (user, cookie, ua, country, city) => {
  const jar = new Map(cookie ? [[DEVICE_COOKIE, cookie]] : []);
  const h = { "user-agent": ua, "x-vercel-ip-country": country, "x-vercel-ip-city": city };
  globalThis.__qaRequest = {
    cookies: { get: (n) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined), set: (n, v) => jar.set(n, v) },
    headers: { get: (k) => h[k.toLowerCase()] ?? null },
  };
  const r = await recordLoginDevice(user);
  return { r, cookie: jar.get(DEVICE_COOKIE) };
};
const sobre = (m) => {
  const c = m?.cuerpo?.template?.components ?? [];
  const body = c.find((x) => x.type === "body");
  return {
    plantilla: m?.cuerpo?.template?.name,
    idioma: m?.cuerpo?.template?.language?.code,
    to: m?.cuerpo?.to,
    nombres: body?.parameters?.map((p) => p.parameter_name),
    textos: Object.fromEntries((body?.parameters ?? []).map((p) => [p.parameter_name, p.text])),
    boton: c.find((x) => x.type === "button"),
    lineaDeDuenos: m?.url?.includes("1373508439159674"),
  };
};
// What Meta approved for both: a dynamic URL button whose suffix is POSITIONAL, so it goes
// with no `parameter_name` even though the body is NAMED. The suffix is the one-use token.
const botonBien = (b) =>
  b?.sub_type === "url" && b.index === "0" && b.parameters?.length === 1 &&
  !("parameter_name" in b.parameters[0]) && /^[A-Za-z0-9_-]{32}$/.test(b.parameters[0].text ?? "");
const textosLimpios = (t) => Object.values(t).every((x) => x && !/[\n\t]| {5}/.test(x));
const sha256 = (v) => createHash("sha256").update(v).digest("hex");
// The clock of a zone right now and a minute ago, as «4:25 p. m.»: the send happened between
// the two. Built apart from `whenText`, so the check is not the function agreeing with itself.
const horaEn = (zona) => [0, 60_000].map((atras) => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(Date.now() - atras));
  const h = Number(p.find((x) => x.type === "hour").value) % 24;
  return `${h % 12 || 12}:${p.find((x) => x.type === "minute").value} ${h < 12 ? "a. m." : "p. m."}`;
});
// «9 de noviembre a las 4:25 p. m.»: the sentence the owner approved on 2026-11-05.
const FORMA_DE_LA_HORA = /^\d{1,2} de [a-z]+ a las? \d{1,2}:\d{2} [ap]\. m\.$/;

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const email = `qa-security-alerts-${Date.now().toString(36)}@sevenz-qa.test`;
const NUMERO = "570000000001";
let ownerId = null;
try {
  const { data: u, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: "QA Alertas", country: "VE", first_name: "QA", last_name: "Alertas" } });
  if (error) throw new Error(`createUser: ${error.message}`);
  ownerId = u.user.id;
  const { error: eW } = await admin.from("owners").update({ whatsapp: NUMERO }).eq("id", ownerId);
  if (eW) throw new Error(`owners.whatsapp: ${eW.message}`);
  const user = { id: ownerId, email };

  // ── 1. The new-device alert ────────────────────────────────────────────
  const esperadoAparato = PLANTILLAS_ESPERADAS.new_device_login_alert;
  process.env.NEW_DEVICE_ALERTS = "on";

  const a = await signIn(user, null, UA.iphone, "VE", "Barquisimeto");
  check("1a. encendido: el primer aparato de la cuenta entra sin aviso, ni por WhatsApp ni por correo", a.r.isNew === true && a.r.alerted === false && aKapso.length === 0 && aCorreo.length === 0, JSON.stringify(a.r));
  check("1b. y el navegador se lleva su cookie de aparato", /^[A-Za-z0-9_-]{32,}$/.test(a.cookie ?? ""), String(a.cookie));

  const b = await signIn(user, a.cookie, UA.iphone, "VE", "Caracas");
  check("1c. la misma cookie desde otra ciudad: conocido, sin aviso", b.r.isNew === false && b.r.alerted === false && aKapso.length === 0, JSON.stringify(b.r));

  const c = await signIn(user, null, UA.iphone, "VE", "Caracas");
  check("1d. cookie borrada, mismo navegador y su última ciudad: conocido por lugar, sin aviso", c.r.isNew === false && aKapso.length === 0, JSON.stringify(c.r));
  // The false alert this suite found on 2026-11-09, fixed by migration 199: 1c moved this
  // iPhone to Caracas, and coming back to Barquisimeto without the cookie wrote to the owner.
  const c2 = await signIn(user, null, UA.iphone, "VE", "Barquisimeto");
  check("1d2. cookie borrada y de vuelta en su ciudad de siempre: conocido, sin aviso falso (199)", c2.r.isNew === false && aKapso.length === 0, `${JSON.stringify(c2.r)} · ${aKapso.length} a Kapso`);

  delete process.env.NEW_DEVICE_ALERTS;
  const d = await signIn(user, null, UA.windows, "CO", "Bogot%C3%A1");
  check("1e. APAGADO: un aparato nuevo se registra y no sale nada, tampoco correo", d.r.isNew === true && d.r.alerted === false && aKapso.length === 0 && aCorreo.length === 0, JSON.stringify(d.r));

  process.env.NEW_DEVICE_ALERTS = "on";
  const e = await signIn(user, null, UA.android, "VE", "Maracaibo");
  const s1 = sobre(aKapso[0]);
  check("1f. ENCENDIDO: un aparato nuevo manda UN aviso", e.r.isNew === true && e.r.alerted === true && aKapso.length === 1, `${JSON.stringify(e.r)} · ${aKapso.length} a Kapso`);
  check("1g. la plantilla aprobada, en español", s1.plantilla === "new_device_login_alert" && s1.idioma === "es", `${s1.plantilla} · ${s1.idioma}`);
  check("1h. los parámetros del cuerpo, con su nombre y en su orden", JSON.stringify(s1.nombres) === JSON.stringify(esperadoAparato.cuerpo), `esperado ${JSON.stringify(esperadoAparato.cuerpo)} · visto ${JSON.stringify(s1.nombres)}`);
  check("1i. el botón «No fui yo» lleva su sufijo, posicional y sin nombre", esperadoAparato.boton === "url_suffix" && botonBien(s1.boton), JSON.stringify(s1.boton));
  check("1j. dice el aparato y el lugar de ESA entrada", s1.textos.device === "un Android con Chrome" && s1.textos.place === "Maracaibo, Venezuela", JSON.stringify(s1.textos));
  check("1k. la hora es la de Venezuela, escrita como se aprobó", FORMA_DE_LA_HORA.test(s1.textos.when ?? "") && horaEn("America/Caracas").some((x) => (s1.textos.when ?? "").endsWith(`a las ${x}`) || (s1.textos.when ?? "").endsWith(`a la ${x}`)), `${s1.textos.when} · esperada ${horaEn("America/Caracas")[0]}`);
  check("1l. ningún parámetro va vacío ni con saltos de línea", textosLimpios(s1.textos), JSON.stringify(s1.textos));
  check("1m. al número del perfil, por la línea de dueños", s1.to === NUMERO && s1.lineaDeDuenos === true, `${s1.to} · ${aKapso[0]?.url}`);

  const token1 = s1.boton?.parameters?.[0]?.text ?? "";
  const { data: pk } = await admin.rpc("peek_not_me_token", { p_token_hash: sha256(token1) });
  check("1n. el sufijo del botón es un token vivo de «No fui yo»", pk?.ok === true, JSON.stringify(pk));
  // The same alert by email (2026-12-28).
  const m1 = aCorreo[0];
  check("1n2. y sale UN correo, a la cuenta que entró", aCorreo.length === 1 && m1?.to?.[0] === email, `${aCorreo.length} correos · ${JSON.stringify(m1?.to)}`);
  check("1n3. el correo dice el aparato, el lugar y la hora de esa entrada", (m1?.text ?? "").includes("un Android con Chrome") && (m1?.text ?? "").includes("Maracaibo, Venezuela") && (m1?.text ?? "").includes(s1.textos.when ?? "∅"), m1?.text);
  check("1n4. su enlace lleva el MISMO token que el botón de WhatsApp", (m1?.text ?? "").includes(`/cuenta/no-fui-yo/${token1}`) && token1.length === 32, m1?.text);
  check("1n5. texto plano, con un solo enlace y el pie de siempre", !("html" in (m1 ?? {})) && ((m1?.text ?? "").match(/https?:\/\//g) ?? []).length === 1 && (m1?.text ?? "").includes("Sevenz nunca te pide"), m1?.text);

  const f = await signIn(user, e.cookie, UA.android, "VE", "Maracaibo");
  check("1o. ese aparato vuelve a entrar: ya es conocido, no hay segundo aviso", f.r.isNew === false && aKapso.length === 1 && aCorreo.length === 1, `${JSON.stringify(f.r)} · ${aKapso.length} a Kapso · ${aCorreo.length} correos`);

  kapsoCaido = true;
  const g = await signIn(user, null, UA.firefox, "VE", "Valencia");
  kapsoCaido = false;
  check("1p. Kapso caído: la entrada no se rompe, y el correo sí avisa", g.r.isNew === true && g.r.alerted === true && aKapso.length === 2 && aCorreo.length === 2, `${JSON.stringify(g.r)} · ${aCorreo.length} correos`);

  kapsoCaido = true;
  correoCaido = true;
  const g2 = await signIn(user, null, UA.firefox, "CO", "Cali");
  kapsoCaido = false;
  correoCaido = false;
  check("1p2. Kapso Y Resend caídos: la entrada no se rompe, y dice que no avisó", g2.r.isNew === true && g2.r.alerted === false && aKapso.length === 3 && aCorreo.length === 3, JSON.stringify(g2.r));

  await admin.from("owners").update({ whatsapp: null }).eq("id", ownerId);
  const h = await signIn(user, null, UA.mac, "VE", "Mérida");
  check("1q. cuenta sin número de WhatsApp: no llama a Kapso, y avisa por correo (antes no avisaba)", h.r.isNew === true && h.r.alerted === true && aKapso.length === 3 && aCorreo.length === 4, `${JSON.stringify(h.r)} · ${aCorreo.length} correos`);
  await admin.from("owners").update({ whatsapp: NUMERO }).eq("id", ownerId);

  // ── 2. The number / email change alert ─────────────────────────────────
  const esperadoCambio = PLANTILLAS_ESPERADAS.account_change_alert;
  const antes = aKapso.length;
  const cambio = { ownerId, email, to: NUMERO, ownerCountry: "VE", what: "number", newValueMasked: "···· 0265" };

  const correosAntes = aCorreo.length;
  const apagado = await notifyAccountChange({ ...cambio, emailTo: email });
  check("2a. APAGADO: cambiar el número no manda nada, tampoco correo", apagado === false && aKapso.length === antes && aCorreo.length === correosAntes, String(apagado));

  process.env.ACCOUNT_CHANGE_ALERTS = "on";
  const numero = await notifyAccountChange(cambio);
  const s2 = sobre(aKapso[antes]);
  check("2b. ENCENDIDO: cambiar el número manda UN aviso", numero === true && aKapso.length === antes + 1, `${numero} · ${aKapso.length - antes} a Kapso`);
  check("2c. la plantilla aprobada, en español", s2.plantilla === "account_change_alert" && s2.idioma === "es", `${s2.plantilla} · ${s2.idioma}`);
  check("2d. los parámetros del cuerpo, con su nombre y en su orden", JSON.stringify(s2.nombres) === JSON.stringify(esperadoCambio.cuerpo), `esperado ${JSON.stringify(esperadoCambio.cuerpo)} · visto ${JSON.stringify(s2.nombres)}`);
  check("2e. el botón «No fui yo» lleva su sufijo, posicional y sin nombre", esperadoCambio.boton === "url_suffix" && botonBien(s2.boton), JSON.stringify(s2.boton));
  check("2f. dice qué cambió y a qué, enmascarado", s2.textos.what === "el número de WhatsApp" && s2.textos.new_value === "···· 0265", JSON.stringify(s2.textos));
  check("2g. va al número que se le pasa (el anterior), por la línea de dueños", s2.to === NUMERO && s2.lineaDeDuenos === true, `${s2.to}`);
  check("2h. ningún parámetro va vacío ni con saltos de línea", textosLimpios(s2.textos), JSON.stringify(s2.textos));
  const { data: pk2 } = await admin.rpc("peek_not_me_token", { p_token_hash: sha256(s2.boton?.parameters?.[0]?.text ?? "") });
  check("2i. el sufijo del botón es un token vivo de «No fui yo»", pk2?.ok === true, JSON.stringify(pk2));

  const correo = await notifyAccountChange({ ...cambio, ownerCountry: "CO", what: "email", newValueMasked: "j***@gmail.com" });
  const s3 = sobre(aKapso[antes + 1]);
  check("2j. cambiar el correo: mismo sobre, y dice «el correo»", correo === true && s3.textos.what === "el correo" && s3.textos.new_value === "j***@gmail.com" && botonBien(s3.boton), JSON.stringify(s3.textos));
  check("2j2. a un negocio colombiano, la hora es la de Colombia", FORMA_DE_LA_HORA.test(s3.textos.when ?? "") && horaEn("America/Bogota").some((x) => (s3.textos.when ?? "").endsWith(`a las ${x}`) || (s3.textos.when ?? "").endsWith(`a la ${x}`)), `${s3.textos.when} · esperada ${horaEn("America/Bogota")[0]}`);

  const sinNumero = await notifyAccountChange({ ...cambio, to: null });
  check("2k. sin número al que avisar: no se llama a nadie", sinNumero === false && aKapso.length === antes + 2, String(sinNumero));

  kapsoCaido = true;
  const caido = await notifyAccountChange(cambio);
  kapsoCaido = false;
  check("2l. Kapso caído: el cambio no se rompe, y dice que no avisó", caido === false, String(caido));
  check("2l2. y sin `emailTo` no sale ningún correo (2b a 2l no lo pasan)", aCorreo.length === correosAntes, `${aCorreo.length - correosAntes} correos`);

  // The same alert by email (2026-12-28). A number change: to the account email.
  const kAntes = aKapso.length;
  const conCorreo = await notifyAccountChange({ ...cambio, emailTo: email });
  const m2 = aCorreo[correosAntes];
  const tokenWa = sobre(aKapso[kAntes]).boton?.parameters?.[0]?.text ?? "∅";
  check("2m. cambiar el número con `emailTo`: un WhatsApp y UN correo, a ese correo", conCorreo === true && aKapso.length === kAntes + 1 && aCorreo.length === correosAntes + 1 && m2?.to?.[0] === email, `${aCorreo.length - correosAntes} correos`);
  check("2n. el correo dice qué cambió y a qué, con el mismo token del botón", (m2?.subject ?? "").includes("el número de WhatsApp") && (m2?.text ?? "").includes("···· 0265") && (m2?.text ?? "").includes(`/cuenta/no-fui-yo/${tokenWa}`), `${m2?.subject} · ${m2?.text}`);

  // An email change warns the OLD address (the caller passes it): sent to the new one, a thief would warn himself.
  const viejo = `viejo-${Date.now().toString(36)}@sevenz-qa.test`;
  const r3 = await notifyAccountChange({ ...cambio, what: "email", newValueMasked: "n***@gmail.com", emailTo: viejo });
  const m3 = aCorreo[correosAntes + 1];
  check("2o. cambiar el correo: el aviso va al correo que se pasa (el anterior)", r3 === true && m3?.to?.[0] === viejo && (m3?.subject ?? "").includes("el correo") && (m3?.text ?? "").includes("n***@gmail.com"), JSON.stringify(m3?.to));

  // No WhatsApp at all: the email alone now warns (it used to warn nobody).
  const kAntes2 = aKapso.length;
  const soloCorreo = await notifyAccountChange({ ...cambio, to: null, emailTo: email });
  check("2p. sin número pero con correo: avisa solo por correo", soloCorreo === true && aKapso.length === kAntes2 && aCorreo.length === correosAntes + 3, `${soloCorreo} · ${aCorreo.length - correosAntes} correos`);

  // A reserved test domain is never mailed in the app (the suite turns that off above).
  delete process.env.QA_EMAIL_INTERCEPTED;
  const reservado = await notifyAccountChange({ ...cambio, to: null, emailTo: email });
  process.env.QA_EMAIL_INTERCEPTED = "1";
  check("2q. un correo .test nunca se manda fuera de la suite", reservado === false && aCorreo.length === correosAntes + 3, String(reservado));
  process.env.ACCOUNT_CHANGE_ALERTS = "";

  // ── 3. The codes, by WhatsApp and by email ─────────────────────────────
  const c0k = aKapso.length;
  const c0m = aCorreo.length;
  const login = await sendCode({ ownerId, email, purpose: "login", channel: "whatsapp", target: NUMERO, ownerCountry: "VE" });
  const wa = aKapso[c0k];
  const mc = aCorreo[c0m];
  const codigoWa = wa?.cuerpo?.template?.components?.find((x) => x.type === "body")?.parameters?.[0]?.text ?? "∅";
  check("3a. un código de entrada sale por WhatsApp Y por correo", login.ok === true && aKapso.length === c0k + 1 && aCorreo.length === c0m + 1 && login.emailCopy === email && login.whatsappOk === true, JSON.stringify(login));
  check("3b. el MISMO código en los dos", /^\d{6}$/.test(codigoWa) && (mc?.text ?? "").includes(`\n${codigoWa}\n`) && (mc?.subject ?? "").endsWith(codigoWa), `${codigoWa} · ${mc?.subject}`);
  check("3c. el correo del código no lleva enlaces", !/https?:\/\//.test(mc?.text ?? ""), mc?.text);
  check("3d. la pantalla dice los dos sitios", sentToText(login.channel, login.target, login.emailCopy, login.whatsappOk) === "Te enviamos un código al WhatsApp que termina en 0001 y al correo q***@sevenz-qa.test.", sentToText(login.channel, login.target, login.emailCopy, login.whatsappOk));

  const c1k = aKapso.length;
  const c1m = aCorreo.length;
  const nuevo = await sendCode({ ownerId, email, purpose: "number", channel: "whatsapp", target: "570000000002", ownerCountry: "VE" });
  check("3e. el código para un número NUEVO va solo a ese número: el correo no prueba que el número es suyo", nuevo.ok === true && aKapso.length === c1k + 1 && aCorreo.length === c1m && nuevo.emailCopy === null, JSON.stringify(nuevo));

  const c2m = aCorreo.length;
  const soporte = await sendCode({ ownerId, email, purpose: "admin_email", channel: "whatsapp", target: NUMERO, ownerCountry: "VE" });
  check("3f. el código que pide soporte para cambiar el correo va solo al WhatsApp", soporte.ok === true && aCorreo.length === c2m && soporte.emailCopy === null, JSON.stringify(soporte));

  kapsoCaido = true;
  const salvado = await sendCode({ ownerId, email, purpose: "password", channel: "whatsapp", target: NUMERO, ownerCountry: "VE" });
  kapsoCaido = false;
  check("3g. WhatsApp rechazado: el código llega igual por correo, y la pantalla dice solo el correo", salvado.ok === true && salvado.whatsappOk === false && salvado.emailCopy === email && sentToText(salvado.channel, salvado.target, salvado.emailCopy, salvado.whatsappOk) === "Te enviamos un código al correo q***@sevenz-qa.test.", JSON.stringify(salvado));

  kapsoCaido = true;
  correoCaido = true;
  const nada = await sendCode({ ownerId, email, purpose: "enable", channel: "whatsapp", target: NUMERO, ownerCountry: "VE" });
  kapsoCaido = false;
  correoCaido = false;
  check("3h. los dos caídos: «No pudimos enviar el código», como antes", nada.ok === false && nada.code === "send_failed", JSON.stringify(nada));
  await admin.from("owner_login_codes").delete().eq("owner_id", ownerId);
} catch (e) {
  check("la suite corrió entera", false, e instanceof Error ? e.message : String(e));
} finally {
  if (ownerId) {
    await admin.from("whatsapp_sends").delete().eq("owner_id", ownerId);
    await admin.auth.admin.deleteUser(ownerId);
  }
  const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("email", email);
  check("4. limpieza: el negocio de prueba ya no existe", count === 0, String(count));
}

const ok = filas.filter(Boolean).length;
console.log(`\n${ok}/${filas.length} pasan. A Kapso y a Resend de verdad: 0 (${aKapso.length} y ${aCorreo.length} interceptados).`);
process.exit(ok === filas.length ? 0 : 1);
