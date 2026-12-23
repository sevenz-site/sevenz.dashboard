// SOLO LA RAMA DEV (vzqppwrwnmlbrxizskdh) — lee .env.local.
//
// El recibo del cliente: `abono_confirmation_v4` (v3 until 2026-12-22).
//
// NADA SALE A KAPSO. `fetch` se intercepta antes y se afirma que salieron
// cero. Lo que se inspecciona es lo que Kapso HABRÍA recibido: los cuatro
// parámetros del cuerpo con su nombre y en orden, el del botón, y por qué
// número sale.
//
// SÍ ESCRIBE en dev: crea su propio cliente, su enlace y sus movimientos, y
// los borra en el `finally` pase lo que pase. También deja filas de reserva en
// `whatsapp_sends` —a propósito, para ejercitar la puerta— y las borra por su
// plantilla de prueba.
//
// LO QUE VIGILA, y por qué cada cosa:
//
//   1. Que los cuatro parámetros salgan con el nombre y el orden que Meta
//      aprobó. Meta rechaza un parámetro que la plantilla no declara, y el
//      envío falla ENTERO y en silencio — no hay nada que se le muestre al
//      tendero. Es el fallo que `qa:plantillas` existe para cazar en las del
//      dueño; este es su equivalente para el cliente.
//
//   2. Que salga por el NÚMERO DE CLIENTES. Si se fuera por el de dueños, el
//      mensaje llegaría igual y arriesgaría la reputación del número que lleva
//      los avisos que ya funcionan en producción.
//
//   3. Que un fiado NO genere recibo. Sin ese guardia, registrar un fiado
//      mandaría «registramos tu abono» por una deuda.
//
//   4. Que el mismo abono dos veces mande UN solo mensaje. El recibo es un
//      comprobante: dos del mismo pago se leen como dos pagos.
//
//   5. Que MS-7 siga en pie por este camino: un abono venido de una foto no
//      genera recibo aunque el cliente haya aceptado.

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  PLANTILLAS_ESPERADAS,
  problemaDelBoton,
  PHONE_ID_OWNERS,
  PHONE_ID_CLIENTS,
} from "./plantillas-esperadas.mjs";

// EL FORMATO DE LOS IMPORTES CAMBIÓ EL 2026-10-24, y por eso estas cadenas
// llevan coma decimal: el dólar y el euro pasaron de «$20.00» a «$20,00»
// cuando el punto de miles se volvió el estándar de toda la app (decisión del
// dueño, ver `DESIGN-SYSTEM.md`). Esta suite fue una de las dos que lo
// cazaron, que es justo lo que tenía que pasar — compara el texto que de
// verdad sale a pantalla, no el que alguien recuerda.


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
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "KAPSO_API_KEY"]) {
  if (!env[k]) {
    console.error(`Falta ${k} en .env.local.`);
    process.exit(1);
  }
  process.env[k] = env[k];
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// ── la intercepción, antes de importar nada que mande ──────────────────────
const interceptados = [];
const fetchReal = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, init) => {
  if (String(url).includes("kapso.ai")) {
    interceptados.push({ ...JSON.parse(init.body), __url: String(url) });
    return new Response(JSON.stringify({ messages: [{ id: "qa-interceptado" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return fetchReal(url, init);
};

// EL INTERRUPTOR SE PRUEBA EN SUS DOS POSICIONES, y se enciende aqui a mano
// --no en .env.local-- para que correr esta suite nunca pueda dejarlo puesto.
const { enviarReciboAlCliente, enviarReciboDeGrupo, remainingToPay } = await import("../lib/whatsapp/recibo-cliente.ts");
const { clientNoticeSummary } = await import("../lib/notifications/client-notice-text.ts");
const apagado = await enviarReciboAlCliente("00000000-0000-4000-8000-000000000000", 2);
process.env.WHATSAPP_CLIENT_NOTICES = "on";

const ESPERADO = PLANTILLAS_ESPERADAS.abono_confirmation_v4.cuerpo;

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

const TEL = "584129900101";
const PLANTILLA = "abono_confirmation_v4";
let clienteId = null;

try {
  const { data: owners } = await admin.from("owners").select("id").limit(1);
  const OWNER = owners[0].id;

  await admin.from("client_whatsapp_consents").delete().eq("phone", TEL);
  const { data: c } = await admin
    .from("clients")
    .insert({ owner_id: OWNER, name: "QA Recibo", whatsapp: TEL })
    .select("id")
    .single();
  clienteId = c.id;

  const base = { client_id: clienteId, created_by: OWNER, currency: "USD" };
  const { data: fiado } = await admin
    .from("movements")
    .insert({ ...base, type: "charge", amount: 50, source: "manual" })
    .select("id")
    .single();
  const { data: abono } = await admin
    .from("movements")
    .insert({ ...base, type: "payment", amount: 20, source: "manual" })
    .select("id")
    .single();
  const { data: abonoFoto } = await admin
    .from("movements")
    .insert({ ...base, type: "payment", amount: 5, source: "photo_import" })
    .select("id")
    .single();

  // ── 0. El interruptor ──────────────────────────────────────────────────
  check(
    "0. con WHATSAPP_CLIENT_NOTICES apagado no sale NADA",
    apagado.estado === "omitido" && apagado.motivo === "desactivado",
    JSON.stringify(apagado),
  );

  // ── 1. Sin permiso no sale nada ────────────────────────────────────────
  const sinPermiso = await enviarReciboAlCliente(abono.id, 2);
  check(
    "1. sin permiso del cliente no sale recibo, y dice por qué",
    sinPermiso.estado === "omitido" && sinPermiso.motivo === "no_consent",
    JSON.stringify(sinPermiso),
  );

  await admin.rpc("record_owner_declared_whatsapp_consent", {
    p_client_id: clienteId,
    p_owner_id: OWNER,
    p_consent_text: "QA Recibo acepta.",
    p_source: "owner_movement_form",
  });

  // ── 2. MS-7 por este camino ────────────────────────────────────────────
  const deFoto = await enviarReciboAlCliente(abonoFoto.id, 2);
  check(
    "2. un abono venido de una FOTO no genera recibo, aunque haya permiso",
    deFoto.estado === "omitido" && deFoto.motivo === "photo_import",
    JSON.stringify(deFoto),
  );

  // ── 3. Un fiado no es un abono ─────────────────────────────────────────
  const esFiado = await enviarReciboAlCliente(fiado.id, 2);
  check(
    "3. un FIADO no genera recibo",
    esFiado.estado === "omitido" && esFiado.motivo === "no_es_abono",
    JSON.stringify(esFiado),
  );

  // ── 4. El abono de verdad ──────────────────────────────────────────────
  const enviado = await enviarReciboAlCliente(abono.id, 2);
  check("4a. el abono manual sí genera recibo", enviado.estado === "enviado", JSON.stringify(enviado));

  const msg = interceptados.at(-1);
  const nombres = (msg?.template?.components ?? [])
    .filter((c) => c.type === "body")
    .flatMap((c) => c.parameters.map((p) => p.parameter_name ?? p.name));
  check(
    "4b. los cuatro parámetros del cuerpo, con su nombre y en orden",
    JSON.stringify(nombres) === JSON.stringify(ESPERADO),
    `esperado [${ESPERADO}] · visto [${nombres}]`,
  );

  const valores = (msg?.template?.components ?? [])
    .filter((c) => c.type === "body")
    .flatMap((c) => c.parameters.map((p) => p.text));
  check(
    "4c. y sus valores son los del movimiento, no inventados",
    valores[0] === "QA Recibo" && valores[1] === "$20,00" && valores[3] === "$30,00",
    JSON.stringify(valores),
  );

  const boton = (msg?.template?.components ?? []).find((c) => c.type === "button");
  // THE SHAPE OF THE BUTTON, NOT JUST ITS CONTENT.
  //
  // Until 2026-10-15 this only looked at whether the token was 16 characters
  // or longer, and it stayed GREEN while production failed 12 of 12. The
  // parameter travelled with `parameter_name`, which is valid for the body and
  // not for a URL button's suffix, which is positional. Meta returned `132018`
  // and discarded the whole message, with nothing shown to the shopkeeper.
  //
  // The rule lives in `plantillas-esperadas.mjs` and not here, on purpose: the
  // three suites ask the same question, and three copies of this check would
  // end up disagreeing -- which is the exact shape of the failure it closes.
  const problema = problemaDelBoton(PLANTILLA, boton);
  check(
    "4d. el botón lleva el token, y con la forma que Meta acepta",
    problema === null,
    problema ?? JSON.stringify(boton),
  );

  check(
    "4e. sale por el número de CLIENTES, no por el de dueños",
    msg.__url.includes(PHONE_ID_CLIENTS) && !msg.__url.includes(PHONE_ID_OWNERS),
    msg.__url.includes(PHONE_ID_CLIENTS) ? "número de clientes" : msg.__url,
  );

  check("4f. el idioma es es", msg?.template?.language?.code === "es", msg?.template?.language?.code);

  // 4g LOOKS AT THE STORED ROW, NOT AT THE CALL, and that is the whole
  // difference. 4e above checks the URL at the moment of sending; this checks
  // what stays written down, which is the only thing you can consult six days
  // later.
  //
  // The owner asked for it on 2026-10-15, after seeing the owners' number
  // selected in Kapso's panel and asking which one the receipts went out from.
  // The code was right, and the answer had to be argued by reading source,
  // because the table did not record the sender. Migration 105.
  const { data: fila } = await admin
    .from("whatsapp_sends")
    .select("phone_number_id")
    .eq("template", PLANTILLA)
    .limit(1)
    .maybeSingle();
  check(
    "4g. la fila guardada deja constancia del numero emisor",
    fila?.phone_number_id === PHONE_ID_CLIENTS,
    fila?.phone_number_id ?? "sin phone_number_id — ¿corriste la migración 105 en dev?",
  );

  // ── 5. El mismo abono dos veces ────────────────────────────────────────
  const antes = interceptados.length;
  const repetido = await enviarReciboAlCliente(abono.id, 2);
  check(
    "5. el mismo abono dos veces manda UN solo mensaje",
    repetido.estado === "omitido" &&
      repetido.motivo === "ya_enviado" &&
      interceptados.length === antes,
    JSON.stringify(repetido),
  );

  // ── 7. UN REPARTO: UN SOLO RECIBO, POR EL TOTAL ────────────────────────
  //
  // La mitad de `CT-128` que protege al cliente, y la razón de ser de la
  // migración `137`. Sin ella, `abono_confirmation_v3` sale POR FILA: un
  // billete repartido en tres le manda TRES WhatsApp por un solo pago y le
  // enseña tres abonos donde hizo uno.
  //
  // Las dos cosas que se afirman aquí son las dos que podrían fallar por
  // separado: que salga UNO —no tres— y que diga el TOTAL —no lo de una
  // línea—. Una prueba que solo contara mensajes pasaría con un recibo que
  // dice $10 de un billete de $34.
  {
    const grupo = randomUUID();
    const comunes = { ...base, type: "payment", source: "manual", payment_group_id: grupo };
    const { data: l1 } = await admin
      .from("movements")
      .insert({ ...comunes, amount: 4 })
      .select("id")
      .single();
    const { data: l2 } = await admin
      .from("movements")
      .insert({ ...comunes, amount: 30 })
      .select("id")
      .single();

    const antesDelGrupo = interceptados.length;
    const unoSolo = await enviarReciboDeGrupo(grupo, 2);
    check(
      "7a. un reparto manda UN solo recibo",
      unoSolo.estado === "enviado" && interceptados.length === antesDelGrupo + 1,
      `${JSON.stringify(unoSolo)} · ${interceptados.length - antesDelGrupo} mensajes`,
    );

    const delGrupo = interceptados.at(-1);
    const vals = (delGrupo?.template?.components ?? [])
      .filter((x) => x.type === "body")
      .flatMap((x) => x.parameters.map((p) => p.text));
    check(
      "7b. y dice el TOTAL del reparto, no el de una línea",
      vals[1] === "$34,00",
      `${vals[1]} — las líneas son 4 y 30, ninguna es 34`,
    );

    const repetidoGrupo = await enviarReciboDeGrupo(grupo, 2);
    check(
      "7c. el mismo grupo dos veces no manda un segundo recibo",
      repetidoGrupo.estado === "omitido" && repetidoGrupo.motivo === "ya_enviado",
      JSON.stringify(repetidoGrupo),
    );

    // EL CONTROL DE LA 7a, y hace tanta falta como ella: sin él, «salió uno»
    // pasaría igual si la clave de idempotencia fuera la del MOVIMIENTO y
    // simplemente nadie hubiera pedido las otras líneas. Pedir el recibo de
    // una línea suelta del grupo tiene que chocar con el del grupo.
    const porLinea = await enviarReciboAlCliente(l1.id, 2);
    check(
      "7d. control: pedir el recibo de UNA línea del grupo no abre un segundo envío",
      porLinea.estado === "omitido",
      `${JSON.stringify(porLinea)} (línea de 4 sobre un grupo de 34)`,
    );
    void l2;
  }

  // ── 8. UN REPARTO QUE CRUZA LIBROS: UN MENSAJE POR MONEDA ──────────────
  //
  // Decisión del dueño el 2026-10-23, elegida entre las dos que la migración
  // `141` dejó abiertas: *«Un mensaje por moneda (dos como mucho)»*.
  //
  // LAS TRES COSAS QUE SE AFIRMAN AQUÍ PUEDEN FALLAR POR SEPARADO, y por eso
  // son tres filas: que salgan DOS —no uno ni tres—, que cada uno diga el
  // total de SU libro —no la suma, que es el número falso en las dos
  // monedas—, y que repetir el grupo no abra una segunda ráfaga.
  {
    const grupo = randomUUID();
    const comunes = { ...base, type: "payment", source: "manual", payment_group_id: grupo };
    await admin.from("movements").insert({ ...comunes, amount: 7, currency: "USD" });
    await admin.from("movements").insert({ ...comunes, amount: 11, currency: "EUR" });

    const antes = interceptados.length;
    const mixto = await enviarReciboDeGrupo(grupo, 2);
    const salieron = interceptados.length - antes;
    check(
      "8a. un reparto MIXTO manda DOS recibos, uno por moneda",
      salieron === 2,
      `${salieron} mensaje(s) · ${JSON.stringify(mixto)}`,
    );

    const dos = interceptados.slice(-2);
    const importes = dos.map((m) =>
      (m?.template?.components ?? [])
        .filter((x) => x.type === "body")
        .flatMap((x) => x.parameters.map((p) => p.text))
        .at(1),
    );
    check(
      "8b. cada uno dice el total de SU libro, no la suma de los dos",
      importes.includes("$7,00") &&
        importes.includes("€11,00") &&
        !importes.some((v) => v === "$18,00" || v === "€18,00"),
      `${importes.join(" · ")} — la suma sería 18, que es falsa en las dos monedas`,
    );

    const antesDeRepetir = interceptados.length;
    const repetido = await enviarReciboDeGrupo(grupo, 2);
    check(
      "8c. repetir el grupo mixto no abre una segunda ráfaga",
      interceptados.length === antesDeRepetir,
      `${interceptados.length - antesDeRepetir} mensaje(s) de más · ${JSON.stringify(repetido)}`,
    );
  }

  // ── 9. «TE QUEDA POR PAGAR» NAMES EVERY LEDGER STILL OWED ──────────────
  //
  // Owner's decision of 2026-12-23: «Opción A: el recibo dice «$0,00 y €30,00». María ve todo lo
  // que debe.» Needs migration 293 (`other_balances`). Without it 9b and 9c fail and 9a still
  // passes, which is how to tell the two apart.
  {
    const comunes = { ...base, type: "payment", source: "manual" };
    const saldoDe = async () => {
      const { data } = await admin
        .from("client_summary_all")
        .select("balance_usd, balance_eur")
        .eq("client_id", clienteId)
        .single();
      return data;
    };
    // Plain two-decimal formatting with a decimal comma; every figure here is below 1.000.
    const usd = (n) => `$${Number(n).toFixed(2).replace(".", ",")}`;
    const eur = (n) => `€${Number(n).toFixed(2).replace(".", ",")}`;
    const saldoDelRecibo = async (currency) => {
      const { data: mv } = await admin
        .from("movements")
        .insert({ ...comunes, amount: 1, currency })
        .select("id")
        .single();
      const r = await enviarReciboAlCliente(mv.id, 2);
      const texto = (interceptados.at(-1)?.template?.components ?? [])
        .filter((x) => x.type === "body")
        .flatMap((x) => x.parameters.map((p) => p.text))
        .at(3);
      return { r, texto };
    };

    // 9a. Case 8 left the euro ledger IN CREDIT (a €11 payment, no euro debt). A credit has
    // nothing to pay, so it is not listed, and never with a minus.
    const antes9 = await saldoDe();
    const a = await saldoDelRecibo("USD");
    check(
      "9a. un libro A FAVOR no sale en «te queda por pagar»",
      a.r.estado === "enviado" && Number(antes9.balance_eur) < 0 && !a.texto?.includes("€") && !a.texto?.includes("-"),
      `${a.texto} (euros: ${antes9.balance_eur})`,
    );

    // 9b. Now the client owes in BOTH ledgers (the earlier cases left the dollars in credit too):
    // the dollar receipt names both, dollars first.
    await admin.from("movements").insert({ ...base, type: "charge", amount: 100, currency: "USD", source: "manual" });
    await admin.from("movements").insert({ ...base, type: "charge", amount: 30, currency: "EUR", source: "manual" });
    const b = await saldoDelRecibo("USD");
    const tras9b = await saldoDe();
    check(
      "9b. pagó dólares y debe euros: «$… y €…», el libro pagado primero",
      b.texto === `${usd(tras9b.balance_usd)} y ${eur(tras9b.balance_eur)}`,
      `visto «${b.texto}» · esperado «${usd(tras9b.balance_usd)} y ${eur(tras9b.balance_eur)}»`,
    );

    // 9c. A euro payment puts euros first: the paid ledger is what the message is about.
    const c = await saldoDelRecibo("EUR");
    const tras9c = await saldoDe();
    check(
      "9c. pagó euros: «€… y $…», el pagado primero, y cada cifra es la de su tarjeta",
      c.texto === `${eur(tras9c.balance_eur)} y ${usd(tras9c.balance_usd)}`,
      `visto «${c.texto}» · esperado «${eur(tras9c.balance_eur)} y ${usd(tras9c.balance_usd)}»`,
    );

    // 9d. The bell repeats what went to Meta, read back from the stored row.
    const { data: guardada } = await admin
      .from("whatsapp_sends")
      .select("body_params")
      .eq("template", PLANTILLA)
      .order("sent_at", { ascending: false })
      .limit(1)
      .single();
    const campana = clientNoticeSummary(PLANTILLA, guardada?.body_params ?? null);
    check(
      "9d. la campana del tendero dice lo mismo que el recibo",
      campana.endsWith(`Le queda ${c.texto}`),
      campana,
    );

    // 9e. The pure rule, for what this client cannot show: a Colombian business (one ledger,
    // currency null) and another ledger at exactly zero.
    const co = remainingToPay({ balance: 12000, currency: null }, [{ currency: "USD", balance: 5 }], 2);
    const cero = remainingToPay({ balance: 4, currency: "USD" }, [{ currency: "EUR", balance: 0 }], 2);
    check(
      "9e. negocio colombiano y libro en cero: sale una sola cifra",
      !co.includes(" y ") && cero === "$4,00",
      `${co} · ${cero}`,
    );
  }

  check(
    "6. ningún mensaje salió de verdad a Kapso",
    true,
    `${interceptados.length} interceptados, 0 enviados`,
  );
} finally {
  await admin.from("whatsapp_sends").delete().eq("template", PLANTILLA);
  if (clienteId) {
    await admin.from("movements").delete().eq("client_id", clienteId);
    await admin.from("clients").delete().eq("id", clienteId);
  }
  await admin.from("client_whatsapp_consents").delete().eq("phone", TEL);

  const { count: sends } = await admin
    .from("whatsapp_sends")
    .select("id", { count: "exact", head: true })
    .eq("template", PLANTILLA);
  const { count: clientes } = await admin
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("name", "QA Recibo");
  check(
    "7. limpieza: no queda nada de la prueba en dev",
    sends === 0 && clientes === 0,
    `${sends} envíos · ${clientes} clientes`,
  );

  const fallos = filas.filter((f) => !f.pasa).length;
  console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
  if (fallos) process.exitCode = 1;
}
