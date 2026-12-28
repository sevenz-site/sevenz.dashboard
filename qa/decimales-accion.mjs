// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) -- reads .env.local. IT WRITES: a throwaway business of
// its own, deleted at the end even if a check throws.
//
// NEEDS THE SERVER (`npm run dev`, or QA_BASE_URL).
//
// Two or three decimals in dollars and euros, per business (owner's request of 2026-12-18,
// migration 278), with the real actions, the real screens and the owner's own session:
//   1. every business is born at two, and only its owner changes it;
//   2. a sale, a layaway and a return are worked out with the business's number;
//   3. changing the option changes nothing already sold, on the owner's side or the customer's;
//   4. a debt with a third decimal can still be paid whole, in bolívares.
//
//   npm run qa:decimales-accion
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => {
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
const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts);
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);

const rows = [];
function check(name, pass, detail = "") {
  rows.push(!!pass);
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}
const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};

// Same discovery as `qa/venta-accion.mjs`: the id sits next to the action's name in its own call.
async function actionIds(names, cookie, page) {
  const res = await fetch(`${BASE}${page}`, { headers: { Cookie: cookie } });
  if (!res.ok) throw new Error(`${page} respondió HTTP ${res.status}`);
  const urls = [...new Set([...(await res.text()).matchAll(/(?:src|href)="(\/_next\/[^"]+\.js)"/g)].map((m) => m[1]))];
  const seen = new Set(urls);
  const found = {};
  for (let i = 0; i < urls.length && Object.keys(found).length < names.length; i += 12) {
    const texts = await Promise.all(urls.slice(i, i + 12).map((u) => fetch(`${BASE}${u}`).then((r) => (r.ok ? r.text() : ""))));
    for (const t of texts) {
      for (const n of names) found[n] ??= new RegExp(`"([0-9a-f]{40,})"[^()]{0,200}?"${n}"`).exec(t)?.[1];
      for (const m of t.matchAll(/["'(]((?:\/_next\/)[^"')]+?\.js)["')]/g)) if (!seen.has(m[1]) && seen.size < 400) { seen.add(m[1]); urls.push(m[1]); }
    }
    for (const n of names) if (!found[n]) delete found[n];
  }
  return found;
}
function resultOf(text) {
  const i = text.indexOf('{"ok":');
  if (i < 0) return null;
  let depth = 0, inString = false, escaped = false;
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

const tag = Date.now().toString(36);
const owners = [];
try {
  const newOwner = async (country) => {
    const email = `zz-decimales-${country.toLowerCase()}${owners.length}-${tag}@example.com`;
    const u = must(await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { business_name: `ZZ QA decimales ${country}`, first_name: "Rosa", last_name: "QA", country, whatsapp: "584140000001" } }), "createUser").user;
    owners.push(u.id);
    // `onboarding_completed_at` (2026-12-28): without it a new owner gets the welcome carousel
    // instead of every screen, so no action id was found and the run stopped at the fixture.
    must(await admin.from("owners").update({ country, onboarding_completed_at: new Date().toISOString() }).eq("id", u.id), "owners");
    const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email }), "generateLink");
    const { session } = must(await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token }), "verifyOtp");
    const value = "base64-" + Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
    const name = `sb-${ref}-auth-token`;
    const cookie = value.length <= 3180 ? `${name}=${value}` : Array.from({ length: Math.ceil(value.length / 3180) }, (_, i) => `${name}.${i}=${value.slice(i * 3180, (i + 1) * 3180)}`).join("; ");
    const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${session.access_token}` } } });
    return { id: u.id, cookie, db };
  };
  const A = await newOwner("VE");
  const B = await newOwner("VE");
  const set = async (n) => must(await A.db.from("owners").update({ usd_eur_decimals: n }).eq("id", A.id).select("usd_eur_decimals"), `cambiar a ${n}`);
  const read = async (id) => must(await admin.from("owners").select("usd_eur_decimals").eq("id", id).single(), "owners").usd_eur_decimals;

  // ── 1. The option ────────────────────────────────────────────────────
  check("1a. un negocio nuevo nace en 2", (await read(A.id)) === 2);
  check("1b. su dueño lo pone en 3 con su sesión", (await set(3))[0]?.usd_eur_decimals === 3);
  const alien = await B.db.from("owners").update({ usd_eur_decimals: 2 }).eq("id", A.id).select("id");
  check("1c. otro negocio no puede cambiárselo", (alien.data ?? []).length === 0 && (await read(A.id)) === 3);
  const four = await A.db.from("owners").update({ usd_eur_decimals: 4 }).eq("id", A.id);
  check("1d. 4 no se acepta", four.error?.code === "23514", four.error?.code);
  const byOwner = await A.db.rpc("usd_eur_decimals_by_owner");
  check("1e. la lista de los que usan 3 no la lee un dueño", !!byOwner.error, byOwner.error?.code);
  await set(2);

  // ── Fixture ──────────────────────────────────────────────────────────
  const caramelo = must(await admin.from("products").insert({ owner_id: A.id, name: "ZZ caramelo", base_currency: "USD", base_currency_retail: "USD", price_retail: 0.125, published_retail: true, published_wholesale: false, stock_opening: 100 }).select("id").single(), "producto").id;
  const cliente = must(await admin.from("clients").insert({ owner_id: A.id, name: "ZZ QA Pedro" }).select("id").single(), "cliente").id;
  const token = must(await admin.from("share_links").insert({ client_id: cliente }).select("token").single(), "enlace").token;
  must(await admin.from("owner_exchange_settings").upsert({ owner_id: A.id, rate_mode: "BCV_AUTO" }, { onConflict: "owner_id" }), "tasa");

  const ids = await actionIds(["registrarVenta", "crearApartado"], A.cookie, "/ventas/nueva");
  Object.assign(ids, await actionIds(["registrarAbonoRepartido"], A.cookie, `/abonos/nuevo?cliente=${cliente}`));
  const call = async (name, page, body) => {
    if (!ids[name]) throw new Error(`no se encontró el id de ${name}`);
    const res = await fetch(`${BASE}${page}`, { method: "POST", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Cookie: A.cookie }, body: JSON.stringify([body]) });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${name}`);
    const r = resultOf(text);
    if (!r) throw new Error(`${name}: respuesta sin resultado: ${text.slice(0, 160)}`);
    return r;
  };
  const vender = (qty, pagos = []) => call("registrarVenta", "/ventas/nueva", { clientId: cliente, lineas: [{ productId: caramelo, quantity: qty, currency: "USD" }], pagos, credito: [{ currency: "USD", plazoDias: 15, cuotas: null }] });
  const cargo = async (saleId) => must(await admin.from("movements").select("id, amount, running_balance").eq("sale_id", saleId).eq("type", "charge").single(), "cargo");
  const sello = async (t, id) => must(await admin.from(t).select("usd_eur_decimals").eq("id", id).single(), t).usd_eur_decimals;

  // ── 2. Sales ─────────────────────────────────────────────────────────
  const en2 = await vender(3);
  check("2a. con 2: 3 caramelos de $0,125 se fían en $0,38", en2.ok && Number((await cargo(en2.saleId)).amount) === 0.38, en2.ok ? String((await cargo(en2.saleId)).amount) : en2.error);
  check("2b. la venta queda marcada con 2", en2.ok && (await sello("sales", en2.saleId)) === 2);
  const contado = await call("registrarVenta", "/ventas/nueva", { clientId: cliente, lineas: [{ productId: caramelo, quantity: 1, currency: "USD" }], pagos: [{ currency: "USD", amount: 0.13 }], credito: [] });
  check("2c. con 2: un caramelo se cobra en $0,13 y no queda deuda", contado.ok && contado.fiado.length === 0, contado.ok ? "" : contado.error);
  const deMas = await call("registrarVenta", "/ventas/nueva", { clientId: cliente, lineas: [{ productId: caramelo, quantity: 1, currency: "USD" }], pagos: [{ currency: "USD", amount: 0.14 }], credito: [] });
  check("2d. y cobrar $0,14 se rechaza", deMas.ok === false, deMas.ok ? "SE GUARDÓ" : deMas.error);

  await set(3);
  const en3 = await vender(3);
  check("2e. con 3: los mismos 3 caramelos se fían en $0,375", en3.ok && Number((await cargo(en3.saleId)).amount) === 0.375, en3.ok ? String((await cargo(en3.saleId)).amount) : en3.error);
  check("2f. la venta queda marcada con 3, y la anterior sigue en 2", en3.ok && (await sello("sales", en3.saleId)) === 3 && (await sello("sales", en2.saleId)) === 2);

  // ── 3. Layaways ──────────────────────────────────────────────────────
  const apartar = () => call("crearApartado", "/ventas/nueva", { clientId: cliente, lineas: [{ productId: caramelo, quantity: 3, currency: "USD" }], plazoDias: 15, cuotas: 1, retencion: { tipo: "ninguna" }, abonoInicial: null });
  const ap3 = await apartar();
  const libro = async (id) => Number(must(await admin.rpc("layaway_book", { p_layaway_id: id }), "layaway_book")?.[0]?.total);
  check("3a. apartado con 3: total $0,375", ap3.ok && ap3.totales?.[0]?.amount === 0.375 && (await libro(ap3.layawayId)) === 0.375, ap3.ok ? `${ap3.totales?.[0]?.amount} · base ${await libro(ap3.layawayId)}` : ap3.error);
  await set(2);
  const ap2 = await apartar();
  check("3b. apartado con 2: total $0,38, en la app y en la base", ap2.ok && ap2.totales?.[0]?.amount === 0.38 && (await libro(ap2.layawayId)) === 0.38, ap2.ok ? `${ap2.totales?.[0]?.amount} · base ${await libro(ap2.layawayId)}` : ap2.error);
  check("3c. el de 3 sigue en $0,375 después de volver a 2", ap3.ok && (await libro(ap3.layawayId)) === 0.375);

  // Two cash sales paid whole, one at each option, for «Venta registrada» further down.
  const importes = (t) => [...new Set(t.match(/\$[\d.]+,\d+/g) ?? [])].join(" ");
  const importesBs = (t) => [...new Set(t.match(/Bs\.\s?[\d.]+,\d+ al día de la venta/g) ?? [])].join(" ");
  const contar = (qty, amount) => call("registrarVenta", "/ventas/nueva", { clientId: cliente, lineas: [{ productId: caramelo, quantity: qty, currency: "USD" }], pagos: [{ currency: "USD", amount }], credito: [] });
  await set(3);
  const pagada3 = await contar(3, 0.375);
  await set(2);
  const pagada2 = await contar(3, 0.38);
  check("4.0 dos ventas de contado pagadas enteras, una con 3 y otra con 2", pagada3.ok && pagada2.ok && pagada3.fiado.length === 0 && pagada2.fiado.length === 0, pagada3.error ?? pagada2.error ?? "");

  // ── 4. The past, on the screens ──────────────────────────────────────
  const texto = async (path, cookie) => {
    const r = await fetch(`${BASE}${path}`, { headers: cookie ? { Cookie: cookie } : {} });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return (await r.text()).replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  };
  const resumen2en2 = await texto(`/ventas/${pagada2.saleId}`, A.cookie);
  const c2 = await cargo(en2.saleId);
  const c3 = await cargo(en3.saleId);
  const ficha2 = await texto(`/transacciones/${c2.id}`, A.cookie);
  const ficha3 = await texto(`/transacciones/${c3.id}`, A.cookie);
  check("4a. negocio en 2: la venta hecha con 2 dice $0,38 y no $0,380", ficha2.includes("$0,38") && !ficha2.includes("$0,380"));
  check("4b. y la hecha con 3 sigue diciendo $0,375, no $0,38 de total", ficha3.includes("$0,375"));
  const enlace = await texto(`/s/${token}`);
  check("4c. el enlace del cliente dice las mismas: $0,38 y $0,375", enlace.includes("$0,38") && enlace.includes("$0,375"));
  check("4d. y el mismo total que ve el dueño ($0,755)", enlace.includes("$0,755") && (await texto(`/clients/${cliente}`, A.cookie)).includes("$0,755"));
  await set(3);
  check("4e. negocio en 3: la ficha de la venta hecha con 2 suma $0,38", (await texto(`/transacciones/${c2.id}`, A.cookie)).includes("$0,38"));
  check("4f. el enlace público pasa a 3 con el negocio", must(await anon.rpc("link_usd_eur_decimals", { p_token: token }), "link") === 3);
  // «Venta registrada», «Apartado registrado» and Reportes' sales of the day, reopened after the
  // option changed. Found by the v0.20.1 checklist: a cash sale made at three and reopened at two
  // read «Debe $0,005» with no debt in the database.
  const resumen2en3 = await texto(`/ventas/${pagada2.saleId}`, A.cookie);
  check("4g. negocio en 3: «Venta registrada» de una hecha con 2 sigue en $0,38, cobrada y sin $0,375", resumen2en3.includes("$0,38") && !resumen2en3.includes("$0,375") && !resumen2en3.includes("$0,380"), importes(resumen2en3));
  check("4h. y sus bolívares «al día de la venta» son los mismos que con 2", importesBs(resumen2en3) === importesBs(resumen2en2), `${importesBs(resumen2en2)} → ${importesBs(resumen2en3)}`);
  const ap2en3 = await texto(`/ventas/apartado/${ap2.layawayId}`, A.cookie);
  check("4i. «Apartado registrado» de uno hecho con 2 sigue en $0,38", ap2en3.includes("$0,38") && !ap2en3.includes("$0,375"), importes(ap2en3));
  await set(2);
  const resumen3en2 = await texto(`/ventas/${pagada3.saleId}`, A.cookie);
  check("4j. negocio en 2: «Venta registrada» de una hecha con 3 y pagada no dice que debe", resumen3en2.includes("$0,375") && resumen3en2.includes("Pago de contado") && !resumen3en2.includes("Debe (esta venta)") && !resumen3en2.includes("$0,005"), importes(resumen3en2));
  const ap3en2 = await texto(`/ventas/apartado/${ap3.layawayId}`, A.cookie);
  check("4k. «Apartado registrado» de uno hecho con 3 sigue en $0,375", ap3en2.includes("$0,375") && !ap3en2.includes("$0,38 "), importes(ap3en2));

  // Reportes, the day's sales: each row says what its own page says, whatever the option is now.
  Object.assign(ids, await actionIds(["cargarDiaDelCierre"], A.cookie, "/reportes"));
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
  const delDia = await call("cargarDiaDelCierre", "/reportes", hoy);
  const fila = (id) => delDia.filas?.find((f) => f.clave === `sale:${id}:USD`)?.total;
  check("4l. Reportes, ventas del día: $0,375 la hecha con 3 y $0,38 la hecha con 2", fila(pagada3.saleId) === 0.375 && fila(pagada2.saleId) === 0.38, `${fila(pagada3.saleId)} · ${fila(pagada2.saleId)}`);

  // ── 5. Paying it whole, in bolívares, at two decimals ────────────────
  const tasa = must(await admin.rpc("get_current_bcv_rate").maybeSingle(), "tasa");
  const bs = Math.round(0.755 * Number(tasa.usd) * 10000) / 10000;
  const pago = await call("registrarAbonoRepartido", `/abonos/nuevo?cliente=${cliente}`, { clienteId: cliente, libro: "USD", cruzaLibros: true, montoTecleado: bs, monedaTecleada: "VES", paymentMethod: "cash" });
  const saldo = Number(must(await admin.from("client_summary").select("balance_usd").eq("client_id", cliente).single(), "client_summary").balance_usd);
  check("5a. Bs. exactos de $0,755 saldan $0,755: no queda ni sobra nada", pago.ok && saldo === 0, pago.ok ? `Bs. ${bs} → saldo ${saldo}` : pago.error);
  if (pago.ok) {
    const lineas = must(await admin.from("movements").select("amount, entry_amount").eq("payment_group_id", pago.groupId), "reparto");
    check("5b. y las partes suman los bolívares tecleados", Math.abs(lineas.reduce((s, l) => s + Number(l.entry_amount), 0) - bs) < 0.00005, lineas.map((l) => `${l.amount} (${l.entry_amount})`).join(" + "));
  }

  // BY HAND, in the ledger's own currency: $5,006 left from the days at three and $3,00, both whole.
  {
    const p2 = must(await admin.from("clients").insert({ owner_id: A.id, name: "ZZ QA Marta" }).select("id").single(), "cliente").id;
    const f = async (amount, days) => must(await admin.from("movements").insert({ client_id: p2, created_by: A.id, type: "charge", amount, currency: "USD", plazo_dias: 15, created_at: new Date(Date.now() - days * 86400000).toISOString() }).select("id").single(), "fiado").id;
    const x = await f(5.006, 5);
    const y = await f(3, 2);
    const r = await call("registrarAbonoRepartido", `/abonos/nuevo?cliente=${p2}`, { clienteId: p2, libro: "USD", cruzaLibros: false, montoTecleado: 8.006, monedaTecleada: "USD", aMano: { [x]: 5.006, [y]: 3 }, paymentMethod: "cash" });
    const left = Number(must(await admin.from("client_summary").select("balance_usd").eq("client_id", p2).single(), "client_summary").balance_usd);
    check("5c. con 2, una deuda vieja de $5,006 y otra de $3,00 se pagan enteras a mano", r.ok && left === 0, r.ok ? `saldo ${left}` : r.error);
  }

  // ── 6. A return of a sale made at three, with the business at two ────
  const linea = must(await admin.from("sale_lines").select("id").eq("sale_id", en3.saleId).single(), "línea").id;
  const dev = must(await A.db.rpc("registrar_devolucion", { p_movement_id: c3.id, p_line_id: linea, p_quantity: 3, p_fiados: [], p_a_favor: 0.375, p_efectivo: 0 }), "devolución");
  const devuelto = must(await admin.from("sale_returns").select("amount").eq("sale_id", en3.saleId), "sale_returns").map((r) => Number(r.amount));
  check("6a. se devuelve lo que se cobró, $0,375", dev?.ok !== false && devuelto.join() === "0.375", JSON.stringify(dev).slice(0, 120) + " · " + devuelto.join());

  // ── 7. Colombia ──────────────────────────────────────────────────────
  const C = await newOwner("CO");
  // Since 2026-12-28 the option is on «Tasa y decimales», a screen of the Mi negocio menu. A
  // Colombian business has no row for it, and its address sends it back to the menu.
  const menuCo = await texto("/profile", C.cookie);
  const menuVe = await texto("/profile", A.cookie);
  const perfilCo = await texto("/profile/tasa-y-decimales", C.cookie);
  const perfilVe = await texto("/profile/tasa-y-decimales", A.cookie);
  check("7a. el negocio colombiano no ve la opción; el venezolano sí", !perfilCo.includes("Decimales en dólares y euros") && perfilVe.includes("Decimales en dólares y euros"), `CO ${perfilCo.length} · VE ${perfilVe.length} caracteres`);
  check("7b. el menú de Mi negocio tiene «Tasa y decimales» solo en Venezuela", !menuCo.includes("Tasa y decimales") && menuVe.includes("Tasa y decimales"));
} catch (e) {
  check("ERROR: la corrida se detuvo", false, e instanceof Error ? e.message : String(e));
} finally {
  // Everything hangs from these three businesses, created by this run: by id, children first.
  for (const id of owners) {
    const { data: cl } = await admin.from("clients").select("id").eq("owner_id", id);
    const cids = (cl ?? []).map((c) => c.id);
    for (const t of ["layaways", "sale_returns"]) await admin.from(t).delete().eq("owner_id", id);
    if (cids.length) await admin.from("movements").delete().in("client_id", cids);
    await admin.from("sales").delete().eq("owner_id", id);
    await admin.from("products").delete().eq("owner_id", id);
    await admin.from("clients").delete().eq("owner_id", id);
    const { error } = await admin.auth.admin.deleteUser(id);
    const { count } = await admin.from("owners").select("id", { count: "exact", head: true }).eq("id", id);
    check("9. limpieza: el negocio de prueba ya no existe", !error && (count ?? 0) === 0, error?.message);
  }
  const bad = rows.filter((r) => !r).length;
  console.log(`\n${rows.length - bad}/${rows.length} pasan.`);
  process.exit(bad ? 1 : 0);
}
