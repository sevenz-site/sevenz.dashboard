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
  const create = (client, args) =>
    client.rpc("create_layaway", {
      p_client_id: cli.id,
      p_deadline: isoInDays(30),
      p_installments: 3,
      p_retention_percent: 10,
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
  check("1d. el que tenía 1 queda en 0 (se apartaron 3, se topó en lo que había)", Number(await stockOf(scarce)) === 0);
  check("1e. el que no lleva cantidad sigue sin ella", (await stockOf(uncounted)) === null);

  const { data: lines, error: eLines } = await db
    .from("layaway_lines")
    .select("product_id, stock_taken")
    .eq("layaway_id", L);
  const taken = Object.fromEntries((lines ?? []).map((r) => [r.product_id, r.stock_taken]));
  check("1f. el dueño lee sus líneas con su sesión (RLS + grant)", (lines ?? []).length === 3, eLines?.message);
  check(
    "1g. stock_taken anota lo que de verdad se tomó: 2, 1 y nada",
    Number(taken[plenty]) === 2 && Number(taken[scarce]) === 1 && taken[uncounted] === null,
    JSON.stringify(taken),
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
} catch (e) {
  check("la suite terminó sin romperse", false, e.message);
} finally {
  // By id, never by name (see memory «Borrar por id, no por nombre»).
  for (const id of layawayIds) await admin.from("layaways").delete().eq("id", id);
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
