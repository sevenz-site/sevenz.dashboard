// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) -- reads .env.local and refuses anything else.
//
// WRITES in dev: a client, products, layaways and (for the promotion rows) one promotion. The
// `finally` deletes all of it BY ID, even if the run dies halfway.
//
// NEEDS `npm run dev` RUNNING on port 3000 (or QA_BASE_URL).
//
// ===========================================================================
// WHY THIS SUITE EXISTS NEXT TO `qa:apartados` (CT-186, stage 3)
//
// `qa:apartados` calls `create_layaway` directly with the owner's session: it proves the
// database (grants, RLS, triggers, the stock and the calendar checks). What it cannot reach is
// `crearApartado`, the server action, because a "use server" file cannot be imported from Node.
// And most of the money rules live there, in TypeScript: the prices resolved from the product
// (never the browser's), the promotion only through «Ventas en apartado», the deadline and
// installment limits, the retention per currency including bolívares, the installment calendar,
// the frozen cost, and the refusal of the Mostrador and of another business's client.
//
// It calls the action the way the browser does, with the owner's session as a cookie, so every
// row below is the shopkeeper's real door -- the same technique as `qa:venta-accion`, whose
// comments explain how the action id is discovered and why a broken transport throws instead of
// reading as a refusal.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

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
  console.error("Este script ESCRIBE. Nunca contra producción.");
  process.exit(1);
}

const BASE = process.env.QA_BASE_URL ?? "http://localhost:3000";
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});

const rows = [];
function check(name, pass, detail) {
  rows.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}
// A row that could not run is said, never counted as a pass (CLAUDE.md, «Test every requirement
// before reporting it delivered»).
const skipped = [];
function skip(name, why) {
  skipped.push(name);
  console.log(`SKIP  ${name}  — ${why}`);
}

const MARK = "ZZ QA apartado-accion";
const ids = { clients: [], products: [], layaways: [], promotions: [], sales: [] };
// What is CONVERTED is rounded at the business's two or three decimals (migration 278); sums of
// stored amounts only lose the binary noise.
let usdEur = 2;
const r2 = (n) => Math.round(n * 1000) / 1000;
const converted = (n) => Math.round(n * 10 ** usdEur) / 10 ** usdEur;

// The business's day, as `businessToday` computes it (Venezuela).
const todayVE = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

// Same discovery as `qa/venta-accion.mjs` (see its comment «EL PATRÓN, Y LAS DOS FORMAS DE
// EQUIVOCARLO»): the id sits next to the action's name inside its own call, with no parenthesis
// in between.
// `page` is the screen whose chunks import the action: the layaway's own actions live on its
// detail screen, not on the sale wizard.
async function actionId(name, cookie, page = "/ventas/nueva") {
  const res = await fetch(`${BASE}${page}`, { headers: { Cookie: cookie } });
  if (!res.ok) throw new Error(`${page} respondió HTTP ${res.status} en ${BASE}`);
  const html = await res.text();
  const urls = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/[^"]+\.js)"/g)].map((m) => m[1]))];
  if (urls.length === 0) throw new Error("la página no declara ningún chunk — ¿la sesión no entró?");
  const seen = new Set(urls);
  const texts = new Map();
  for (const u of [...urls]) {
    const r = await fetch(`${BASE}${u}`);
    if (!r.ok) continue;
    const t = await r.text();
    texts.set(u, t);
    for (const m of t.matchAll(/["'(]((?:\/_next\/)[^"')]+?\.js)["')]/g)) {
      if (!seen.has(m[1]) && seen.size < 400) {
        seen.add(m[1]);
        urls.push(m[1]);
      }
    }
  }
  const re = new RegExp(`"([0-9a-f]{40,})"[^()]{0,200}?"${name}"`);
  for (const u of urls) {
    let t = texts.get(u);
    if (t == null) {
      const r = await fetch(`${BASE}${u}`);
      if (!r.ok) continue;
      t = await r.text();
    }
    const m = re.exec(t);
    if (m) return m[1];
  }
  return null;
}

// The `{"ok":…}` object out of the flight response, counting braces (see `qa/venta-accion.mjs`).
function resultOf(text) {
  const i = text.indexOf('{"ok":');
  if (i < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (escaped) { escaped = false; continue; }
    if (c === "\\") { escaped = true; continue; }
    if (c === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(text.slice(i, j + 1));
  }
  return null;
}

try {
  // ── An owner who can write, and an outsider ─────────────────────────
  const { data: candidates } = await admin
    .from("owners")
    .select("id, business_name")
    .eq("country", "VE")
    .order("created_at", { ascending: true })
    .limit(30);
  const writers = [];
  for (const o of candidates ?? []) {
    const { data: ok } = await admin.rpc("owner_puede_escribir", { p_owner: o.id });
    if (ok) writers.push(o);
    if (writers.length === 2) break;
  }
  if (writers.length < 2) throw new Error("no hay dos dueños VE activos en dev");
  const [owner, outsider] = writers;
  console.log(`Dueño: ${owner.business_name} · ajeno: ${outsider.business_name}\n`);
  usdEur = (await admin.from("owners").select("usd_eur_decimals").eq("id", owner.id).single()).data?.usd_eur_decimals ?? 2;

  // ── The owner's session, as a cookie and as a bearer client ─────────
  const { data: u } = await admin.auth.admin.getUserById(owner.id);
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  const { data: verified, error: eOtp } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eOtp) throw new Error(`verifyOtp: ${eOtp.message}`);
  const cookieName = `sb-${ref}-auth-token`;
  const value = "base64-" + Buffer.from(JSON.stringify(verified.session), "utf8").toString("base64url");
  const MAX = 3180;
  const cookie = (
    value.length <= MAX
      ? [`${cookieName}=${value}`]
      : Array.from({ length: Math.ceil(value.length / MAX) }, (_, i) => `${cookieName}.${i}=${value.slice(i * MAX, (i + 1) * MAX)}`)
  ).join("; ");
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${verified.session.access_token}` } },
  });

  const action = await actionId("crearApartado", cookie);
  check("0. el id de `crearApartado` se descubre en los chunks del servidor", action != null, action ? `${action.slice(0, 10)}…` : "NO ENCONTRADO");
  if (!action) throw new Error("sin id de acción no hay nada que probar");

  async function crear(entrada) {
    const res = await fetch(`${BASE}/ventas/nueva`, {
      method: "POST",
      headers: { "Next-Action": action, "Content-Type": "text/plain;charset=UTF-8", Cookie: cookie },
      body: JSON.stringify([entrada]),
    });
    const text = await res.text();
    // A broken transport is not a refusal: it throws, so no «rejected» row turns green on a 404.
    if (!res.ok) throw new Error(`HTTP ${res.status} llamando a la acción`);
    const r = resultOf(text);
    if (!r) throw new Error(`respuesta sin resultado legible: ${text.slice(0, 160)}`);
    if (r.ok && r.layawayId) ids.layaways.push(r.layawayId);
    return r;
  }

  // ── Fixture (service key, setup only) ───────────────────────────────
  const newProduct = async (fields) => {
    const { data, error } = await admin
      .from("products")
      .insert({ owner_id: owner.id, published_retail: true, published_wholesale: false, ...fields })
      .select("id")
      .single();
    if (error) throw new Error(`crear producto: ${error.message}`);
    ids.products.push(data.id);
    return data.id;
  };
  // $30, 5 on the shelf, cost $12.
  const zapatos = await newProduct({
    name: `${MARK} zapatos`, base_currency: "USD", base_currency_retail: "USD", price_retail: 30,
    stock_opening: 5, cost: 12, cost_currency: "USD",
  });
  // €5, none on the shelf: setting 3 aside adds 3 and reserves them (owner's decision).
  const medias = await newProduct({
    name: `${MARK} medias`, base_currency: "EUR", base_currency_retail: "EUR", price_retail: 5, stock_opening: 0,
  });
  const { data: cli } = await admin.from("clients").insert({ owner_id: owner.id, name: `${MARK} cliente` }).select("id").single();
  ids.clients.push(cli.id);
  const { data: alien } = await admin.from("clients").insert({ owner_id: outsider.id, name: `${MARK} ajeno` }).select("id").single();
  ids.clients.push(alien.id);
  let walkIn = (await admin.from("clients").select("id").eq("owner_id", owner.id).eq("is_walk_in", true).maybeSingle()).data;
  if (!walkIn) {
    walkIn = (await admin.from("clients").insert({ owner_id: owner.id, name: `${MARK} mostrador`, is_walk_in: true }).select("id").single()).data;
    ids.clients.push(walkIn.id);
  }

  const today = todayVE();
  const base = (over = {}) => ({
    clientId: cli.id,
    lineas: [
      { productId: zapatos, quantity: 1, currency: "USD" },
      { productId: medias, quantity: 3, currency: "EUR" },
    ],
    plazoDias: 45,
    cuotas: 4,
    retencion: { tipo: "porcentaje", porcentaje: 10 },
    abonoInicial: null,
    ...over,
  });
  const layawayOf = async (id) => (await admin.from("layaways").select("*").eq("id", id).single()).data;
  const linesOf = async (id) => (await admin.from("layaway_lines").select("*").eq("layaway_id", id).order("currency")).data ?? [];
  const retentionsOf = async (id) => (await admin.from("layaway_retentions").select("*").eq("layaway_id", id).order("currency")).data ?? [];
  const paymentsOf = async (id) => (await admin.from("layaway_payments").select("*").eq("layaway_id", id)).data ?? [];
  const installmentsOf = async (id) =>
    (await admin.from("layaway_installments").select("*").eq("layaway_id", id).is("superseded_at", null).order("currency").order("number")).data ?? [];
  const stockOf = async (id) => Number((await admin.from("products").select("stock_opening").eq("id", id).single()).data?.stock_opening);

  // ── 1. The frame-1 case: dollars and euros, initial payment in bolívares, 10 % ──
  // Bs. 1.000 typed for $20: the pair is what the sheet sends; the server keeps the typed figure.
  const r1 = await crear(
    base({
      abonoInicial: { currency: "USD", amount: 20, entryCurrency: "VES", entryAmount: 1000, paymentMethod: "mobile_payment", usarPrevista: false },
    }),
  );
  check("1a. el apartado de dólares y euros se guarda", r1.ok === true, r1.ok ? r1.transactionCode : r1.error);
  if (r1.ok) {
    const L = await layawayOf(r1.layawayId);
    check("1b. a nombre del cliente y del dueño, abierto", L.client_id === cli.id && L.owner_id === owner.id && L.status === "open", L.status);
    check("1c. fecha límite = hoy del negocio + 45 días, y 4 cuotas", L.deadline === addDays(today, 45) && L.installments === 4, `${L.deadline} · ${L.installments}`);
    check("1d. los totales que devuelve: $30 y €15", JSON.stringify(r1.totales) === JSON.stringify([{ currency: "USD", amount: 30 }, { currency: "EUR", amount: 15 }]) || (r1.totales.length === 2 && r1.totales.find((t) => t.currency === "USD")?.amount === 30 && r1.totales.find((t) => t.currency === "EUR")?.amount === 15), JSON.stringify(r1.totales));
    const lines = await linesOf(r1.layawayId);
    const usd = lines.find((l) => l.currency === "USD");
    const eur = lines.find((l) => l.currency === "EUR");
    check("1e. precios del producto, no del navegador: 1 × $30 y 3 × €5", Number(usd?.unit_price) === 30 && Number(eur?.unit_price) === 5 && Number(eur?.quantity) === 3, `${usd?.unit_price} · ${eur?.unit_price}`);
    check("1f. el costo queda congelado en la línea ($12)", Number(usd?.unit_cost) === 12, `${usd?.unit_cost}`);
    check("1g. con 5 en el estante, toma 1 (quedan 4)", Number(usd?.stock_taken) === 1 && (await stockOf(zapatos)) === 4, `taken ${usd?.stock_taken} · stock ${await stockOf(zapatos)}`);
    check("1h. sin medias en el estante, suma 3 y reserva las 3 (sigue en 0)", Number(eur?.stock_added) === 3 && Number(eur?.stock_taken) === 3 && (await stockOf(medias)) === 0, `added ${eur?.stock_added} · taken ${eur?.stock_taken} · stock ${await stockOf(medias)}`);
    const [p] = await paymentsOf(r1.layawayId);
    check("1i. el abono guarda lo tecleado: Bs. 1.000 tal cual, y $20 en el libro", p && p.entry_currency === "VES" && Number(p.entry_amount) === 1000 && Number(p.amount) === 20 && p.is_initial === true && Number(p.rate_used) > 0, p ? `${p.entry_currency} ${p.entry_amount} → ${p.amount} @ ${p.rate_used}` : "sin pago");
    check("1j. con su método de pago", p?.payment_method === "mobile_payment", p?.payment_method);
    const ret = await retentionsOf(r1.layawayId);
    check("1k. retención 10 % del TOTAL por moneda: $3,00 y €1,50", ret.length === 2 && Number(ret.find((x) => x.currency === "USD")?.amount) === 3 && Number(ret.find((x) => x.currency === "EUR")?.amount) === 1.5 && ret.every((x) => Number(x.percent) === 10), JSON.stringify(ret.map((x) => [x.currency, x.percent, x.amount])));
    const cal = await installmentsOf(r1.layawayId);
    const sum = (c) => r2(cal.filter((x) => x.currency === c).reduce((s, x) => s + Number(x.amount), 0));
    check("1l. las cuotas suman lo que falta: $10 y €15", sum("USD") === 10 && sum("EUR") === 15, `$${sum("USD")} · €${sum("EUR")}`);
    check("1m. 4 cuotas por moneda, y la última cae en la fecha límite", ["USD", "EUR"].every((c) => { const xs = cal.filter((x) => x.currency === c); return xs.length === 4 && xs.at(-1).due_date === L.deadline; }), `${cal.length} filas`);
    // The owner reads it with HIS session (CLAUDE.md, «A qa/ script runs as the service role»).
    const { data: mine, error: eMine } = await db.from("layaways").select("id, layaway_lines(id), layaway_retentions(currency)").eq("id", r1.layawayId).single();
    check("1n. el dueño lo lee con su sesión (líneas y retenciones)", !eMine && mine?.layaway_lines?.length === 2 && mine?.layaway_retentions?.length === 2, eMine?.message);
  }

  // ── 2. «Otro monto»: one amount per currency, one typed in bolívares ──
  const r2r = await crear(
    base({ retencion: { tipo: "montos", montos: [{ currency: "USD", entryCurrency: "VES", entryAmount: 250, amount: 5 }, { currency: "EUR", amount: 3 }] } }),
  );
  check("2a. «Otro monto» por moneda se guarda", r2r.ok === true, r2r.ok ? "" : r2r.error);
  if (r2r.ok) {
    const ret = await retentionsOf(r2r.layawayId);
    const u = ret.find((x) => x.currency === "USD");
    const e = ret.find((x) => x.currency === "EUR");
    check("2b. en bolívares guarda Bs. 250 tecleados, su tasa y lo convertido", u?.entry_currency === "VES" && Number(u?.entry_amount) === 250 && Number(u?.rate_used) > 0 && Number(u?.amount) === converted(250 / Number(u?.rate_used)), `${u?.entry_amount} @ ${u?.rate_used} → ${u?.amount}`);
    check("2c. en euros €3,00 = 20 % de €15", Number(e?.amount) === 3 && Number(e?.percent) === 20 && e?.entry_currency == null, `${e?.amount} · ${e?.percent} %`);
  }

  // ── 3. «Devolver todo lo abonado» ──
  const r3 = await crear(base({ retencion: { tipo: "ninguna" }, cuotas: 1, plazoDias: 15 }));
  check("3a. «Devolver todo» con pago único se guarda", r3.ok === true, r3.ok ? "" : r3.error);
  if (r3.ok) {
    const ret = await retentionsOf(r3.layawayId);
    check("3b. una fila por moneda en cero", ret.length === 2 && ret.every((x) => Number(x.amount) === 0 && Number(x.percent) === 0), JSON.stringify(ret.map((x) => [x.currency, x.amount])));
    const cal = await installmentsOf(r3.layawayId);
    check("3c. pago único: una cuota por moneda, el día límite", cal.length === 2 && cal.every((x) => x.number === 1 && x.due_date === addDays(today, 15)), `${cal.length} filas`);
  }

  // ── 4. Limits and doors: every one refused ──
  const refusals = [
    ["4a. al Mostrador", base({ clientId: walkIn.id })],
    ["4b. al cliente de otro negocio", base({ clientId: alien.id })],
    ["4c. plazo 0 días", base({ plazoDias: 0, cuotas: 1 })],
    ["4d. plazo 366 días", base({ plazoDias: 366 })],
    ["4e. 0 cuotas", base({ cuotas: 0 })],
    ["4f. 37 cuotas", base({ cuotas: 37, plazoDias: 90 })],
    ["4g. más cuotas que días (5 en 3 días)", base({ cuotas: 5, plazoDias: 3 })],
    ["4h. un abono mayor que el total de su moneda ($31 de $30)", base({ abonoInicial: { currency: "USD", amount: 31, paymentMethod: "cash" } })],
    ["4i. un abono en una moneda que el apartado no tiene", base({ abonoInicial: { currency: "COP", amount: 1000, paymentMethod: "cash" } })],
    ["4j. sin elegir qué pasa si cancela", base({ retencion: undefined })],
    ["4k. retener el 101 %", base({ retencion: { tipo: "porcentaje", porcentaje: 101 } })],
    ["4l. «Otro monto» mayor que el total ($31)", base({ retencion: { tipo: "montos", montos: [{ currency: "USD", amount: 31 }, { currency: "EUR", amount: 1 }] } })],
    ["4m. sin productos", base({ lineas: [] })],
  ];
  for (const [name, entrada] of refusals) {
    const r = await crear(entrada);
    check(`${name}: rechazado`, r.ok === false, r.ok ? "SE GUARDÓ" : r.error);
  }

  // ── 5. The promotion, through «Ventas en apartado» only (migration 238) ──
  // An ACTIVE promotion is needed, and an owner has one at a time. If he already has one, these
  // rows are skipped and said so, rather than touching his real promotion.
  const save = (pId, channels) =>
    db.rpc("save_promotion", {
      p_id: pId, p_name: `${MARK} promo`, p_banner_path: null,
      p_starts_on: today, p_ends_on: addDays(today, 1), p_extended_until: null,
      p_includes_wholesale: false, p_code: null, p_code_percent: null, p_code_max_uses: null,
      p_groups: [{ percent: 10, wholesale_percent: null, all_products: false, include: [zapatos], exclude: [] }],
      p_channels: channels,
    });
  const only = { catalog_cash: false, catalog_credit: false, sale_cash: false, sale_credit: false, sale_layaway: false, catalog_layaway: false };
  const p1 = await save(null, { ...only, sale_cash: true, sale_layaway: true });
  if (p1.error || !p1.data) {
    skip("5a–5d. la promoción en el apartado", `no se pudo crear una promoción activa: ${p1.error?.message ?? "sin id"}`);
  } else {
    ids.promotions.push(p1.data);
    const r5 = await crear(base());
    const l5 = r5.ok ? (await linesOf(r5.layawayId)).find((l) => l.currency === "USD") : null;
    check("5a. con «Ventas en apartado» encendido, $30 − 10 % = $27, con su precio de lista y su %", r5.ok && Number(l5?.unit_price) === 27 && Number(l5?.list_price) === 30 && Number(l5?.promo_percent) === 10, r5.ok ? `${l5?.unit_price} · ${l5?.list_price} · ${l5?.promo_percent}` : r5.error);
    check("5b. y el total que devuelve es $27", r5.ok && r5.totales.find((t) => t.currency === "USD")?.amount === 27, JSON.stringify(r5.totales ?? r5.error));
    const p2 = await save(p1.data, { ...only, sale_cash: true });
    if (p2.error) {
      skip("5c–5d. con el canal apagado", p2.error.message);
    } else {
      const r6 = await crear(base());
      const l6 = r6.ok ? (await linesOf(r6.layawayId)).find((l) => l.currency === "USD") : null;
      check("5c. con solo «Venta de contado», el apartado va a $30 sin descuento", r6.ok && Number(l6?.unit_price) === 30 && l6?.list_price == null && l6?.promo_percent == null, r6.ok ? `${l6?.unit_price} · ${l6?.list_price}` : r6.error);
      check("5d. y las medias, fuera de la promoción, siguen a €5", r6.ok && Number((await linesOf(r6.layawayId)).find((l) => l.currency === "EUR")?.unit_price) === 5, "");
    }
  }

  // ── 6. The detail screen's four sheets, through their own actions ──
  // Same transport as the shopkeeper's taps: the owner's cookie and the action id found in the
  // detail screen's chunks. The RPCs behind them are covered row by row in `qa/apartados.mjs`;
  // these rows prove the doors (and that each one answers, which is also when its Mixpanel event
  // is sent).
  const soloZapatos = (over = {}) => base({ lineas: [{ productId: zapatos, quantity: 1, currency: "USD" }], plazoDias: 30, cuotas: 2, ...over });
  const r7 = await crear(soloZapatos());
  check("6. un apartado de dólares para las hojas del detalle", r7.ok === true, r7.ok ? r7.transactionCode : r7.error);
  if (r7.ok) {
    const page = `/apartados/${r7.layawayId}`;
    const names = ["cambiarFechaLimite", "abonarApartado", "entregarApartado", "cancelarApartado"];
    const idsOf = {};
    for (const n of names) idsOf[n] = await actionId(n, cookie, page);
    const missing = names.filter((n) => !idsOf[n]);
    check("6a. los ids de las cuatro acciones se descubren en la pantalla del detalle", missing.length === 0, missing.length ? `faltan: ${missing.join(", ")}` : "");
    const call = async (name, entrada) => {
      const res = await fetch(`${BASE}${page}`, {
        method: "POST",
        headers: { "Next-Action": idsOf[name], "Content-Type": "text/plain;charset=UTF-8", Cookie: cookie },
        body: JSON.stringify([entrada]),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} llamando a ${name}`);
      const r = resultOf(text);
      if (!r) throw new Error(`${name}: respuesta sin resultado legible: ${text.slice(0, 160)}`);
      return r;
    };
    if (missing.length === 0) {
      const total = r7.totales.find((t) => t.currency === "USD")?.amount ?? 0;
      const id = r7.layawayId;

      const f = await call("cambiarFechaLimite", { layawayId: id, deadline: addDays(today, 40), cuotas: 2, motivo: "QA" });
      check("6b. cambiar la fecha límite a 40 días", f.ok === true && (await installmentsOf(id)).length === 2, f.ok ? "" : f.error);

      const a1 = await call("abonarApartado", { layawayId: id, currency: "USD", amount: 10, paymentMethod: "cash" });
      check("6c. abonar $10", a1.ok === true && (await paymentsOf(id)).length === 1, a1.ok ? "" : a1.error);

      const a2 = await call("abonarApartado", { layawayId: id, currency: "USD", amount: total, paymentMethod: "cash" });
      check(`6d. abonar $${total} cuando faltan $${r2(total - 10)}: rechazado`, a2.ok === false, a2.ok ? "SE GUARDÓ" : a2.error);

      const a3 = await call("abonarApartado", { layawayId: id, currency: "USD", amount: r2(total - 10), paymentMethod: "cash" });
      check("6e. abonar lo que falta lo deja pagado", a3.ok === true && (await paymentsOf(id)).length === 2, a3.ok ? "" : a3.error);

      const lineIds = (await linesOf(id)).map((l) => l.id);
      const e = await call("entregarApartado", { layawayId: id, lineIds });
      check("6f. entregarlo entero", e.ok === true && e.entregadoCompleto === true && !!e.saleId, e.ok ? `venta ${e.saleId}` : e.error);
      if (e.ok && e.saleId) ids.sales.push(e.saleId);

      // A second one, cancelled by the client with a $10 payment: 10 % of the total is kept.
      const r8 = await crear(soloZapatos());
      if (r8.ok) {
        const id8 = r8.layawayId;
        await call("abonarApartado", { layawayId: id8, currency: "USD", amount: 10, paymentMethod: "cash" });
        const retained = Math.min(10, r2(total * 0.1));
        const c = await call("cancelarApartado", {
          layawayId: id8,
          cancelledBy: "client",
          settlement: [{ currency: "USD", refunded: r2(10 - retained), retained, toCredit: 0, refundMethod: "cash" }],
        });
        check(`6g. cancelar por el cliente: devuelve $${r2(10 - retained)} y retiene $${retained}`, c.ok === true && (await layawayOf(id8))?.status === "cancelled", c.ok ? (await layawayOf(id8))?.status : c.error);
        const c2 = await call("cancelarApartado", { layawayId: id8, cancelledBy: "client", settlement: [] });
        check("6h. cancelarlo otra vez: rechazado", c2.ok === false, c2.ok ? "SE GUARDÓ" : c2.error);
      } else {
        check("6g. el segundo apartado se guarda", false, r8.error);
      }

      // A third one, delivered before it is paid: what is left becomes a single-payment fiado.
      // The sheet's «Pago único» arrives as `cuotas: 1` and has to be stored as null, because
      // `movements_cuotas_check` (118) takes null or 2..36. Until 2026-12-09 the action sent the 1
      // and the database refused every such delivery. It was found by walking the flow at 375px:
      // `qa:apartados` calls `deliver_layaway` directly with null, so it never saw the door.
      const r9 = await crear(soloZapatos());
      if (r9.ok) {
        const id9 = r9.layawayId;
        await call("abonarApartado", { layawayId: id9, currency: "USD", amount: 10, paymentMethod: "cash" });
        const lines9 = (await linesOf(id9)).map((l) => l.id);
        const e9 = await call("entregarApartado", { layawayId: id9, lineIds: lines9, fiados: [{ currency: "USD", plazoDias: 15, cuotas: 1 }] });
        if (e9.ok && e9.saleId) ids.sales.push(e9.saleId);
        const { data: f9 } = e9.ok ? await admin.from("movements").select("type,amount,cuotas,plazo_dias").eq("sale_id", e9.saleId) : { data: null };
        const fiado = (f9 ?? []).find((m) => m.type === "charge");
        check(
          `6i. entregar sin completar el pago deja un fiado de $${r2(total - 10)} en pago único`,
          e9.ok === true && fiado != null && Number(fiado.amount) === r2(total - 10) && fiado.cuotas == null && fiado.plazo_dias === 15,
          e9.ok ? JSON.stringify(fiado) : e9.error,
        );
      } else {
        check("6i. el tercer apartado se guarda", false, r9.error);
      }

      // A remainder of thousandths (migration 274, 2026-12-17). With three decimals in dollars,
      // $0,003 owed is a real debt the screen shows, and delivering leaves it as a fiado. Until 274
      // `deliver_layaway` still judged with half a cent, so it refused that fiado as `fiado_sobra`
      // while the app had just asked for it: the delivery failed with nothing wrong on screen.
      const r10 = await crear(soloZapatos());
      if (r10.ok) {
        const id10 = r10.layawayId;
        const a10 = await call("abonarApartado", { layawayId: id10, currency: "USD", amount: r2(total - 0.003), paymentMethod: "cash" });
        const lines10 = (await linesOf(id10)).map((l) => l.id);
        const e10 = a10.ok
          ? await call("entregarApartado", { layawayId: id10, lineIds: lines10, fiados: [{ currency: "USD", plazoDias: 15, cuotas: 1 }] })
          : a10;
        if (e10.ok && e10.saleId) ids.sales.push(e10.saleId);
        const { data: f10 } = e10.ok ? await admin.from("movements").select("type,amount").eq("sale_id", e10.saleId) : { data: null };
        const fiado10 = (f10 ?? []).find((m) => m.type === "charge");
        check(
          "6j. entregar con $0,003 sin pagar deja un fiado de $0,003 (migración 274)",
          e10.ok === true && fiado10 != null && Number(fiado10.amount) === 0.003,
          e10.ok ? JSON.stringify(fiado10) : e10.error,
        );
      } else {
        check("6j. el cuarto apartado se guarda", false, r10.error);
      }
    }
  }
} catch (e) {
  check("ERROR: la corrida se detuvo", false, e instanceof Error ? e.message : String(e));
} finally {
  // By id, never by name (memory «Borrar por id, no por nombre»). Layaways first: their lines
  // point at the products.
  for (const id of ids.layaways) await admin.from("layaways").delete().eq("id", id);
  // Whatever a delivery or a cancellation wrote for the fixture clients, listed first and then
  // deleted one id at a time.
  if (ids.clients.length) {
    const { data: movs } = await admin.from("movements").select("id").in("client_id", ids.clients).order("created_at", { ascending: false });
    for (const m of movs ?? []) await admin.from("movements").delete().eq("id", m.id);
  }
  for (const id of ids.sales) await admin.from("sales").delete().eq("id", id);
  for (const id of ids.promotions) await admin.from("promotions").delete().eq("id", id);
  for (const id of ids.products) await admin.from("products").delete().eq("id", id);
  for (const id of ids.clients) await admin.from("clients").delete().eq("id", id);
  const left = async (table, list) =>
    list.length ? (await admin.from(table).select("id", { count: "exact", head: true }).in("id", list)).count ?? 0 : 0;
  const quedan = (await left("layaways", ids.layaways)) + (await left("products", ids.products)) + (await left("clients", ids.clients)) + (await left("promotions", ids.promotions));
  check("9. limpieza: no queda nada de la prueba en dev", quedan === 0, `${ids.layaways.length} apartados, ${ids.products.length} productos, ${ids.clients.length} clientes, ${ids.promotions.length} promociones; quedan ${quedan}`);

  const failed = rows.filter((r) => !r.pass).length;
  console.log(`\n${rows.length - failed}/${rows.length} pasan${skipped.length ? ` · ${skipped.length} sin correr` : ""}.`);
  process.exit(failed ? 1 : 0);
}
