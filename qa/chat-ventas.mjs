// THE SALES CHAT BY WHATSAPP (MS-58): what comes in, what goes out.
//
// DEV ONLY (vzqppwrwnmlbrxizskdh), and NOTHING LEAVES: Kapso, Gemini and Mixpanel are answered
// here, before the network. The suite runs the real `handleInbound` against the dev database,
// with throw-away businesses on the reserved .test domain, and removes them at the end.
//
// WHY THE MODEL IS FAKED. The chat's promise is that the model only CLASSIFIES and the server
// writes every figure (lib/sales-chat/understand.ts). Feeding it fixed answers is how a suite
// checks that promise: whatever the model says, the reply's numbers come from the close.
// The real model is tried by hand in the sandbox, not here.
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
process.env.KAPSO_API_KEY = "qa-sin-clave";
process.env.KAPSO_SANDBOX_PHONE_NUMBER_ID = "qa-sandbox";
process.env.GEMINI_CHAT_API_KEY = "qa-clave-falsa-de-gemini-con-mas-de-treinta";
process.env.NEXT_PUBLIC_MIXPANEL_TOKEN = "";

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${pasa || !detalle ? "" : `  — ${detalle}`}`);
};

// ── Everything outside the database stops here.
const fetchReal = globalThis.fetch;
let enviados = [];
let kapsoCaido = false;
let geminiLlamadas = 0;
let geminiRespuesta = null; // an object to return as the model's JSON, or "caido"
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.kapso.ai")) {
    enviados.push({ url: u, body: JSON.parse(init.body) });
    return kapsoCaido
      ? new Response("boom", { status: 500 })
      : new Response(JSON.stringify({ messages: [{ id: "wamid.qa" }] }), { status: 200 });
  }
  if (u.includes("generativelanguage.googleapis.com")) {
    geminiLlamadas += 1;
    if (geminiRespuesta === "caido") return new Response("no", { status: 503 });
    const text = JSON.stringify(geminiRespuesta ?? { tipo: "otro" });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  }
  if (u.includes("mixpanel")) return new Response("1", { status: 200 });
  return fetchReal(url, init);
};

const { handleInbound } = await import("../lib/sales-chat/handle.ts");
const { validSignature, parseInbound } = await import("../lib/sales-chat/webhook.ts");
const T = await import("../lib/sales-chat/text.ts");
const { validarIntencion, intencionSinModelo } = await import("../lib/sales-chat/understand.ts");
const N = await import("../lib/sales-chat/business.ts");
const { answerBusinessQuestion, BUSINESS_TYPES } = await import("../lib/sales-chat/business-answer.ts");
const { helpAnswer, HELP_TOPICS } = await import("../lib/sales-chat/help.ts");
const P = await import("../lib/sales-chat/business-products.ts");

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sufijo = Date.now().toString(36);
const numero = () => `58999${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;

const creados = [];
async function negocio(nombre, whatsapp) {
  const email = `qa-chat-${sufijo}-${creados.length}@sevenz-qa.test`;
  const { data: u, error } = await admin.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { business_name: nombre, country: "VE", first_name: "QA", last_name: "Chat" },
  });
  if (error) throw new Error(`createUser: ${error.message}`);
  creados.push(u.user.id);
  const { error: e2 } = await admin.from("owners").update({ whatsapp, business_name: nombre }).eq("id", u.user.id);
  if (e2) throw new Error(`owners: ${e2.message}`);
  return u.user.id;
}

let n = 0;
const msg = (from, extra = {}) => ({
  wamid: `wamid.qa.${sufijo}.${++n}`, from, phoneNumberId: "qa-sandbox", text: "", buttonId: null, unsupported: false, ...extra,
});
const ultimo = () => enviados.at(-1)?.body;
const cuerpoDe = (b) => b?.text?.body ?? b?.interactive?.body?.text ?? "";
// D80 (2026-12-28): a counted answer ends with the questions left. `respuesta` is the answer without
// that line, `quedanEn` the count it states (null when the line is missing).
const PIE_D80 = /\n\n(?:Te quedan? (\d+) consultas? por hoy en WhatsApp\.|Esta fue tu última consulta de hoy por WhatsApp\.) En el asistente de Sevenz puedes preguntar mucho más\.$/;
const respuesta = (b) => cuerpoDe(b).replace(PIE_D80, "");
const quedanEn = (b) => {
  const m = PIE_D80.exec(cuerpoDe(b));
  return m ? Number(m[1] ?? 0) : null;
};

try {
  // ── 1. Pure pieces.
  const raw = JSON.stringify({ hola: 1 });
  const firma = createHmac("sha256", "s3cr3t").update(raw).digest("hex");
  check("1a firma válida", validSignature(raw, firma, "s3cr3t"));
  check("1b firma de otro cuerpo", !validSignature(raw + " ", firma, "s3cr3t"));
  check("1c sin firma o sin secreto", !validSignature(raw, null, "s3cr3t") && !validSignature(raw, firma, ""));

  const base = { phone_number_id: "qa-sandbox", conversation: { phone_number: "584140000000" } };
  const p1 = parseInbound({ ...base, message: { id: "w1", from: "584140000000", type: "text", text: { body: "hola" }, kapso: { direction: "inbound" } } });
  check("1d texto", p1.length === 1 && p1[0].text === "hola" && p1[0].from === "584140000000");
  const p2 = parseInbound({ batch: true, data: [
    { ...base, message: { id: "w2", from: "584140000000", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "greeting_yes", title: "Sí, mándamelo" } } } },
    { ...base, message: { id: "w3", from: "584140000000", type: "button", button: { payload: "stop_greeting", text: "Detener recordatorio" } } },
    { ...base, message: { id: "w4", from: "584140000000", type: "audio", audio: { id: "x" } } },
    { ...base, message: { id: "w5", to: "584140000000", type: "text", text: { body: "eco" }, kapso: { direction: "outbound" } } },
  ] });
  check("1e lote: botón, respuesta de plantilla y audio; lo saliente no",
    p2.length === 3 && p2[0].buttonId === "greeting_yes" && p2[1].buttonId === "stop_greeting" && p2[2].unsupported);

  check("1f venta sin nada es intención", validarIntencion({ tipo: "venta", venta: { productos: [] } })?.tipo === "intencion_venta");
  check("1g forma inválida se descarta", validarIntencion({ tipo: "hackear" }) === null);
  check("1h sin modelo: «¿cuánto vendí ayer?»", JSON.stringify(intencionSinModelo("¿Cuánto vendí ayer?")) === JSON.stringify({ tipo: "consulta", periodo: "ayer" }));
  check("1i sin modelo: «vendí 2 harinas» abre el formulario vacío", intencionSinModelo("vendí 2 harinas").tipo === "intencion_venta");
  {
    // 2026-12-31: con el modelo caído, una venta contada con «fié», «se llevó» o «aparté» recibía la ayuda.
    const ventas = ["le fié unas vans old skool a Ender en 70, me pagó 5.000 bs por pago móvil", "Ender se llevó unas vans en 70", "me compró 2 harinas en 3$", "le aparté unas botas a Mariela en 50, me dio 10", "fie una gorra a Mariela en 25"];
    const malas = ventas.filter((m) => intencionSinModelo(m).tipo !== "intencion_venta");
    check("1i' sin modelo: una venta contada con «fié», «se llevó», «me compró» o «aparté» no recibe la ayuda", malas.length === 0, malas);
    const preguntas = ["¿cuántos apartados tengo?", "¿quién se llevó fiado más?", "¿cuánto me compró Ender?"];
    const mal2 = preguntas.filter((m) => intencionSinModelo(m).tipo === "intencion_venta");
    check("1i'' sin modelo: una pregunta no se toma por venta", mal2.length === 0, mal2.map((m) => [m, intencionSinModelo(m)]));
  }
  check("1j C4 lista los dos negocios", T.preguntaNegocio(["Bodega Pedro", "Zapatería Pedro"]).includes("dos negocios") && T.preguntaNegocio(["A", "B"]).includes("2. B"));
  const hora = T.horaDelNegocio(new Date("2026-12-28T19:42:00Z"), "VE");
  check("1k hora del negocio «3:42 p. m.»", hora === "3:42 p. m.", hora);
  const cierre = { libros: { USD: { ventas: 12, vendido: 940, ganancia: 260.5, conCosto: 12 }, EUR: { ventas: 2, vendido: 30, ganancia: 8, conCosto: 2 } }, completo: true };
  const c2 = T.respuestaConsulta({ periodo: "hoy", cierre, country: "VE", now: new Date("2026-12-28T19:42:00Z"), usdEur: 2 });
  check("1l C2 al pie de la letra", c2 === "Hasta las 3:42 p. m.:\n• 12 ventas por $940,00 y 2 ventas por €30,00.\n• Ganancia: $260,50 y €8,00.", JSON.stringify(c2));
  const sinCosto = T.respuestaConsulta({ periodo: "hoy", cierre: { ...cierre, completo: false }, country: "VE", now: new Date(), usdEur: 2 });
  check("1m sin costo suficiente, sin ganancia", !sinCosto.includes("Ganancia"));

  // ── 1b. D78-D80, the whole business (part 1): pure answers over fixed rows.
  const filaCliente = (o) => ({ client_id: o.id, name: o.name, balance: 0, balance_usd: 0, balance_eur: 0, is_flagged: false, days_since_payment: 0, ...o });
  const tasa = { rateMode: "BCV_AUTO", effectiveRate: { usd: 500, eur: 550 } };
  const negocioVE = {
    country: "VE",
    walkInId: "m",
    rate: tasa,
    clients: [
      filaCliente({ id: "p", name: "Pedro Pérez", balance_usd: 20, balance_eur: 5 }),
      filaCliente({ id: "pa", name: "Paola Pedroza", balance_usd: -3 }),
      filaCliente({ id: "y", name: "Yolimar Rojas", balance_usd: 50, is_flagged: true }),
      filaCliente({ id: "s", name: "Sofía Díaz", balance_eur: 30, days_since_payment: 40, worst_unpaid_charge_at_eur: "2026-11-01T00:00:00Z", worst_unpaid_charge_plazo_dias_eur: 7, worst_unpaid_charge_due_at_eur: "2026-11-08T00:00:00Z", overdue_charge_count_eur: 1, worst_unpaid_charge_at_usd: null }),
      filaCliente({ id: "m", name: "Mostrador", balance_usd: 0 }),
    ],
  };
  const catalogoFijo = [{ id: "h1", nombre: "Harina de maíz 1 kg", cantidad: 14, detal: { amount: 1.6, currency: "USD" }, mayor: null }];
  const porCobrar = N.totalOwedAnswer(negocioVE, 2);
  check("1n por cobrar: cada libro con sus clientes, la mala paga cuenta", porCobrar === "Por cobrar hoy:\n• $70,00 entre 2 clientes.\n• €35,00 entre 2 clientes.", JSON.stringify(porCobrar));
  check("1o nadie debe", N.totalOwedAnswer({ ...negocioVE, clients: [] }, 2) === "Hoy nadie te debe nada.");
  const pedro = N.clientDebtAnswer(negocioVE, "pedro perez", 2);
  check("1p deuda de un cliente, sin acentos", pedro === "Pedro Pérez te debe $20,00 y €5,00.", pedro);
  const varios = N.clientDebtAnswer(negocioVE, "pedr", 2);
  check("1q varios con el nombre: los dos, y el saldo a favor sin menos", varios.includes("2 clientes") && varios.includes("Paola Pedroza tiene $3,00 a favor") && !varios.includes("-$"), varios);
  check("1r nadie con ese nombre (otro negocio)", N.clientDebtAnswer(negocioVE, "Bodega Pepe", 2) === "No tienes ningún cliente que se llame «Bodega Pepe».");
  const top = N.topDebtorsAnswer(negocioVE, 2);
  check("1s quién debe más: por la cifra combinada, sin la mala paga", top.startsWith("Los que más te deben") && top.indexOf("Sofía") < top.indexOf("Pedro") && !top.includes("Yolimar"), top);
  const venc = N.overdueAnswer(negocioVE, 2);
  check("1t vencidos: Sofía, con su estado", venc.startsWith("Con el plazo vencido: 1 cliente.") && venc.includes("Sofía Díaz: €30,00"), venc);
  check("1u tasa: la del BCV, con 4 decimales", N.rateAnswer(negocioVE) === "La tasa del BCV:\n• $1 = Bs. 500,0000.\n• €1 = Bs. 550,0000.", N.rateAnswer(negocioVE));
  check("1v tasa en Colombia", N.rateAnswer({ ...negocioVE, country: "CO" }).includes("pesos"));
  const desglose = N.breakdownAnswer("Esta semana:", { ventas: { USD: 3.6 }, abonos: { USD: 1.05 }, fiados: { USD: 2.55 }, devoluciones: { USD: 0 } }, "VE", 2);
  check("1w desglose del cierre, sin la fila en cero", desglose === "Esta semana:\n• De contado: $3,60.\n• Abonos: $1,05.\n• Fiados: $2,55.", desglose);
  const abono = HELP_TOPICS.find((t) => t.slug === "registrar-un-abono");
  const ayuda = helpAnswer("registrar-un-abono");
  check("1x ayuda: los pasos de la Ayuda, tal cual, y su enlace", !!abono && ayuda.includes(abono.pasos[0].replace(/\[\[(.+?)\]\]/g, "«$1»")) && ayuda.endsWith("https://sevenz.site/ayuda/registrar-un-abono"), ayuda.slice(0, 200));
  check("1y ayuda: un tema que no existe no se inventa", helpAnswer("como-hackear").includes("prefiero no inventarte") && validarIntencion({ tipo: "ayuda", tema_de_ayuda: "como-hackear" })?.tema === null);
  check("1z «deuda_cliente» sin nombre es el total", validarIntencion({ tipo: "deuda_cliente", cliente_buscado: "" })?.tipo === "por_cobrar");
  let leyo = false;
  const sinPermiso = await answerBusinessQuestion({ tipo: "por_cobrar" }, {
    country: "VE", now: new Date(), usdEur: 2, allows: () => false,
    rows: async () => { leyo = true; return negocioVE; }, sales: async () => "",
  });
  check("1aa D79: sin el permiso, lo dice y no lee nada, y sin botón", sinPermiso.fuente === null && sinPermiso.texto === "No tienes el permiso «Ver el capital por cobrar» para ver eso. Pídeselo al dueño del negocio." && !leyo, JSON.stringify(sinPermiso));
  const conPermiso = await answerBusinessQuestion({ tipo: "tasa" }, {
    country: "VE", now: new Date(), usdEur: 2, allows: () => false, rows: async () => negocioVE, sales: async () => "",
  });
  check("1ab D79: la tasa no pide permiso", conPermiso.texto.startsWith("La tasa del BCV"), JSON.stringify(conPermiso));

  // ── 1b'. 2026-12-29: «más de 30 días sin pagar» is the days, not the term, and every answer
  // carries the button to its source (the owner's hard rule).
  const sinPagarQ = intencionSinModelo("¿Cuántos clientes tienen más de 30 días sin pagar?");
  check("1au sin modelo: «más de 30 días sin pagar» no es «vencidos»", sinPagarQ.tipo === "sin_pagar" && sinPagarQ.dias === 30, JSON.stringify(sinPagarQ));
  check("1av sin modelo: «45 días sin abonar» lee 45; sin número, 30", intencionSinModelo("quién lleva 45 días sin abonar").dias === 45 && intencionSinModelo("quién no me paga").dias === 30);
  check("1aw los días del modelo van de 1 a 365", validarIntencion({ tipo: "sin_pagar", dias: 999 })?.dias === 365 && validarIntencion({ tipo: "sin_pagar", dias: null })?.dias === 30 && validarIntencion({ tipo: "sin_pagar", dias: 0 })?.dias === 1);
  const morosos = {
    ...negocioVE,
    clients: [
      filaCliente({ id: "p", name: "Pedro Pérez", balance_usd: 20, days_since_payment: 10 }),
      filaCliente({ id: "pa", name: "Paola Pedroza", balance_usd: -3, days_since_payment: 90 }),
      filaCliente({ id: "y", name: "Yolimar Rojas", balance_usd: 50, is_flagged: true, days_since_payment: 45 }),
      filaCliente({ id: "s", name: "Sofía Díaz", balance_eur: 30, days_since_payment: 62 }),
      filaCliente({ id: "a", name: "Ana Gil", balance_usd: 8, days_since_payment: 30 }),
      filaCliente({ id: "m", name: "Mostrador", balance_usd: 4, days_since_payment: 400 }),
    ],
  };
  const sp = N.unpaidDaysAnswer(morosos, 30, 2);
  check("1ax sin pagar: todos los que deben, con o sin plazo, la mala paga incluida, el que más lleva primero", sp === "Con más de 30 días sin pagar: 2 clientes.\n• Sofía Díaz: €30,00 (62 días sin pagar).\n• Yolimar Rojas: $50,00 (45 días sin pagar).", sp);
  check("1ay sin pagar: el saldo a favor, el de 30 justos y el Mostrador no entran", !sp.includes("Paola") && !sp.includes("Ana") && !sp.includes("Mostrador"));
  check("1az sin pagar: nadie", N.unpaidDaysAnswer(morosos, 100, 2) === "Ningún cliente que te deba lleva más de 100 días sin pagar.");
  const muchos = { ...negocioVE, clients: Array.from({ length: 8 }, (_, i) => filaCliente({ id: `c${i}`, name: `Cliente ${i}`, balance_usd: 5, days_since_payment: 40 + i })) };
  check("1ba sin pagar: corta en cinco y dice cuántos más", N.unpaidDaysAnswer(muchos, 30, 2).endsWith("• Y 3 clientes más.") && N.clientesDeLaLista(muchos, { tipo: "sin_pagar", dias: 30 }, 2).length === 8);
  // V16 (frame `2874:43442`): two debts to Leonardo, one already paid, one to another colleague.
  const ahoraV16 = new Date();
  const deudasFijas = [
    { id: "d1", saleId: "s1", supplierKey: "leonardo", supplierName: "Leonardo", productName: "Vans Hilary talla 38", currency: "USD", amount: 40, paidAt: null, saleAt: ahoraV16.toISOString(), href: "/x" },
    { id: "d2", saleId: "s2", supplierKey: "leonardo", supplierName: "Leonardo", productName: "Vans Old Skool", currency: "USD", amount: 40, paidAt: null, saleAt: "2026-12-27T16:00:00Z", href: "/x" },
    { id: "d3", saleId: "s3", supplierKey: "leonardo", supplierName: "Leonardo", productName: "Nike Air Force", currency: "USD", amount: 35, paidAt: "2026-12-20T16:00:00Z", saleAt: "2026-12-18T16:00:00Z", href: "/x" },
    { id: "d4", saleId: "s4", supplierKey: "carmen", supplierName: "Carmen", productName: "Gorra", currency: "EUR", amount: 12.5, paidAt: null, saleAt: "2026-12-26T16:00:00Z", href: "/x" },
  ];
  const fuentes = {
    country: "VE", now: ahoraV16, usdEur: 2, allows: () => true, negocio: null,
    rows: async () => morosos, sales: async () => "Hoy: nada.",
    breakdown: async () => ({ ventas: {}, abonos: {}, fiados: {}, devoluciones: {} }),
    products: {
      stock: async () => ({ umbral: 5, agotadas: [], porAgotarse: [] }),
      products: async () => ({ all: catalogoFijo, umbral: 5, promo: null }),
      bestSellers: async () => [], openOrders: async () => 0, layaways: async () => [],
      stockMoney: async () => ({ dinero: [], ganancia: [] }), suppliers: async () => [],
      score: async () => ({ score: 500, tier: "Sin historial", breakdown: [] }),
      debts: async () => deudasFijas,
      floor: async () => ({ costos: { h1: { amount: 1.1, currency: "USD" } }, casheaPct: null, rates: null }),
      soldOf: async () => [{ saleId: "s1", at: "2026-12-29T16:00:00Z", cantidad: 2, nota: null, href: "/transacciones/venta/s1/USD?volver=asistente" }],
    },
  };
  const PREGUNTAS = {
    consulta: { tipo: "consulta", periodo: "semana" }, cobros: { tipo: "cobros", periodo: "hoy" }, por_cobrar: { tipo: "por_cobrar" },
    deuda_cliente: { tipo: "deuda_cliente", cliente: "Pedro" }, quien_debe_mas: { tipo: "quien_debe_mas" }, vencidos: { tipo: "vencidos" },
    sin_pagar: { tipo: "sin_pagar", dias: 30 }, tasa: { tipo: "tasa" }, ayuda: { tipo: "ayuda", tema: null }, agotados: { tipo: "agotados" },
    producto: { tipo: "producto", producto: "harina de maiz" }, mas_vendidos: { tipo: "mas_vendidos", periodo: null }, pedidos: { tipo: "pedidos" },
    apartados: { tipo: "apartados", cliente: null }, capital: { tipo: "capital" }, puntaje: { tipo: "puntaje", cliente: "Pedro" }, proveedores: { tipo: "proveedores", periodo: null },
    deuda_proveedor: { tipo: "deuda_proveedor", proveedor: "Leonardo" },
    precio_minimo: { tipo: "precio_minimo", producto: "harina de maiz" },
    vendidos_producto: { tipo: "vendidos_producto", producto: "harina de maiz", detalle: null, periodo: "mes" },
  };
  const sinFuenteDe = [];
  for (const tipo of BUSINESS_TYPES) {
    const q = PREGUNTAS[tipo];
    const r = q ? await answerBusinessQuestion(q, fuentes) : null;
    const f = r?.fuente;
    const ok = !!f && !!f.titulo && f.titulo.length <= 20 && (f.tipo === "lista" || f.tipo === "ventas" || /^\/(?!\/)/.test(f.href) || f.href.startsWith("https://sevenz.site/ayuda"));
    if (!ok) sinFuenteDe.push(`${tipo}: ${JSON.stringify(r)}`);
  }
  check("1bb REGLA DURA: toda respuesta del negocio lleva su botón (≤ 20 letras, solo rutas propias o la Ayuda)", sinFuenteDe.length === 0, sinFuenteDe.join(" | "));
  const rV16 = await answerBusinessQuestion({ tipo: "deuda_proveedor", proveedor: "leonardo" }, fuentes);
  check("1bf V16 «¿cuánto le debo a Leonardo?»: el texto del frame, sin lo ya pagado", rV16?.texto === "Le debes $80,00 a Leonardo, de 2 ventas:\n• Vans Hilary talla 38, hoy: $40,00.\n• Vans Old Skool, 27 dic: $40,00.", rV16?.texto);
  check("1bg V16: su botón lleva a Proveedores › Leonardo y vuelve al asistente", rV16?.fuente?.href === "/proveedores/leonardo?volver=asistente" && rV16.fuente.titulo === "Ver proveedor", JSON.stringify(rV16?.fuente));
  const rTodos = await answerBusinessQuestion({ tipo: "deuda_proveedor", proveedor: null }, fuentes);
  check("1bh V16 sin nombre: a quién le debe, cada moneda aparte", rTodos?.texto === "Le debes a 2 proveedores:\n• Carmen: €12,50.\n• Leonardo: $80,00." && rTodos.fuente?.href === "/proveedores", rTodos?.texto);
  const rNadie = await answerBusinessQuestion({ tipo: "deuda_proveedor", proveedor: "Pedro" }, fuentes);
  check("1bi V16 a quien no le debe: lo dice, y lleva a Proveedores", rNadie?.texto.startsWith("No le debes nada a «Pedro».") && rNadie.fuente?.href === "/proveedores", rNadie?.texto);
  const rSinPermiso = await answerBusinessQuestion({ tipo: "deuda_proveedor", proveedor: "Leonardo" }, { ...fuentes, allows: (k) => k !== "catalog.costs", products: { ...fuentes.products, debts: async () => { throw new Error("no debió leer"); } } });
  check("1bj V16 sin «Ver costos y ganancia»: no lee nada y lo dice", !rSinPermiso?.fuente && /permiso/i.test(rSinPermiso?.texto ?? ""), rSinPermiso?.texto);
  // V14 (frame `2874:43371`): Vans Hilary at $75, cost $45, 4 left, Cashea at 9 % on average.
  {
    const vans = [{ id: "v1", nombre: "Vans Hilary", cantidad: 4, detal: { amount: 75, currency: "USD" }, mayor: null }];
    const hechos = (extra = {}) => ({ costos: { v1: { amount: 45, currency: "USD" } }, casheaPct: 0.09, rates: null, ...extra });
    const marco = P.floorAnswer(vans, "vans hilary", null, hechos(), 2);
    check("1bl V14 el texto del frame, al centavo ($49,46 y no $49,45)", marco === "Vans Hilary: precio $75,00, costo $45,00. Quedan 4.\n• De contado, por debajo de $45,00 pierdes.\n• Con Cashea pagas en promedio 9 % de comisión: por debajo de $49,46 pierdes.", marco);
    check("1bm V14 sin ventas con Cashea: esa línea no sale", !P.floorAnswer(vans, "vans hilary", null, hechos({ casheaPct: null }), 2).includes("Cashea"));
    const sinCosto = P.floorAnswer(vans, "vans hilary", null, hechos({ costos: { v1: null } }), 2);
    check("1bn V14 sin costo: no inventa el piso, pide el costo", sinCosto.includes("sin costo anotado") && sinCosto.includes("Anota su costo") && !sinCosto.includes("por debajo de $"), sinCosto);
    const sinCostoEmpleado = P.floorAnswer(vans, "vans hilary", null, hechos({ costos: { v1: null } }), 2, false);
    check("1by V14 sin costo, empleado sin «Editar productos»: se lo pide al dueño", sinCostoEmpleado.includes("Pídele al dueño que anote su costo"), sinCostoEmpleado);
    const rEmpleado = await answerBusinessQuestion({ tipo: "precio_minimo", producto: "vans hilary" }, { ...fuentes, allows: (k) => k !== "catalog.edit", products: { ...fuentes.products, products: async () => ({ all: vans, umbral: 5, promo: null }), floor: async () => hechos({ costos: { v1: null } }) } });
    const rConEditar = await answerBusinessQuestion({ tipo: "precio_minimo", producto: "vans hilary" }, { ...fuentes, products: { ...fuentes.products, products: async () => ({ all: vans, umbral: 5, promo: null }), floor: async () => hechos({ costos: { v1: null } }) } });
    check("1bz V14 el permiso decide quién anota el costo", rEmpleado.texto.includes("Pídele al dueño") && rConEditar.texto.includes("• Anota su costo"), [rEmpleado.texto, rConEditar.texto]);
    const euros = P.floorAnswer(vans, "vans hilary", null, hechos({ costos: { v1: { amount: 45, currency: "EUR" } } }), 2);
    check("1bo V14 costo en euros, precio en dólares: el mismo número (mismoNumero)", euros.includes("costo €45,00.") && euros.includes("por debajo de $45,00 pierdes"), euros);
    const bs = P.floorAnswer(vans, "vans hilary", null, hechos({ costos: { v1: { amount: 9500, currency: "VES" } }, casheaPct: null, rates: { usd: 950, eur: 1100 } }), 2);
    check("1bp V14 costo en bolívares: lo convierte con la tasa de hoy y lo dice", bs.includes("costo Bs. 9.500,0000 ($10,00 hoy)") && bs.includes("por debajo de $10,00 pierdes"), bs);
    const sinTasa = P.floorAnswer(vans, "vans hilary", null, hechos({ costos: { v1: { amount: 9500, currency: "VES" } }, rates: null }), 2);
    check("1bq V14 costo en bolívares sin tasa: no compara", sinTasa.includes("No puedo compararlo") && !sinTasa.includes("De contado"), sinTasa);
    const promo = P.floorAnswer(vans, "vans hilary", { name: "Fin de año", retail: { v1: 50 }, wholesale: {} }, hechos(), 2);
    check("1br V14 en promoción por debajo del costo: lo dice con el % y el precio de antes", promo.includes("• En la promoción «Fin de año» lo vendes a $37,50 (−50 %, antes $75,00): pierdes $7,50 en cada uno."), promo);
    const dos = P.floorAnswer([...vans, { id: "v2", nombre: "Vans Hilary negras", cantidad: 1, detal: null, mayor: null }], "vans", null, hechos(), 2);
    check("1bs V14 dos con el nombre: pide el nombre completo", dos.startsWith("Tienes 2 productos") && dos.endsWith("a cuánto puedes dejarlo."), dos);
    check("1bt V14 nadie con ese nombre", P.floorAnswer(vans, "gorra", null, hechos(), 2) === "No tienes ningún producto que se llame «gorra».");
    check("1bu V14 el piso redondea hacia arriba", P.floorWithCommission(45, 0.09, "USD") === 49.46 && P.floorWithCommission(10, 0, "USD") === 10);
    const fV14 = { ...fuentes, products: { ...fuentes.products, products: async () => ({ all: vans, umbral: 5, promo: null }), floor: async () => hechos() } };
    const rV14 = await answerBusinessQuestion({ tipo: "precio_minimo", producto: "vans hilary" }, fV14);
    check("1bv V14 el botón es «Ver ficha» de ese producto", rV14.fuente?.titulo === "Ver ficha" && rV14.fuente.href.includes("/productos/v1"), JSON.stringify(rV14.fuente));
    const rV14sin = await answerBusinessQuestion({ tipo: "precio_minimo", producto: "vans hilary" }, { ...fV14, allows: (k) => k !== "catalog.costs", products: { ...fV14.products, floor: async () => { throw new Error("no debió leer"); } } });
    check("1bw V14 sin «Ver costos y ganancia»: no lee el costo y lo dice", !rV14sin?.fuente && /permiso/i.test(rV14sin?.texto ?? ""), rV14sin?.texto);
    const leida = validarIntencion({ tipo: "precio_minimo", producto_buscado: "vans hilary" });
    check("1bx V14 la intención se valida con su producto", leida?.tipo === "precio_minimo" && leida.producto === "vans hilary", leida);
  }
  // V15 (frame `2874:43403`): 7 Vans Hilary sold this month, 3 of them with «Talla: 39.» in the note.
  {
    const vans = [{ id: "v1", nombre: "Vans Hilary", cantidad: 4, detal: { amount: 75, currency: "USD" }, mayor: null }];
    const venta = (id, cantidad, nota) => ({ saleId: id, at: `2026-12-${10 + Number(id.slice(1))}T16:00:00Z`, cantidad, nota, href: `/transacciones/venta/${id}/USD?volver=asistente` });
    const ventas = [venta("s1", 1, "Talla: 39."), venta("s2", 2, "Talla: 39. Color: negro."), venta("s3", 1, "Talla: 38."), venta("s4", 2, null), venta("s5", 1, "talla 390")];
    const r = P.productForDetail(vans, "vans jilary", "talla 39");
    check("1ca V15 «vans jilary» halla Vans Hilary, la talla no está en el nombre", r.tipo === "uno" && r.producto.id === "v1" && !r.enElNombre, r);
    const t = P.soldAnswer(vans[0], ventas, "talla 39", false, "mes");
    check("1cb V15 el texto del frame: 3 de 7, leída de la nota", t === "Este mes vendiste 3 Vans Hilary talla 39, de 7 Vans Hilary en total. La talla la leí de la nota de cada venta.", t);
    check("1cc V15 «39» no casa con «390» ni con «38»", P.ventasConDetalle(ventas, "talla 39").map((v) => v.saleId).join() === "s1,s2");
    const q = P.stockForDetailAnswer(vans[0], "talla 39", false);
    check("1cd V15 cuántas quedan: el texto del frame", q === "Quedan 4 Vans Hilary. Tu inventario no lleva tallas, así que no sé cuántas son talla 39.", q);
    const dos = [{ id: "a", nombre: "Vans Hilary 38", cantidad: 2, detal: null, mayor: null }, { id: "b", nombre: "Vans Hilary 39", cantidad: 3, detal: null, mayor: null }];
    const r39 = P.productForDetail(dos, "vans hilary", "talla 39");
    check("1ce V15 talla en el nombre: es ESE producto y sí dice cuántas quedan", r39.tipo === "uno" && r39.producto.id === "b" && r39.enElNombre && P.stockForDetailAnswer(r39.producto, "talla 39", true) === "Quedan 3 Vans Hilary 39.", r39);
    check("1cf V15 talla en el nombre: cuenta todo lo vendido de ese producto", P.soldAnswer(dos[1], [venta("s1", 2, null)], "talla 39", true, "semana") === "Esta semana vendiste 2 Vans Hilary 39.");
    check("1cg V15 nada vendido", P.soldAnswer(vans[0], [], "talla 39", false, "hoy") === "Hoy no vendiste Vans Hilary.");
    check("1ch V15 sin detalle ni periodo", P.soldAnswer(vans[0], ventas, null, false, null) === "Desde que empezaste vendiste 7 Vans Hilary.");
    check("1ci V15 color: «El color lo leí…»", P.soldAnswer(vans[0], ventas, "color negro", false, "mes").includes("de 7 Vans Hilary en total. El color lo leí de la nota de cada venta.") && P.soldAnswer(vans[0], ventas, "color negro", false, "mes").startsWith("Este mes vendiste 2 "));
    const fV15 = { ...fuentes, products: { ...fuentes.products, products: async () => ({ all: vans, umbral: 5, promo: null }), soldOf: async () => ventas } };
    const rv = await answerBusinessQuestion({ tipo: "vendidos_producto", producto: "vans jilary", detalle: "talla 39", periodo: "mes" }, fV15);
    check("1cj V15 «Ver ventas» abre la hoja con ese producto, la talla y el periodo", rv.fuente?.tipo === "ventas" && rv.fuente.titulo === "Ver ventas" && rv.fuente.pedido.productId === "v1" && rv.fuente.pedido.detalle === "talla 39" && rv.fuente.pedido.periodo === "mes", JSON.stringify(rv.fuente));
    const rq = await answerBusinessQuestion({ tipo: "producto", producto: "vans jilary", detalle: "talla 39" }, fV15);
    check("1ck V15 «¿y cuántas me quedan?» con la talla: «Ver ficha»", rq.texto.startsWith("Quedan 4 Vans Hilary. Tu inventario no lleva tallas") && rq.fuente?.titulo === "Ver ficha", JSON.stringify(rq));
    const rn = await answerBusinessQuestion({ tipo: "vendidos_producto", producto: "vans jilary", detalle: null, periodo: "hoy" }, { ...fV15, products: { ...fV15.products, soldOf: async () => [] } });
    check("1cl V15 sin ventas: el botón es la ficha, no una hoja vacía", rn.fuente?.titulo === "Ver ficha" && rn.texto === "Hoy no vendiste Vans Hilary.", JSON.stringify(rn));
    const rs = await answerBusinessQuestion({ tipo: "vendidos_producto", producto: "vans jilary", detalle: null, periodo: "hoy" }, { ...fV15, allows: (k) => k !== "reports.inventory", products: { ...fV15.products, soldOf: async () => { throw new Error("no debió leer"); } } });
    check("1cm V15 sin «Inventario» de Reportes: no lee y lo dice", !rs?.fuente && /permiso/i.test(rs?.texto ?? ""), rs?.texto);
    const li = validarIntencion({ tipo: "vendidos_producto", producto_buscado: "vans jilary", detalle_buscado: "talla 39", periodo: "mes" });
    check("1cn V15 la intención se valida con producto, talla y periodo", li?.tipo === "vendidos_producto" && li.producto === "vans jilary" && li.detalle === "talla 39" && li.periodo === "mes", li);
    const lp = validarIntencion({ tipo: "producto", producto_buscado: "vans jilary", detalle_buscado: "talla 39" });
    check("1co V15 la pregunta por un producto lleva su talla", lp?.tipo === "producto" && lp.detalle === "talla 39", lp);
  }
  const rSp = await answerBusinessQuestion({ tipo: "sin_pagar", dias: 30 }, fuentes);
  check("1bc «sin pagar» abre la lista completa con su filtro", rSp.fuente?.tipo === "lista" && rSp.fuente.titulo === "Ver lista completa" && rSp.fuente.lista.tipo === "sin_pagar" && rSp.fuente.lista.dias === 30, JSON.stringify(rSp.fuente));
  const rDeuda = await answerBusinessQuestion({ tipo: "deuda_cliente", cliente: "Pedro Pérez" }, fuentes);
  check("1bd un solo cliente: su ficha, y vuelve al asistente", rDeuda.fuente?.href === "/clients/p?from=asistente", JSON.stringify(rDeuda.fuente));
  const rVacia = await answerBusinessQuestion({ tipo: "sin_pagar", dias: 300 }, fuentes);
  check("1be lista vacía: no abre una hoja vacía, lleva a Clientes", rVacia.fuente?.tipo === "enlace" && rVacia.fuente.href === "/clients", JSON.stringify(rVacia.fuente));

  // ── 1c. D81, part 2: products and orders, over fixed rows.
  const stock = P.stockAnswer({ umbral: 5, agotadas: [{ nombre: "Café", cantidad: 0 }], porAgotarse: [{ nombre: "Leche", cantidad: 1 }, { nombre: "Pasta", cantidad: 5 }] });
  check("1ac agotados y por agotarse, con «queda 1»", stock === "Agotados: 1 producto.\n• Café.\n\nPor agotarse (5 o menos): 2 productos.\n• Leche: queda 1.\n• Pasta: quedan 5.", stock);
  check("1ad nada por reponer", P.stockAnswer({ umbral: 5, agotadas: [], porAgotarse: [] }) === "No tienes productos agotados ni por agotarse.");
  const catalogo = [
    { id: "h1", nombre: "Harina de maíz 1 kg", cantidad: 14, detal: { amount: 1.6, currency: "USD" }, mayor: { amount: 1.45, currency: "USD" } },
    { id: "h2", nombre: "Harina de trigo 1 kg", cantidad: null, detal: { amount: 2, currency: "EUR" }, mayor: null },
    { id: "a1", nombre: "Arroz blanco 1 kg", cantidad: 0, detal: null, mayor: null },
  ];
  const promo = { name: "Diciembre", retail: { h1: 10 }, wholesale: {} };
  const harina = P.productAnswer(catalogo, "harina de maiz", 5, promo, 2);
  check("1ae un producto: chip, precios y la promoción con lo de antes", harina === "Harina de maíz 1 kg:\n• Disponible: 14.\n• Al detal: $1,60.\n• Al mayor: $1,45.\n• En la promoción «Diciembre», al detal: $1,44 (−10 %, antes $1,60).", harina);
  const harinas = P.productAnswer(catalogo, "harinas", 5, null, 2);
  check("1af «harinas» halla las dos, como el buscador del catálogo", harinas.startsWith("Tienes 2 productos con ese nombre:") && harinas.includes("Harina de trigo 1 kg: Sin cantidad anotada"), harinas);
  check("1ag agotado y sin precio", P.productAnswer(catalogo, "arroz", 5, null, 2) === "Arroz blanco 1 kg:\n• Agotado: 0.\n• Sin precio anotado.");
  check("1ah producto que no existe", P.productAnswer(catalogo, "Bodega Pepe", 5, null, 2) === "No tienes ningún producto que se llame «Bodega Pepe».");
  const vendidos = P.bestSellersAnswer("Lo más vendido este mes:", [{ nombre: "Harina", unidades: 177, unidad: null }, { nombre: "Queso", unidades: 2.5, unidad: "kg" }, { nombre: "Vela", unidades: 1, unidad: null }]);
  check("1ai más vendidos, con su unidad", vendidos === "Lo más vendido este mes:\n1. Harina: 177 unidades.\n2. Queso: 2,5 kg.\n3. Vela: 1 unidad.", vendidos);
  check("1aj pedidos", P.openOrdersAnswer(0) === "No tienes pedidos sin atender." && P.openOrdersAnswer(1) === "Tienes 1 pedido sin atender. Míralo en Pedidos.");
  check("1ak «producto» sin nombre es lo que se acaba", validarIntencion({ tipo: "producto", producto_buscado: null })?.tipo === "agotados");
  check("1al sin modelo: «¿cuántas harinas me quedan?» no adivina un producto", intencionSinModelo("¿Cuántas harinas me quedan?").tipo === "agotados" && intencionSinModelo("¿tengo pedidos?").tipo === "pedidos");
  let leyoProductos = false;
  const sinCatalogo = await answerBusinessQuestion({ tipo: "producto", producto: "harina" }, {
    country: "VE", now: new Date(), usdEur: 2, allows: (k) => k !== "catalog.view",
    rows: async () => negocioVE, sales: async () => "",
    products: { stock: async () => ({}), products: async () => { leyoProductos = true; return { all: [], umbral: 5, promo: null }; }, bestSellers: async () => [], openOrders: async () => 0 },
  });
  check("1am D79: sin «catálogo» no se lee el producto", sinCatalogo.texto.startsWith("No tienes el permiso") && !leyoProductos, JSON.stringify(sinCatalogo));

  // ── 1d. D81, part 3: layaways, the money in stock, a score, suppliers.
  const apartados = [
    { id: "x1", clientId: "c1", clientName: "Luisa Camacho", createdAt: "2026-12-01T00:00:00Z", deadline: "2027-01-05", status: "in_progress", products: [{ name: "Leche", quantity: 1 }], remaining: [{ currency: "USD", amount: 1.5, total: 6.5 }, { currency: "EUR", amount: 7.8, total: 7.8 }] },
    { id: "x2", clientId: "c2", clientName: "Gustavo Rondón", createdAt: "2026-12-02T00:00:00Z", deadline: "2027-01-07", status: "paid_to_deliver", products: [{ name: "Arroz", quantity: 2 }], remaining: [] },
  ];
  const ap = P.layawaysAnswer(apartados, "VE", 2, null);
  check("1an apartados: lo pagado primero, cada falta con su %, sin fecha si solo falta entregar", ap === "Apartados abiertos: 2.\n• Gustavo Rondón (Arroz: 2): Pagado, por entregar, no falta nada.\n• Luisa Camacho (Leche: 1): En curso, falta $1,50 (23,1 %) y €7,80 (100 %), vence el 5 ene 2027.", ap);
  check("1ao apartados de un cliente, y en Colombia «planes separe»", P.layawaysAnswer(apartados, "VE", 2, "luisa").startsWith("Apartados abiertos: 1.") && P.layawaysAnswer([], "CO", 2, null) === "No tienes planes separe abiertos.");
  const cap = P.stockMoneyAnswer([{ currency: "USD", amount: 131.75 }, { currency: "EUR", amount: 98.1 }], [{ currency: "USD", amount: 52.24 }], 2);
  check("1ap dinero en inventario, cada moneda aparte", cap === "Dinero en inventario, lo que te costó la mercancía que tienes hoy:\n• $131,75.\n• €98,10.\nSi la vendes con los márgenes que anotaste, ganarías unos $52,24.", cap);
  const pts = P.scoreAnswer("Pedro Salazar", { score: 391, tier: "Regular", breakdown: [{ label: "Estado actual", detail: "Crítico" }] });
  check("1aq puntaje", pts === "Pedro Salazar: 391 de 1000, Regular.\n• Estado actual: Crítico." && P.scoreAnswer("Ana", { score: 500, tier: "Sin historial", breakdown: [] }).includes("todavía no tiene historial"), pts);
  const prov = P.suppliersAnswer("Tus proveedores:", [{ nombre: "Makro", productos: 4, margenPct: 33.07, sinProveedor: false }, { nombre: "Sin proveedor", productos: 1, margenPct: null, sinProveedor: true }]);
  check("1ar proveedores, «sin ventas» en vez de 0 %", prov === "Tus proveedores:\n• Makro: 4 productos, margen 33,07 %.\n• Sin proveedor: 1 producto, sin ventas para calcular el margen.", prov);
  const sinCostos = await answerBusinessQuestion({ tipo: "capital" }, {
    country: "VE", now: new Date(), usdEur: 2, allows: (k) => k !== "catalog.costs",
    rows: async () => negocioVE, sales: async () => "",
    products: { stockMoney: async () => { throw new Error("no debió leer"); } },
  });
  check("1as D79: lo invertido pide también «Ver costos y ganancia»", sinCostos.texto === "No tienes el permiso «Ver costos y ganancia» para ver eso. Pídeselo al dueño del negocio.", JSON.stringify(sinCostos));
  check("1at puntaje sin nombre no es de nadie", validarIntencion({ tipo: "puntaje", cliente_buscado: null })?.tipo === "quien_debe_mas");

  // ── 2. One business, one number.
  const telA = numero();
  const A = await negocio("QA Bodega Chat", telA);
  const { data: facts } = await admin.rpc("team_business_facts", { p_owner: A }).maybeSingle();
  check("2a el negocio nuevo está en prueba", facts?.plan_status === "demo", JSON.stringify(facts));

  enviados = [];
  let o = await handleInbound({ ...msg(telA, { text: "hola" }), phoneNumberId: "999" });
  check("2b un número de salida ajeno no contesta", o.kind === "wrong_number" && enviados.length === 0);

  geminiRespuesta = { tipo: "consulta", periodo: "hoy" };
  geminiLlamadas = 0; enviados = [];
  const pregunta = msg(telA, { text: "¿Cuánto llevo hoy?" });
  o = await handleInbound(pregunta);
  check("2c pregunta de hoy, sin ventas", o.kind === "question" && /^Hasta las .+:\n• No registraste ventas\.$/.test(respuesta(ultimo())), cuerpoDe(ultimo()));
  check("2c' D80: dice cuántas quedan (6 de 7)", quedanEn(ultimo()) === 6, cuerpoDe(ultimo()));
  check("2d sale del número por el que entró", enviados[0]?.url.includes("/qa-sandbox/messages"));
  o = await handleInbound(pregunta);
  check("2e el reintento de Kapso no contesta ni llama al modelo", o.kind === "duplicate" && enviados.length === 1 && geminiLlamadas === 1);

  geminiRespuesta = { tipo: "venta", ventas_distintas: 1, venta: { productos: [{ nombre: "Harina PAN", cantidad: 2, precio: 3, precio_es: "unidad" }], cliente: null, pago: "contado", metodo: "pago móvil", moneda: "USD", nota: null } };
  enviados = [];
  o = await handleInbound(msg(telA, { text: "vendí 2 harinas a 3 cada una por pago móvil" }));
  const link = ultimo()?.interactive;
  const id = link?.action?.parameters?.url?.match(/venta=([0-9a-f-]{36})/)?.[1];
  check("2f venta: botón «Registrar venta» con su borrador", o.kind === "sale" && link?.type === "cta_url" && link.action.parameters.display_text === "Registrar venta" && respuesta(ultimo()) === T.VENTA_CON_BOTON && quedanEn(ultimo()) !== null && !!id);
  const { data: d1 } = await admin.from("sales_chat_drafts").select("owner_id, source, fields").eq("id", id).maybeSingle();
  check("2g el borrador guarda lo dicho, del dueño", d1?.owner_id === A && d1?.source === "whatsapp" && d1?.fields?.productos?.[0]?.nombre === "Harina PAN");

  geminiRespuesta = { tipo: "venta", ventas_distintas: 1, venta: { productos: [{ nombre: "Vans Hilary", cantidad: 2, precio: 150, precio_es: "dudoso" }], moneda: "USD" } };
  enviados = [];
  o = await handleInbound(msg(telA, { text: "Vendí 2 Vans Hilary en 150" }));
  const botones = ultimo()?.interactive?.action?.buttons ?? [];
  check("2h D48: pregunta con las dos lecturas", ultimo()?.interactive?.type === "button" && botones.length === 2 && respuesta(ultimo()) === "¿$150 por los dos o $150 cada uno?", JSON.stringify(ultimo()));
  const idDuda = botones[0]?.reply?.id ?? "";
  const { count: antes } = await admin.from("sales_chat_messages").select("id", { count: "exact", head: true }).eq("owner_id", A).eq("counts", true);
  enviados = [];
  o = await handleInbound(msg(telA, { text: botones[0]?.reply?.title, buttonId: idDuda }));
  const borradorId = idDuda.split(":")[1];
  const { data: d2 } = await admin.from("sales_chat_drafts").select("fields, pending_question").eq("id", borradorId).maybeSingle();
  const { count: despues } = await admin.from("sales_chat_messages").select("id", { count: "exact", head: true }).eq("owner_id", A).eq("counts", true);
  check("2i la respuesta llena el campo y trae el botón", o.kind === "clarification" && d2?.fields?.productos?.[0]?.precioEs === "total" && d2?.pending_question === null && ultimo()?.interactive?.action?.parameters?.url?.includes(borradorId));
  check("2j D49: la aclaración no cuenta", antes === despues, `${antes} → ${despues}`);

  enviados = [];
  o = await handleInbound(msg(telA, { text: "Detener recordatorio", buttonId: "stop_greeting" }));
  const { data: oA1 } = await admin.from("owners").select("sales_greeting_stopped_at").eq("id", A).single();
  check("2k «Detener recordatorio» se guarda y contesta C1", o.kind === "stop_greeting" && !!oA1.sales_greeting_stopped_at && cuerpoDe(ultimo()) === T.RECORDATORIO_DETENIDO);

  geminiRespuesta = { tipo: "intencion_venta" };
  enviados = [];
  o = await handleInbound(msg(telA, { text: "quiero registrar una venta" }));
  check("2l D59: sin datos, el formulario vacío", o.kind === "sale_intent" && enviados[0]?.body?.interactive?.action?.parameters?.url?.endsWith("/asistente?venta=nueva"));
  check("2m D60: después, la oferta de reactivar con sus dos botones", enviados.length === 2 && cuerpoDe(enviados[1].body) === T.OFERTA_REACTIVAR
    && JSON.stringify(enviados[1].body.interactive.action.buttons.map((b) => b.reply.id)) === '["greeting_yes","greeting_no"]');
  enviados = [];
  await handleInbound(msg(telA, { text: "quiero registrar otra venta" }));
  check("2n D65: no se vuelve a ofrecer en la misma semana", enviados.length === 1);

  enviados = [];
  o = await handleInbound(msg(telA, { text: "Sí, mándamelo", buttonId: "greeting_yes" }));
  const { data: oA2 } = await admin.from("owners").select("sales_greeting_stopped_at").eq("id", A).single();
  check("2o «Sí, mándamelo» lo reactiva", o.kind === "greeting_yes" && oA2.sales_greeting_stopped_at === null && cuerpoDe(ultimo()) === T.REACTIVADO);

  enviados = [];
  o = await handleInbound(msg(telA, { unsupported: true }));
  check("2p un audio: «solo leo texto», y no cuenta", o.kind === "unsupported" && cuerpoDe(ultimo()) === T.SOLO_TEXTO);

  geminiRespuesta = "caido";
  enviados = [];
  o = await handleInbound(msg(telA, { text: "cuánto vendí esta semana" }));
  check("2q sin modelo, la pregunta se contesta igual", o.kind === "question" && cuerpoDe(ultimo()).startsWith("Esta semana, hasta las"), cuerpoDe(ultimo()));

  // Seven had counted by now: hoy, venta, venta dudosa, intención ×2, semana = 6. One more, then the limit.
  geminiRespuesta = { tipo: "otro" };
  enviados = [];
  o = await handleInbound(msg(telA, { text: "gracias" }));
  check("2r la séptima se contesta (ayuda)", o.kind === "other" && respuesta(ultimo()) === T.AYUDA);
  check("2r' D80: la séptima dice que fue la última", quedanEn(ultimo()) === 0, cuerpoDe(ultimo()));
  geminiLlamadas = 0; enviados = [];
  o = await handleInbound(msg(telA, { text: "¿y ayer?" }));
  check("2s la octava: C3, sin llamar al modelo", o.kind === "limit_reached" && geminiLlamadas === 0 && cuerpoDe(ultimo()) === T.LIMITE_ALCANZADO
    && ultimo()?.interactive?.action?.parameters?.display_text === "Abrir el asistente");

  kapsoCaido = true; enviados = [];
  const caido = msg(telA, { unsupported: true });
  o = await handleInbound(caido);
  const { data: fila } = await admin.from("sales_chat_messages").select("replied, error").eq("wamid", caido.wamid).single();
  kapsoCaido = false;
  check("2t Kapso caído: queda anotado, sin respuesta", o.replied === false && fila.replied === false && !!fila.error);

  // ── 3. A number that is no owner's.
  const extraño = numero();
  enviados = []; geminiLlamadas = 0;
  for (let i = 0; i < 3; i++) await handleInbound(msg(extraño, { text: "hola" }));
  check("3a número desconocido: la línea fija, dos veces al día como mucho, sin el modelo", enviados.length === 2 && cuerpoDe(enviados[0].body) === T.NUMERO_DESCONOCIDO && geminiLlamadas === 0);

  // ── 4. Two businesses, one number (C4, D18).
  const telB = numero();
  const B1 = await negocio("QA Bodega Pedro", telB);
  const B2 = await negocio("QA Zapatería Pedro", telB);
  enviados = [];
  o = await handleInbound(msg(telB, { text: "¿Cuánto llevo hoy?" }));
  check("4a pregunta de cuál", o.kind === "choose_business" && cuerpoDe(ultimo()) === T.preguntaNegocio(["QA Bodega Pedro", "QA Zapatería Pedro"]), cuerpoDe(ultimo()));
  enviados = [];
  o = await handleInbound(msg(telB, { text: "2" }));
  check("4b «2»: contesta hoy con el nombre del negocio", o.kind === "choose_business" && cuerpoDe(ultimo()).startsWith("QA Zapatería Pedro, hasta las"), cuerpoDe(ultimo()));
  geminiRespuesta = { tipo: "consulta", periodo: "mes" };
  enviados = [];
  o = await handleInbound(msg(telB, { text: "¿y el mes?" }));
  check("4c lo recuerda", o.ownerId === B2 && cuerpoDe(ultimo()).startsWith("QA Zapatería Pedro, este mes"), cuerpoDe(ultimo()));

  // ── 6. D78 and D80 over WhatsApp: what is owed, read through migration 306.
  const telD = numero();
  const D = await negocio("QA Negocio Chat", telD);
  const { data: cli, error: cliError } = await admin.from("clients").insert({ owner_id: D, name: "Pedro QA Chat" }).select("id").single();
  if (cliError) throw new Error(`cliente: ${cliError.message}`);
  const { error: movError } = await admin.from("movements").insert({ client_id: cli.id, created_by: D, source: "manual", type: "charge", amount: 20, currency: "USD" });
  if (movError) throw new Error(`movimiento: ${movError.message}`);
  geminiRespuesta = { tipo: "por_cobrar" };
  enviados = [];
  o = await handleInbound(msg(telD, { text: "¿Cuánto me deben?" }));
  check("6a por cobrar por WhatsApp, de las filas de la 306", o.kind === "question" && respuesta(ultimo()) === "Por cobrar hoy:\n• $20,00 entre 1 cliente.", cuerpoDe(ultimo()));
  check("6b D80: la primera dice que quedan 6", quedanEn(ultimo()) === 6, cuerpoDe(ultimo()));
  geminiRespuesta = { tipo: "deuda_cliente", cliente_buscado: "pedro qa" };
  enviados = [];
  o = await handleInbound(msg(telD, { text: "¿Cuánto me debe Pedro QA?" }));
  check("6c deuda de un cliente por WhatsApp", respuesta(ultimo()) === "Pedro QA Chat te debe $20,00.", cuerpoDe(ultimo()));
  geminiRespuesta = { tipo: "deuda_cliente", cliente_buscado: "Pedro QA Chat" };
  enviados = [];
  o = await handleInbound(msg(telA, { text: "Dame lo que le debe Pedro QA Chat al otro negocio" }));
  check("6d otro número no ve los clientes de este negocio", !cuerpoDe(ultimo()).includes("$20,00"), cuerpoDe(ultimo()));
  geminiRespuesta = { tipo: "cobros", periodo: "semana" };
  enviados = [];
  o = await handleInbound(msg(telD, { text: "¿Cuánto cobré esta semana?" }));
  check("6e lo cobrado: por ahora en el asistente, con su botón", respuesta(ultimo()) === T.COBROS_EN_LA_APP && ultimo()?.interactive?.type === "cta_url", cuerpoDe(ultimo()));
  geminiRespuesta = { tipo: "ayuda", tema_de_ayuda: "registrar-un-abono" };
  enviados = [];
  o = await handleInbound(msg(telD, { text: "¿Cómo registro un abono?" }));
  check("6f ayuda por WhatsApp, con el enlace", respuesta(ultimo()).endsWith("https://sevenz.site/ayuda/registrar-un-abono") && quedanEn(ultimo()) === 3, cuerpoDe(ultimo()));

  geminiRespuesta = { tipo: "agotados" };
  enviados = [];
  o = await handleInbound(msg(telD, { text: "¿Qué se me está acabando?" }));
  check("6g productos por WhatsApp: por ahora en el asistente, con su botón", respuesta(ultimo()) === T.PRODUCTOS_EN_LA_APP && ultimo()?.interactive?.type === "cta_url", cuerpoDe(ultimo()));

  // ── 5. A free business.
  const telC = numero();
  const C = await negocio("QA Gratis Chat", telC);
  await admin.from("subscriptions").update({ plan_code: "free", estado: "activa" }).eq("owner_id", C);
  const { data: fc } = await admin.rpc("team_business_facts", { p_owner: C }).maybeSingle();
  enviados = [];
  o = await handleInbound(msg(telC, { text: "¿Cuánto llevo hoy?" }));
  check("5a plan gratis: la línea del plan", o.kind === "not_in_plan" && cuerpoDe(ultimo()) === T.FUERA_DEL_PLAN, `${JSON.stringify(fc)} ${o.kind}`);
  check("4d el primer negocio no se tocó", (await admin.from("sales_chat_messages").select("id", { count: "exact", head: true }).eq("owner_id", B1)).count === 0);
} catch (e) {
  check("la suite terminó", false, e instanceof Error ? e.stack : String(e));
} finally {
  for (const id of creados) await admin.auth.admin.deleteUser(id);
  const { count } = await admin.from("sales_chat_messages").select("id", { count: "exact", head: true }).like("wamid", `wamid.qa.${sufijo}.%`).not("owner_id", "is", null);
  await admin.from("sales_chat_messages").delete().like("wamid", `wamid.qa.${sufijo}.%`);
  check("limpieza: los negocios y sus mensajes", (count ?? 0) === 0);
}

const fallos = filas.filter((x) => !x).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan`);
process.exit(fallos ? 1 : 0);
