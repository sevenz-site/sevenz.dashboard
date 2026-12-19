// SOLO LA RAMA DEV (vzqppwrwnmlbrxizskdh) — lee .env.local.
//
// SÍ ESCRIBE en dev: un cliente de prueba y sus movimientos. El `finally` los
// borra aunque el script se caiga a mitad.
//
// REQUIERE la migración `126` corrida en dev, y un servidor sirviendo la app —
// `npm run dev` o `QA_BASE_URL=https://dev.sevenz.site`.
//
// ===========================================================================
// LLAMA A `registrarAbonoDirigido` DE VERDAD
//
// `qa:abono-dirigido` prueba el SQL: que la cola respete la dirección y que el
// pendiente por fiado salga bien. Lo que no puede tocar es la acción del
// servidor, y ahí viven los dos topes que el dueño pidió el 2026-10-19:
//
//   · No se puede abonar más de lo que ESE fiado debe.
//   · Solo se puede dirigir a un fiado con saldo pendiente.
//
// Los dos son TypeScript, no restricciones de la base, así que una suite que
// escriba con la clave de servicio los pasa por encima sin tocarlos — que es
// exactamente lo que `CLAUDE.md` cuenta de `qa:pedidos` pasando 14 de 14 con la
// pantalla rota.
//
// EL ID DE LA ACCIÓN SE DESCUBRE, no se fija: es un hash que cambia en cada
// compilación. Mismo método que `qa/venta-accion.mjs`, con su misma lección
// escrita allí — el nombre va al lado del id, y entre los dos no hay paréntesis.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
// LA MISMA FUNCION QUE USA LA PANTALLA. Ver la fila 9 y por que se importa en
// vez de escribir las banderas a mano.
import { resolveSplitUnits, sumFixedLines, absorbPinnedCents } from "../lib/abonos/reparto.ts";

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

const MARCA = "QA ABONO ACCION";
const creados = { clientes: [] };
const hace = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

async function idDeLaAccion(base, nombre, cookie, ruta) {
  const res = await fetch(`${base}${ruta}`, { headers: { Cookie: cookie } });
  if (!res.ok) throw new Error(`${ruta} respondió HTTP ${res.status} en ${base}`);
  const html = await res.text();
  const urls = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/[^"]+\.js)"/g)].map((m) => m[1]))];
  if (urls.length === 0) throw new Error("la página no declara chunks — ¿la sesión no entró?");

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
  const { data: ve } = await admin
    .from("owners")
    .select("id")
    .eq("country", "VE")
    .order("id")
    .limit(1)
    .single();
  const usdEur = (await admin.from("owners").select("usd_eur_decimals").eq("id", ve.id).single()).data?.usd_eur_decimals ?? 2;

  const usuarios = await admin.auth.admin.listUsers({ perPage: 200 });
  const correo = usuarios.data.users.find((u) => u.id === ve.id)?.email;
  if (!correo) throw new Error("el dueño VE no tiene correo con el que abrir sesión");
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: correo });
  const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const { data: sesion, error: eOtp } = await anon.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  if (eOtp) throw new Error(`verifyOtp: ${eOtp.message}`);

  const nombreCookie = `sb-${ref}-auth-token`;
  const valor =
    "base64-" + Buffer.from(JSON.stringify(sesion.session), "utf8").toString("base64url");
  const MAX = 3180;
  const cookie = (
    valor.length <= MAX
      ? [`${nombreCookie}=${valor}`]
      : Array.from(
          { length: Math.ceil(valor.length / MAX) },
          (_, i) => `${nombreCookie}.${i}=${valor.slice(i * MAX, (i + 1) * MAX)}`,
        )
  ).join("; ");

  // ── EL FIXTURE ────────────────────────────────────────────────────────
  const { data: cliente } = await admin
    .from("clients")
    .insert({ owner_id: ve.id, name: `${MARCA} cliente` })
    .select("id")
    .single();
  creados.clientes.push(cliente.id);

  const cargo = async (monto, dias) => {
    const { data } = await admin
      .from("movements")
      .insert({
        client_id: cliente.id,
        created_by: ve.id,
        type: "charge",
        amount: monto,
        currency: "USD",
        plazo_dias: 15,
        created_at: hace(dias),
      })
      .select("id")
      .single();
    return data.id;
  };

  const viejo = await cargo(100, 60);
  const nuevo = await cargo(50, 2);

  const accion = await idDeLaAccion(
    BASE,
    "registrarAbonoDirigido",
    cookie,
    `/abonos/nuevo/${nuevo}/monto`,
  );
  check(
    `0. el id de \`registrarAbonoDirigido\` se descubre en los chunks de ${BASE}`,
    accion != null,
    accion ? `${accion.slice(0, 10)}…` : "NO ENCONTRADO",
  );
  if (!accion) throw new Error("sin id de acción no hay nada que probar");

  async function abonar(entrada) {
    const res = await fetch(`${BASE}/abonos/nuevo/${entrada.fiadoId}/monto`, {
      method: "POST",
      headers: { "Next-Action": accion, "Content-Type": "text/plain;charset=UTF-8", Cookie: cookie },
      body: JSON.stringify([entrada]),
    });
    const texto = await res.text();
    // Un transporte roto NO es un rechazo. Lo aprendió `qa/venta-accion.mjs`
    // pintando nueve filas verdes con HTTP 404 en todas las llamadas.
    if (!res.ok) throw new Error(`HTTP ${res.status} llamando a la acción en ${BASE}`);
    const i = texto.indexOf('{"ok":');
    if (i < 0) throw new Error(`respuesta sin resultado legible: ${texto.slice(0, 160)}`);
    let prof = 0, enCadena = false, esc = false;
    for (let j = i; j < texto.length; j++) {
      const c = texto[j];
      if (esc) { esc = false; continue; }
      if (c === "\\") { esc = true; continue; }
      if (c === '"') { enCadena = !enCadena; continue; }
      if (enCadena) continue;
      if (c === "{") prof++;
      else if (c === "}" && --prof === 0) return JSON.parse(texto.slice(i, j + 1));
    }
    throw new Error("objeto sin cerrar en la respuesta");
  }

  const pendienteDe = async (id) => {
    const { data } = await admin.rpc("get_open_charges_for_client", { p_client_id: cliente.id });
    const f = (data ?? []).find((c) => c.movement_id === id);
    return f ? Number(f.pending) : null;
  };

  // ══════════════════════════════════════════════════════════════════════
  // 1. UN ABONO PARCIAL DIRIGIDO
  // ══════════════════════════════════════════════════════════════════════
  const r1 = await abonar({ fiadoId: nuevo, monto: 20, monedaTecleada: "USD" });
  check("1. abono parcial dirigido: se guarda", r1.ok === true, r1.ok ? "ok" : r1.error);

  if (r1.ok) {
    const { data: m } = await admin
      .from("movements")
      .select("type, amount, currency, applies_to_movement_id")
      .eq("id", r1.movementId)
      .single();
    check(
      "1b. y queda DIRIGIDO a ese fiado, no suelto",
      m?.type === "payment" && Number(m.amount) === 20 && m.applies_to_movement_id === nuevo,
      `${m?.type} ${m?.amount} → ${m?.applies_to_movement_id === nuevo ? "el fiado elegido" : m?.applies_to_movement_id}`,
    );
    check(
      "1c. el pendiente de ESE fiado baja, y el del viejo no se toca",
      (await pendienteDe(nuevo)) === 30 && (await pendienteDe(viejo)) === 100,
      `nuevo ${await pendienteDe(nuevo)} · viejo ${await pendienteDe(viejo)}`,
    );
  }

  // ══════════════════════════════════════════════════════════════════════
  // 2. EL TOPE: no más de lo que ESE fiado debe
  // ══════════════════════════════════════════════════════════════════════
  const r2 = await abonar({ fiadoId: nuevo, monto: 31, monedaTecleada: "USD" });
  check(
    "2. abonar 31 a un fiado que debe 30: rechazado",
    r2.ok === false && /solo debe/i.test(r2.error ?? ""),
    r2.ok ? "SE GUARDÓ" : r2.error,
  );

  const r3 = await abonar({ fiadoId: nuevo, monto: 30, monedaTecleada: "USD" });
  check("2b. abonar los 30 exactos: ENTRA — el borde por el lado que pasa", r3.ok === true, r3.ok ? "ok" : r3.error);

  // ══════════════════════════════════════════════════════════════════════
  // 3. UN FIADO YA SALDADO NO ADMITE MÁS
  // ══════════════════════════════════════════════════════════════════════
  const r4 = await abonar({ fiadoId: nuevo, monto: 1, monedaTecleada: "USD" });
  check(
    "3. ese fiado ya está saldado: rechazado",
    r4.ok === false && /saldado/i.test(r4.error ?? ""),
    r4.ok ? "SE GUARDÓ" : r4.error,
  );

  // ══════════════════════════════════════════════════════════════════════
  // 4. MONTO CERO Y NEGATIVO
  // ══════════════════════════════════════════════════════════════════════
  for (const [nombre, monto] of [["4a. monto 0", 0], ["4b. monto negativo", -5]]) {
    const r = await abonar({ fiadoId: viejo, monto, monedaTecleada: "USD" });
    check(`${nombre}: rechazado`, r.ok === false, r.ok ? "SE GUARDÓ" : r.error);
  }

  // ══════════════════════════════════════════════════════════════════════
  // 5. PROPIEDAD Y TIPO
  // ══════════════════════════════════════════════════════════════════════
  const { data: otro } = await admin
    .from("owners")
    .select("id")
    .neq("id", ve.id)
    .order("id")
    .limit(1)
    .single();
  const { data: ajenoCliente } = await admin
    .from("clients")
    .insert({ owner_id: otro.id, name: `${MARCA} ajeno` })
    .select("id")
    .single();
  creados.clientes.push(ajenoCliente.id);
  const { data: ajenoCargo } = await admin
    .from("movements")
    .insert({
      client_id: ajenoCliente.id,
      created_by: otro.id,
      type: "charge",
      amount: 40,
      currency: "USD",
      created_at: hace(3),
    })
    .select("id")
    .single();

  const r5 = await abonar({ fiadoId: ajenoCargo.id, monto: 5, monedaTecleada: "USD" });
  check(
    "5. fiado de OTRO dueño: rechazado",
    r5.ok === false && /No encontramos ese fiado/i.test(r5.error ?? ""),
    r5.ok ? "SE GUARDÓ" : r5.error,
  );

  const r6 = await abonar({ fiadoId: r1.ok ? r1.movementId : viejo, monto: 5, monedaTecleada: "USD" });
  check(
    "5b. dirigir un abono a OTRO ABONO: rechazado",
    r6.ok === false,
    r6.ok ? "SE GUARDÓ" : r6.error,
  );

  // ══════════════════════════════════════════════════════════════════════
  // 7. EL REPARTO NO PUEDE PASARSE DE LO QUE EL TENDERO TECLEÓ
  // ══════════════════════════════════════════════════════════════════════
  //
  // `aMano` llega del NAVEGADOR. `qa:reparto` ya comprueba que `repartir()`
  // lo topa, pero esa es aritmética en memoria: lo que esta fila mira es que
  // la acción del servidor use ese resultado y no el que le mandan.
  //
  // Es un fallo que no rompe nada visible --suma, se guarda, la pantalla dice
  // que todo bien-- y por eso necesita un control que mire la base. Llegó a
  // pantalla el 2026-10-22: tecleando $1 y fijando $7 a mano, la 1/2 enseñaba
  // el campo en «1» y el botón en «$7.00», y se guardaban 7.
  const accionReparto = await idDeLaAccion(
    BASE,
    "registrarAbonoRepartido",
    cookie,
    `/abonos/nuevo?cliente=${cliente.id}`,
  );
  check(
    "7. el id de `registrarAbonoRepartido` se descubre en los chunks",
    accionReparto != null,
    accionReparto ? `${accionReparto.slice(0, 10)}…` : "NO ENCONTRADO",
  );

  if (accionReparto) {
    const res = await fetch(`${BASE}/abonos/nuevo?cliente=${cliente.id}`, {
      method: "POST",
      headers: {
        "Next-Action": accionReparto,
        "Content-Type": "text/plain;charset=UTF-8",
        Cookie: cookie,
      },
      body: JSON.stringify([
        {
          clienteId: cliente.id,
          libro: "USD",
          montoTecleado: 10,
          monedaTecleada: "USD",
          // 999 sobre un fiado que debe mucho menos Y sobre un abono de 10.
          aMano: { [viejo]: 999 },
        },
      ]),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} llamando al reparto en ${BASE}`);
    const texto = await res.text();
    const i = texto.indexOf('{"ok":');
    const r7 = i >= 0 ? JSON.parse(texto.slice(i, texto.indexOf("}", i) + 1)) : null;

    check(
      "7a. se acepta el reparto con una línea a mano desorbitada",
      r7?.ok === true,
      r7?.ok ? `grupo ${String(r7.groupId).slice(0, 8)}…` : (r7?.error ?? texto.slice(0, 120)),
    );

    if (r7?.ok) {
      // LA BASE, NO LA RESPUESTA. Lo que la acción devuelve lo calcula ella
      // misma; lo que se guardó son filas.
      const { data: lineas } = await admin
        .from("movements")
        .select("amount")
        .eq("payment_group_id", r7.groupId);
      const total = (lineas ?? []).reduce((s, l) => s + Number(l.amount), 0);
      check(
        "7b. lo guardado son los 10 tecleados, no los 999 que mandó el navegador",
        Math.abs(total - 10) < 0.005,
        `${lineas?.length ?? 0} línea(s), total ${total}`,
      );
    }
  }

  // ── 8. EL REPARTO QUE CRUZA LIBROS, DE PUNTA A PUNTA ──────────────────
  //
  // Migración `141` + `repartirEnBolivares` + la bandera `cruzaLibros`. Lo de
  // `qa:reparto` es aritmética en memoria; esto es lo que de verdad escribe.
  //
  // SE MIRA LA BASE Y NO LA RESPUESTA, como la fila 7b y por lo mismo: lo que
  // la acción devuelve lo calcula ella; lo que se guardó son filas.
  if (accionReparto) {
    // Un cliente nuevo con un fiado en CADA libro. El de euros nace más
    // vencido, así que la gravedad lo pone primero — y ese es justo el caso
    // que antes era imposible: el billete entra por el otro libro.
    const { data: dos } = await admin
      .from("clients")
      .insert({ owner_id: ve.id, name: `${MARCA} dos libros` })
      .select("id")
      .single();
    creados.clientes.push(dos.id);

    const cargoEn = async (monto, moneda, dias) => {
      const { data } = await admin
        .from("movements")
        .insert({
          client_id: dos.id,
          created_by: ve.id,
          type: "charge",
          amount: monto,
          currency: moneda,
          plazo_dias: 15,
          created_at: hace(dias),
        })
        .select("id")
        .single();
      return data.id;
    };

    const enEuros = await cargoEn(20, "EUR", 60);
    const enDolares = await cargoEn(20, "USD", 2);

    // LAS TASAS DEL SELLO, leídas de la base ANTES de llamar: lo que se espera
    // tiene que salir de la misma tasa que la acción va a usar, no de una
    // copiada a mano que envejece el día que alguien cambie la del BCV.
    // THROUGH `get_current_bcv_rate()`, NOT THE RAW ROW. Since migration 256 (v0.19.0) the rate
    // the action stamps is the latest PUBLISHED one: once the BCV announces the next day's rate,
    // the app uses it at once. The raw row's `usd`/`eur` are still the rate in force, so reading
    // them made four checks (8c, 10a, 11a, 11d) fail on every evening and weekend with a next
    // rate already published -- found on 2026-12-12, a Saturday, by the v0.19.0 checklist.
    const { data: tasa } = await admin.rpc("get_current_bcv_rate").maybeSingle();

    // DOS FORMAS DE LA MISMA LLAMADA: `llamarEn` nombra el cliente y `llamar`
    // es el atajo para el de dos libros, que es el de casi todas las filas.
    const llamarEn = async (clienteId, cuerpo) => {
      const res = await fetch(`${BASE}/abonos/nuevo?cliente=${clienteId}`, {
        method: "POST",
        headers: {
          "Next-Action": accionReparto,
          "Content-Type": "text/plain;charset=UTF-8",
          Cookie: cookie,
        },
        body: JSON.stringify([cuerpo]),
      });
      const texto = await res.text();
      const i = texto.indexOf('{"ok":');
      return i >= 0 ? JSON.parse(texto.slice(i, texto.indexOf("}", i) + 1)) : { crudo: texto };
    };
    const llamar = (cuerpo) => llamarEn(dos.id, cuerpo);

    // ── 8a. TECLEANDO DÓLARES NO SE PUEDE CRUZAR ───────────────────────
    //
    // Y no es una restricción arbitraria: unos dólares en la mano no se meten
    // en un fiado en euros sin una tasa euro/dólar que nadie acordó. Es la
    // parte de la decisión del 2026-10-22 que la del 2026-10-23 NO cambia.
    {
      const r = await llamar({
        clienteId: dos.id,
        libro: "USD",
        cruzaLibros: true,
        montoTecleado: 10,
        monedaTecleada: "USD",
      });
      check(
        "8a. cruzar libros tecleando DÓLARES se rechaza, no se convierte a ojo",
        r?.ok === false && /bol[íi]vares/i.test(r?.error ?? ""),
        r?.ok ? "LO ACEPTÓ" : (r?.error ?? JSON.stringify(r).slice(0, 100)),
      );
    }

    const bsDelEuro = tasa ? 20 * Number(tasa.eur) : null;
    const bsDelDolar = tasa ? 20 * Number(tasa.usd) : null;

    // ── 8b. EL TOPE, TAMBIÉN EN BOLÍVARES ──────────────────────────────
    //
    // VA ANTES DEL REPARTO DE VERDAD, y la primera versión de esta suite lo
    // puso después: el reparto de abajo salda los dos fiados, así que al
    // llegar aquí no quedaba ninguno abierto y la acción contestaba «este
    // cliente no tiene fiados abiertos». La fila salía roja midiendo el orden
    // de la prueba en vez del tope.
    if (bsDelEuro != null) {
      const r = await llamar({
        clienteId: dos.id,
        libro: "EUR",
        cruzaLibros: true,
        montoTecleado: Math.round((bsDelEuro + bsDelDolar) * 100) / 100 + 100000,
        monedaTecleada: "VES",
      });
      check(
        "8b. no deja teclear más bolívares de los que el cliente debe en total",
        r?.ok === false && /debe/i.test(r?.error ?? ""),
        r?.ok ? "LO ACEPTÓ" : (r?.error ?? "").slice(0, 90),
      );
    }

    // ── 8c. EL REPARTO MIXTO DE VERDAD ─────────────────────────────────
    //
    // Bolívares suficientes para saldar el fiado en euros y que sobre para el
    // de dólares: el billete tiene que CRUZAR.
    if (bsDelEuro == null || bsDelDolar == null) {
      check("8c. hay tasa con la que probar el reparto mixto", false, "no hay tasa en dev");
    } else {
      const r = await llamar({
        clienteId: dos.id,
        libro: "EUR",
        cruzaLibros: true,
        // Todo lo que debe en los dos libros, en bolívares.
        // Bolivars carry four decimals, as the action computes the debt: rounding each to cents
        // could type up to Bs. 0,01 more than the debt with a rate of many decimals (1006,78425896
        // in dev on 2026-12-17 gave 0,0068 over), and the action rightly refused it.
        montoTecleado: Math.round(bsDelEuro * 10000) / 10000 + Math.round(bsDelDolar * 10000) / 10000,
        monedaTecleada: "VES",
      });
      check(
        "8c. un reparto en bolívares cruza los dos libros y se guarda",
        r?.ok === true,
        r?.ok ? `grupo ${String(r.groupId).slice(0, 8)}…` : (r?.error ?? JSON.stringify(r).slice(0, 140)),
      );

      if (r?.ok) {
        const { data: filas } = await admin
          .from("movements")
          .select("amount, currency, applies_to_movement_id, entry_currency, entry_amount, exchange_rate_used")
          .eq("payment_group_id", r.groupId);

        const porFiado = new Map((filas ?? []).map((f) => [f.applies_to_movement_id, f]));
        const eur = porFiado.get(enEuros);
        const usd = porFiado.get(enDolares);

        check(
          "8d. cada línea queda en la moneda de SU fiado, saldando los dos",
          eur?.currency === "EUR" &&
            usd?.currency === "USD" &&
            Math.abs(Number(eur?.amount) - 20) < 0.02 &&
            Math.abs(Number(usd?.amount) - 20) < 0.02,
          `euros ${eur?.amount} ${eur?.currency} · dólares ${usd?.amount} ${usd?.currency}`,
        );

        // CADA LÍNEA CON LA TASA DE SU LIBRO, que es la mitad del encargo que
        // no se ve en pantalla y la que haría la cuenta falsa si se copiara.
        check(
          "8e. y con la tasa de SU libro, no una común para las dos",
          Math.abs(Number(eur?.exchange_rate_used) - Number(tasa.eur)) < 0.0001 &&
            Math.abs(Number(usd?.exchange_rate_used) - Number(tasa.usd)) < 0.0001 &&
            Number(eur?.exchange_rate_used) !== Number(usd?.exchange_rate_used),
          `euro ${eur?.exchange_rate_used} · dólar ${usd?.exchange_rate_used}`,
        );

        // LOS BOLÍVARES DE CADA LÍNEA SUMAN EL BILLETE. Sin esto, un reparto
        // que guarda los importes correctos puede seguir mintiendo sobre lo
        // que el cliente entregó.
        const sumaBs = (filas ?? []).reduce((s, f) => s + Number(f.entry_amount ?? 0), 0);
        check(
          "8f. los bolívares de las líneas suman lo que el tendero tecleó",
          (filas ?? []).every((f) => f.entry_currency === "VES") &&
            Math.abs(sumaBs - (bsDelEuro + bsDelDolar)) < 0.05,
          `suma ${sumaBs} · tecleado ${Math.round((bsDelEuro + bsDelDolar) * 100) / 100}`,
        );
      }
    }

    // ══════════════════════════════════════════════════════════════════
    // 9. UN SOLO LIBRO, REPARTIDO A MANO EN BOLÍVARES
    //
    // LA REGRESIÓN DEL 2026-10-29, medida en PRODUCCIÓN: el tendero tecleó
    // Bs. 10.000, los repartió a mano entre dos fiados en dólares, y la app
    // guardó **$0,01**. El saldo del cliente bajó un céntimo. Ningún error,
    // ningún rojo, «¡Transacción registrada con éxito!».
    //
    // LA CAUSA estaba en la pantalla, no aquí: mandaba `montoTecleado` con la
    // suma EN DÓLARES y `monedaTecleada: "VES"`. El servidor hizo lo correcto
    // con lo que le llegó.
    //
    // POR ESO ESTA FILA CONSTRUYE EL PAYLOAD CON `resolveSplitUnits`, la misma
    // función que usa el componente, en vez de escribir las banderas a mano
    // como hacen las filas 7 y 8. Ahí está el valor: las suites de este repo
    // probaban el servidor (verde) y la aritmética (verde) mientras la línea
    // que las une estaba rota. Escribiendo `cruzaLibros: true` aquí a mano,
    // esta fila también habría pasado en verde con el fallo dentro.
    {
      const { data: uno } = await admin
        .from("clients")
        .insert({ owner_id: ve.id, name: `${MARCA} un libro` })
        .select("id")
        .single();
      creados.clientes.push(uno.id);

      const cargoUsd = async (monto, dias) => {
        const { data } = await admin
          .from("movements")
          .insert({
            client_id: uno.id,
            created_by: ve.id,
            type: "charge",
            amount: monto,
            currency: "USD",
            plazo_dias: 15,
            created_at: hace(dias),
          })
          .select("id")
          .single();
        return data.id;
      };

      const fiadoA = await cargoUsd(13, 5);
      const fiadoB = await cargoUsd(19.5, 2);

      if (!tasa) {
        check("9. hay tasa con la que probar el reparto a mano", false, "no hay tasa en dev");
      } else {
        const rate = Number(tasa.usd);
        // LO QUE EL TENDERO TECLEA EN CADA FIADO, en bolívares. Es `aManoBs`.
        const bsA = 4000;
        const bsB = 6000;
        const billete = bsA + bsB;
        // Y lo que esos bolívares valen en el libro, que es lo que la pantalla
        // pone en `aMano`: la cifra con la que el reparto topa cada línea.
        const enLibro = (bs) => Math.round((bs / rate) * 10 ** usdEur) / 10 ** usdEur; // as the screen converts, at the decimals this business chose (278)

        // ── EL PAYLOAD, COMO LO ARMA LA PANTALLA ──────────────────────
        const unidades = resolveSplitUnits({
          enBolivares: true,
          numeroDeLibros: 1,
          porLinea: true,
        });
        check(
          "9a. con un libro y reparto a mano en bolívares, el total va en Bs",
          unidades.totalInBolivars === true && unidades.crossesLedgers === true,
          `cruza=${unidades.crossesLedgers} · enBs=${unidades.totalInBolivars}`,
        );

        const aMano = { [fiadoA]: enLibro(bsA), [fiadoB]: enLibro(bsB) };
        const aManoBs = { [fiadoA]: bsA, [fiadoB]: bsB };

        // EL TOTAL, SUMADO COMO LO SUMA LA PANTALLA. No se escribe `billete`
        // aquí a mano, y esa es toda la diferencia entre una prueba que caza
        // esto y una que no: la primera versión de esta fila ponía el billete
        // directamente y PASABA EN VERDE con el código roto, porque el fallo
        // nunca estuvo en la etiqueta sola — estuvo en que la suma y la
        // etiqueta contestaban en dos sitios. Medido el 2026-10-29.
        const total = sumFixedLines({
          fiados: [
            { movementId: fiadoA, pendiente: 13, currency: "USD" },
            { movementId: fiadoB, pendiente: 19.5, currency: "USD" },
          ],
          aMano,
          aManoBs,
          crossesLedgers: unidades.crossesLedgers,
          aBolivares: (monto) => Math.round(monto * rate * 10000) / 10000,
        });
        check(
          "9a-bis. el total se suma en bolívares, no en dólares con etiqueta de bolívares",
          Math.abs(total - billete) < 1,
          `total ${total} · billete ${billete}`,
        );

        const r = await llamarEn(uno.id, {
          clienteId: uno.id,
          libro: "USD",
          cruzaLibros: unidades.crossesLedgers,
          montoTecleado: total,
          monedaTecleada: unidades.totalInBolivars ? "VES" : "USD",
          aMano,
          aManoBs,
        });
        check(
          "9b. el reparto a mano en un solo libro se guarda",
          r?.ok === true,
          r?.ok ? `grupo ${String(r.groupId).slice(0, 8)}…` : (r?.error ?? JSON.stringify(r).slice(0, 140)),
        );

        if (r?.ok) {
          const { data: filasR } = await admin
            .from("movements")
            .select("amount, applies_to_movement_id, entry_currency, entry_amount")
            .eq("payment_group_id", r.groupId);

          // LA FILA QUE MIDE EL FALLO. Con el bug, esto daba 0,01.
          const totalUsd = (filasR ?? []).reduce((acc, f) => acc + Number(f.amount), 0);
          const esperado = enLibro(billete);
          check(
            "9c. lo guardado es el billete entero, no un céntimo",
            Math.abs(totalUsd - esperado) < 0.05,
            `guardado $${totalUsd.toFixed(2)} · esperado $${esperado.toFixed(2)}`,
          );

          check(
            "9d. se escriben las DOS líneas, no una",
            (filasR ?? []).length === 2,
            `${filasR?.length ?? 0} línea(s)`,
          );

          // Y LA CIFRA DEL TENDERO, INTACTA. Es la regla del 2026-10-24: lo
          // que él escribió se guarda tal cual, nunca una reconversión.
          const porF = new Map((filasR ?? []).map((f) => [f.applies_to_movement_id, f]));
          check(
            "9e. cada línea guarda los bolívares que él tecleó en ESE fiado",
            Number(porF.get(fiadoA)?.entry_amount) === bsA &&
              Number(porF.get(fiadoB)?.entry_amount) === bsB &&
              porF.get(fiadoA)?.entry_currency === "VES" &&
              porF.get(fiadoB)?.entry_currency === "VES",
            `A ${porF.get(fiadoA)?.entry_amount} · B ${porF.get(fiadoB)?.entry_amount}`,
          );

          const sumaB = (filasR ?? []).reduce((acc, f) => acc + Number(f.entry_amount ?? 0), 0);
          check(
            "9f. y las partes suman el billete, al bolívar",
            Math.abs(sumaB - billete) < 0.05,
            `suma Bs. ${sumaB} · billete Bs. ${billete}`,
          );
        }
      }
    }

    // 10. LO MISMO EN EUROS, QUE ES DONDE LA FILA 9 NO MIRABA
    //
    // R-1.2, regresión del 2026-10-30: con la tasa del euro, Bs 6.000 pasan al
    // libro como €6,04, que vuelven como Bs 5.996,51, y la acción rechazaba el
    // abono con «No pudimos repartir todo el abono». La fila 9 pasaba porque en
    // dólares sus cifras redondeaban hacia arriba. Esta fila usa las cifras que
    // lo destaparon y va contra la acción de verdad.
    {
      const { data: eu } = await admin
        .from("clients")
        .insert({ owner_id: ve.id, name: `${MARCA} euros a mano` })
        .select("id")
        .single();
      creados.clientes.push(eu.id);
      const cargoEur = async (monto, dias) => {
        const { data } = await admin
          .from("movements")
          .insert({ client_id: eu.id, created_by: ve.id, type: "charge", amount: monto, currency: "EUR", plazo_dias: 15, created_at: hace(dias) })
          .select("id")
          .single();
        return data.id;
      };
      const fA = await cargoEur(13, 5);
      const fB = await cargoEur(19.5, 2);

      if (!tasa) {
        check("10. hay tasa con la que probar el reparto en euros", false, "no hay tasa en dev");
      } else {
        const rate = Number(tasa.eur);
        const enLibro = (bs) => Math.round((bs / rate) * 10 ** usdEur) / 10 ** usdEur; // as the screen converts, at the decimals this business chose (278)
        const unidades = resolveSplitUnits({ enBolivares: true, numeroDeLibros: 1, porLinea: true });
        const aMano = { [fA]: enLibro(4000), [fB]: enLibro(6000) };
        const aManoBs = { [fA]: 4000, [fB]: 6000 };
        const total = sumFixedLines({
          fiados: [
            { movementId: fA, pendiente: 13, currency: "EUR" },
            { movementId: fB, pendiente: 19.5, currency: "EUR" },
          ],
          aMano,
          aManoBs,
          crossesLedgers: unidades.crossesLedgers,
          aBolivares: (monto) => Math.round(monto * rate * 10000) / 10000,
        });
        const r = await llamarEn(eu.id, {
          clienteId: eu.id,
          libro: "EUR",
          cruzaLibros: unidades.crossesLedgers,
          montoTecleado: total,
          monedaTecleada: unidades.totalInBolivars ? "VES" : "EUR",
          aMano,
          aManoBs,
        });
        check(
          "10a. un reparto a mano en Bs en un libro de EUROS se guarda",
          r?.ok === true,
          r?.ok ? `grupo ${String(r.groupId).slice(0, 8)}…` : (r?.error ?? JSON.stringify(r).slice(0, 140)),
        );
        if (r?.ok) {
          const { data: ls } = await admin
            .from("movements")
            .select("amount, applies_to_movement_id, entry_amount")
            .eq("payment_group_id", r.groupId);
          const por = new Map((ls ?? []).map((l) => [l.applies_to_movement_id, l]));
          // THE NOTE RULES, NOT EACH LINE ON ITS OWN (owner, 2026-10-30; `absorbPinnedCents`):
          // the two lines must add up to the WHOLE note converted once, and the last line
          // absorbs the rounding cent. This check used to expect each line converted by
          // itself (€4,03 and €6,04 at the rate of the day it was written), which only holds
          // on days when both ways round alike. On 2026-11-13, at 1.009,34, they did not:
          // €3,96 + €5,95 = €9,91, the note, against €5,94 for the second line alone. The
          // suite went red in the v0.6.0 checklist with the code doing exactly what row 11c
          // of this same file demands.
          const a = Number(por.get(fA)?.amount);
          const b = Number(por.get(fB)?.amount);
          const cerca = (x, y) => Math.abs(x - y) <= 0.011;
          check(
            "10b. las dos líneas suman el billete convertido, y cada una guarda sus Bs tecleados",
            Math.round((a + b) * 100) === Math.round(enLibro(10000) * 100) &&
              cerca(a, enLibro(4000)) &&
              cerca(b, enLibro(6000)) &&
              Number(por.get(fA)?.entry_amount) === 4000 &&
              Number(por.get(fB)?.entry_amount) === 6000,
            `A €${por.get(fA)?.amount}/Bs ${por.get(fA)?.entry_amount} · B €${por.get(fB)?.amount}/Bs ${por.get(fB)?.entry_amount} · billete €${enLibro(10000)}`,
          );
        }
      }
    }

    // 11. MANDA EL BILLETE, CONTRA LA ACCIÓN DE VERDAD
    //
    // Owner's decision of 2026-10-30, after production abono HDXR320 stored
    // $11,24 for a Bs. 10.000 note split by hand as 5.000 + 5.000. Both states
    // of the screen are walked, each the way the screen builds its request:
    // the bolivar chip (`repartirEnBolivares` on the server) and the ledger's
    // own chip with every line typed in bolivars (`absorbPinnedCents` before
    // `repartir`). In both the total must be the note and each line must keep
    // the bolivars that were typed for it.
    if (tasa) {
      const conDos = async (moneda, a, b, etiqueta) => {
        const { data: c } = await admin
          .from("clients")
          .insert({ owner_id: ve.id, name: `${MARCA} billete ${etiqueta}` })
          .select("id")
          .single();
        creados.clientes.push(c.id);
        const cargo = async (monto, dias) => {
          const { data } = await admin
            .from("movements")
            .insert({ client_id: c.id, created_by: ve.id, type: "charge", amount: monto, currency: moneda, plazo_dias: 15, created_at: hace(dias) })
            .select("id")
            .single();
          return data.id;
        };
        return { id: c.id, fA: await cargo(a, 5), fB: await cargo(b, 2) };
      };
      const lineasDe = async (groupId) => {
        const { data: ls } = await admin
          .from("movements")
          .select("amount, applies_to_movement_id, entry_amount, entry_currency")
          .eq("payment_group_id", groupId);
        return ls ?? [];
      };
      const suma = (ls) => Math.round(ls.reduce((acc, l) => acc + Number(l.amount), 0) * 1000) / 1000;

      // 11a-b. BOLIVAR CHIP, two dollar fiados: production's case.
      {
        const rate = Number(tasa.usd);
        const enLibro = (bs) => Math.round((bs / rate) * 10 ** usdEur) / 10 ** usdEur; // as the screen converts, at the decimals this business chose (278)
        const c = await conDos("USD", 7.37, 19.5, "bolivares");
        const unidades = resolveSplitUnits({ enBolivares: true, numeroDeLibros: 1, porLinea: true });
        const aMano = { [c.fA]: enLibro(5000), [c.fB]: enLibro(5000) };
        const aManoBs = { [c.fA]: 5000, [c.fB]: 5000 };
        const total = sumFixedLines({
          fiados: [
            { movementId: c.fA, pendiente: 7.37, currency: "USD" },
            { movementId: c.fB, pendiente: 19.5, currency: "USD" },
          ],
          aMano,
          aManoBs,
          crossesLedgers: unidades.crossesLedgers,
          aBolivares: (monto) => Math.round(monto * rate * 10000) / 10000,
        });
        const r = await llamarEn(c.id, {
          clienteId: c.id,
          libro: "USD",
          cruzaLibros: unidades.crossesLedgers,
          montoTecleado: total,
          monedaTecleada: unidades.totalInBolivars ? "VES" : "USD",
          aMano,
          aManoBs,
        });
        const ls = r?.ok ? await lineasDe(r.groupId) : [];
        check(
          "11a. chip en Bs, Bs 5.000 + 5.000 en dólares: se guarda el billete entero",
          r?.ok === true && suma(ls) === enLibro(10000),
          r?.ok ? `guardado ${suma(ls)} · billete ${enLibro(10000)} · líneas ${ls.map((l) => l.amount).join(" + ")}` : (r?.error ?? JSON.stringify(r).slice(0, 140)),
        );
        check(
          "11b. y cada línea conserva sus Bs. 5.000 tecleados",
          ls.length === 2 && ls.every((l) => Number(l.entry_amount) === 5000 && l.entry_currency === "VES"),
          ls.map((l) => `${l.entry_currency} ${l.entry_amount}`).join(" · "),
        );
      }

      // 11c-d. LEDGER CHIP (euros), every line typed in bolivars. The screen
      // adjusts the pins before summing, and sends the raw pins.
      {
        const rate = Number(tasa.eur);
        const enLibro = (bs) => Math.round((bs / rate) * 10 ** usdEur) / 10 ** usdEur; // as the screen converts, at the decimals this business chose (278)
        const c = await conDos("EUR", 20, 20, "euros");
        const unidades = resolveSplitUnits({ enBolivares: false, numeroDeLibros: 1, porLinea: true });
        const fiados = [
          { movementId: c.fA, createdAt: hace(5), plazoDias: 15, cuotas: null, amount: 20, pendiente: 20, currency: "EUR" },
          { movementId: c.fB, createdAt: hace(2), plazoDias: 15, cuotas: null, amount: 20, pendiente: 20, currency: "EUR" },
        ];
        const aMano = { [c.fA]: enLibro(5000), [c.fB]: enLibro(5000) };
        const aManoBs = { [c.fA]: 5000, [c.fB]: 5000 };
        const ajustado = absorbPinnedCents({ fiados, aMano, aManoBs, fromBolivars: (bs) => bs / rate }, usdEur);
        const total = sumFixedLines({
          fiados,
          aMano: ajustado,
          aManoBs,
          crossesLedgers: unidades.crossesLedgers,
          aBolivares: (monto) => Math.round(monto * rate * 10000) / 10000,
        });
        const r = await llamarEn(c.id, {
          clienteId: c.id,
          libro: "EUR",
          cruzaLibros: unidades.crossesLedgers,
          montoTecleado: total,
          monedaTecleada: unidades.totalInBolivars ? "VES" : "EUR",
          aMano,
          aManoBs,
        });
        const ls = r?.ok ? await lineasDe(r.groupId) : [];
        check(
          "11c. chip en euros, líneas en Bs 5.000 + 5.000: se guarda el billete y lo que dijo el botón",
          // IN CENTS: `sumFixedLines` adds two JS numbers, and 4.93 + 4.94 is 9.870000000000001.
          // The button formats that as €9,87 and the action stores 9.87, so comparing the raw
          // floats failed on a rate where the two lines differ by a cent (2026-12-12).
          r?.ok === true && suma(ls) === enLibro(10000) && Math.round(suma(ls) * 1000) === Math.round(total * 1000),
          r?.ok ? `guardado €${suma(ls)} · botón €${total} · billete €${enLibro(10000)} · líneas ${ls.map((l) => l.amount).join(" + ")}` : (r?.error ?? JSON.stringify(r).slice(0, 140)),
        );
        check(
          "11d. y la línea que absorbe el céntimo no pierde sus Bs tecleados",
          ls.length === 2 && ls.every((l) => Number(l.entry_amount) === 5000 && l.entry_currency === "VES"),
          ls.map((l) => `${l.entry_currency} ${l.entry_amount}`).join(" · "),
        );
      }
    }
  }
} catch (e) {
  check("ERROR: la corrida se detuvo", false, e instanceof Error ? e.message : String(e));
} finally {
  if (creados.clientes.length) {
    await admin.from("movements").delete().in("client_id", creados.clientes);
    await admin.from("clients").delete().in("id", creados.clientes);
  }
  const { count } = await admin
    .from("clients")
    .select("id", { count: "exact", head: true })
    .like("name", `${MARCA}%`);
  check("6. limpieza: no queda nada de la prueba en dev", (count ?? 0) === 0, `quedan ${count}`);

  const fallan = filas.filter((f) => !f.pasa).length;
  console.log(`\n${filas.length - fallan}/${filas.length} pasan.`);
  process.exit(fallan ? 1 : 0);
}
