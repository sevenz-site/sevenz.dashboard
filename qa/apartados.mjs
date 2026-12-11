// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) — reads .env.local.
//
// Layaways (CT-186), stage 1: migration 236. This suite WRITES to dev — a test
// customer, three products and a few layaways — and deletes all of it by id in
// the `finally`, even if the script dies halfway.
//
// Every write goes through the OWNER'S OWN SESSION (magic link, no password),
// because the owner reaches these tables only through `create_layaway` and
// `add_layaway_payment`. A suite that wrote with the service key would pass
// with a missing grant — the trap of migration 108 (see CLAUDE.md, «A `qa/`
// script runs as the service role. The owner does not»).
//
// WHAT IT GUARDS, and why:
//
//   1. Setting aside takes the product off the shelf at once (D4), and clamps
//      at what is there. Without it the same item is sold twice.
//   2. A refused layaway leaves the stock untouched: the whole RPC is one
//      transaction, so a calendar that does not add up must not eat units.
//   3. The calendar adds up to what is left, per currency (`cuotas_no_cuadran`).
//   4. No overpayment (D9), and a payment in a currency the layaway does not
//      have is refused — the trigger, not the screen, is the last word.
//   5. `fully_paid` is true exactly when every currency is paid: it decides
//      the «Pagado, por entregar» state and the T3 WhatsApp message.
//   6. Another owner can neither see nor pay someone else's layaway, and the
//      walk-in customer cannot have one.
//   7. The owner cannot write the tables directly: the RPCs are the only door.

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

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});

async function asOwner(ownerId) {
  const { data: u, error: eU } = await admin.auth.admin.getUserById(ownerId);
  if (eU) throw new Error(`getUserById: ${eU.message}`);
  const { data: link, error: eL } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: u.user.email,
  });
  if (eL) throw new Error(`generateLink: ${eL.message}`);
  const { data: s, error: eV } = await anon.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  if (eV) throw new Error(`verifyOtp: ${eV.message}`);
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}

const rows = [];
function check(name, pass, detail) {
  rows.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}
const refusedWith = (error, code) => !!error && String(error.message).includes(code);

const MARK = "ZZ QA apartados";
const productIds = [];
const clientIds = [];
const layawayIds = [];
const saleIds = [];
const movementIds = [];
const promotionIds = [];
let createdWalkInId = null;

const isoInDays = (n) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const stockOf = async (id) =>
  (await admin.from("products").select("stock_opening").eq("id", id).single()).data
    ?.stock_opening;

try {
  // Two owners who can write (not paused): one to work as, one as the outsider.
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

  const db = await asOwner(owner.id);
  const dbOutsider = await asOwner(outsider.id);

  // ── Test data, with the service key (setup only) ─────────────────────
  const { data: cli, error: eCli } = await admin
    .from("clients")
    .insert({ owner_id: owner.id, name: `${MARK} cliente` })
    .select("id")
    .single();
  if (eCli) throw new Error(`crear cliente: ${eCli.message}`);
  clientIds.push(cli.id);

  const newProduct = async (stock, price) => {
    const { data, error } = await admin
      .from("products")
      .insert({
        owner_id: owner.id,
        name: `${MARK} ${stock == null ? "sin contar" : stock}`,
        base_currency: "USD",
        price_retail: price,
        stock_opening: stock,
      })
      .select("id")
      .single();
    if (error) throw new Error(`crear producto: ${error.message}`);
    productIds.push(data.id);
    return data.id;
  };
  const plenty = await newProduct(10, 10);
  const scarce = await newProduct(1, 4);
  const uncounted = await newProduct(null, 3);

  const line = (productId, quantity, unitPrice, currency = "USD") => ({
    product_id: productId,
    name: `${MARK} línea`,
    quantity,
    unit_price: unitPrice,
    currency,
    tier: "retail",
  });
  // 238: one retention per currency of the lines, 10 % of that currency's total by default.
  const retentionsFor = (lines, pct = 10) => {
    const totals = {};
    for (const l of lines ?? []) totals[l.currency] = (totals[l.currency] ?? 0) + Math.round(l.quantity * l.unit_price * 100) / 100;
    return Object.entries(totals).map(([currency, total]) => ({ currency, percent: pct, amount: Math.round(total * pct) / 100 }));
  };
  const create = (client, args) =>
    client.rpc("create_layaway", {
      p_client_id: cli.id,
      p_deadline: isoInDays(30),
      p_installments: 3,
      p_retentions: retentionsFor(args.p_lines),
      p_description: null,
      p_photo_path: null,
      p_catalog_order_id: null,
      p_initial_payment: null,
      ...args,
    });
  const pay = (client, layawayId, currency, amount) =>
    client.rpc("add_layaway_payment", {
      p_layaway_id: layawayId,
      p_currency: currency,
      p_amount: amount,
      p_entry_currency: currency,
      p_entry_amount: amount,
      p_rate_used: null,
      p_payment_method: "cash",
      p_photo_path: null,
      p_description: null,
    });

  // ── 3 + 2. A calendar that does not add up is refused, and eats no stock ──
  {
    const { error } = await create(db, {
      p_lines: [line(plenty, 2, 10)],
      p_initial_payment: { currency: "USD", amount: 5, entry_currency: "USD", entry_amount: 5, payment_method: "cash" },
      p_installment_rows: [
        { number: 1, due_date: isoInDays(10), currency: "USD", amount: 5 },
        { number: 2, due_date: isoInDays(20), currency: "USD", amount: 5 },
      ],
    });
    check("3a. cuotas que suman $10 con $15 por pagar: se rechaza", refusedWith(error, "cuotas_no_cuadran"), error?.message);
    check("2a. y el inventario no se movió (sigue en 10)", Number(await stockOf(plenty)) === 10);
  }

  // ── 1 + 3. The happy path, as the owner ────────────────────────────────
  // $20 + $4 + $3 = $27 in USD; $5 up front; $22 left in 3 installments.
  const { data: made, error: eMade } = await create(db, {
    p_description: `${MARK} principal`,
    p_lines: [line(plenty, 2, 10), line(scarce, 3, 4 / 3), line(uncounted, 1, 3)],
    p_initial_payment: { currency: "USD", amount: 5, entry_currency: "USD", entry_amount: 5, payment_method: "cash" },
    p_installment_rows: [
      { number: 1, due_date: isoInDays(10), currency: "USD", amount: 7.33 },
      { number: 2, due_date: isoInDays(20), currency: "USD", amount: 7.33 },
      { number: 3, due_date: isoInDays(30), currency: "USD", amount: 7.34 },
    ],
  });
  const created = made?.[0];
  if (created?.layaway_id) layawayIds.push(created.layaway_id);
  check("1a. el dueño crea un apartado con su sesión", !!created?.layaway_id, eMade?.message);
  check("1b. y recibe su código de transacción", !!created?.transaction_code, created?.transaction_code);
  if (!created?.layaway_id) throw new Error("sin apartado no se puede seguir");
  const L = created.layaway_id;

  check("1c. el producto con 10 baja a 8", Number(await stockOf(plenty)) === 8);
  check("1d. el que tenía 1 queda en 0 (se apartaron 3: se sumaron 2 y se reservaron los 3)", Number(await stockOf(scarce)) === 0);
  check("1e. el que no lleva cantidad sigue sin ella", (await stockOf(uncounted)) === null);

  const { data: lines, error: eLines } = await db
    .from("layaway_lines")
    .select("product_id, stock_taken, stock_added")
    .eq("layaway_id", L);
  const taken = Object.fromEntries((lines ?? []).map((r) => [r.product_id, r.stock_taken]));
  const added = Object.fromEntries((lines ?? []).map((r) => [r.product_id, r.stock_added]));
  check("1f. el dueño lee sus líneas con su sesión (RLS + grant)", (lines ?? []).length === 3, eLines?.message);
  check(
    "1g. stock_taken anota la cantidad entera: 2, 3 y nada (238)",
    Number(taken[plenty]) === 2 && Number(taken[scarce]) === 3 && taken[uncounted] === null,
    JSON.stringify(taken),
  );
  check(
    "1g2. y stock_added lo que se sumó: 0, 2 y nada",
    Number(added[plenty]) === 0 && Number(added[scarce]) === 2 && added[uncounted] === null,
    JSON.stringify(added),
  );

  const { data: head } = await db.from("layaways").select("status, installments, deadline").eq("id", L).single();
  check("1h. nace «open» con sus 3 cuotas", head?.status === "open" && head?.installments === 3, JSON.stringify(head));
  const { data: inst } = await db.from("layaway_installments").select("number").eq("layaway_id", L);
  check("1i. el calendario guardado tiene 3 filas", (inst ?? []).length === 3);
  const { data: pays } = await db.from("layaway_payments").select("amount, is_initial, entry_amount").eq("layaway_id", L);
  check(
    "1j. el abono inicial queda marcado como inicial, con lo tecleado",
    pays?.length === 1 && pays[0].is_initial === true && Number(pays[0].entry_amount) === 5,
    JSON.stringify(pays),
  );

  // ── 4 + 5. Payments ────────────────────────────────────────────────────
  {
    const { error } = await pay(db, L, "USD", 22.01);
    check("4a. abonar $22,01 con $22 pendientes: se rechaza", refusedWith(error, "abono_excede_lo_que_falta"), error?.message);
  }
  {
    const { error } = await pay(db, L, "EUR", 1);
    check("4b. abonar en euros a un apartado solo en dólares: se rechaza", refusedWith(error, "moneda_sin_productos"), error?.message);
  }
  {
    const { data, error } = await pay(db, L, "USD", 10);
    check("5a. un abono parcial entra y no lo da por pagado", !error && data?.[0]?.fully_paid === false, error?.message ?? JSON.stringify(data));
  }
  {
    const { data, error } = await pay(db, L, "USD", 12);
    check("5b. el abono que completa lo da por pagado", !error && data?.[0]?.fully_paid === true, error?.message ?? JSON.stringify(data));
  }
  {
    const { error } = await pay(db, L, "USD", 0.01);
    check("4c. pagado del todo, un céntimo más se rechaza", refusedWith(error, "abono_excede_lo_que_falta"), error?.message);
  }

  // ── 5. Two currencies: paid in one is not paid ─────────────────────────
  {
    const { data, error } = await create(db, {
      p_description: `${MARK} dos monedas`,
      p_installments: 1,
      p_lines: [line(plenty, 1, 10, "USD"), line(null, 1, 6, "EUR")],
      p_installment_rows: [
        { number: 1, due_date: isoInDays(30), currency: "USD", amount: 10 },
        { number: 1, due_date: isoInDays(30), currency: "EUR", amount: 6 },
      ],
    });
    const id = data?.[0]?.layaway_id;
    if (id) layawayIds.push(id);
    check("5c. apartado en dólares y euros, una cuota por moneda", !!id, error?.message);
    if (id) {
      const r1 = await pay(db, id, "USD", 10);
      check("5d. pagados los dólares, NO está pagado (faltan euros)", r1.data?.[0]?.fully_paid === false, r1.error?.message);
      const r2 = await pay(db, id, "EUR", 6);
      check("5e. pagados también los euros, sí", r2.data?.[0]?.fully_paid === true, r2.error?.message);
    }
  }

  // ── 6. Someone else's layaway, and the walk-in customer ────────────────
  {
    const { data, error } = await dbOutsider.from("layaways").select("id").eq("id", L);
    check("6a. otro dueño no ve el apartado", !error && (data ?? []).length === 0, error?.message);
    const r = await pay(dbOutsider, L, "USD", 1);
    check("6b. ni puede abonarle", refusedWith(r.error, "apartado_no_encontrado"), r.error?.message);
    const r2 = await create(dbOutsider, {
      p_lines: [line(null, 1, 1)],
      p_installments: 1,
      p_installment_rows: [{ number: 1, due_date: isoInDays(30), currency: "USD", amount: 1 }],
    });
    check("6c. ni crear uno con un cliente que no es suyo", refusedWith(r2.error, "cliente_no_valido"), r2.error?.message);
  }
  {
    let { data: walkIn } = await admin
      .from("clients")
      .select("id")
      .eq("owner_id", owner.id)
      .eq("is_walk_in", true)
      .maybeSingle();
    if (!walkIn) {
      const { data, error } = await admin
        .from("clients")
        .insert({ owner_id: owner.id, name: `${MARK} mostrador`, is_walk_in: true })
        .select("id")
        .single();
      if (error) throw new Error(`crear mostrador: ${error.message}`);
      walkIn = data;
      createdWalkInId = data.id;
    }
    const r = await create(db, {
      p_client_id: walkIn.id,
      p_lines: [line(null, 1, 1)],
      p_installments: 1,
      p_installment_rows: [{ number: 1, due_date: isoInDays(30), currency: "USD", amount: 1 }],
    });
    check("6d. el cliente «Mostrador» no puede tener un apartado", refusedWith(r.error, "cliente_no_valido"), r.error?.message);
  }
  {
    const r = await create(db, {
      p_deadline: isoInDays(-2),
      p_lines: [line(null, 1, 1)],
      p_installments: 1,
      p_installment_rows: [{ number: 1, due_date: isoInDays(30), currency: "USD", amount: 1 }],
    });
    check("6e. una fecha límite en el pasado se rechaza", refusedWith(r.error, "fecha_limite_no_valida"), r.error?.message);
  }

  // ── 7. The RPCs are the only door ──────────────────────────────────────
  {
    const { error } = await db
      .from("layaway_payments")
      .insert({ layaway_id: L, currency: "USD", amount: 1 });
    check("7a. el dueño no puede insertar un abono a mano", !!error, error?.message);
    const { error: eU } = await db.from("layaways").update({ status: "delivered" }).eq("id", L);
    const { data: still } = await admin.from("layaways").select("status").eq("id", L).single();
    check("7b. ni cambiarle el estado a mano", still?.status === "open", eU?.message ?? "sin error, pero sin efecto");
    const { data: anonRows, error: eA } = await anon.from("layaways").select("id").eq("id", L);
    check("7c. sin sesión no se lee nada", !!eA || (anonRows ?? []).length === 0, eA?.message);
  }

  // ════════════════════════════════════════════════════════════════════
  // STAGE 2 · migration 237: deliver, cancel, deadline, trash
  // ════════════════════════════════════════════════════════════════════
  const simple = async (lines, extra = {}) => {
    const byCurrency = {};
    for (const l of lines) byCurrency[l.currency] = (byCurrency[l.currency] ?? 0) + Math.round(l.quantity * l.unit_price * 100) / 100;
    const initial = extra.p_initial_payment?.amount ?? 0;
    const initialCur = extra.p_initial_payment?.currency;
    const rowsCal = Object.entries(byCurrency)
      .map(([currency, total]) => ({ number: 1, due_date: isoInDays(30), currency, amount: Math.round((total - (currency === initialCur ? initial : 0)) * 100) / 100 }))
      .filter((r) => r.amount > 0);
    const { data, error } = await create(db, { p_installments: 1, p_lines: lines, p_installment_rows: rowsCal, ...extra });
    const id = data?.[0]?.layaway_id;
    if (id) layawayIds.push(id);
    if (!id) throw new Error(`crear apartado de prueba: ${error?.message}`);
    return id;
  };
  const linesOf = async (id) =>
    (await admin.from("layaway_lines").select("id, product_id, delivered_at, released_at, charged_amount, sale_id, stock_taken, stock_added").eq("layaway_id", id).order("created_at").order("id")).data ?? [];
  const deliver = (client, id, lineIds, charges = []) =>
    client.rpc("deliver_layaway", { p_layaway_id: id, p_line_ids: lineIds, p_charges: charges });
  const usdCharge = { currency: "USD", plazo_dias: 30, cuotas: null, description: null, rate_mode_used: null };
  const remember = (sale, movs = []) => {
    if (sale) saleIds.push(sale);
    for (const m of movs ?? []) movementIds.push(m);
  };

  // ── 8. Deliver everything, paid: one sale, and the stock is NOT taken twice ──
  {
    const p = await newProduct(10, 10);
    const id = await simple([line(p, 2, 10)]);
    await pay(db, id, "USD", 20);
    const before = Number(await stockOf(p));
    const [l1] = await linesOf(id);
    const { data, error } = await deliver(db, id, [l1.id]);
    const r = data?.[0];
    remember(r?.sale_id, r?.charge_ids);
    check("8a. el dueño entrega lo pagado con su sesión", !!r?.sale_id && r.fully_delivered === true, error?.message);
    check("8b. el inventario NO baja otra vez al entregar (sigue en 8)", before === 8 && Number(await stockOf(p)) === 8, `antes ${before}, después ${await stockOf(p)}`);
    if (r?.sale_id) {
      const { data: sale } = await db.from("sales").select("layaway_id, client_id").eq("id", r.sale_id).single();
      check("8c. la venta apunta a su apartado y la lee el dueño", sale?.layaway_id === id);
      const { data: sl } = await db.from("sale_lines").select("quantity, unit_price, stock_taken").eq("sale_id", r.sale_id);
      check("8d. la línea de venta anota lo que tomó del estante (2)", sl?.length === 1 && Number(sl[0].stock_taken) === 2, JSON.stringify(sl));
      const { data: sp } = await db.from("sale_payments").select("currency, amount, entry_currency, entry_amount").eq("sale_id", r.sale_id);
      check("8e. su pago es lo cubierto, $20, tecleado en dólares", sp?.length === 1 && Number(sp[0].amount) === 20 && sp[0].entry_currency === "USD" && Number(sp[0].entry_amount) === 20, JSON.stringify(sp));
      const { data: mv } = await admin.from("movements").select("id").eq("sale_id", r.sale_id);
      check("8f. y no deja ningún fiado", (mv ?? []).length === 0);
    }
    const { data: st } = await db.from("layaways").select("status").eq("id", id).single();
    check("8g. el apartado queda «delivered»", st?.status === "delivered");
    const again = await pay(db, id, "USD", 1);
    check("8h. un apartado entregado ya no acepta abonos", refusedWith(again.error, "apartado_cerrado"), again.error?.message);
    const twice = await deliver(db, id, [l1.id]);
    check("8i. ni se entrega dos veces", refusedWith(twice.error, "apartado_cerrado"), twice.error?.message);
    const trash = await db.rpc("trash_layaway", { p_layaway_id: id });
    check("8j. entregado y con abonos no va a la papelera", refusedWith(trash.error, "tiene_abonos"), trash.error?.message);
  }

  // ── 9. Partial delivery, then the rest early as a fiado ─────────────
  let fiadoId = null;
  {
    const pa = await newProduct(5, 10);
    const pb = await newProduct(5, 5);
    const id = await simple([line(pa, 1, 10), line(pb, 1, 5)]);
    await pay(db, id, "USD", 10);
    // BY PRODUCT, never by position: lines saved in one transaction share
    // `created_at`, so their order falls to the random uuid. Taking them by
    // position made 9g pass one run and fail the next.
    const all = await linesOf(id);
    const la = all.find((x) => x.product_id === pa);
    const lb = all.find((x) => x.product_id === pb);
    const part = await deliver(db, id, [lb.id]);
    remember(part.data?.[0]?.sale_id, part.data?.[0]?.charge_ids);
    check("9a. entregar solo lo cubierto ($5 de $10 pagados) deja el apartado abierto", part.data?.[0]?.fully_delivered === false, part.error?.message);
    const { data: st } = await db.from("layaways").select("status").eq("id", id).single();
    check("9b. sigue «open» (Entregado en parte se calcula)", st?.status === "open");

    const noCharge = await deliver(db, id, [la.id]);
    check("9c. entregar $10 con $5 cubiertos y sin fiado se rechaza", refusedWith(noCharge.error, "falta_fiado"), noCharge.error?.message);
    const extraCharge = await deliver(db, id, [la.id], [usdCharge, { ...usdCharge, currency: "EUR" }]);
    check("9d. un fiado para una moneda que no queda debiendo se rechaza", !!extraCharge.error, extraCharge.error?.message);

    const early = await deliver(db, id, [la.id], [usdCharge]);
    const r = early.data?.[0];
    remember(r?.sale_id, r?.charge_ids);
    check("9e. entregar sin completar el pago crea UN fiado", !early.error && r?.charge_ids?.length === 1, early.error?.message);
    if (r?.charge_ids?.length) {
      fiadoId = r.charge_ids[0];
      const { data: mv } = await admin.from("movements").select("type, amount, currency, sale_id, plazo_dias").eq("id", fiadoId).single();
      check("9f. el fiado es de $5, en dólares, de esa venta, a 30 días", mv?.type === "charge" && Number(mv.amount) === 5 && mv.currency === "USD" && mv.sale_id === r.sale_id && mv.plazo_dias === 30, JSON.stringify(mv));
      const { data: sp } = await db.from("sale_payments").select("amount").eq("sale_id", r.sale_id);
      check("9g. y la venta lleva como pago solo lo cubierto, $5", sp?.length === 1 && Number(sp[0].amount) === 5, JSON.stringify(sp));
    }
    const after = await linesOf(id);
    check("9h. la línea anota $5 pasados a fiado", Number(after.find((x) => x.id === la.id)?.charged_amount) === 5, JSON.stringify(after));
    const { data: st2 } = await db.from("layaways").select("status").eq("id", id).single();
    check("9i. con todo entregado, queda «delivered»", st2?.status === "delivered");
  }

  // ── 10. After an early delivery the ceiling discounts the fiado ──────
  {
    const pa = await newProduct(null, 10);
    const pb = await newProduct(null, 10);
    const id = await simple([line(pa, 1, 10), line(pb, 1, 10)]);
    await pay(db, id, "USD", 5);
    const la = (await linesOf(id)).find((x) => x.product_id === pa);
    const early = await deliver(db, id, [la.id], [usdCharge]);
    remember(early.data?.[0]?.sale_id, early.data?.[0]?.charge_ids);
    const over = await pay(db, id, "USD", 10.01);
    check("10a. con $5 pasados a fiado, abonar $10,01 se rechaza (faltan $10)", refusedWith(over.error, "abono_excede_lo_que_falta"), over.error?.message);
    const exact = await pay(db, id, "USD", 10);
    check("10b. y $10 lo deja pagado", exact.data?.[0]?.fully_paid === true, exact.error?.message);
  }

  // ── 11. Cancel: every currency spoken for, retention capped ─────────
  {
    const p = await newProduct(4, 10);
    const id = await simple([line(p, 1, 10), line(null, 1, 6, "EUR")]);
    await pay(db, id, "USD", 10);
    await pay(db, id, "EUR", 3);
    const stockBefore = Number(await stockOf(p));
    const cancel = (by, settlement, other = false) =>
      db.rpc("cancel_layaway", { p_layaway_id: id, p_cancelled_by: by, p_moved_to_other_product: other, p_settlement: settlement });
    const eurCredit = { currency: "EUR", refunded: 0, retained: 0, to_credit: 3 };

    let r = await cancel("business", [{ currency: "USD", refunded: 9, retained: 1, refund_method: "cash" }, eurCredit]);
    check("11a. si cancela el negocio no hay retención", refusedWith(r.error, "sin_retencion_si_cancela_el_negocio"), r.error?.message);
    r = await cancel("client", [{ currency: "USD", refunded: 8.99, retained: 1.01, refund_method: "cash" }, eurCredit]);
    check("11b. retener más de lo acordado ($1, el 10 % de $10) se rechaza", refusedWith(r.error, "retencion_mayor_a_la_acordada"), r.error?.message);
    r = await cancel("client", [{ currency: "USD", refunded: 9, retained: 1, refund_method: "cash" }]);
    check("11c. sin decir qué pasa con los euros se rechaza", refusedWith(r.error, "falta_decidir_el_dinero"), r.error?.message);
    r = await cancel("client", [{ currency: "USD", refunded: 8, retained: 1, refund_method: "cash" }, eurCredit]);
    check("11d. un reparto que no suma lo abonado se rechaza", refusedWith(r.error, "reparto_no_cuadra"), r.error?.message);
    r = await cancel("client", [{ currency: "USD", refunded: 9, retained: 1 }, eurCredit]);
    check("11e. devolver sin método de pago se rechaza", refusedWith(r.error, "falta_metodo"), r.error?.message);
    check("11f. ningún intento fallido movió el inventario", Number(await stockOf(p)) === stockBefore);

    r = await cancel("client", [{ currency: "USD", refunded: 9, retained: 1, refund_method: "mobile_payment" }, eurCredit]);
    remember(null, r.data?.[0]?.movement_ids);
    check("11g. el cliente desiste: $9 devueltos, $1 retenido, €3 a favor", !r.error, r.error?.message);
    check("11h. el producto vuelve al estante (+1)", Number(await stockOf(p)) === stockBefore + 1, `${stockBefore} → ${await stockOf(p)}`);
    const { data: head } = await db.from("layaways").select("status, cancelled_by, cancelled_at").eq("id", id).single();
    check("11i. queda «cancelled», por el cliente, con fecha", head?.status === "cancelled" && head?.cancelled_by === "client" && !!head?.cancelled_at, JSON.stringify(head));
    const { data: rows, error: eRows } = await db.from("layaway_cancellations").select("currency, held, refunded, retained, to_credit, refund_method").eq("layaway_id", id).order("currency");
    check(
      "11j. el dueño lee qué pasó con el dinero, por moneda",
      rows?.length === 2 && Number(rows[0].refunded) === 0 && Number(rows[0].to_credit) === 3 && Number(rows[1].refunded) === 9 && Number(rows[1].retained) === 1 && rows[1].refund_method === "mobile_payment",
      eRows?.message ?? JSON.stringify(rows),
    );
    const { data: mv } = await admin.from("movements").select("type, amount, currency, layaway_id").eq("layaway_id", id);
    check("11k. el saldo a favor es UNA fila «return» de €3 con su apartado", mv?.length === 1 && mv[0].type === "return" && Number(mv[0].amount) === 3 && mv[0].currency === "EUR", JSON.stringify(mv));
    const { data: credit } = await db.rpc("get_client_credit", { p_client_id: cli.id });
    check("11l. y el cliente queda con €3 a favor", Number((credit ?? []).find((c) => c.currency === "EUR")?.credit) === 3, JSON.stringify(credit));
    const ls = await linesOf(id);
    check("11m. sus productos quedan «liberados»", ls.every((x) => !!x.released_at));
    const t = await db.rpc("trash_layaway", { p_layaway_id: id });
    check("11n. cancelado, sí va a la papelera", !t.error, t.error?.message);
    const { data: mv2 } = await admin.from("movements").select("id").eq("layaway_id", id);
    const { data: cr2 } = await db.from("layaway_cancellations").select("id").eq("layaway_id", id);
    check("11o. y lo que pasó con el dinero se queda", (mv2 ?? []).length === 1 && (cr2 ?? []).length === 2);
  }

  // ── 12. Credit with a fiado in the same currency: the shopkeeper chooses ──
  if (fiadoId) {
    const id = await simple([line(null, 1, 8)]);
    await pay(db, id, "USD", 8);
    const cancel = (settlement) =>
      db.rpc("cancel_layaway", { p_layaway_id: id, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: settlement });
    let r = await cancel([{ currency: "USD", refunded: 0, retained: 0, to_credit: 8 }]);
    check("12a. dejar a favor con un fiado abierto en dólares se rechaza", refusedWith(r.error, "hay_deuda_en_esa_moneda"), r.error?.message);
    r = await cancel([{ currency: "USD", refunded: 0, retained: 0, to_credit: 0, fiados: [{ fiado_id: fiadoId, amount: 6 }] }]);
    check("12b. abonar al fiado más de lo que debe se rechaza", refusedWith(r.error, "excede_el_fiado"), r.error?.message);
    r = await cancel([{ currency: "USD", refunded: 3, retained: 0, refund_method: "cash", to_credit: 0, fiados: [{ fiado_id: fiadoId, amount: 5 }] }]);
    remember(null, r.data?.[0]?.movement_ids);
    check("12c. $5 al fiado elegido y $3 devueltos", !r.error, r.error?.message);
    const { data: open } = await db.rpc("get_open_charges_for_client", { p_client_id: cli.id });
    check("12d. el fiado queda saldado", !(open ?? []).some((o) => o.movement_id === fiadoId), JSON.stringify(open));
    const { data: mv } = await admin.from("movements").select("amount, applies_to_movement_id, payment_group_id").eq("layaway_id", id).order("amount");
    check(
      "12e. dos filas «return» agrupadas: la propia a $0 y la del fiado a $5",
      mv?.length === 2 && Number(mv[0].amount) === 0 && Number(mv[1].amount) === 5 && mv[1].applies_to_movement_id === fiadoId && mv[0].payment_group_id === mv[1].payment_group_id,
      JSON.stringify(mv),
    );
  } else {
    check("12. el fiado de la sección 9 hacía falta para esta", false);
  }

  // ── 13. Changing the deadline: paid installments stay ───────────────
  {
    const { data, error } = await create(db, {
      p_installments: 3,
      p_lines: [line(null, 1, 30)],
      p_installment_rows: [
        { number: 1, due_date: isoInDays(10), currency: "USD", amount: 10 },
        { number: 2, due_date: isoInDays(20), currency: "USD", amount: 10 },
        { number: 3, due_date: isoInDays(30), currency: "USD", amount: 10 },
      ],
    });
    const id = data?.[0]?.layaway_id;
    if (id) layawayIds.push(id);
    if (!id) throw new Error(`crear apartado de cuotas: ${error?.message}`);
    await pay(db, id, "USD", 12);
    const change = (rows, reason = "Pidió dos semanas más") =>
      db.rpc("change_layaway_deadline", { p_layaway_id: id, p_deadline: isoInDays(60), p_installments: 1, p_installment_rows: rows, p_reason: reason });
    let r = await change([{ number: 2, due_date: isoInDays(60), currency: "USD", amount: 15 }]);
    check("13a. cuotas nuevas que no suman lo que falta se rechazan", refusedWith(r.error, "cuotas_no_cuadran"), r.error?.message);
    const { data: still } = await db.from("layaway_installments").select("id").eq("layaway_id", id).is("superseded_at", null);
    check("13b. y el calendario de antes sigue entero", (still ?? []).length === 3);
    r = await change([{ number: 2, due_date: isoInDays(60), currency: "USD", amount: 20 }]);
    check("13c. con $12 abonados se queda la cuota 1 y se sustituyen 2", !r.error && r.data?.[0]?.kept === 1 && r.data?.[0]?.superseded === 2, r.error?.message ?? JSON.stringify(r.data));
    const { data: live } = await db.from("layaway_installments").select("number, amount").eq("layaway_id", id).is("superseded_at", null).order("number");
    check("13d. quedan dos cuotas vivas, $10 pagada y $20 nueva", live?.length === 2 && Number(live[0].amount) === 10 && Number(live[1].amount) === 20, JSON.stringify(live));
    const { data: old } = await db.from("layaway_installments").select("id").eq("layaway_id", id).not("superseded_at", "is", null);
    check("13e. las sustituidas no se borran", (old ?? []).length === 2);
    const { data: ch } = await db.from("layaway_deadline_changes").select("previous_deadline, new_deadline, reason").eq("layaway_id", id);
    check("13f. la fecha anterior y el motivo quedan escritos", ch?.length === 1 && ch[0].previous_deadline === isoInDays(30) && ch[0].new_deadline === isoInDays(60) && ch[0].reason === "Pidió dos semanas más", JSON.stringify(ch));
    const { data: hd } = await db.from("layaways").select("deadline").eq("id", id).single();
    check("13g. y el apartado lleva la nueva fecha", hd?.deadline === isoInDays(60));
  }

  // ── 14. The trash: only without payments, unless cancelled ──────────
  {
    const p = await newProduct(3, 2);
    const id = await simple([line(p, 2, 2)]);
    check("14a. apartar 2 deja 1 en el estante", Number(await stockOf(p)) === 1);
    const t = await db.rpc("trash_layaway", { p_layaway_id: id });
    check("14b. sin abonos va a la papelera", !t.error && t.data?.[0]?.stock_returned === true, t.error?.message);
    check("14c. y los 2 vuelven al estante", Number(await stockOf(p)) === 3);
    const { data: gone } = await db.from("layaways").select("deleted_at").eq("id", id).single();
    check("14d. queda marcado como borrado, no borrado de verdad", !!gone?.deleted_at);
    const id2 = await simple([line(null, 1, 4)]);
    await pay(db, id2, "USD", 1);
    const t2 = await db.rpc("trash_layaway", { p_layaway_id: id2 });
    check("14e. con abonos y vivo se rechaza", refusedWith(t2.error, "tiene_abonos"), t2.error?.message);
    const t3 = await dbOutsider.rpc("trash_layaway", { p_layaway_id: id2 });
    check("14f. otro dueño no puede mandarlo a la papelera", refusedWith(t3.error, "apartado_no_encontrado"), t3.error?.message);
    const [l2] = await linesOf(id2);
    const d3 = await deliver(dbOutsider, id2, [l2.id], [usdCharge]);
    check("14g. ni entregarlo", refusedWith(d3.error, "apartado_no_encontrado"), d3.error?.message);
    const c3 = await dbOutsider.rpc("cancel_layaway", { p_layaway_id: id2, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: [] });
    check("14h. ni cancelarlo", refusedWith(c3.error, "apartado_no_encontrado"), c3.error?.message);
    const w = await db.from("layaway_cancellations").insert({ layaway_id: id2, currency: "USD", held: 0 });
    check("14i. el dueño no escribe cancelaciones a mano", !!w.error, w.error?.message);
  }

  // ── 15. A paused account cannot touch a layaway ─────────────────────
  //
  // Owner's decision of 2026-11-30: «No se permite entregar con cuenta
  // pausada». The account is FOUND, never named: this repo is public, so no
  // owner's address goes in it. A paused account cannot create a layaway
  // either, so this one is set up with the service key -- the only part of
  // this section that does not go through the owner's session.
  {
    const { data: everyone } = await admin
      .from("owners")
      .select("id")
      .order("created_at", { ascending: true })
      .limit(300);
    let paused = null;
    for (const o of everyone ?? []) {
      if (o.id === owner.id || o.id === outsider.id) continue;
      const { data: ok } = await admin.rpc("owner_puede_escribir", { p_owner: o.id });
      if (ok === false) {
        paused = o;
        break;
      }
    }
    if (!paused) {
      check("15. hay una cuenta pausada en dev para probarlo", false, "no se encontró ninguna: fila «no probado»");
    } else {
      const { data: pc, error: ePc } = await admin
        .from("clients")
        .insert({ owner_id: paused.id, name: `${MARK} cliente de la pausada` })
        .select("id")
        .single();
      if (ePc) throw new Error(`cliente de la cuenta pausada: ${ePc.message}`);
      clientIds.push(pc.id);
      const { data: pl, error: ePl } = await admin
        .from("layaways")
        .insert({ owner_id: paused.id, client_id: pc.id, deadline: isoInDays(30), installments: 1, created_by: paused.id })
        .select("id")
        .single();
      if (ePl) throw new Error(`apartado de la cuenta pausada: ${ePl.message}`);
      layawayIds.push(pl.id);
      const { data: pline, error: eLine } = await admin
        .from("layaway_lines")
        .insert({ layaway_id: pl.id, name: `${MARK} línea`, quantity: 1, unit_price: 5, currency: "USD" })
        .select("id")
        .single();
      if (eLine) throw new Error(`línea de la cuenta pausada: ${eLine.message}`);
      const { error: ePay } = await admin
        .from("layaway_payments")
        .insert({ layaway_id: pl.id, currency: "USD", amount: 5, entry_currency: "USD", entry_amount: 5, payment_method: "cash" });
      if (ePay) throw new Error(`abono de la cuenta pausada: ${ePay.message}`);

      const dbPaused = await asOwner(paused.id);
      const r1 = await deliver(dbPaused, pl.id, [pline.id]);
      check("15a. con la cuenta pausada no se entrega, aunque esté pagado", refusedWith(r1.error, "cuenta_pausada"), r1.error?.message);
      const r2 = await pay(dbPaused, pl.id, "USD", 1);
      check("15b. ni se abona", refusedWith(r2.error, "cuenta_pausada"), r2.error?.message);
      const r3 = await dbPaused.rpc("cancel_layaway", {
        p_layaway_id: pl.id, p_cancelled_by: "client", p_moved_to_other_product: false,
        p_settlement: [{ currency: "USD", refunded: 5, retained: 0, to_credit: 0, refund_method: "cash" }],
      });
      check("15c. ni se cancela", refusedWith(r3.error, "cuenta_pausada"), r3.error?.message);
      const r4 = await dbPaused.rpc("change_layaway_deadline", {
        p_layaway_id: pl.id, p_deadline: isoInDays(60), p_installments: 1, p_installment_rows: [], p_reason: null,
      });
      check("15d. ni se cambia la fecha", refusedWith(r4.error, "cuenta_pausada"), r4.error?.message);
      const r5 = await dbPaused.rpc("trash_layaway", { p_layaway_id: pl.id });
      check("15e. ni va a la papelera", refusedWith(r5.error, "cuenta_pausada"), r5.error?.message);
      const r6 = await dbPaused.rpc("create_layaway", {
        p_client_id: pc.id, p_deadline: isoInDays(30), p_installments: 1,
        p_retentions: [{ currency: "USD", percent: 0, amount: 0 }],
        p_description: null, p_photo_path: null, p_catalog_order_id: null,
        p_lines: [{ product_id: null, name: `${MARK} línea`, quantity: 1, unit_price: 1, currency: "USD" }],
        p_installment_rows: [{ number: 1, due_date: isoInDays(30), currency: "USD", amount: 1 }],
        p_initial_payment: null,
      });
      if (r6.data?.[0]?.layaway_id) layawayIds.push(r6.data[0].layaway_id);
      check("15f. ni se crea uno nuevo", refusedWith(r6.error, "cuenta_pausada"), r6.error?.message);

      const { data: after } = await admin.from("layaways").select("status, deleted_at").eq("id", pl.id).single();
      const { data: sales } = await admin.from("sales").select("id").eq("layaway_id", pl.id);
      const { data: lineAfter } = await admin.from("layaway_lines").select("delivered_at, released_at").eq("id", pline.id).single();
      const { data: paysAfter } = await admin.from("layaway_payments").select("id").eq("layaway_id", pl.id);
      check(
        "15g. y nada cambió: sigue abierto, sin venta, el producto apartado y un solo abono",
        after?.status === "open" && !after?.deleted_at && (sales ?? []).length === 0 &&
          !lineAfter?.delivered_at && !lineAfter?.released_at && (paysAfter ?? []).length === 1,
        JSON.stringify({ after, sales: sales?.length, lineAfter, pays: paysAfter?.length }),
      );
    }
  }

  // ════════════════════════════════════════════════════════════════════
  // STAGE 3 · migration 238: retention per currency, stock added, channels
  // ════════════════════════════════════════════════════════════════════

  // ── 16. The retention: one answer per currency, a % of the TOTAL ──────
  {
    const two = [line(null, 1, 60), line(null, 1, 15, "EUR")];
    const cal = [
      { number: 1, due_date: isoInDays(30), currency: "USD", amount: 60 },
      { number: 1, due_date: isoInDays(30), currency: "EUR", amount: 15 },
    ];
    const tryCreate = async (p_retentions) => {
      const r = await create(db, { p_installments: 1, p_lines: two, p_installment_rows: cal, p_retentions });
      if (r.data?.[0]?.layaway_id) layawayIds.push(r.data[0].layaway_id);
      return r;
    };
    let r = await tryCreate([]);
    check("16a. sin retención no se crea (es obligatoria)", refusedWith(r.error, "falta_la_retencion"), r.error?.message);
    r = await tryCreate([{ currency: "USD", percent: 10, amount: 6 }]);
    check("16b. con retención solo en dólares, faltando euros, tampoco", refusedWith(r.error, "falta_la_retencion"), r.error?.message);
    r = await tryCreate([{ currency: "USD", percent: 10, amount: 6.5 }, { currency: "EUR", percent: 0, amount: 0 }]);
    check("16c. un % y un monto que no dicen lo mismo se rechazan", refusedWith(r.error, "retencion_no_valida"), r.error?.message);
    r = await tryCreate([{ currency: "USD", percent: 100, amount: 60.01 }, { currency: "EUR", percent: 0, amount: 0 }]);
    check("16d. retener más que el total se rechaza", refusedWith(r.error, "retencion_no_valida"), r.error?.message);
    r = await tryCreate([
      { currency: "USD", percent: 10, amount: 6, entry_currency: "VES", entry_amount: 3000, rate_used: 400 },
      { currency: "EUR", percent: 0, amount: 0 },
    ]);
    check("16e. bolívares que no convierten al monto ($7,50 ≠ $6) se rechazan", refusedWith(r.error, "retencion_no_valida"), r.error?.message);
    r = await tryCreate([
      { currency: "USD", percent: 8.3333, amount: 5, entry_currency: "VES", entry_amount: 2000, rate_used: 400 },
      { currency: "EUR", percent: 20, amount: 3 },
    ]);
    const okId = r.data?.[0]?.layaway_id;
    check("16f. «Otro monto» en bolívares (Bs. 2.000 = $5, 8,33 %) y 20 % en euros", !!okId, r.error?.message);
    if (okId) {
      const { data: ret, error: eRet } = await db.from("layaway_retentions").select("currency, percent, amount, entry_currency, entry_amount, rate_used").eq("layaway_id", okId).order("currency");
      check(
        "16g. el dueño lee una retención por moneda, con lo tecleado en bolívares",
        ret?.length === 2 && Number(ret[0].amount) === 3 && Number(ret[0].percent) === 20 && ret[0].entry_currency === null &&
          Number(ret[1].amount) === 5 && ret[1].entry_currency === "VES" && Number(ret[1].entry_amount) === 2000,
        eRet?.message ?? JSON.stringify(ret),
      );
    }

    // $60 at 10 %: $6 fixed from day one, whatever was paid.
    const a = await simple([line(null, 1, 60)]);
    await pay(db, a, "USD", 20);
    const cancelA = (retained) =>
      db.rpc("cancel_layaway", {
        p_layaway_id: a, p_cancelled_by: "client", p_moved_to_other_product: false,
        p_settlement: [{ currency: "USD", refunded: Math.round((20 - retained) * 100) / 100, retained, refund_method: "cash" }],
      });
    r = await cancelA(6.01);
    check("16h. con $20 abonados, retener $6,01 de $6 acordados se rechaza", refusedWith(r.error, "retencion_mayor_a_la_acordada"), r.error?.message);
    r = await cancelA(6);
    check("16i. y $6 (el 10 % del TOTAL, no de lo abonado) entra", !r.error, r.error?.message);

    const b = await simple([line(null, 1, 60)]);
    await pay(db, b, "USD", 4);
    r = await db.rpc("cancel_layaway", {
      p_layaway_id: b, p_cancelled_by: "client", p_moved_to_other_product: false,
      p_settlement: [{ currency: "USD", refunded: 0, retained: 4 }],
    });
    check("16j. con $4 abonados y $6 acordados, se retienen los $4 (nunca más de lo pagado)", !r.error, r.error?.message);

    const c = await simple([line(null, 1, 60)], { p_retentions: [{ currency: "USD", percent: 0, amount: 0 }] });
    await pay(db, c, "USD", 10);
    r = await db.rpc("cancel_layaway", {
      p_layaway_id: c, p_cancelled_by: "client", p_moved_to_other_product: false,
      p_settlement: [{ currency: "USD", refunded: 9.99, retained: 0.01, refund_method: "cash" }],
    });
    check("16k. «Devolver todo lo abonado»: ni un céntimo retenido", refusedWith(r.error, "retencion_mayor_a_la_acordada"), r.error?.message);

    // Partial delivery: $10 + $10 at 10 % = $2; half delivered, the ceiling is $1.
    const d = await simple([line(null, 1, 10), line(null, 1, 10)]);
    await pay(db, d, "USD", 15);
    const [dl] = await linesOf(d);
    const part = await deliver(db, d, [dl.id]);
    remember(part.data?.[0]?.sale_id, part.data?.[0]?.charge_ids);
    const cancelD = (retained) =>
      db.rpc("cancel_layaway", {
        p_layaway_id: d, p_cancelled_by: "client", p_moved_to_other_product: false,
        p_settlement: [{ currency: "USD", refunded: Math.round((5 - retained) * 100) / 100, retained, refund_method: "cash" }],
      });
    r = await cancelD(1.01);
    check("16l. entregada la mitad, retener $1,01 de $1 se rechaza", !part.error && refusedWith(r.error, "retencion_mayor_a_la_acordada"), part.error?.message ?? r.error?.message);
    r = await cancelD(1);
    check("16m. y $1 (la mitad de los $2 acordados) entra", !r.error, r.error?.message);

    // THE EXACT RETENTION (migration 250; owner's decision of 2026-12-10, «Exacta, $0,145»).
    // 10 % of $1,45 is kept as $0,145, and cancelling refunds $1,305. Before 250 the columns had
    // two decimals and these three read $0,15 and $1,31: red until it has run, which is the point.
    const cancelWith = (id, refunded, retained) =>
      db.rpc("cancel_layaway", {
        p_layaway_id: id, p_cancelled_by: "client", p_moved_to_other_product: false,
        p_settlement: [{ currency: "USD", refunded, retained, refund_method: "cash" }],
      });
    const e = await simple([line(null, 1, 1.45)], { p_retentions: [{ currency: "USD", percent: 10, amount: 0.145 }] });
    const { data: retE } = await db.from("layaway_retentions").select("amount, percent").eq("layaway_id", e);
    check("16n. el 10 % de $1,45 se guarda como $0,145, sin redondear a céntimos (migración 250)",
      Number(retE?.[0]?.amount) === 0.145 && Number(retE?.[0]?.percent) === 10, `guardado: ${retE?.[0]?.amount}`);
    await pay(db, e, "USD", 1.45);
    r = await cancelWith(e, 1.295, 0.155);
    check("16o. con $0,145 acordados, retener $0,155 se rechaza", refusedWith(r.error, "retencion_mayor_a_la_acordada"), r.error?.message);
    r = await cancelWith(e, 1.305, 0.145);
    const { data: canE } = await db.from("layaway_cancellations").select("held, refunded, retained").eq("layaway_id", e);
    check("16p. y al cancelar quedan $1,305 devueltos y $0,145 retenidos, que suman los $1,45 abonados",
      !r.error && Number(canE?.[0]?.refunded) === 1.305 && Number(canE?.[0]?.retained) === 0.145 && Number(canE?.[0]?.held) === 1.45,
      r.error?.message ?? `devuelto ${canE?.[0]?.refunded}, retenido ${canE?.[0]?.retained}, abonado ${canE?.[0]?.held}`);

    // The same after a partial delivery: $1,60 + $1,45 at 15 % is $0,4575; with the $1,45 still
    // set aside the ceiling is $0,2175, which is 15 % of $1,45 to the last digit.
    const f = await simple([line(null, 1, 1.6), line(null, 1, 1.45)], { p_retentions: [{ currency: "USD", percent: 15, amount: 0.4575 }] });
    await pay(db, f, "USD", 3);
    const { data: linesF } = await admin.from("layaway_lines").select("id, unit_price").eq("layaway_id", f);
    const partF = await deliver(db, f, [linesF.find((l) => Number(l.unit_price) === 1.6).id]);
    remember(partF.data?.[0]?.sale_id, partF.data?.[0]?.charge_ids);
    r = await cancelWith(f, 1.1725, 0.2275);
    check("16q. entregada la harina, retener $0,2275 de los $0,2175 que tocan se rechaza",
      !partF.error && refusedWith(r.error, "retencion_mayor_a_la_acordada"), partF.error?.message ?? r.error?.message);
    r = await cancelWith(f, 1.1825, 0.2175);
    const { data: canF } = await db.from("layaway_cancellations").select("held, refunded, retained").eq("layaway_id", f);
    check("16r. y $0,2175 (el 15 % de lo que seguía apartado) entra y se guarda exacto",
      !r.error && Number(canF?.[0]?.retained) === 0.2175 && Number(canF?.[0]?.refunded) === 1.1825 && Number(canF?.[0]?.held) === 1.4,
      r.error?.message ?? `devuelto ${canF?.[0]?.refunded}, retenido ${canF?.[0]?.retained}, abonado ${canF?.[0]?.held}`);
  }

  // ── 17. Setting aside what is not there adds it; cancelling asks ───────
  {
    const p = await newProduct(1, 5);
    const id = await simple([line(p, 3, 5)]);
    const [l] = await linesOf(id);
    check("17a. con 1 en el estante, apartar 3 suma 2 y reserva los 3", Number(l?.stock_taken) === 3 && Number(l?.stock_added) === 2 && Number(await stockOf(p)) === 0, JSON.stringify(l));
    // Five arrive and the shopkeeper records them.
    await admin.from("products").update({ stock_opening: 5 }).eq("id", p);
    const other = await simple([line(null, 1, 2)]);
    const [ol] = await linesOf(other);
    let r = await db.rpc("cancel_layaway", { p_layaway_id: id, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: [], p_discard_added: [ol.id] });
    check("17b. «No volver al inventario» con una línea de otro apartado se rechaza", refusedWith(r.error, "linea_no_valida"), r.error?.message);
    r = await db.rpc("cancel_layaway", { p_layaway_id: id, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: [], p_discard_added: [l.id] });
    check("17c. cancelar con «No volver al inventario»: vuelve solo el que había (5 + 1 = 6)", !r.error && Number(await stockOf(p)) === 6, r.error?.message ?? `stock ${await stockOf(p)}`);

    const q = await newProduct(0, 5);
    const id2 = await simple([line(q, 1, 5)]);
    r = await db.rpc("cancel_layaway", { p_layaway_id: id2, p_cancelled_by: "client", p_moved_to_other_product: false, p_settlement: [] });
    check("17d. cancelar con «Devolver a inventario»: el sumado vuelve (0 → 1)", !r.error && Number(await stockOf(q)) === 1, r.error?.message ?? `stock ${await stockOf(q)}`);

    const s = await newProduct(4, 5);
    const id3 = await simple([line(s, 2, 5)]);
    const [l3] = await linesOf(id3);
    r = await db.rpc("trash_layaway", { p_layaway_id: id3, p_discard_added: [l3.id] });
    check("17e. «Eliminar» en una línea que no sumó nada se rechaza", refusedWith(r.error, "linea_no_valida"), r.error?.message);
    const t2 = await newProduct(0, 5);
    const id4 = await simple([line(t2, 2, 5)]);
    const [l4] = await linesOf(id4);
    r = await db.rpc("trash_layaway", { p_layaway_id: id4, p_discard_added: [l4.id] });
    check("17f. a la papelera con «Eliminar»: los 2 sumados no vuelven (sigue en 0)", !r.error && Number(await stockOf(t2)) === 0, r.error?.message ?? `stock ${await stockOf(t2)}`);
  }

  // ── 18. The layaway channels of a promotion ─────────────────────────
  {
    const save = (channels) =>
      db.rpc("save_promotion", {
        p_id: null, p_name: `${MARK} promo`, p_banner_path: null,
        // Far in the future, so it is never the active promotion of this owner.
        p_starts_on: "2099-01-01", p_ends_on: "2099-01-31", p_extended_until: null,
        p_includes_wholesale: true, p_code: null, p_code_percent: null, p_code_max_uses: null,
        p_groups: [{ percent: 10, wholesale_percent: null, all_products: true, include: [], exclude: [] }],
        p_channels: channels,
      });
    const off = { catalog_cash: false, catalog_credit: false, sale_cash: false, sale_credit: false };
    let r = await save(off);
    if (r.data) promotionIds.push(r.data);
    check("18a. sin ningún canal se rechaza", refusedWith(r.error, "sin_canales"), r.error?.message);
    r = await save({ ...off, sale_layaway: true });
    if (r.data) promotionIds.push(r.data);
    check("18b. solo «Ventas en apartado» se guarda", !r.error && !!r.data, r.error?.message);
    if (r.data) {
      const { data: pr } = await db.from("promotions").select("channel_sale_layaway, channel_catalog_layaway, channel_sale_cash").eq("id", r.data).single();
      check("18c. y queda guardado así", pr?.channel_sale_layaway === true && pr?.channel_catalog_layaway === false && pr?.channel_sale_cash === false, JSON.stringify(pr));
    }
    const { count: before } = await admin.from("promotions").select("id", { count: "exact", head: true })
      .or("channel_sale_layaway.eq.true,channel_catalog_layaway.eq.true").not("id", "in", `(${promotionIds.join(",") || "00000000-0000-0000-0000-000000000000"})`);
    check("18d. ninguna promoción anterior quedó con los canales de apartado encendidos", before === 0, `${before}`);
  }

  // ── 19. Restoring from the trash (migration 239) ─────────────────────
  //
  // Owner's decision of 2026-12-04, «Construir restaurar»: a cancelled layaway
  // comes back as it was, moving no money; an open one with no payments sets
  // its products aside again, adding what is missing as setting aside does,
  // and says how much it added.
  {
    // A cancelled one: its payments and its cancellation stay as they were.
    const a = await simple([line(null, 1, 10)]);
    await pay(db, a, "USD", 4);
    let r = await db.rpc("cancel_layaway", {
      p_layaway_id: a, p_cancelled_by: "business", p_moved_to_other_product: false,
      p_settlement: [{ currency: "USD", refunded: 4, retained: 0, refund_method: "cash" }],
    });
    const t = await db.rpc("trash_layaway", { p_layaway_id: a });
    check("19a. un cancelado va a la papelera", !r.error && !t.error, r.error?.message ?? t.error?.message);
    const before = await admin.from("layaway_payments").select("id, amount").eq("layaway_id", a).order("id");
    r = await db.rpc("restore_layaway", { p_layaway_id: a });
    const { data: back } = await admin.from("layaways").select("status, deleted_at").eq("id", a).single();
    const after = await admin.from("layaway_payments").select("id, amount").eq("layaway_id", a).order("id");
    check("19b. y vuelve cancelado, fuera de la papelera, sin sumar nada", !r.error && back?.status === "cancelled" && !back?.deleted_at && (r.data?.[0]?.added ?? []).length === 0, r.error?.message ?? JSON.stringify(back));
    check("19c. sus abonos no se tocan", JSON.stringify(before.data) === JSON.stringify(after.data), `${before.data?.length} → ${after.data?.length}`);

    // An open one with no payments, whose product ran out while it was in the trash.
    const p = await newProduct(1, 3);
    const b = await simple([line(p, 1, 3)]);
    await db.rpc("trash_layaway", { p_layaway_id: b });
    check("19d. a la papelera, el producto vuelve al estante (0 → 1)", Number(await stockOf(p)) === 1);
    await admin.from("products").update({ stock_opening: 0 }).eq("id", p);
    r = await db.rpc("restore_layaway", { p_layaway_id: b });
    const added = r.data?.[0]?.added ?? [];
    const [lb] = await linesOf(b);
    check("19e. sin estante, restaurar suma 1 y lo dice", !r.error && added.length === 1 && Number(added[0].added) === 1, r.error?.message ?? JSON.stringify(added));
    check("19f. la línea vuelve apartada, con lo sumado anotado", !lb?.released_at && Number(lb?.stock_taken) === 1 && Number(lb?.stock_added) === 1 && Number(await stockOf(p)) === 0, JSON.stringify(lb));

    // Refusals.
    const c = await simple([line(null, 1, 5)]);
    r = await db.rpc("restore_layaway", { p_layaway_id: c });
    check("19g. uno que no está en la papelera no se restaura", refusedWith(r.error, "apartado_no_encontrado"), r.error?.message);
    await db.rpc("trash_layaway", { p_layaway_id: c });
    r = await dbOutsider.rpc("restore_layaway", { p_layaway_id: c });
    const { data: still } = await admin.from("layaways").select("deleted_at").eq("id", c).single();
    check("19h. otro dueño no puede restaurarlo", refusedWith(r.error, "apartado_no_encontrado") && !!still?.deleted_at, r.error?.message);
  }
} catch (e) {
  check("la suite terminó sin romperse", false, e.message);
} finally {
  // By id, never by name (see memory «Borrar por id, no por nombre»).
  for (const id of layawayIds) await admin.from("layaways").delete().eq("id", id);
  // Fiado payments first: they point at the charges.
  for (const id of [...movementIds].reverse()) await admin.from("movements").delete().eq("id", id);
  for (const id of saleIds) await admin.from("sales").delete().eq("id", id);
  for (const id of promotionIds) await admin.from("promotions").delete().eq("id", id);
  for (const id of productIds) await admin.from("products").delete().eq("id", id);
  for (const id of clientIds) await admin.from("clients").delete().eq("id", id);
  if (createdWalkInId) await admin.from("clients").delete().eq("id", createdWalkInId);
  const { count } = await admin
    .from("layaways")
    .select("id", { count: "exact", head: true })
    .in("id", layawayIds.length ? layawayIds : ["00000000-0000-0000-0000-000000000000"]);
  console.log(`\nLimpieza: ${layawayIds.length} apartados, ${productIds.length} productos borrados; quedan ${count ?? "?"}.`);
}

const failed = rows.filter((r) => !r.pass).length;
console.log(`\n${rows.length - failed} de ${rows.length} pasan.`);
process.exit(failed ? 1 : 0);
