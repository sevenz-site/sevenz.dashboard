// DEV BRANCH ONLY (vzqppwrwnmlbrxizskdh) — reads .env.local.
//
// IT WRITES to dev: clients, products, catalog orders and sales. The
// `finally` removes them even if the script dies half way.
//
// REQUIRES `npm run dev` RUNNING on port 3000.
//
// ===========================================================================
// WHY THIS SUITE EXISTS, AND WHY IT IS WRITTEN BEFORE `CT-147` AND NOT AFTER
//
// `registrarPedidoComoVenta` is the one place where a catalogue order turns
// into money. Until it existed, an order and the ledger were two unrelated
// things — that is the owner's decision 7 of 2026-10-14, now displaced. So
// everything this action gets wrong is wrong about a real sale, and none of
// the existing suites look at it: `qa:pedidos` covers the orders screen and
// `qa:venta-accion` covers `registrarVenta` reached from the sale assistant.
//
// `CT-147` is going to REDESIGN this flow — charging per currency instead of
// per product. That is an argument for writing the suite now, not for
// waiting: a rewrite is exactly when the behaviours below get broken by
// accident, and one written afterwards can only confirm whatever survived.
//
// WHAT SURVIVES `CT-147` AND WHAT DOES NOT, stated so the next person does
// not have to guess: every ASSERTION here is about an outcome that does not
// depend on how the shopkeeper is asked to pay — the sealed price, the
// excluded line, the stamped order, the double registration, the ownership
// check, the client created from the flow. What `CT-147` changes is the
// INPUT: `pagos` stops being one row per line. That shape is built in ONE
// place, `pagoDeLinea()` below, so the rewrite updates one function instead
// of nine tests.
//
// ===========================================================================
// IT RUNS AS THE OWNER, AND THAT IS NOT INCIDENTAL
//
// Every call goes through the owner's own session cookie, the same way the
// shopkeeper's browser does — `generateLink` + `verifyOtp`, no password
// typed. So a missing grant, or a policy that filters the owner's rows away,
// shows up here. That is the gap migration `108` left open for the Pedidos
// screen and `116` closed, and it is the reason CLAUDE.md says a suite built
// only on the service key cannot see the two things that most often break a
// screen.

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

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

const MARCA = "QA PEDIDO REG";
const creados = { clientes: [], productos: [], pedidos: [], ventas: [] };

// ── THE INPUT SHAPE, IN ONE PLACE ──────────────────────────────────────
//
// `CT-147` landed on 2026-10-25 and this is what it changed: the term and
// the instalments moved off the LINE and onto the CURRENCY, and a call now
// registers one currency block instead of the whole order. Every assertion
// below is untouched by that, which is what the two functions are for.
function pagoDeMoneda({ amount = 0, plazo = "", cuotas = "" } = {}) {
  return {
    amount,
    entryCurrency: null,
    entryAmount: null,
    plazo,
    cuotas,
    usarPrevista: false,
    photoPath: null,
    description: "",
  };
}

function entradaDe(pedidoId, moneda, pago, cliente, editadas = {}) {
  return { pedidoId, moneda, pago, editadas, cliente };
}

function clienteNuevo(documento) {
  return {
    fichaId: null,
    name: `${MARCA} comprador ${documento}`,
    documentId: documento,
    documentType: "V",
    whatsapp: "584121119999",
    address: "Calle de prueba",
    consienteWhatsapp: false,
  };
}

// Discovery of the server-action id: the same approach as
// `qa/venta-accion.mjs`, whose comments explain why the id is discovered and
// never written down (it is a per-build hash, so a literal would rot).
async function idDeLaAccion(base, nombre, cookie, ruta) {
  const res = await fetch(`${base}${ruta}`, { headers: { Cookie: cookie } });
  if (!res.ok) throw new Error(`${ruta} respondió HTTP ${res.status} en ${base}`);
  const html = await res.text();

  const urls = [
    ...new Set([...html.matchAll(/(?:src|href)="(\/_next\/[^"]+\.js)"/g)].map((m) => m[1])),
  ];
  if (urls.length === 0) {
    throw new Error(
      `la página de ${base} no declara ningún chunk — ¿la sesión no entró y devolvió el login?`,
    );
  }
  const vistos = new Set(urls);
  const textos = new Map();
  for (const u of [...urls]) {
    const r = await fetch(`${base}${u}`);
    if (!r.ok) continue;
    const t = await r.text();
    textos.set(u, t);
    for (const m of t.matchAll(/["'(]((?:\/_next\/)[^"')]+?\.js)["')]/g)) {
      if (!vistos.has(m[1]) && vistos.size < 400) {
        vistos.add(m[1]);
        urls.push(m[1]);
      }
    }
  }
  const re = new RegExp(`"([0-9a-f]{40,})"[^()]{0,200}?"${nombre}"`);
  for (const u of urls) {
    let t = textos.get(u);
    if (t == null) {
      const r = await fetch(`${base}${u}`);
      if (!r.ok) continue;
      t = await r.text();
    }
    const m = re.exec(t);
    if (m) return m[1];
  }
  return null;
}

try {
  // ── THE OWNER'S SESSION, with no password typed ───────────────────────
  const { data: ve, error: eVe } = await admin
    .from("owners")
    .select("id, business_name")
    .eq("country", "VE")
    .order("id")
    .limit(1)
    .single();
  if (eVe) throw new Error(`owners VE: ${eVe.message}`);

  const usuarios = await admin.auth.admin.listUsers({ perPage: 200 });

  // UNA FUNCIÓN Y NO UN BLOQUE, porque hacen falta DOS sesiones: la del dueño
  // venezolano y la del colombiano. Escribir la segunda a mano, copiada, es
  // cómo las dos dejan de ser la misma cosa el día que una cambie.
  const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  async function cookieDe(ownerId, etiqueta) {
    const correo = usuarios.data.users.find((u) => u.id === ownerId)?.email;
    if (!correo) throw new Error(`el dueño ${etiqueta} no tiene correo con el que abrir sesión`);
    const { data: link } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: correo,
    });
    const { data: verificado, error: eOtp } = await anon.auth.verifyOtp({
      type: "magiclink",
      token_hash: link.properties.hashed_token,
    });
    if (eOtp) throw new Error(`verifyOtp ${etiqueta}: ${eOtp.message}`);
    const nombreCookie = `sb-${ref}-auth-token`;
    const valor =
      "base64-" + Buffer.from(JSON.stringify(verificado.session), "utf8").toString("base64url");
    const MAX = 3180;
    return (
      valor.length <= MAX
        ? [`${nombreCookie}=${valor}`]
        : Array.from(
            { length: Math.ceil(valor.length / MAX) },
            (_, i) => `${nombreCookie}.${i}=${valor.slice(i * MAX, (i + 1) * MAX)}`,
          )
    ).join("; ");
  }
  const cookie = await cookieDe(ve.id, "VE");

  // ── THE FIXTURES ──────────────────────────────────────────────────────
  //
  // The product is created at 5 and MOVED to 9 before the first
  // registration. That gap is the whole point of the first check: the
  // customer placed the order seeing 5.
  const { data: prod, error: eProd } = await admin
    .from("products")
    .insert({
      owner_id: ve.id,
      name: `${MARCA} producto`,
      base_currency: "USD",
      price_retail: 5,
      published_retail: true,
      cost: 2,
      cost_currency: "USD",
      supplier: `${MARCA} proveedor`,
    })
    .select("id")
    .single();
  if (eProd) throw new Error(`products: ${eProd.message}`);
  creados.productos.push(prod.id);

  async function nuevoPedido(nombre, lineas) {
    const { data: p, error } = await admin
      .from("catalog_orders")
      .insert({
        owner_id: ve.id,
        customer_name: `${MARCA} ${nombre}`,
        customer_document: "1234567",
        customer_whatsapp: "584121119999",
        customer_whatsapp_raw: "04121119999",
      })
      .select("id")
      .single();
    if (error) throw new Error(`catalog_orders: ${error.message}`);
    creados.pedidos.push(p.id);
    const { data: items, error: eIt } = await admin
      .from("catalog_order_items")
      .insert(lineas.map((l) => ({ order_id: p.id, ...l })))
      .select("id, product_name");
    if (eIt) throw new Error(`catalog_order_items: ${eIt.message}`);
    return { id: p.id, items };
  }

  const lineaViva = {
    product_id: prod.id,
    product_name: `${MARCA} producto`,
    quantity: 2,
    unit_price: 5,
    currency: "USD",
    tier: "retail",
  };
  // A line whose product left the catalogue: `product_id` null, which is
  // exactly what `ON DELETE SET NULL` leaves behind. The NAME survives, and
  // that is what lets the owner's «se avisa» name it.
  const lineaMuerta = {
    product_id: null,
    product_name: `${MARCA} descatalogado`,
    quantity: 1,
    unit_price: 7,
    currency: "USD",
    tier: "retail",
  };

  // A SECOND PRODUCT PRICED IN EUROS, for the two-currency order. Its own
  // `base_currency` rather than converting the dollar one: a derived EUR
  // price depends on today's rate being readable, so the suite would go red
  // for a reason that has nothing to do with what it is testing.
  const { data: prodEur, error: eProdEur } = await admin
    .from("products")
    .insert({
      owner_id: ve.id,
      name: `${MARCA} producto euros`,
      base_currency: "EUR",
      price_retail: 4,
      published_retail: true,
    })
    .select("id")
    .single();
  if (eProdEur) throw new Error(`products EUR: ${eProdEur.message}`);
  creados.productos.push(prodEur.id);

  const lineaEuros = {
    product_id: prodEur.id,
    product_name: `${MARCA} producto euros`,
    quantity: 3,
    unit_price: 4,
    currency: "EUR",
    tier: "retail",
  };

  const pedidoA = await nuevoPedido("contado", [lineaViva]);
  const pedidoD = await nuevoPedido("dos monedas", [lineaViva, lineaEuros]);
  const pedidoB = await nuevoPedido("con linea muerta", [lineaViva, lineaMuerta]);
  const pedidoC = await nuevoPedido("todo muerto", [lineaMuerta]);

  // The catalogue price moves AFTER the orders were placed.
  await admin.from("products").update({ price_retail: 9 }).eq("id", prod.id);

  const accion = await idDeLaAccion(
    BASE,
    "registrarPedidoComoVenta",
    cookie,
    `/productos/ordenes/${pedidoA.id}/registrar/cliente`,
  );
  check(
    `0. el id de \`registrarPedidoComoVenta\` se descubre en los chunks que sirve ${BASE}`,
    accion != null,
    accion
      ? `${accion.slice(0, 10)}…`
      : "NO ENCONTRADO — ¿Next dejó de emitir el nombre junto al id?",
  );
  if (!accion) throw new Error("sin id de acción no hay nada que probar");

  // A broken transport is NOT a rejection: this THROWS instead of returning
  // `{ok:false}`, because the rows that EXPECT a rejection would otherwise
  // go green against an unreachable action. Nine rows did exactly that once
  // in `qa/venta-accion.mjs`, with every call answering HTTP 404.
  async function registrar(entrada, pedidoId, comoCookie = cookie) {
    const res = await fetch(`${BASE}/productos/ordenes/${pedidoId}/registrar/cliente`, {
      method: "POST",
      headers: {
        "Next-Action": accion,
        "Content-Type": "text/plain;charset=UTF-8",
        Cookie: comoCookie,
      },
      body: JSON.stringify([entrada]),
    });
    const texto = await res.text();
    const i = texto.indexOf('{"ok":');
    if (i < 0) {
      throw new Error(
        `la acción no devolvió un resultado (HTTP ${res.status}). Primeros 200: ${texto.slice(0, 200)}`,
      );
    }
    // The object is trimmed by COUNTING BRACES, not with an expression: a
    // regexp stops at the first `}` before `]`, which in a saved sale is the
    // one closing the `cobrado` array, and `JSON.parse` then dies mid-object.
    let prof = 0;
    let enCadena = false;
    let escapado = false;
    for (let j = i; j < texto.length; j++) {
      const c = texto[j];
      if (escapado) {
        escapado = false;
        continue;
      }
      if (c === "\\") {
        escapado = true;
        continue;
      }
      if (c === '"') {
        enCadena = !enCadena;
        continue;
      }
      if (enCadena) continue;
      if (c === "{") prof++;
      else if (c === "}" && --prof === 0) {
        const r = JSON.parse(texto.slice(i, j + 1));
        if (r.ok && r.saleId) creados.ventas.push(r.saleId);
        return r;
      }
    }
    throw new Error("no se pudo recortar el objeto de la respuesta");
  }

  const VACIO = "00000000-0000-0000-0000-000000000000";

  // ═══ 1. EL PRECIO SELLADO MANDA ═══════════════════════════════════════
  const rA = await registrar(
    entradaDe(
      pedidoA.id,
      "USD",
      pagoDeMoneda({ amount: 10 }),
      clienteNuevo("11111111"),
    ),
    pedidoA.id,
  );
  check("1a. un pedido de contado se registra", rA.ok === true, rA.ok ? rA.saleId : rA.error);

  const { data: lineasA } = await admin
    .from("sale_lines")
    .select("unit_price, quantity, currency, unit_cost, supplier")
    .eq("sale_id", rA.saleId ?? VACIO);
  check(
    "1b. se cobra el PRECIO SELLADO (5) y no el del catálogo de hoy (9)",
    lineasA?.length === 1 && Number(lineasA[0].unit_price) === 5,
    `unit_price = ${lineasA?.[0]?.unit_price}`,
  );
  // The price is sealed on the order, but cost and supplier are read when the sale is
  // registered, and this is the second door into `sale_lines`. Promised in `CT-168`: without
  // it, a sale born from an order could reach Reportes with today's cost.
  check(
    "1c. la venta de un pedido congela el costo y el proveedor del día",
    Number(lineasA?.[0]?.unit_cost) === 2 && lineasA?.[0]?.supplier === `${MARCA} proveedor`,
    `unit_cost = ${lineasA?.[0]?.unit_cost}, supplier = ${lineasA?.[0]?.supplier}`,
  );

  // ═══ 2. EL CONTADO NO TOCA EL LIBRO ═══════════════════════════════════
  //
  // The half of the money no other check sees: a sale paid in full writes
  // nothing to `movements` on purpose, so every balance assertion in the
  // regression checklist passes with this path broken.
  const { data: ventaA } = await admin
    .from("sales")
    .select("client_id")
    .eq("id", rA.saleId ?? VACIO)
    .maybeSingle();
  if (ventaA?.client_id) creados.clientes.push(ventaA.client_id);
  const { count: movsA } = await admin
    .from("movements")
    .select("id", { count: "exact", head: true })
    .eq("sale_id", rA.saleId ?? VACIO);
  check(
    "2. un pedido pagado entero deja CERO filas en `movements`",
    (movsA ?? 0) === 0,
    `${movsA} movimientos`,
  );

  // ═══ 3. EL PEDIDO QUEDA SELLADO ═══════════════════════════════════════
  const { data: selloA } = await admin
    .from("catalog_orders")
    .select("sale_id, registered_at, status")
    .eq("id", pedidoA.id)
    .single();
  check(
    "3. el pedido queda con `sale_id`, `registered_at` y `status = registered`",
    selloA?.sale_id === rA.saleId && selloA?.registered_at != null && selloA?.status === "registered",
    `sale_id ${selloA?.sale_id ? "sí" : "no"} · fecha ${selloA?.registered_at ? "sí" : "no"} · status ${selloA?.status}`,
  );

  // ═══ 3b. REGISTRAR DA EL PEDIDO POR ATENDIDO ═════════════════════════
  //
  // Decisión del dueño el 2026-10-25, al quitar «Marcar como atendido» de la
  // pantalla: *«registrar lo da por atendido»*. Era el único sitio desde el
  // que se podía ejecutar esa acción, así que ahora registrar es lo único que
  // saca un pedido de «sin atender» — y la campana y la lista de Pedidos
  // cuentan por `status`.
  //
  // DOS ESTADOS Y NINGUNO MÁS: recibido (`new`) y registrado. El escalón
  // `seen` que existía para «Marcar como atendido» se eliminó con el botón, y
  // la fila 11b bis comprueba la otra mitad: a medio registrar sigue en
  // `new`.
  check(
    "3b. completar el registro es lo ÚNICO que saca el pedido de pendiente",
    selloA?.status !== "new",
    `status ${selloA?.status}`,
  );

  // ═══ 4. NO SE REGISTRA DOS VECES ══════════════════════════════════════
  //
  // The worst case this closes is not a duplicated row: it is the customer
  // owing the same order twice, from one shopkeeper tapping back.
  const rRepe = await registrar(
    entradaDe(
      pedidoA.id,
      "USD",
      pagoDeMoneda({ amount: 10 }),
      clienteNuevo("11111112"),
    ),
    pedidoA.id,
  );
  check(
    "4. una moneda ya registrada se RECHAZA al segundo intento",
    rRepe.ok === false && /ya se registró/i.test(rRepe.error ?? ""),
    rRepe.ok ? "LO REGISTRÓ OTRA VEZ" : rRepe.error,
  );

  // ═══ 5. LA LÍNEA SIN PRODUCTO SE EXCLUYE Y SE NOMBRA ══════════════════
  const rB = await registrar(
    entradaDe(
      pedidoB.id,
      "USD",
      pagoDeMoneda({ amount: 0, plazo: "15" }),
      clienteNuevo("22222222"),
    ),
    pedidoB.id,
  );
  check(
    "5a. el pedido con una línea descatalogada SÍ se registra",
    rB.ok === true,
    rB.ok ? rB.saleId : rB.error,
  );
  check(
    "5b. la línea excluida vuelve NOMBRADA, no contada",
    rB.ok === true && rB.excluidas?.length === 1 && rB.excluidas[0] === `${MARCA} descatalogado`,
    JSON.stringify(rB.excluidas ?? null),
  );
  const { data: lineasB } = await admin
    .from("sale_lines")
    .select("name")
    .eq("sale_id", rB.saleId ?? VACIO);
  check(
    "5c. la venta lleva SOLO la línea viva",
    lineasB?.length === 1 && lineasB[0].name === `${MARCA} producto`,
    `${lineasB?.length} líneas`,
  );

  // ═══ 6. EL FIADO SÍ ESCRIBE CARGO, Y POR EL PRECIO SELLADO ════════════
  const { data: ventaB } = await admin
    .from("sales")
    .select("client_id")
    .eq("id", rB.saleId ?? VACIO)
    .maybeSingle();
  if (ventaB?.client_id) creados.clientes.push(ventaB.client_id);
  const { data: movsB } = await admin
    .from("movements")
    .select("type, amount, currency")
    .eq("sale_id", rB.saleId ?? VACIO);
  check(
    "6. el fiado escribe UN cargo por el precio sellado (2 × 5 = 10), no por el de hoy (18)",
    movsB?.length === 1 && movsB[0].type === "charge" && Number(movsB[0].amount) === 10,
    movsB?.length ? `${movsB[0].type} ${movsB[0].amount} ${movsB[0].currency}` : "ningún movimiento",
  );

  // ═══ 7. SIN NINGUNA LÍNEA VIVA, SE RECHAZA ENTERO ═════════════════════
  const rC = await registrar(
    entradaDe(pedidoC.id, "USD", pagoDeMoneda({ amount: 0 }), clienteNuevo("33333333")),
    pedidoC.id,
  );
  check(
    "7. un pedido sin una sola línea viva se rechaza, sin crear venta ni cliente",
    rC.ok === false && /catálogo/i.test(rC.error ?? ""),
    rC.ok ? "CREÓ UNA VENTA VACÍA" : rC.error,
  );

  // ═══ 8. EL PEDIDO DE OTRO DUEÑO NO EXISTE ═════════════════════════════
  //
  // The ownership check is EXPLICIT in the action (`.eq("owner_id", …)`), not
  // only RLS — CLAUDE.md, «Explicit ownership checks in server actions». This
  // is the row that notices the day somebody takes it out.
  const { data: otro } = await admin
    .from("owners")
    .select("id")
    .neq("id", ve.id)
    .order("id")
    .limit(1)
    .maybeSingle();
  let rAjeno = null;
  if (otro) {
    const ajeno = await nuevoPedido("de otro dueno", [lineaViva]);
    await admin.from("catalog_orders").update({ owner_id: otro.id }).eq("id", ajeno.id);
    rAjeno = await registrar(
      entradaDe(ajeno.id, "USD", pagoDeMoneda({ amount: 10 }), clienteNuevo("44444444")),
      ajeno.id,
    );
  }
  check(
    "8. un pedido de OTRO dueño no se encuentra, aunque el id sea válido",
    otro == null || (rAjeno.ok === false && /No encontramos ese pedido/i.test(rAjeno.error ?? "")),
    otro == null
      ? "no hay un segundo dueño en dev — fila omitida"
      : rAjeno.ok
        ? "LO REGISTRÓ"
        : rAjeno.error,
  );

  // ═══ 9. EL CLIENTE NACE DEL FLUJO, Y NACE BIEN ════════════════════════
  const { data: clienteA } = await admin
    .from("clients")
    .select("document_id, document_type, document_source, address, name")
    .eq("id", ventaA?.client_id ?? VACIO)
    .maybeSingle();
  check(
    "9a. el cliente se crea desde el flujo, con el documento en SOLO dígitos",
    clienteA?.document_id === "11111111",
    `document_id = ${clienteA?.document_id}`,
  );
  check(
    "9b. el documento queda marcado como confirmado por el TENDERO, no tecleado por el cliente",
    clienteA?.document_source === "owner",
    `document_source = ${clienteA?.document_source}`,
  );
  check(
    "9c. la dirección del pedido llega a la ficha del cliente",
    clienteA?.address === "Calle de prueba",
    `address = ${clienteA?.address ?? "null"}`,
  );
  // ═══ 11. DOS MONEDAS: DOS VENTAS, UN SOLO CLIENTE ════════════════════
  //
  // The whole of `CT-147` in one block. Before it, a two-currency order was
  // registered line by line and one of the two terms was silently dropped;
  // now each currency is its own pass, with its own term.
  //
  // The owner's decision of 2026-10-25: *«dos ventas pero el cliente se
  // guarda al final de la primera venta y se usa para la segunda venta»*.
  const rD1 = await registrar(
    entradaDe(pedidoD.id, "USD", pagoDeMoneda({ amount: 0, plazo: "7" }), clienteNuevo("55555555")),
    pedidoD.id,
  );
  check(
    "11a. la primera moneda se registra y AVISA de la que queda",
    rD1.ok === true && JSON.stringify(rD1.pendientes) === '["EUR"]',
    rD1.ok ? `pendientes = ${JSON.stringify(rD1.pendientes)}` : rD1.error,
  );
  if (rD1.ok && rD1.clientId) creados.clientes.push(rD1.clientId);

  const { data: selloMedio } = await admin
    .from("catalog_orders")
    .select("status, registered_at, seen_at")
    .eq("id", pedidoD.id)
    .single();
  check(
    "11b. con una moneda sin cobrar el pedido NO se da por registrado",
    selloMedio?.status !== "registered" && selloMedio?.registered_at == null,
    `status ${selloMedio?.status} · registered_at ${selloMedio?.registered_at ?? "null"}`,
  );
  // Y SIGUE CONTANDO COMO PENDIENTE, que es la decisión del dueño del
  // 2026-10-25: *«si presiona el botón "Registrar pedido" y no completa el
  // registro, el pedido vuelve a su estado original»*.
  //
  // ESTO DESHACE UN SELLO QUE ESTA MISMA SUITE LLEGÓ A EXIGIR. Horas antes se
  // añadió un `seen` con la primera moneda y una fila que lo comprobaba; el
  // dueño eliminó el concepto de «atendido» entero. Un pedido a medias tiene
  // trabajo sin terminar y la campana es justo lo que se lo recuerda.
  check(
    "11b bis. y a medio registrar SIGUE pendiente: no hay estado intermedio",
    selloMedio?.status === "new" && selloMedio?.seen_at == null,
    `status ${selloMedio?.status} · seen_at ${selloMedio?.seen_at ?? "null"}`,
  );

  // THE SECOND PASS SENDS BACK THE FICHA THE FIRST ONE CREATED. If it did
  // not, the order would end with the same person in the list twice — and
  // the second time would fail outright on the unique document.
  const rD2 = await registrar(
    entradaDe(
      pedidoD.id,
      "EUR",
      pagoDeMoneda({ amount: 12 }),
      { ...clienteNuevo("55555555"), fichaId: rD1.ok ? rD1.clientId : null },
    ),
    pedidoD.id,
  );
  check(
    "11c. la segunda moneda se registra y ya no queda ninguna",
    rD2.ok === true && Array.isArray(rD2.pendientes) && rD2.pendientes.length === 0,
    rD2.ok ? `pendientes = ${JSON.stringify(rD2.pendientes)}` : rD2.error,
  );
  check(
    "11d. las dos ventas van al MISMO cliente, no a dos fichas",
    rD1.ok === true && rD2.ok === true && rD1.clientId === rD2.clientId,
    `${rD1.clientId} · ${rD2.clientId}`,
  );

  const { data: ventasD } = await admin
    .from("sales")
    .select("id")
    .eq("catalog_order_id", pedidoD.id)
    .is("deleted_at", null);
  check(
    "11e. el pedido queda enlazado con SUS DOS ventas por `catalog_order_id`",
    ventasD?.length === 2,
    `${ventasD?.length} ventas`,
  );

  const { data: selloFinal } = await admin
    .from("catalog_orders")
    .select("status, registered_at, sale_id")
    .eq("id", pedidoD.id)
    .single();
  check(
    "11f. con la última moneda cobrada, el pedido SÍ queda registrado",
    selloFinal?.status === "registered" && selloFinal?.registered_at != null,
    `status ${selloFinal?.status} · registered_at ${selloFinal?.registered_at ? "sí" : "no"}`,
  );
  check(
    "11g. `sale_id` sigue apuntando a la PRIMERA venta, no la pisó la segunda",
    rD1.ok === true && selloFinal?.sale_id === rD1.saleId,
    `sale_id ${selloFinal?.sale_id === (rD1.ok ? rD1.saleId : null) ? "= la primera" : "= " + selloFinal?.sale_id}`,
  );

  // ═══ 12. CADA MONEDA SE QUEDA CON SU PROPIO PLAZO ═════════════════════
  //
  // This is the defect `CT-147` was opened for, stated as a check: dollars
  // were agreed at 7 days and euros were paid in cash. Under the old flow a
  // second dollar line with a longer term would have overwritten the 7 —
  // «gana el plazo más largo», the patch the owner called a patch.
  // `plazo_dias` Y NO `due_date`: la columna se llama así desde la migración
  // `017`. La primera versión de esta fila preguntaba por `due_date`, la
  // consulta fallaba entera, y el resultado era 12a en rojo con un mensaje
  // que decía «no hay cargo» --y 12b en VERDE, porque una lista vacía cumple
  // cualquier `every`. Una consulta rota no se parece a un dato: se parece a
  // la respuesta que esperabas.
  const { data: cargosD, error: errorCargos } = await admin
    .from("movements")
    .select("currency, amount, plazo_dias")
    .in("sale_id", (ventasD ?? []).map((v) => v.id))
    .eq("type", "charge");
  const cargoUsd = (cargosD ?? []).find((m) => m.currency === "USD");
  check(
    "12a. el fiado en dólares conserva SU plazo de 7 días",
    errorCargos == null && cargoUsd != null && Number(cargoUsd.plazo_dias) === 7,
    errorCargos
      ? `la consulta falló: ${errorCargos.message}`
      : cargoUsd
        ? `plazo_dias = ${cargoUsd.plazo_dias}, por $${cargoUsd.amount}`
        : "no hay cargo en dólares",
  );
  check(
    "12b. los euros se pagaron de contado, así que no dejan cargo",
    errorCargos == null && (cargosD ?? []).every((m) => m.currency !== "EUR"),
    errorCargos ? `la consulta falló: ${errorCargos.message}` : `cargos: ${(cargosD ?? []).map((m) => m.currency).join(", ") || "ninguno"}`,
  );

  // ═══ 12c. «PAGO ÚNICO» NO ES UNA CUOTA ═══════════════════════════════
  //
  // La fila que faltaba, y la encontró el navegador y no esta suite: el
  // desplegable de cuotas manda `"1"` cuando el tendero deja «Pago único»,
  // que es su valor POR DEFECTO, y `registrarVenta` exige de 2 a 36. Las
  // pruebas de arriba mandaban la cadena vacía --el otro camino-- así que
  // pasaban en verde con el camino corriente roto.
  //
  // Se registra el tercer pedido que quedaba libre con `cuotas: "1"`: si
  // vuelve a convertirse mal, esto se pone rojo con el mensaje de Postgres
  // en la mano.
  const pedidoE = await nuevoPedido("pago unico", [lineaViva]);
  const rE = await registrar(
    entradaDe(
      pedidoE.id,
      "USD",
      pagoDeMoneda({ amount: 0, plazo: "15", cuotas: "1" }),
      clienteNuevo("66666666"),
    ),
    pedidoE.id,
  );
  check(
    "12c. «Pago único» (cuotas = 1) se registra; no se manda como una cuota",
    rE.ok === true,
    rE.ok ? rE.saleId : rE.error,
  );
  if (rE.ok && rE.clientId) creados.clientes.push(rE.clientId);

  // ═══ 14. UN FALLO A MITAD NO SE LLEVA LO QUE YA SE GUARDÓ ════════════
  //
  // Dos monedas son dos llamadas, así que la segunda puede fallar con la
  // primera ya escrita. `registrarTodoElPedido` lo contempla --devuelve
  // `monedasHechas` y lo dice en el mensaje-- y hasta hoy nadie lo había
  // ejecutado.
  //
  // EL FALLO ES UN ABONO MAYOR QUE EL TOTAL, y la elección importa: la
  // primera versión de esta fila usaba una moneda cuyos productos ya no
  // estaban en el catálogo, y se puso roja contra un comportamiento que es
  // CORRECTO -- una moneda que nunca va a poder registrarse no debe dejar el
  // pedido pendiente para siempre, así que el pedido SÍ queda sellado. Lo
  // equivocado era la prueba. Un fallo de verdad es el de una moneda que sí
  // se puede cobrar y cuya llamada se cae.
  //
  // LO QUE TIENE QUE PASAR, y no es «deshacerlo todo»: la venta en dólares se
  // QUEDA --el tendero ya se llevó ese dinero y el cliente ya lo debe-- y el
  // pedido NO se da por registrado, así que sigue reclamando los euros.
  // Borrar la primera para dejar la pantalla limpia sería quitarle un cargo
  // del que el cliente ya está enterado.
  const pedidoF = await nuevoPedido("fallo a mitad", [lineaViva, lineaEuros]);
  const rF1 = await registrar(
    entradaDe(pedidoF.id, "USD", pagoDeMoneda({ amount: 10 }), clienteNuevo("77777777")),
    pedidoF.id,
  );
  if (rF1.ok && rF1.clientId) creados.clientes.push(rF1.clientId);
  const clienteF = { ...clienteNuevo("77777777"), fichaId: rF1.ok ? rF1.clientId : null };

  // 3 × 4 = 12 €. Un abono de 9.999 lo rechaza `registrarVenta`.
  const rF2 = await registrar(
    entradaDe(pedidoF.id, "EUR", pagoDeMoneda({ amount: 9999 }), clienteF),
    pedidoF.id,
  );
  check(
    "14a. la segunda moneda se rechaza si el abono pasa del total",
    rF2.ok === false,
    rF2.ok ? "LA REGISTRÓ" : rF2.error,
  );
  const { data: ventasF } = await admin
    .from("sales")
    .select("id")
    .eq("catalog_order_id", pedidoF.id)
    .is("deleted_at", null);
  check(
    "14b. la venta de la PRIMERA moneda se queda escrita, no se deshace",
    ventasF?.length === 1,
    `${ventasF?.length} ventas`,
  );
  const { data: selloF } = await admin
    .from("catalog_orders")
    .select("status, registered_at")
    .eq("id", pedidoF.id)
    .single();
  check(
    "14c. y el pedido NO queda registrado, así que sigue reclamando lo que falta",
    selloF?.status !== "registered" && selloF?.registered_at == null,
    `status ${selloF?.status} · registered_at ${selloF?.registered_at ?? "null"}`,
  );

  // Y SE PUEDE REINTENTAR, que es la promesa entera: el tendero corrige el
  // monto y la moneda que faltaba entra sin tocar la que ya estaba.
  const rF3 = await registrar(
    entradaDe(pedidoF.id, "EUR", pagoDeMoneda({ amount: 12 }), clienteF),
    pedidoF.id,
  );
  const { data: selloF2 } = await admin
    .from("catalog_orders")
    .select("status, registered_at")
    .eq("id", pedidoF.id)
    .single();
  check(
    "14d. al reintentarla con el monto bueno, entra y el pedido queda cerrado",
    rF3.ok === true &&
      Array.isArray(rF3.pendientes) &&
      rF3.pendientes.length === 0 &&
      selloF2?.status === "registered",
    rF3.ok ? `pendientes ${JSON.stringify(rF3.pendientes)} · status ${selloF2?.status}` : rF3.error,
  );

  // ═══ 13. UNA VENTA RECHAZADA NO DEJA UN CLIENTE HUÉRFANO ══════════════
  //
  // La fila que encontró el fallo, y lo encontró por la puerta de atrás: la
  // limpieza del final dejaba un cliente vivo después del intento 4, el de
  // registrar dos veces. La ficha se crea ANTES de llamar a `registrarVenta`
  // --no hay otra forma, esa función necesita el id-- así que cualquier
  // rechazo suyo dejaba una persona nueva en la lista del tendero que nunca
  // compró nada. Venía de antes del rediseño.
  const { count: huerfanos } = await admin
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("document_id", "11111112");
  check(
    "13. el cliente del intento rechazado NO se queda en la lista del tendero",
    (huerfanos ?? 0) === 0,
    `${huerfanos} fichas con ese documento`,
  );
  // ═══ 15. COLOMBIA, QUE NO ES OPCIONAL ════════════════════════════════
  //
  // `CLAUDE.md` lo tiene escrito para las ventas y esto PRODUCE ventas:
  // *«COLOMBIA TIENE SU PROPIA FIXTURE Y NO ES OPCIONAL»*. Un negocio
  // colombiano lleva UN solo libro y sus dos mitades se escriben distinto --
  // `sale_lines.currency` dice `'COP'` y `movements.currency` dice `NULL`--,
  // así que cruzar esas dos columnas en bruto no casa nunca. Ya costó una
  // fila fantasma de contado en la pantalla del propio cliente el 2026-10-20,
  // y ninguna prueba de dev lo habría cazado porque no había una sola venta
  // de un negocio colombiano.
  //
  // AQUÍ LO QUE SE COMPRUEBA ES EL FLUJO DEL PEDIDO: que un bloque en COP se
  // registre, que el fiado escriba su cargo con `currency` NULA, y que el
  // pedido quede sellado. Sin esto, el flujo nuevo saldría a producción
  // probado solo contra Venezuela.
  const { data: co } = await admin
    .from("owners")
    .select("id, country")
    .eq("country", "CO")
    .order("id")
    .limit(1)
    .maybeSingle();

  if (!co) {
    check("15. Colombia: hay un dueño CO en dev con el que probar", false, "no hay ninguno");
  } else {
    const { data: prodCo } = await admin
      .from("products")
      .insert({
        owner_id: co.id,
        name: `${MARCA} producto COP`,
        base_currency: "COP",
        price_retail: 8000,
        published_retail: true,
      })
      .select("id")
      .single();
    creados.productos.push(prodCo.id);

    const { data: pedCo } = await admin
      .from("catalog_orders")
      .insert({
        owner_id: co.id,
        customer_name: `${MARCA} comprador CO`,
        customer_document: "1098765",
        customer_whatsapp: "573001112233",
        customer_whatsapp_raw: "3001112233",
      })
      .select("id")
      .single();
    creados.pedidos.push(pedCo.id);
    const { data: itemsCo } = await admin
      .from("catalog_order_items")
      .insert([
        {
          order_id: pedCo.id,
          product_id: prodCo.id,
          product_name: `${MARCA} producto COP`,
          quantity: 2,
          unit_price: 8000,
          currency: "COP",
          tier: "retail",
        },
      ])
      .select("id");
    void itemsCo;

    // La acción corre con la sesión del dueño VE, así que un pedido del
    // colombiano tiene que salir por el candado de propiedad -- que es en sí
    // mismo lo que la fila 8 prueba, y aquí vuelve a quedar cubierto.
    const rCoAjeno = await registrar(
      entradaDe(pedCo.id, "COP", pagoDeMoneda({ amount: 0 }), clienteNuevo("88888888")),
      pedCo.id,
    );
    check(
      "15a. el pedido del dueño colombiano no lo puede registrar otro dueño",
      rCoAjeno.ok === false && /No encontramos ese pedido/i.test(rCoAjeno.error ?? ""),
      rCoAjeno.ok ? "LO REGISTRÓ" : rCoAjeno.error,
    );

    // ── Y AHORA DE VERDAD: REGISTRADO POR EL TENDERO COLOMBIANO ──────
    //
    // Con SU sesión, no con la del venezolano. Las dos filas anteriores de
    // esta sección comprobaban la fixture --que la línea estuviera en COP--
    // y eso no prueba nada del flujo: la fixture la escribe esta misma
    // suite. Lo que hay que saber es si un tendero colombiano puede llegar
    // al final.
    const cookieCo = await cookieDe(co.id, "CO");
    const rCo = await registrar(
      entradaDe(pedCo.id, "COP", pagoDeMoneda({ amount: 0, plazo: "30" }), clienteNuevo("1098765")),
      pedCo.id,
      cookieCo,
    );
    check(
      "15b. el tendero COLOMBIANO registra su pedido, con su propia sesión",
      rCo.ok === true,
      rCo.ok ? rCo.saleId : rCo.error,
    );
    if (rCo.ok && rCo.clientId) creados.clientes.push(rCo.clientId);

    const { data: lineasCo } = await admin
      .from("sale_lines")
      .select("currency, unit_price, quantity")
      .eq("sale_id", rCo.saleId ?? VACIO);
    check(
      "15c. la venta se escribe en COP, al precio sellado",
      lineasCo?.length === 1 &&
        lineasCo[0].currency === "COP" &&
        Number(lineasCo[0].unit_price) === 8000,
      lineasCo?.length ? `${lineasCo[0].currency} ${lineasCo[0].unit_price}` : "sin líneas",
    );

    // LA MITAD QUE NO CASA, y es la que costó la fila fantasma el 2026-10-20:
    // `sale_lines` dice COP y `movements` dice NULL. Las dos son correctas; lo
    // que no se puede es cruzarlas en bruto.
    const { data: movsCo } = await admin
      .from("movements")
      .select("type, amount, currency, plazo_dias")
      .eq("sale_id", rCo.saleId ?? VACIO);
    check(
      "15d. su cargo va al libro único: `movements.currency` es NULA, no «COP»",
      movsCo?.length === 1 &&
        movsCo[0].type === "charge" &&
        movsCo[0].currency == null &&
        Number(movsCo[0].amount) === 16000,
      movsCo?.length
        ? `${movsCo[0].type} ${movsCo[0].amount} currency=${movsCo[0].currency ?? "null"}`
        : "ningún movimiento",
    );

    const { data: selloCo } = await admin
      .from("catalog_orders")
      .select("status, registered_at")
      .eq("id", pedCo.id)
      .single();
    check(
      "15e. y el pedido colombiano queda registrado, como el venezolano",
      selloCo?.status === "registered" && selloCo?.registered_at != null,
      `status ${selloCo?.status}`,
    );
  }

  // === 16. UN PEDIDO DESCARTADO NO SE COBRA ============================
  //
  // Medido roto el 2026-10-26: ningun guardia del flujo miraba `status`, solo
  // `registered_at`. La accion contestaba `ok:true` sobre un pedido
  // descartado, escribia su venta y creaba su cliente, y el pedido quedaba
  // `registered` con `discarded_at` puesto -- o sea que la campana seguia
  // diciendo «Descartaste el pedido de X» con un boton «Restaurar» que
  // contestaba «Ese pedido no esta descartado».
  //
  // LO QUE COSTABA: el tendero descarta el pedido de Pedro porque lo hablo con
  // el y no va. Vuelve con la flecha de atras del navegador y la app le deja
  // cobrar. Pedro queda debiendo por algo que la app dijo que estaba
  // descartado, sin un error y sin nada en rojo.
  //
  // SE PRUEBA LA ACCION Y NO LA PANTALLA porque la pantalla ya redirige: lo
  // que esta fila vigila es la parada dura, que es la que recibe una pestana
  // abierta ANTES de descartar.
  const pedidoDesc = await nuevoPedido("descartado", [lineaViva]);
  await admin
    .from("catalog_orders")
    .update({ status: "discarded", discarded_at: new Date().toISOString(), restored_at: null })
    .eq("id", pedidoDesc.id);
  const rDesc = await registrar(
    entradaDe(
      pedidoDesc.id,
      "USD",
      pagoDeMoneda({ amount: 10 }),
      clienteNuevo("77777771"),
    ),
    pedidoDesc.id,
  );
  check(
    "16a. un pedido DESCARTADO se rechaza, y el mensaje dice donde esta la salida",
    rDesc.ok === false && /[Rr]est(a|\u00e1)uralo/.test(rDesc.error ?? ""),
    rDesc.ok ? `SE REGISTRO: ${rDesc.saleId}` : rDesc.error,
  );

  const { data: trasDesc } = await admin
    .from("catalog_orders")
    .select("status, registered_at, sale_id")
    .eq("id", pedidoDesc.id)
    .single();
  check(
    "16b. y no deja nada escrito: ni venta ni sello",
    trasDesc?.status === "discarded" &&
      trasDesc?.registered_at == null &&
      trasDesc?.sale_id == null,
    `status ${trasDesc?.status} - sale_id ${trasDesc?.sale_id ?? "null"}`,
  );

  const { count: clientesDelDesc } = await admin
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ve.id)
    .eq("document_id", "77777771");
  check(
    "16c. ni un cliente: el rechazo es ANTES de crear la ficha",
    (clientesDelDesc ?? 0) === 0,
    `${clientesDelDesc} fichas con ese documento`,
  );

  // Y RESTAURADO, SE REGISTRA NORMAL. La mitad que demuestra que el guardia
  // mira el estado y no se ha quedado pegado al pedido.
  await admin
    .from("catalog_orders")
    .update({ status: "new", restored_at: new Date().toISOString() })
    .eq("id", pedidoDesc.id);
  const rRest = await registrar(
    entradaDe(
      pedidoDesc.id,
      "USD",
      pagoDeMoneda({ amount: 10 }),
      clienteNuevo("77777772"),
    ),
    pedidoDesc.id,
  );
  check(
    "16d. restaurado, el mismo pedido se registra sin mas",
    rRest.ok === true,
    rRest.ok ? rRest.saleId : rRest.error,
  );
  if (rRest.ok && rRest.clientId) creados.clientes.push(rRest.clientId);

  // === 17. QUITAR LA MONEDA QUE FALTA CIERRA EL PEDIDO =================
  //
  // EL CALLEJON, medido el 2026-10-26: un pedido de dos monedas con la primera
  // cobrada. El tendero quita el bloque de la otra --que es para lo que esta
  // ese boton-- y el pedido se quedaba `new` con `registered_at` nulo PARA
  // SIEMPRE: la campana lo reclamaba en cada apertura y el unico boton de su
  // pantalla contestaba «Esa parte del pedido ya se registro».
  //
  // No pierde dinero y aun asi es de los peores: un aviso que no se puede
  // apagar es un aviso que se deja de leer, y detras de el se dejan de leer
  // los demas.
  // EL PEDIDO PRIMERO, Y DE AHÍ EL ID. Descubrirlo desde `pedidoD` no
  // funciona: a estas alturas está registrado, así que su `/registrar`
  // redirige al detalle y esa página no sirve el chunk del paso `1/x`, que es
  // donde vive el botón «Eliminar». Costó una fila roja al escribir esto.
  const pedidoCall = await nuevoPedido("callejon", [lineaViva, lineaEuros]);
  const accionQuitar = await idDeLaAccion(
    BASE,
    "quitarMonedaDelPedido",
    cookie,
    `/productos/ordenes/${pedidoCall.id}/registrar`,
  );
  check(
    "17a. el id de `quitarMonedaDelPedido` se descubre en los chunks",
    accionQuitar != null,
    accionQuitar ? `${accionQuitar.slice(0, 10)}...` : "NO ENCONTRADO",
  );

  async function quitarMoneda(pedidoId, moneda) {
    const res = await fetch(`${BASE}/productos/ordenes/${pedidoId}/registrar`, {
      method: "POST",
      headers: {
        "Next-Action": accionQuitar,
        "Content-Type": "text/plain;charset=UTF-8",
        Cookie: cookie,
      },
      body: JSON.stringify([pedidoId, moneda]),
    });
    return await res.text();
  }

  if (accionQuitar) {
    const rPrimera = await registrar(
      entradaDe(
        pedidoCall.id,
        "USD",
        pagoDeMoneda({ amount: 10 }),
        clienteNuevo("77777773"),
      ),
      pedidoCall.id,
    );
    check(
      "17b. se cobra la primera moneda y queda la otra pendiente",
      rPrimera.ok === true && rPrimera.pendientes?.includes("EUR") === true,
      rPrimera.ok ? `pendientes: ${rPrimera.pendientes?.join(",")}` : rPrimera.error,
    );
    if (rPrimera.ok && rPrimera.clientId) creados.clientes.push(rPrimera.clientId);

    const textoQuitar = await quitarMoneda(pedidoCall.id, "EUR");
    check(
      "17c. quitar la moneda que falta responde que CERRO el pedido",
      /"pedidoCerrado":true/.test(textoQuitar),
      textoQuitar.includes('{"ok"')
        ? textoQuitar.slice(textoQuitar.indexOf('{"ok"'), textoQuitar.indexOf('{"ok"') + 60)
        : "sin resultado",
    );

    const { data: selloCall } = await admin
      .from("catalog_orders")
      .select("status, registered_at")
      .eq("id", pedidoCall.id)
      .single();
    check(
      "17d. y el pedido queda registrado, asi que la campana deja de reclamarlo",
      selloCall?.status === "registered" && selloCall?.registered_at != null,
      `status ${selloCall?.status} - registered_at ${selloCall?.registered_at ?? "null"}`,
    );

    // -- Y EL CONTROL, que es la mitad que no se puede quitar -----------
    //
    // Quitar una moneda de un pedido SIN NINGUNA VENTA no cierra nada. Sin
    // esta fila, «arreglar» el callejon sellando siempre pasaria la prueba --y
    // marcaria como registrados pedidos que no han producido ni un bolivar.
    const pedidoLimpio = await nuevoPedido("quitar sin venta", [lineaViva, lineaEuros]);
    const textoQuitar2 = await quitarMoneda(pedidoLimpio.id, "EUR");
    const { data: selloLimpio } = await admin
      .from("catalog_orders")
      .select("status, registered_at")
      .eq("id", pedidoLimpio.id)
      .single();
    check(
      "17e. CONTROL: quitar una moneda de un pedido sin ventas NO lo cierra",
      /"ok":true/.test(textoQuitar2) &&
        !/"pedidoCerrado":true/.test(textoQuitar2) &&
        selloLimpio?.status !== "registered" &&
        selloLimpio?.registered_at == null,
      `status ${selloLimpio?.status} - registered_at ${selloLimpio?.registered_at ?? "null"}`,
    );
  }

  // ═══ 18. BORRAR LA VENTA DEVUELVE EL PEDIDO A PENDIENTE (PR-F7) ═══════
  //
  // Medido como DEFECTO en dev el 2026-10-26: `eliminarVenta` borraba la venta
  // y no sabia que existian los pedidos, asi que el pedido se quedaba sellado
  // como «Registrado» apuntando a una venta borrada y el flujo se negaba a
  // volver a entrar. El cliente quedaba con «Todavia no hay transacciones
  // registradas» y el pedido diciendo lo contrario, sin un solo aviso.
  //
  // LO QUE COSTABA: el tendero que borra una venta mal hecha para repetirla
  // tiene que apuntarla a mano, SIN los precios sellados que el cliente vio.
  //
  // EL ID SE DESCUBRE EN LA PANTALLA DE LA VENTA, que es donde vive el boton
  // «Eliminar venta» -- y esa pantalla solo existe si hubo algo DE CONTADO en
  // esa moneda. Por eso el pedido de esta tanda se registra de contado entero.
  const pedidoBorrar = await nuevoPedido("borrar venta", [lineaViva]);
  const rBorrar = await registrar(
    entradaDe(pedidoBorrar.id, "USD", pagoDeMoneda({ amount: 10 }), clienteNuevo("18181818")),
    pedidoBorrar.id,
  );
  if (rBorrar.ok && rBorrar.clientId) creados.clientes.push(rBorrar.clientId);

  const accionBorrar = rBorrar.ok
    ? await idDeLaAccion(
        BASE,
        "eliminarVenta",
        cookie,
        `/transacciones/venta/${rBorrar.saleId}/usd`,
      )
    : null;
  check(
    "18a. el id de `eliminarVenta` se descubre en los chunks",
    accionBorrar != null,
    accionBorrar ? `${accionBorrar.slice(0, 10)}...` : "NO ENCONTRADO",
  );

  async function borrarVenta(saleId) {
    const res = await fetch(`${BASE}/transacciones/venta/${saleId}/usd`, {
      method: "POST",
      headers: {
        "Next-Action": accionBorrar,
        "Content-Type": "text/plain;charset=UTF-8",
        Cookie: cookie,
      },
      body: JSON.stringify([saleId]),
    });
    return await res.text();
  }

  if (accionBorrar) {
    // El sello existe ANTES de borrar: sin esta mitad, un pedido que nunca se
    // hubiera sellado pasaria la fila siguiente sin que nada funcionara.
    const { data: selloAntes } = await admin
      .from("catalog_orders")
      .select("status, registered_at, sale_id")
      .eq("id", pedidoBorrar.id)
      .single();
    check(
      "18b. el pedido quedo sellado al registrarlo",
      selloAntes?.status === "registered" &&
        selloAntes?.registered_at != null &&
        selloAntes?.sale_id === rBorrar.saleId,
      `status ${selloAntes?.status}`,
    );

    const textoBorrar = await borrarVenta(rBorrar.saleId);
    const { data: selloDespues } = await admin
      .from("catalog_orders")
      .select("status, registered_at, sale_id")
      .eq("id", pedidoBorrar.id)
      .single();
    check(
      "18c. borrada la venta, el pedido vuelve a estar PENDIENTE",
      /"ok":true/.test(textoBorrar) &&
        selloDespues?.status === "new" &&
        selloDespues?.registered_at == null &&
        selloDespues?.sale_id == null,
      `status ${selloDespues?.status} - registered_at ${selloDespues?.registered_at ?? "null"} - sale_id ${selloDespues?.sale_id ?? "null"}`,
    );

    // ── Y SE PUEDE VOLVER A REGISTRAR, que es para lo que se desella ────
    //
    // La fila de arriba mira la base; esta mira lo que de verdad le importa al
    // tendero. Un pedido con el estado correcto y la accion todavia
    // rechazandolo seguiria sin dejarle cobrar.
    const rOtraVez = await registrar(
      entradaDe(pedidoBorrar.id, "USD", pagoDeMoneda({ amount: 10 }), clienteNuevo("18181818")),
      pedidoBorrar.id,
    );
    if (rOtraVez.ok && rOtraVez.clientId) creados.clientes.push(rOtraVez.clientId);
    check(
      "18d. y el pedido se puede volver a registrar",
      rOtraVez.ok === true,
      rOtraVez.ok ? rOtraVez.saleId : rOtraVez.error,
    );

    // ── 18e. CONTROL: DOS MONEDAS, UNA SOLA VENTA BORRADA ───────────────
    //
    // ESTA ES LA FILA QUE IMPIDE «ARREGLARLO» DESSELLANDO A SECAS. Un pedido
    // de dos monedas tiene DOS ventas: borrar la de dolares tiene que dejar
    // pendientes los dolares y NADA mas. Un `registered_at = null` escrito a
    // mano pasaria 18c y dejaria este pedido reclamando tambien unos euros que
    // ya estan cobrados -- y el tendero los cobraria dos veces.
    const pedidoDos = await nuevoPedido("borrar una de dos", [lineaViva, lineaEuros]);
    const rUno = await registrar(
      entradaDe(pedidoDos.id, "USD", pagoDeMoneda({ amount: 10 }), clienteNuevo("18282828")),
      pedidoDos.id,
    );
    if (rUno.ok && rUno.clientId) creados.clientes.push(rUno.clientId);
    const rDos = await registrar(
      {
        ...entradaDe(pedidoDos.id, "EUR", pagoDeMoneda({ amount: 12 }), clienteNuevo("18282828")),
        cliente: { ...clienteNuevo("18282828"), fichaId: rUno.ok ? rUno.clientId : null },
      },
      pedidoDos.id,
    );

    const textoBorrar2 = await borrarVenta(rUno.ok ? rUno.saleId : VACIO);
    const { data: selloMixto } = await admin
      .from("catalog_orders")
      .select("status, registered_at, sale_id")
      .eq("id", pedidoDos.id)
      .single();
    // La venta de euros sigue viva, asi que `sale_id` tiene que apuntar a ELLA
    // y no quedarse colgando de la borrada.
    check(
      "18e. CONTROL: borrar una de dos ventas deja el pedido pendiente y `sale_id` en la viva",
      rDos.ok === true &&
        /"ok":true/.test(textoBorrar2) &&
        selloMixto?.status === "new" &&
        selloMixto?.registered_at == null &&
        selloMixto?.sale_id === (rDos.ok ? rDos.saleId : null),
      `status ${selloMixto?.status} - sale_id ${selloMixto?.sale_id === (rDos.ok ? rDos.saleId : null) ? "la viva" : selloMixto?.sale_id}`,
    );

    // ── 18f. Y SOLO LOS DOLARES VUELVEN A ESTAR PENDIENTES ──────────────
    //
    // Lo que de verdad decide si el control de arriba vale: intentar cobrar
    // OTRA VEZ los euros tiene que seguir rechazado. Si pasara, el pedido
    // desellado seria una puerta abierta a cobrar dos veces.
    const rEurosOtraVez = await registrar(
      {
        ...entradaDe(pedidoDos.id, "EUR", pagoDeMoneda({ amount: 12 }), clienteNuevo("18282828")),
        cliente: { ...clienteNuevo("18282828"), fichaId: rUno.ok ? rUno.clientId : null },
      },
      pedidoDos.id,
    );
    check(
      "18f. CONTROL: la moneda que NO se borro sigue sin poderse cobrar dos veces",
      rEurosOtraVez.ok === false,
      rEurosOtraVez.ok ? "LA COBRO OTRA VEZ" : rEurosOtraVez.error,
    );
  }

  // ═══ 19. UN PRODUCTO AGREGADO EN EL PASO 1/3 ═════════════════════════
  //
  // Owner's request of 2026-11-19: «Agregar producto» on step 1/3 adds a
  // product the customer did not order. His decisions that day, and what each
  // row below proves:
  //   · It enters the SALE only: `catalog_order_items` must not change (19c).
  //   · The price never travels from the browser: the payload below carries a
  //     `unitPrice` of 0.01 on purpose, and the sale must charge the catalogue's
  //     price anyway (19b).
  //   · Stock and frozen cost go the same way as any sale line (19d, 19e).
  //
  // Everything runs through the owner's session, like the rest of this suite.
  {
    const { data: prodAgregado, error: eAg } = await admin
      .from("products")
      .insert({
        owner_id: ve.id,
        name: `${MARCA} agregado`,
        base_currency: "USD",
        price_retail: 3,
        published_retail: true,
        cost: 1.5,
        cost_currency: "USD",
        stock_opening: 10,
      })
      .select("id")
      .single();
    if (eAg) throw new Error(`products agregado: ${eAg.message}`);
    creados.productos.push(prodAgregado.id);

    const pedidoAg = await nuevoPedido("con agregado", [lineaViva]);
    const { data: itemsAntes } = await admin
      .from("catalog_order_items")
      .select("id, product_id, quantity, unit_price, currency, deleted_at")
      .eq("order_id", pedidoAg.id)
      .order("id");

    // 2 × 5 (sealed) + 2 × 3 (added, catalogue price) = 16, paid in full.
    const rAg = await registrar(
      {
        ...entradaDe(pedidoAg.id, "USD", pagoDeMoneda({ amount: 16 }), clienteNuevo("19191919")),
        agregadas: [
          // `unitPrice` IS AN ATTACK, not a field: the action's type has none, and
          // whatever arrives in it must be ignored.
          { productId: prodAgregado.id, quantity: 2, currency: "USD", unitPrice: 0.01 },
          // A line in ANOTHER currency must stay out of this call.
          { productId: prodEur.id, quantity: 1, currency: "EUR" },
        ],
      },
      pedidoAg.id,
    );
    if (rAg.ok && rAg.clientId) creados.clientes.push(rAg.clientId);
    check(
      "19a. el pedido con un producto agregado se registra, pagado entero por 16",
      rAg.ok === true,
      rAg.ok ? rAg.saleId : rAg.error,
    );

    const { data: lineasAg } = await admin
      .from("sale_lines")
      .select("product_id, unit_price, quantity, currency, unit_cost, stock_taken")
      .eq("sale_id", rAg.ok ? rAg.saleId : VACIO);
    const agregada = (lineasAg ?? []).find((l) => l.product_id === prodAgregado.id);
    check(
      "19b. la venta lleva la línea agregada con el precio del SERVIDOR (3), no el 0,01 que mandó el navegador",
      (lineasAg ?? []).length === 2 &&
        agregada != null &&
        Number(agregada.unit_price) === 3 &&
        Number(agregada.quantity) === 2 &&
        agregada.currency === "USD",
      `${(lineasAg ?? []).length} líneas · agregada ${agregada ? `${agregada.quantity} × ${agregada.unit_price} ${agregada.currency}` : "NO ESTÁ"}`,
    );
    check(
      "19b2. la línea en EUROS no entra en la venta de dólares",
      !(lineasAg ?? []).some((l) => l.product_id === prodEur.id),
      (lineasAg ?? []).map((l) => l.currency).join(", "),
    );

    const { data: itemsDespues } = await admin
      .from("catalog_order_items")
      .select("id, product_id, quantity, unit_price, currency, deleted_at")
      .eq("order_id", pedidoAg.id)
      .order("id");
    check(
      "19c. el pedido que ve el cliente NO cambia: `catalog_order_items` igual antes y después",
      JSON.stringify(itemsAntes) === JSON.stringify(itemsDespues) && (itemsDespues ?? []).length === 1,
      `${(itemsAntes ?? []).length} → ${(itemsDespues ?? []).length} líneas`,
    );
    check(
      "19d. la línea agregada congela su costo (1,5)",
      agregada != null && Number(agregada.unit_cost) === 1.5,
      `unit_cost = ${agregada?.unit_cost}`,
    );
    const { data: stockAg } = await admin
      .from("products")
      .select("stock_opening")
      .eq("id", prodAgregado.id)
      .single();
    check(
      "19e. el inventario del producto agregado baja como en cualquier venta (10 → 8)",
      Number(stockAg?.stock_opening) === 8 && Number(agregada?.stock_taken) === 2,
      `stock_opening = ${stockAg?.stock_opening} · stock_taken = ${agregada?.stock_taken}`,
    );

    // ── 19f. CONTROL: UN PRODUCTO QUE NO ES DEL DUEÑO ─────────────────
    //
    // The id comes from the browser. `registrarVenta` filters products by
    // `owner_id`, so a foreign or invented id must refuse the whole sale and
    // leave no client behind -- otherwise this door would be a way to sell
    // someone else's product.
    const pedidoAjeno = await nuevoPedido("agregado ajeno", [lineaViva]);
    const rAjeno = await registrar(
      {
        ...entradaDe(pedidoAjeno.id, "USD", pagoDeMoneda({ amount: 10 }), clienteNuevo("19292929")),
        agregadas: [{ productId: VACIO, quantity: 1, currency: "USD" }],
      },
      pedidoAjeno.id,
    );
    const { count: fichasAjenas } = await admin
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ve.id)
      .eq("document_id", "19292929");
    check(
      "19f. CONTROL: un producto agregado que no es del dueño rechaza la venta y no deja ficha",
      rAjeno.ok === false && (fichasAjenas ?? 0) === 0,
      rAjeno.ok ? "LA REGISTRÓ" : `${rAjeno.error} · fichas ${fichasAjenas}`,
    );
  }

  // ═══ 20. UNA MONEDA DEL PEDIDO COMO APARTADO (CT-186, frame 14) ═══════
  //
  // Owner's decision of 2026-12-04: «cada moneda es una operación independiente». The dollars
  // of an order can be set aside as a layaway and its euros sold, each through this same action
  // with `pago.apartado`. What has to hold, and what each row checks:
  //   · the layaway takes the order's SEALED price (5, not today's 9), and remembers the order
  //     and the order line it came from;
  //   · a currency set aside counts as registered: the order seals when nothing is left, and the
  //     same currency cannot be registered twice, as a sale or as another layaway;
  //   · sending the layaway to the trash gives the currency back to the order, restoring it
  //     takes it again, and restoring is refused once that currency was registered again.
  // Every call goes through the owner's session, like the rest of this suite.
  function recortar(texto) {
    const i = texto.indexOf('{"ok":');
    if (i < 0) throw new Error(`la acción no devolvió un resultado. Primeros 200: ${texto.slice(0, 200)}`);
    let prof = 0;
    let enCadena = false;
    let escapado = false;
    for (let j = i; j < texto.length; j++) {
      const c = texto[j];
      if (escapado) {
        escapado = false;
        continue;
      }
      if (c === "\\") {
        escapado = true;
        continue;
      }
      if (c === '"') {
        enCadena = !enCadena;
        continue;
      }
      if (enCadena) continue;
      if (c === "{") prof++;
      else if (c === "}" && --prof === 0) return JSON.parse(texto.slice(i, j + 1));
    }
    throw new Error("no se pudo recortar el objeto de la respuesta");
  }
  async function llamar(accionId, ruta, args) {
    const res = await fetch(`${BASE}${ruta}`, {
      method: "POST",
      headers: { "Next-Action": accionId, "Content-Type": "text/plain;charset=UTF-8", Cookie: cookie },
      body: JSON.stringify(args),
    });
    return recortar(await res.text());
  }
  const apartadoDe = (abono = null) => ({
    ...pagoDeMoneda(),
    apartado: {
      plazoDias: 30,
      cuotas: 1,
      retencion: { tipo: "ninguna" },
      abono,
      photoPath: null,
      descripcion: "",
    },
  });

  {
    // ── 20a–20c. AN ORDER SET ASIDE ENTIRELY, WITH AN INITIAL PAYMENT ──
    const pedidoAp1 = await nuevoPedido("apartado entero", [lineaViva]);
    const r1 = await registrar(
      entradaDe(
        pedidoAp1.id,
        "USD",
        apartadoDe({ currency: "USD", amount: 4, entryCurrency: null, entryAmount: 4, paymentMethod: null, usarPrevista: false }),
        clienteNuevo("20202020"),
      ),
      pedidoAp1.id,
    );
    if (r1.ok && r1.clientId) creados.clientes.push(r1.clientId);
    check(
      "20a. un pedido de una moneda se registra como apartado (sin venta)",
      r1.ok === true && r1.layawayId != null && r1.saleId == null,
      r1.ok ? `layaway ${r1.layawayId}` : r1.error,
    );
    const { data: ap1 } = await admin
      .from("layaways")
      .select("id, catalog_order_id, client_id, layaway_lines(unit_price, quantity, currency, catalog_order_item_id), layaway_payments(amount, currency)")
      .eq("id", r1.layawayId ?? VACIO)
      .maybeSingle();
    const l1 = ap1?.layaway_lines?.[0];
    check(
      "20b. el apartado lleva el precio SELLADO (5, no 9), el pedido, su línea y el abono inicial (4)",
      ap1?.catalog_order_id === pedidoAp1.id &&
        Number(l1?.unit_price) === 5 &&
        l1?.catalog_order_item_id === pedidoAp1.items[0].id &&
        ap1?.layaway_payments?.length === 1 &&
        Number(ap1.layaway_payments[0].amount) === 4,
      `precio ${l1?.unit_price} · pedido ${ap1?.catalog_order_id === pedidoAp1.id} · línea ${l1?.catalog_order_item_id === pedidoAp1.items[0].id} · abonos ${JSON.stringify(ap1?.layaway_payments)}`,
    );
    const { data: sello1 } = await admin
      .from("catalog_orders")
      .select("status, registered_at, sale_id")
      .eq("id", pedidoAp1.id)
      .single();
    check(
      "20c. el pedido queda REGISTRADO aunque no tenga venta",
      sello1?.status === "registered" && sello1?.registered_at != null && sello1?.sale_id == null,
      JSON.stringify(sello1),
    );

    // ── 20d–20f. TWO CURRENCIES: DOLLARS SET ASIDE, EUROS SOLD ─────────
    const pedidoAp2 = await nuevoPedido("apartado y venta", [lineaViva, lineaEuros]);
    const r2 = await registrar(
      entradaDe(pedidoAp2.id, "USD", apartadoDe(), clienteNuevo("21212121")),
      pedidoAp2.id,
    );
    if (r2.ok && r2.clientId) creados.clientes.push(r2.clientId);
    const { data: sello2a } = await admin
      .from("catalog_orders")
      .select("status, registered_at")
      .eq("id", pedidoAp2.id)
      .single();
    check(
      "20d. con los dólares apartados, el pedido sigue pendiente de los euros",
      r2.ok === true && r2.layawayId != null && JSON.stringify(r2.pendientes) === '["EUR"]' && sello2a?.registered_at == null,
      r2.ok ? `pendientes ${JSON.stringify(r2.pendientes)} · ${JSON.stringify(sello2a)}` : r2.error,
    );

    const clienteAp2 = r2.ok ? { ...clienteNuevo("21212121"), fichaId: r2.clientId } : clienteNuevo("21212121");
    const rRepVenta = await registrar(
      entradaDe(pedidoAp2.id, "USD", pagoDeMoneda({ amount: 10 }), clienteAp2),
      pedidoAp2.id,
    );
    const rRepApartado = await registrar(
      entradaDe(pedidoAp2.id, "USD", apartadoDe(), clienteAp2),
      pedidoAp2.id,
    );
    const { count: apartadosUsd } = await admin
      .from("layaways")
      .select("id", { count: "exact", head: true })
      .eq("catalog_order_id", pedidoAp2.id);
    check(
      "20e. los dólares ya apartados NO se registran otra vez, ni como venta ni como otro apartado",
      rRepVenta.ok === false && rRepApartado.ok === false && apartadosUsd === 1,
      `venta: ${rRepVenta.ok ? "LA REGISTRÓ" : rRepVenta.error} · apartado: ${rRepApartado.ok ? "LO REGISTRÓ" : rRepApartado.error} · apartados ${apartadosUsd}`,
    );

    const rEur = await registrar(
      entradaDe(pedidoAp2.id, "EUR", pagoDeMoneda({ amount: 12 }), clienteAp2),
      pedidoAp2.id,
    );
    const { data: sello2b } = await admin
      .from("catalog_orders")
      .select("status, registered_at, sale_id")
      .eq("id", pedidoAp2.id)
      .single();
    check(
      "20f. al vender los euros, el pedido se sella con su venta",
      rEur.ok === true && sello2b?.status === "registered" && sello2b?.registered_at != null && sello2b?.sale_id === rEur.saleId,
      rEur.ok ? JSON.stringify(sello2b) : rEur.error,
    );

    // ── 20g–20j. THE TRASH, AND RESTORING ──────────────────────────────
    const layawayId = r2.ok ? r2.layawayId : null;
    const accionEliminar = layawayId
      ? await idDeLaAccion(BASE, "eliminarApartado", cookie, `/apartados/${layawayId}`)
      : null;
    const accionRestaurar = await idDeLaAccion(BASE, "restaurarApartado", cookie, "/papelera");
    check(
      "20g. los ids de `eliminarApartado` y `restaurarApartado` se descubren en los chunks",
      accionEliminar != null && accionRestaurar != null,
      `${accionEliminar ? "eliminar ok" : "eliminar NO"} · ${accionRestaurar ? "restaurar ok" : "restaurar NO"}`,
    );
    if (accionEliminar && accionRestaurar) {
      const e1 = await llamar(accionEliminar, `/apartados/${layawayId}`, [{ layawayId }]);
      const { data: sello2c } = await admin
        .from("catalog_orders")
        .select("status, registered_at")
        .eq("id", pedidoAp2.id)
        .single();
      check(
        "20h. el apartado a la papelera devuelve los dólares al pedido: pendiente otra vez",
        e1.ok === true && sello2c?.status === "new" && sello2c?.registered_at == null,
        e1.ok ? JSON.stringify(sello2c) : e1.error,
      );

      const rs1 = await llamar(accionRestaurar, "/papelera", [{ layawayId }]);
      const { data: sello2d } = await admin
        .from("catalog_orders")
        .select("status, registered_at")
        .eq("id", pedidoAp2.id)
        .single();
      // The seal's date is the LAST live operation: here the euro sale, written after the layaway.
      const { data: ventaEur } = rEur.ok
        ? await admin.from("sales").select("created_at").eq("id", rEur.saleId).single()
        : { data: null };
      const { data: apartadoUsd } = await admin
        .from("layaways")
        .select("created_at")
        .eq("id", layawayId)
        .single();
      const mismoInstante = (a, b) => a != null && b != null && Date.parse(a) === Date.parse(b);
      check(
        "20i. restaurarlo vuelve a sellar el pedido, con la fecha de su última operación (la venta en euros)",
        rs1.ok === true &&
          sello2d?.status === "registered" &&
          mismoInstante(sello2d?.registered_at, ventaEur?.created_at),
        rs1.ok
          ? `sello ${sello2d?.registered_at} · venta € ${ventaEur?.created_at} · apartado $ ${apartadoUsd?.created_at}`
          : rs1.error,
      );

      // Trash it again, sell the dollars, then try to restore: two live operations for the same
      // goods would make the customer owe them twice.
      const e2 = await llamar(accionEliminar, `/apartados/${layawayId}`, [{ layawayId }]);
      const rUsd = await registrar(
        entradaDe(pedidoAp2.id, "USD", pagoDeMoneda({ amount: 10 }), clienteAp2),
        pedidoAp2.id,
      );
      const rs2 = await llamar(accionRestaurar, "/papelera", [{ layawayId }]);
      const { data: sigueEnPapelera } = await admin
        .from("layaways")
        .select("deleted_at")
        .eq("id", layawayId)
        .single();
      check(
        "20j. con los dólares vendidos después, restaurar el apartado se rechaza y sigue en la papelera",
        e2.ok === true && rUsd.ok === true && rs2.ok === false && sigueEnPapelera?.deleted_at != null,
        `eliminar ${e2.ok} · venta ${rUsd.ok ? "ok" : rUsd.error} · restaurar ${rs2.ok ? "LO RESTAURÓ" : rs2.error}`,
      );
    }
  }

} catch (e) {
  check("la suite llegó al final", false, e.message);
} finally {
  // ── LIMPIEZA ─────────────────────────────────────────────────────────
  if (creados.ventas.length) await admin.from("sales").delete().in("id", creados.ventas);
  if (creados.clientes.length) {
    // Section 20's layaways first: they point at the client. Their lines, payments and
    // installments go with them (`on delete cascade`, migration 236).
    await admin.from("layaways").delete().in("client_id", creados.clientes);
    await admin.from("movements").delete().in("client_id", creados.clientes);
    await admin.from("sales").delete().in("client_id", creados.clientes);
    await admin.from("clients").delete().in("id", creados.clientes);
  }
  if (creados.pedidos.length) {
    await admin.from("catalog_order_items").delete().in("order_id", creados.pedidos);
    await admin.from("catalog_orders").delete().in("id", creados.pedidos);
  }
  if (creados.productos.length) await admin.from("products").delete().in("id", creados.productos);

  const [{ count: quedanC }, { count: quedanP }, { count: quedanO }] = await Promise.all([
    admin.from("clients").select("id", { count: "exact", head: true }).like("name", `${MARCA}%`),
    admin.from("products").select("id", { count: "exact", head: true }).like("name", `${MARCA}%`),
    admin
      .from("catalog_orders")
      .select("id", { count: "exact", head: true })
      .like("customer_name", `${MARCA}%`),
  ]);
  check(
    "10. limpieza: no queda nada de la prueba en dev",
    (quedanC ?? 0) === 0 && (quedanP ?? 0) === 0 && (quedanO ?? 0) === 0,
    `${quedanC} clientes · ${quedanP} productos · ${quedanO} pedidos`,
  );

  const fallan = filas.filter((f) => !f.pasa).length;
  console.log(`\n${filas.length - fallan}/${filas.length} pasan.`);
  process.exit(fallan ? 1 : 0);
}
