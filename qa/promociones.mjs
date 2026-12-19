// qa:promociones -- catalogue promotions (CT-184, part 1, migration 228).
//
//   1. THE PRICE RULE, on the pure functions: the frames' figures (3,80 at 40% = 2,28;
//      7,50 at 20% = 6,00), bolívares with four decimals, and the owner's validations.
//   2. AS THE OWNER, with his own session (CLAUDE.md: a suite on tables the owner writes needs
//      one check that runs as him): `save_promotion` writes a promotion with two groups.
//   3. ONE AT A TIME: a second promotion that crosses it is refused by the database.
//   4. WHAT THE CUSTOMER RECEIVES, anonymously: `get_shared_promotion` with each product's %.
//   5. A REAL ORDER through `create_catalog_order`: the stored price is the discounted one,
//      to the cent of what the cart computes, with the list price and the % kept; an
//      excluded product stays at list price.
//   6. THE WHOLESALE PRICE (migration 230, owner's decision of 2026-11-28): it is discounted
//      too, with the group's own wholesale % when it has one and the retail % otherwise; an
//      order that reaches the wholesale minimum stores the discounted wholesale price.
//   8. WHERE IT APPLIES (migration 232, owner's decisions of 2026-11-28): the channel rules on
//      the pure functions -- de contado when today's money covers the de-contado total, a
//      fiado otherwise; «2 rebajados y 1 normal» only once the promotion is over --, and in
//      dev: without the catalogue channel the customer sees nothing and an order is sealed at
//      list price; with only «de contado» the customer is told so.
//
// Writes only in dev, on the QA owner, and removes what it created.
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { applyPromotion } from "../lib/promotions/pricing.ts";
import { checkPromotion, crosses, groupLine, lastDay, promotionStatus } from "../lib/promotions/rules.ts";
import { ALL_CHANNELS, channelsLine, creditLeavesNothing, modeOf, onlyModeNote, totalsByMode } from "../lib/promotions/channels.ts";
import { partesDeLaLinea, totalesDeLasPartes } from "../lib/orders/promo-del-pedido.ts";
import { changedChoices, defaultChoices, groupOptions, groupRadioLabel, initialChoices, promoCheckboxHelp, promoCheckboxLabel, verifyLine } from "../lib/promotions/new-product.ts";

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
  console.error(`ME NIEGO A CORRER. .env.local no apunta a la rama dev (${DEV_REF}).`);
  process.exit(1);
}
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = () => createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
async function comoDueno(email) {
  const { data: link, error: eL } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const { data: s, error: eV } = await anon().auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

const creadas = [];
const pedidos = [];
try {
  // ── 1. Pure rules ─────────────────────────────────────────────────────
  check("1a. $3,80 al 40% = $2,28 y €7,50 al 20% = €6,00 (los frames)", applyPromotion(3.8, 40, "USD", 3) === 2.28 && applyPromotion(7.5, 20, "EUR", 3) === 6);
  check("1b. bolívares con 4 decimales: Bs. 1.234,5678 al 15% = 1.049,3826", applyPromotion(1234.5678, 15, "VES", 3) === 1049.3826, String(applyPromotion(1234.5678, 15, "VES", 3)));
  check("1c. sin % el precio no cambia", applyPromotion(3.8, null, "USD", 3) === 3.8);
  const base = { name: "X", bannerPath: null, startsOn: "2026-12-01", endsOn: "2026-12-03", extendedUntil: null, groups: [{ percent: 20, wholesalePercent: null, allProducts: true, productIds: [] }], channels: ALL_CHANNELS };
  check("1d. una promoción bien formada pasa", checkPromotion(base).ok);

  // ── 9. Editing a product during a campaign (frames 38 to 43, 2026-11-29) ──
  const g20 = { groupId: "gAll", percent: 30, wholesalePercent: 25, names: [], count: 10 };
  const gSolo = { groupId: "gSolo", percent: 20, wholesalePercent: null, names: ["Café"], count: 1 };
  const gOtro = { groupId: "gOtro", percent: 15, wholesalePercent: null, names: ["A", "B"], count: 2 };
  const conTodos = (cur) => ({ id: "p1", name: "Black Friday", startsOn: null, all: g20, chosen: [], saleApplies: true, current: cur });
  const excluido = conTodos({ apply: false, groupId: "gAll", own: null, soleIn: null });
  const [cEx] = initialChoices([excluido]);
  check("9a. editando, un excluido de «Todos» abre DESMARCADO (no con el valor de crear)", cEx.apply === false);
  check("9b. sin tocar la casilla no se manda nada", changedChoices([excluido], [cEx]).length === 0);
  check("9c. marcarla manda solo esa campaña", JSON.stringify(changedChoices([excluido], [{ ...cEx, apply: true }])) === JSON.stringify([{ promotionId: "p1", apply: true, groupId: "gAll" }]));
  check("9d. textos del frame 39 y 38", promoCheckboxHelp(excluido, cEx) === "Está fuera de la promoción. Márcala para que entre." && promoCheckboxHelp(excluido, { ...cEx, apply: true }) === "Desmárcala si este producto no entra en la promoción.");
  const unico = { id: "p2", name: "Navidad", startsOn: null, all: null, chosen: [gSolo, gOtro], saleApplies: true, current: { apply: true, groupId: "gSolo", own: gSolo, soleIn: "gSolo" } };
  const [cU] = initialChoices([unico]);
  check("9e. frame 40b: al sacar el único producto de su grupo, lo avisa", promoCheckboxHelp(unico, { ...cU, apply: false }).startsWith("Es el único producto del grupo del 20%."));
  check("9f. y también al moverlo a otro grupo", promoCheckboxHelp(unico, { ...cU, groupId: "gOtro" }).startsWith("Es el único producto del grupo del 20%.") && changedChoices([unico], [{ ...cU, groupId: "gOtro" }]).length === 1);
  const enGrupo = { ...conTodos({ apply: true, groupId: "gSolo", own: gSolo, soleIn: null }), chosen: [gSolo] };
  check("9g. con «Todos» y grupos, la casilla es genérica y el grupo de hoy viene elegido (frame 46)", promoCheckboxLabel(enGrupo, false) === "Aplicar descuento de la campaña Black Friday" && initialChoices([enGrupo])[0].groupId === "gSolo" && verifyLine(enGrupo, initialChoices([enGrupo])[0], false) === "20% de Black Friday");
  const mixta = { id: "p3", name: "Black Friday", startsOn: null, all: { ...g20, wholesalePercent: null }, chosen: [gOtro], saleApplies: true };
  const [cM] = defaultChoices([mixta]);
  check("9i. al crear, «Todos» es una opción más y viene elegida (frame 44)", groupOptions(mixta).length === 2 && cM.apply && cM.groupId === "gAll" && groupRadioLabel(mixta.all, false, true) === "30% · Todos los productos");
  check("9j. elegir el grupo del 15% lo lleva ahí (frame 45)", verifyLine(mixta, { ...cM, groupId: "gOtro" }, false) === "15% de Black Friday");
  const enTodos = { ...mixta, current: { apply: true, groupId: "gAll", own: null, soleIn: null } };
  check("9k. editando, pasar de «Todos» a un grupo cuenta como cambio", changedChoices([enTodos], [{ promotionId: "p3", apply: true, groupId: "gOtro" }]).length === 1);
  const unicoMixta = { ...mixta, chosen: [gSolo], current: { apply: true, groupId: "gSolo", own: gSolo, soleIn: "gSolo" } };
  check("9l. mover el único producto de su grupo a «Todos» lo avisa (frame 47)", promoCheckboxHelp(unicoMixta, { promotionId: "p3", apply: true, groupId: "gAll" }).startsWith("Es el único producto del grupo del 20%."));
  check("9h. frame 41: desmarcada, Verifica dice «No entra en …»", verifyLine(excluido, cEx, true) === "No entra en Black Friday");
  check("1e. cierre antes del inicio, % de 95 y dos «Todos» se rechazan",
    !checkPromotion({ ...base, endsOn: "2026-11-30" }).ok &&
      !checkPromotion({ ...base, groups: [{ percent: 95, allProducts: true, productIds: [] }] }).ok &&
      !checkPromotion({ ...base, groups: [{ percent: 10, allProducts: true, productIds: [] }, { percent: 20, allProducts: true, productIds: [] }] }).ok);
  check("1f. un producto en dos grupos se rechaza", !checkPromotion({ ...base, groups: [{ percent: 10, allProducts: false, productIds: ["a"] }, { percent: 20, allProducts: false, productIds: ["a"] }] }).ok);
  check("1i. % al mayor: vacío y 0 valen, 95 se rechaza",
    checkPromotion({ ...base, groups: [{ percent: 20, wholesalePercent: 0, allProducts: true, productIds: [] }] }).ok &&
      checkPromotion({ ...base, groups: [{ percent: 20, wholesalePercent: 30, allProducts: true, productIds: [] }] }).ok &&
      !checkPromotion({ ...base, groups: [{ percent: 20, wholesalePercent: 95, allProducts: true, productIds: [] }] }).ok);
  check("1j. el resumen dice los dos % como el frame 8",
    groupLine({ percent: 20, wholesalePercent: null, allProducts: true, productIds: ["a", "b", "c"] }, 125) === "20% al detal y al mayor: 125 productos (3 excluidos)" &&
      groupLine({ percent: 40, wholesalePercent: 30, allProducts: false, productIds: [] }, 12) === "40% al detal y 30% al mayor: 12 productos",
    groupLine({ percent: 40, wholesalePercent: 30, allProducts: false, productIds: [] }, 12));
  check("1g. estados: programada, activa, extendida, terminada",
    promotionStatus({ startsOn: "2026-12-01", endsOn: "2026-12-03", extendedUntil: "2026-12-05", endedOn: null }, "2026-11-30") === "scheduled" &&
      promotionStatus({ startsOn: "2026-12-01", endsOn: "2026-12-03", extendedUntil: "2026-12-05", endedOn: null }, "2026-12-02") === "active" &&
      promotionStatus({ startsOn: "2026-12-01", endsOn: "2026-12-03", extendedUntil: "2026-12-05", endedOn: null }, "2026-12-04") === "extended" &&
      promotionStatus({ startsOn: "2026-12-01", endsOn: "2026-12-03", extendedUntil: "2026-12-05", endedOn: "2026-12-02" }, "2026-12-02") === "ended");
  check("1h. se cruzan si se tocan un día; no si «Finalizar promoción» la cortó antes",
    crosses({ startsOn: "2026-12-01", last: "2026-12-03" }, { startsOn: "2026-12-03", last: "2026-12-09" }) &&
      !crosses({ startsOn: "2026-12-01", last: lastDay({ endsOn: "2026-12-03", extendedUntil: null, endedOn: "2026-12-02" }) }, { startsOn: "2026-12-02", last: "2026-12-09" }));

  // ── 8 (pure). Where it applies ────────────────────────────────────────
  const soloContado = { catalogCash: true, catalogCredit: false, saleCash: true, saleCredit: false };
  check("8a. sin ningún canal marcado se rechaza; con uno pasa",
    !checkPromotion({ ...base, channels: { catalogCash: false, catalogCredit: false, saleCash: false, saleCredit: false } }).ok &&
      checkPromotion({ ...base, channels: { catalogCash: false, catalogCredit: false, saleCash: false, saleCredit: true } }).ok);
  check("8b. «Dónde aplica» dice lo del frame 8",
    channelsLine(soloContado) === "Pedidos del catálogo registrados de contado y ventas de contado" &&
      channelsLine(ALL_CHANNELS) === "Pedidos del catálogo, ventas de contado y ventas a fiado",
    channelsLine(soloContado));
  check("8c. la nota del carrito (frame 21b)", onlyModeNote("cash", [30]) === "El 30% de descuento aplica solo para pago de contado.");
  // The frames' case: 2 × $3,80 at 30% = $5,32 de contado, $7,60 a fiado.
  const t = totalsByMode([{ quantity: 2, unitPrice: 2.66, listPrice: 3.8, cash: true, credit: false }], 3);
  check("8d. solo de contado: $5,32 de contado y $7,60 a fiado (frames 21b y 28)", t.cash === 5.32 && t.credit === 7.6, JSON.stringify(t));
  check("8e. paga $5,32 → de contado; paga $3 → fiado (abono parcial = fiado)", modeOf(5.32, t.cash) === "cash" && modeOf(3, t.cash) === "credit");
  const soloFiado = totalsByMode([{ quantity: 2, unitPrice: 2.66, listPrice: 3.8, cash: false, credit: true }], 3);
  check("8f. solo a fiado: pagar hoy todo lo rebajado se rechaza; dejar algo, no",
    creditLeavesNothing(5.32, soloFiado) && !creditLeavesNothing(3, soloFiado) && !creditLeavesNothing(7.6, soloFiado));
  // «2 rebajados y 1 normal» (2026-11-27) holds once the promotion is over; with it on, the
  // added unit carries it too (2026-11-28).
  const sellada = { listPrice: 3.8, percent: 30 };
  const promoActiva = { hoy: { id: "p", name: "P", retail: { prod: 30 }, wholesale: {}, channels: ALL_CHANNELS }, canales: ALL_CHANNELS, selladas: { l1: sellada } };
  const promoTerminada = { hoy: null, canales: ALL_CHANNELS, selladas: { l1: sellada } };
  const linea = (promo) =>
    totalesDeLasPartes(partesDeLaLinea({ lineaId: "l1", productId: "prod", cantidad: 3, cantidadPedida: 2, moneda: "USD", monedaSellada: "USD", precioSellado: 2.66, precioDeHoy: 3.8, tier: "retail", promo }, 3), 3);
  check("8g. 3 aceites (pidió 2) con la promoción activa: los 3 rebajados = $7,98", linea(promoActiva).cash === 7.98, JSON.stringify(linea(promoActiva)));
  check("8h. con la promoción terminada: 2 rebajados y 1 normal = $9,12", linea(promoTerminada).cash === 9.12, JSON.stringify(linea(promoTerminada)));
  const agregado = totalesDeLasPartes(partesDeLaLinea({ lineaId: "agregada:x", productId: "prod", cantidad: 1, cantidadPedida: null, moneda: "USD", monedaSellada: null, precioSellado: null, precioDeHoy: 3.8, tier: "retail", promo: promoActiva }, 3), 3);
  check("8i. un producto agregado al registrar lleva la promoción activa", agregado.cash === 2.66 && agregado.list === 3.8, JSON.stringify(agregado));
  const deContado = totalesDeLasPartes(partesDeLaLinea({ lineaId: "l1", productId: "prod", cantidad: 2, cantidadPedida: 2, moneda: "USD", monedaSellada: "USD", precioSellado: 2.66, precioDeHoy: undefined, tier: "retail", promo: { ...promoTerminada, canales: soloContado } }, 3), 3);
  check("8j. un pedido de una promoción solo de contado: $5,32 de contado, $7,60 a fiado (frame 29)", deContado.cash === 5.32 && deContado.credit === 7.6, JSON.stringify(deContado));

  // ── 2-5. Against dev ──────────────────────────────────────────────────
  if (!env.QA_OWNER_EMAIL) throw new Error("falta QA_OWNER_EMAIL en .env.local");
  const { data: dueno } = await admin.from("owners").select("id, country").eq("email", env.QA_OWNER_EMAIL).single();
  const { data: ledger } = await admin.from("schema_migrations").select("key").eq("key", "228_catalog_promotions");
  check("2a. la 228 está en el registro de migraciones de dev", (ledger ?? []).length === 1);
  const { data: ledger230 } = await admin.from("schema_migrations").select("key").eq("key", "230_promotion_wholesale_percent");
  check("2a2. la 230 está en el registro de migraciones de dev", (ledger230 ?? []).length === 1);
  const { data: ledger232 } = await admin.from("schema_migrations").select("key").in("key", ["231_sale_line_promotion", "232_promotion_channels"]);
  check("2a3. la 231 y la 232 están en el registro de migraciones de dev", (ledger232 ?? []).length === 2);
  const { data: previas } = await admin.from("promotions").select("id").eq("owner_id", dueno.id);
  if ((previas ?? []).length) throw new Error("el dueño de QA ya tiene promociones: bórralas antes de correr la suite");
  const { data: enlace } = await admin.from("catalog_share_links").select("token").eq("owner_id", dueno.id).single();
  // W: a product with BOTH prices published, for the wholesale checks of section 6.
  const { data: W } = await admin
    .from("products")
    .select("id, name, price_wholesale, base_currency_wholesale, wholesale_min_quantity")
    .eq("owner_id", dueno.id)
    .is("trashed_at", null)
    .eq("published_retail", true)
    .eq("published_wholesale", true)
    .not("price_wholesale", "is", null)
    .not("wholesale_min_quantity", "is", null)
    .order("name")
    .limit(1)
    .single();
  if (!W) throw new Error("el dueño de QA necesita un producto publicado al detal y al mayor");
  const { data: prods } = await admin
    .from("products")
    .select("id, name, price_retail, base_currency_retail, published_retail, wholesale_min_quantity")
    .eq("owner_id", dueno.id)
    .is("trashed_at", null)
    .eq("published_retail", true)
    .not("price_retail", "is", null)
    .neq("id", W.id)
    .order("name")
    .limit(3);
  if (!prods || prods.length < 3) throw new Error("el dueño de QA necesita 3 productos publicados al detal");
  const [A, B, C] = prods;
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: dueno.country === "VE" ? "America/Caracas" : "America/Bogota" }).format(new Date());

  const yo = await comoDueno(env.QA_OWNER_EMAIL);
  const grupos = [
    { percent: 40, wholesale_percent: 30, all_products: false, include: [A.id, W.id], exclude: [] },
    { percent: 20, wholesale_percent: null, all_products: true, include: [], exclude: [B.id] },
  ];
  const { data: pid, error: e2 } = await yo.rpc("save_promotion", {
    p_id: null, p_name: "ZZ QA Black Friday", p_banner_path: null, p_starts_on: hoy, p_ends_on: hoy,
    p_extended_until: null, p_includes_wholesale: true, p_code: null, p_code_percent: null, p_code_max_uses: null, p_groups: grupos,
    p_channels: { catalog_cash: true, catalog_credit: true, sale_cash: true, sale_credit: true },
  });
  if (pid) creadas.push(pid);
  check("2b. el dueño guarda una promoción de dos grupos con su sesión", !e2 && Boolean(pid), e2?.message);
  const { data: grs } = await yo.from("promotion_groups").select("percent, all_products").eq("promotion_id", pid);
  check("2c. el dueño lee sus grupos (RLS y permisos)", (grs ?? []).length === 2, JSON.stringify(grs));

  const { data: pid2, error: e3 } = await yo.rpc("save_promotion", {
    p_id: null, p_name: "ZZ QA cruzada", p_banner_path: null, p_starts_on: hoy, p_ends_on: hoy,
    p_extended_until: null, p_includes_wholesale: true, p_code: null, p_code_percent: null, p_code_max_uses: null,
    p_groups: [{ percent: 10, all_products: true, include: [], exclude: [] }],
    p_channels: { catalog_cash: true, catalog_credit: true, sale_cash: true, sale_credit: true },
  });
  if (pid2) creadas.push(pid2);
  check("3a. una segunda promoción el mismo día se rechaza", Boolean(e3) && /promocion_cruzada/.test(e3.message), e3?.message ?? "SE GUARDÓ");

  const { data: otro } = await admin.from("owners").select("id").neq("id", dueno.id).limit(1).single();
  const { data: ajeno } = await admin.from("products").select("id").eq("owner_id", otro.id).limit(1).maybeSingle();
  if (ajeno) {
    const { error: e3b } = await yo.rpc("save_promotion", {
      p_id: pid, p_name: "ZZ QA Black Friday", p_banner_path: null, p_starts_on: hoy, p_ends_on: hoy,
      p_extended_until: null, p_includes_wholesale: true, p_code: null, p_code_percent: null, p_code_max_uses: null,
      p_groups: [{ percent: 40, all_products: false, include: [ajeno.id], exclude: [] }],
      p_channels: { catalog_cash: true, catalog_credit: true, sale_cash: true, sale_credit: true },
    });
    check("3b. un producto de otro negocio en un grupo se rechaza", Boolean(e3b) && /producto_ajeno/.test(e3b.message), e3b?.message ?? "SE GUARDÓ");
    // Put the good groups back (3b's call rolled back, but be explicit).
  }

  const { data: compartida, error: e4 } = await anon().rpc("get_shared_promotion", { p_token: enlace.token });
  check("4a. el cliente recibe la promoción activa sin sesión", !e4 && compartida?.name === "ZZ QA Black Friday", e4?.message);
  check("4b. A al 40%, B excluido, C al 20% de «Todos»",
    compartida?.percents?.[A.id] === 40 && compartida?.percents?.[B.id] === undefined && compartida?.percents?.[C.id] === 20,
    JSON.stringify({ A: compartida?.percents?.[A.id], B: compartida?.percents?.[B.id], C: compartida?.percents?.[C.id] }));
  check("4d. al mayor: W lleva su 30% propio y C el 20% del detal",
    compartida?.wholesale_percents?.[W.id] === 30 && compartida?.percents?.[W.id] === 40 && compartida?.wholesale_percents?.[C.id] === 20 && compartida?.wholesale_percents?.[B.id] === undefined,
    JSON.stringify({ W: compartida?.wholesale_percents?.[W.id], C: compartida?.wholesale_percents?.[C.id] }));
  check("4c. no viaja nada del código (fuera de este lanzamiento)", compartida && !("code" in compartida) && compartida.has_code === false);

  const items = [A, B, C].map((p) => ({ product_id: p.id, quantity: 1, currency: p.base_currency_retail, comment: null }));
  // W at its wholesale minimum: the line goes at the wholesale tier.
  items.push({ product_id: W.id, quantity: Number(W.wholesale_min_quantity), currency: W.base_currency_wholesale, comment: null });
  const { data: r5, error: e5 } = await anon().rpc("create_catalog_order", {
    p_token: enlace.token, p_customer_name: "ZZ QA Promo", p_customer_document: "12345678", p_customer_document_type: null,
    p_customer_whatsapp: "+584145550199", p_wants_notices: false, p_consent_text: null, p_customer_address: null, p_items: items,
  });
  if (r5?.order_id) pedidos.push(r5.order_id);
  check("5a. el pedido del cliente se crea", !e5 && r5?.ok === true, e5?.message ?? JSON.stringify(r5));
  const { data: lineas } = await admin.from("catalog_order_items").select("product_id, unit_price, list_price, promo_percent, promotion_id, currency, tier").eq("order_id", r5?.order_id);
  const L = (id) => (lineas ?? []).find((l) => l.product_id === id);
  const esperado = (p, pct) => applyPromotion(Number(p.price_retail), pct, p.base_currency_retail, 3);
  check("5b. A se guarda al 40%, al céntimo de lo que dice el carrito",
    Number(L(A.id)?.unit_price) === esperado(A, 40) && Number(L(A.id)?.list_price) === Number(A.price_retail) && Number(L(A.id)?.promo_percent) === 40 && L(A.id)?.promotion_id === pid,
    `${L(A.id)?.unit_price} vs ${esperado(A, 40)}`);
  check("5c. B (excluido) se guarda a su precio, sin promoción",
    Number(L(B.id)?.unit_price) === Number(B.price_retail) && L(B.id)?.promo_percent == null && L(B.id)?.list_price == null);
  check("5d. C se guarda al 20%", Number(L(C.id)?.unit_price) === esperado(C, 20), `${L(C.id)?.unit_price} vs ${esperado(C, 20)}`);
  const { data: ped } = await admin.from("catalog_orders").select("promotion_id").eq("id", r5?.order_id).single();
  check("5e. el pedido queda ligado a la promoción", ped?.promotion_id === pid);
  const esperadoW = applyPromotion(Number(W.price_wholesale), 30, W.base_currency_wholesale, 3);
  check("6a. W al mayor se guarda con su 30%, no con el 40% del detal",
    L(W.id)?.tier === "wholesale" && Number(L(W.id)?.unit_price) === esperadoW && Number(L(W.id)?.promo_percent) === 30 && Number(L(W.id)?.list_price) === Number(W.price_wholesale),
    `${L(W.id)?.tier} ${L(W.id)?.unit_price} vs ${esperadoW}`);

  // ── 8 (dev). Where it applies ──────────────────────────────────────────
  const { data: comoDuenoLee } = await yo.rpc("owner_promotion_percents");
  check("8k. el dueño lee su promoción con sus cuatro canales", comoDuenoLee?.channels?.sale_credit === true && comoDuenoLee?.retail?.[A.id] === 40, JSON.stringify(comoDuenoLee?.channels));
  const canales = (cc, cf, sc, sf) => ({ catalog_cash: cc, catalog_credit: cf, sale_cash: sc, sale_credit: sf });
  const guardar = (ch) =>
    yo.rpc("save_promotion", {
      p_id: pid, p_name: "ZZ QA Black Friday", p_banner_path: null, p_starts_on: hoy, p_ends_on: hoy,
      p_extended_until: null, p_includes_wholesale: true, p_code: null, p_code_percent: null, p_code_max_uses: null, p_groups: grupos, p_channels: ch,
    });
  const { error: e8a } = await guardar(canales(false, false, false, false));
  check("8l. la base rechaza una promoción sin canales", Boolean(e8a) && /sin_canales/.test(e8a.message), e8a?.message ?? "SE GUARDÓ");
  const { error: e8b } = await guardar(canales(false, false, true, true));
  const { data: sinCatalogo } = await anon().rpc("get_shared_promotion", { p_token: enlace.token });
  check("8m. sin el canal del catálogo, el cliente no ve nada", !e8b && sinCatalogo == null, e8b?.message ?? JSON.stringify(sinCatalogo));
  const { data: r8, error: e8c } = await anon().rpc("create_catalog_order", {
    p_token: enlace.token, p_customer_name: "ZZ QA Promo", p_customer_document: "12345678", p_customer_document_type: null,
    p_customer_whatsapp: "+584145550199", p_wants_notices: false, p_consent_text: null, p_customer_address: null,
    p_items: [{ product_id: A.id, quantity: 1, currency: A.base_currency_retail, comment: null }],
  });
  if (r8?.order_id) pedidos.push(r8.order_id);
  const { data: l8 } = await admin.from("catalog_order_items").select("unit_price, promo_percent").eq("order_id", r8?.order_id);
  check("8n. y su pedido se sella a precio de lista", !e8c && Number(l8?.[0]?.unit_price) === Number(A.price_retail) && l8?.[0]?.promo_percent == null, JSON.stringify(l8));
  const { error: e8d } = await guardar(canales(true, false, true, false));
  const { data: soloDeContado } = await anon().rpc("get_shared_promotion", { p_token: enlace.token });
  check("8o. solo de contado: el cliente la ve y sabe que es de contado (frame 30)",
    !e8d && soloDeContado?.catalog_cash === true && soloDeContado?.catalog_credit === false && soloDeContado?.percents?.[A.id] === 40,
    e8d?.message ?? JSON.stringify({ cash: soloDeContado?.catalog_cash, credit: soloDeContado?.catalog_credit }));

  // «Finalizar promoción»: the catalogue goes back to list prices at once.
  const { error: e6 } = await yo.from("promotions").update({ ended_at: new Date().toISOString() }).eq("id", pid).eq("owner_id", dueno.id);
  const { data: tras } = await anon().rpc("get_shared_promotion", { p_token: enlace.token });
  check("7a. «Finalizar promoción» la quita del catálogo en el acto", !e6 && tras == null, e6?.message ?? JSON.stringify(tras));
} catch (error) {
  check("la suite terminó", false, error instanceof Error ? error.message : String(error));
} finally {
  if (pedidos.length) await admin.from("catalog_orders").delete().in("id", pedidos);
  if (creadas.length) await admin.from("promotions").delete().in("id", creadas);
}
const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
process.exit(fallos ? 1 : 0);
