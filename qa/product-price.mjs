// NO TOCA NINGUNA BASE DE DATOS. Son funciones puras: se comprueban con
// números y se acabó. Por eso puede correr antes de que la migración 083 esté
// aplicada en ningún sitio.
//
// LO QUE VIGILA, y por qué cada cosa:
//
//   1. Que el candado mande. Si el tendero fijó un precio a mano, ese número no
//      se recalcula nunca. Lo contrario —reescribirle por detrás algo que puso
//      a propósito— es lo que hace que se deje de confiar en la pantalla.
//
//   2. Que las conversiones pivoten sobre el bolívar. No existe una tasa
//      USD→EUR en todo el producto; hay Bs/USD y Bs/EUR. Si alguien "optimiza"
//      esto con una tasa cruzada, se la habrá inventado.
//
//   3. Que una tasa que falta devuelva null y no un número. El precio del USDT
//      se pide en vivo y puede no estar —CriptoYa caído, o un precio fuera de
//      banda que la ruta descarta a propósito—. Un null se puede enseñar como
//      hueco; un 0 o un NaN se enseña como precio.
//
//   4. Que Colombia no reciba equivalencias. No hay Bs/COP porque no hay
//      bolívares de por medio, y cualquier cosa que se pusiera ahí sería
//      inventada.
//
//   5. Que el margen sea sobre el COSTO. «Al monto que me costó le aplico un
//      30 %», dijeron los dos tenderos. Margen sobre el precio de venta da otro
//      número y es la confusión clásica de esta cuenta.

import {
  allPrices,
  priceIn,
  suggestedPrice,
  marginFromPrice,
  priceFromCost,
  parseAmount,
  parseMoneyInput,
  formatAmountForInput,
  formatAmountWhileTyping,
  VE_PRICE_CURRENCIES,
  formatPriceAmount,
} from "../lib/products/price.ts";
import { costoDeLaFicha, margenesPorMoneda, preciosDelBloque, textoDeMargenes } from "../lib/products/margin-price.ts";

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}

// Tasas realistas de un dueño en BCV_AUTO. USDT left the products on 2026-11-12
// (CT-171), so the rates carry only the dollar and the euro, as `BolivarRates` does.
const TASAS = { usd: 160, eur: 180 };
const BASE = { amount: 12, currency: "USD" };

// ── 1. La moneda base se devuelve tal cual ────────────────────────────────
const enUsd = priceIn("USD", BASE, TASAS, 3);
check(
  "1. la moneda tecleada se devuelve sin tocar, marcada como base",
  enUsd.amount === 12 && enUsd.origin === "base",
  JSON.stringify(enUsd),
);

// ── 2. Las conversiones pivotan sobre el bolívar ──────────────────────────
// $12 × 160 = Bs 1.920. Entre 180 = €10,67.
const enEur = priceIn("EUR", BASE, TASAS, 3);
const enVes = priceIn("VES", BASE, TASAS, 3);
check("2a. a euros: 12 × 160 ÷ 180 = 10,667 (tres decimales desde el 2026-12-17)", enEur.amount === 10.667, String(enEur.amount));
check("2b. a bolívares: 12 × 160 = 1.920", enVes.amount === 1920, String(enVes.amount));
check(
  "2d. las dos salen marcadas como calculadas",
  [enEur, enVes].every((p) => p.origin === "derived"),
);

// Ida y vuelta: euros → dólares tiene que devolver lo mismo.
const vuelta = priceIn("USD", { amount: enEur.amount, currency: "EUR" }, TASAS, 3);
check(
  "2e. ida y vuelta USD → EUR → USD devuelve el original",
  Math.abs(vuelta.amount - 12) < 0.01,
  `${vuelta.amount}`,
);

// ── 3. El candado manda ───────────────────────────────────────────────────
const fijado = priceIn("EUR", BASE, TASAS, 3, { EUR: 9.5 });
check(
  "3a. un precio fijado a mano NO se recalcula",
  fijado.amount === 9.5 && fijado.origin === "manual",
  JSON.stringify(fijado),
);
const otraSinFijar = priceIn("VES", BASE, TASAS, 3, { EUR: 9.5 });
check(
  "3b. y fijar uno no afecta a los demás",
  otraSinFijar.amount === 1920 && otraSinFijar.origin === "derived",
);
// B, según el dueño, es "todos los candados cerrados" — no hay interruptor
// aparte que construir.
const todosFijados = allPrices(BASE, TASAS, 3, { USD: 10, EUR: 9.5, VES: 2000 });
check(
  "3c. con todos los candados cerrados, todos son manuales",
  todosFijados.every((p) => p.origin === "manual"),
  todosFijados.map((p) => `${p.currency}:${p.amount}`).join(" "),
);

// ── 4. Una tasa que falta devuelve null, no un número ─────────────────────
const sinEuro = priceIn("EUR", BASE, { ...TASAS, eur: 0 }, 3);
check(
  "4a. sin tasa del euro devuelve null, no 0 ni NaN",
  sinEuro.amount === null,
  String(sinEuro.amount),
);
const sinEuroPeroFijado = priceIn("EUR", BASE, { ...TASAS, eur: 0 }, 3, { EUR: 11 });
check(
  "4b. pero si estaba fijado a mano, se enseña igual",
  sinEuroPeroFijado.amount === 11,
);
const filaConHueco = allPrices(BASE, { ...TASAS, eur: 0 }, 3);
check(
  "4c. la moneda sin tasa viene con null en vez de omitirse",
  filaConHueco.length === VE_PRICE_CURRENCIES.length &&
    filaConHueco.find((p) => p.currency === "EUR").amount === null,
  `monedas: ${filaConHueco.map((p) => p.currency).join(",")}`,
);

// ── 5. Colombia no recibe equivalencias ───────────────────────────────────
const colombia = allPrices({ amount: 50000, currency: "COP" }, TASAS, 3);
check(
  "5. un negocio colombiano recibe UNA entrada, la suya",
  colombia.length === 1 && colombia[0].currency === "COP" && colombia[0].amount === 50000,
  JSON.stringify(colombia),
);

// ── 6. Costo y margen ─────────────────────────────────────────────────────
check("6a. costo 12 con 30 % sugiere 15,60", suggestedPrice(12, 30, 3) === 15.6);
check("6b. costo 12 con 0 % sugiere 12", suggestedPrice(12, 0, 3) === 12);
check("6c. sin costo no se sugiere nada", suggestedPrice(0, 30, 3) === null);
check(
  "6d. el margen es SOBRE EL COSTO: de 10 a 13 son 30 %, no 23 %",
  marginFromPrice(10, "USD", 13, "USD", TASAS) === 30,
  String(marginFromPrice(10, "USD", 13, "USD", TASAS)),
);
check(
  "6e. sin costo no hay margen — el caso de todo producto nacido en un fiado",
  marginFromPrice(null, "USD", 13, "USD", TASAS) === null,
);

// ── 6f-6i. EL MARGEN ENTRE DÓLAR Y EURO: EL MISMO NÚMERO ─────────────
//
// History: on 2026-10-22 the margin read back across currencies did not
// convert, so a preset wrote a converted euro price and the dropdown then read
// a margin that matched no preset. That was fixed by converting both ways.
//
// Since 2026-12-10, owner's request, dollar and euro are NOT converted when a
// price is built: «debería ser el mismo número para ambas». A $10 cost at 30 %
// writes €13, and €13 reads back as 30 %. The euro is the credit price, not the
// dollar converted (the reason is written on `mismoNumero` in lib/products/price.ts).
// The bolívar still converts: Bs. 1.000 is not $1.000.
check(
  "6f. dólar y euro: un costo de $10 al 30 % escribe €13, el mismo número",
  priceFromCost(10, "USD", 30, "EUR", TASAS, 3) === 13,
  String(priceFromCost(10, "USD", 30, "EUR", TASAS, 3)),
);
check(
  "6f2. y €13 se lee de vuelta como 30 %, así que el desplegable encuentra su preajuste",
  marginFromPrice(10, "USD", 13, "EUR", TASAS) === 30 &&
    [10, 15, 20, 30, 40, 50].find(
      (m) => Math.abs(priceFromCost(10, "USD", m, "EUR", TASAS, 3) - 13) < 0.005,
    ) === 30,
  String(marginFromPrice(10, "USD", 13, "EUR", TASAS)),
);
check(
  "6g. al revés también: un costo de €10 al 30 % escribe $13",
  priceFromCost(10, "EUR", 30, "USD", TASAS, 3) === 13 && marginFromPrice(10, "EUR", 13, "USD", TASAS) === 30,
);
check(
  "6g2. el bolívar SÍ convierte: Bs. 1.600 al 30 % no son $2.080",
  priceFromCost(1600, "VES", 30, "USD", TASAS, 3) === 13 && marginFromPrice(1600, "VES", 13, "USD", TASAS) === 30,
  `precio ${priceFromCost(1600, "VES", 30, "USD", TASAS, 3)} · margen ${marginFromPrice(1600, "VES", 13, "USD", TASAS)}`,
);
check(
  "6h. un costo en «Otro» no tiene margen: no hay tasa con que convertirlo",
  marginFromPrice(10, "OTHER", 13, "USD", TASAS) === null,
);
check(
  "6i. sin tasas, un costo en bolívares devuelve null en vez de un número inventado",
  marginFromPrice(1600, "VES", 13, "USD", null) === null,
);

// ── 6j-6l. UN MARGEN POR MONEDA (2026-12-10) ─────────────────────────────
//
// «debe mostrar el margen en dólares y euros en caso tal que tenga ambos
// precios». The product editor and Reportes both read `margenesPorMoneda`.
check(
  "6j. $10 de costo, $50 y €55: 400 % en dólares y 450 % en euros, el del costo primero",
  JSON.stringify(margenesPorMoneda(10, "USD", { EUR: 55, USD: 50 }, TASAS)) ===
    JSON.stringify([{ moneda: "USD", pct: 400 }, { moneda: "EUR", pct: 450 }]),
  JSON.stringify(margenesPorMoneda(10, "USD", { EUR: 55, USD: 50 }, TASAS)),
);
check(
  "6k. un precio sin escribir (null) no da margen: solo cuenta lo tecleado",
  JSON.stringify(margenesPorMoneda(10, "EUR", { USD: 50, EUR: null }, TASAS)) ===
    JSON.stringify([{ moneda: "USD", pct: 400 }]),
);
check(
  "6l. sin costo, ningún margen",
  margenesPorMoneda(null, "USD", { USD: 50, EUR: 55 }, TASAS).length === 0,
);
check(
  "6m. el bloque cuenta la base y lo fijado de sus monedas; una moneda quitada no entra",
  JSON.stringify(preciosDelBloque({ amount: 50, currency: "USD" }, { EUR: 55, COP: 9000 }, ["USD", "EUR"])) ===
    JSON.stringify({ EUR: 55, USD: 50 }),
  JSON.stringify(preciosDelBloque({ amount: 50, currency: "USD" }, { EUR: 55, COP: 9000 }, ["USD", "EUR"])),
);
check(
  "6n. costo de la ficha: «otra moneda» o costo cero no dan margen",
  costoDeLaFicha({ cost: 10, cost_currency: "OTHER" }) === null &&
    costoDeLaFicha({ cost: 0, cost_currency: "USD" }) === null &&
    JSON.stringify(costoDeLaFicha({ cost: "10.5", cost_currency: "EUR" })) ===
      JSON.stringify({ amount: 10.5, currency: "EUR" }),
);
check(
  "6o. la fila se escribe «400 % en $ · 450 % en €»",
  textoDeMargenes([{ moneda: "USD", pct: 400 }, { moneda: "EUR", pct: 450 }], (n) => `${n} %`) ===
    "400 % en $ · 450 % en €",
);

// ── 7. El parser de cantidades, que ya rompió el dinero una vez ──────────
//
// El 2026-10-10 la ficha guardaba 11,50 al mayor y, al volver a abrirla,
// enseñaba un margen del 1.050 %. El parser quitaba los puntos como si
// siempre fueran separadores de miles, así que el "11.5" que devuelve la base
// —un número de JS se convierte a texto CON PUNTO— se leía como 115. El mismo
// parser estaba en el servidor: el siguiente guardado habría escrito 115 en la
// fila. Un producto de $11,50 pasaba a $115 por abrirlo y guardarlo.
//
// La regla ahora es una sola: **el último separador es el decimal**. Estos
// casos son los que la fijan, y el primero es el que falló.
const CASOS_PARSER = [
  ["11.5", 11.5, "lo que devuelve la base de datos — EL PRIMER CASO QUE ROMPIÓ"],
  ["11,5", 11.5, "lo que teclea un venezolano"],
  ["12.000", 12000, "doce mil bolívares — EL SEGUNDO CASO QUE ROMPIÓ"],
  ["12,000", 12000, "doce mil con el otro separador"],
  ["1.234,56", 1234.56, "miles con punto, decimal con coma"],
  ["1,234.56", 1234.56, "al revés, y también sale bien"],
  ["1.234.567", 1234567, "varios del mismo tipo: todos son miles"],
  ["13", 13, "sin separador"],
  ["0,5", 0.5, "menor que uno"],
  ["", null, "vacío no es cero"],
  ["abc", null, "basura no es cero"],
  [null, null, "ausente no es cero"],
];

for (const [entrada, esperado, porque] of CASOS_PARSER) {
  const r = parseAmount(entrada);
  const pasa = esperado === null ? r === null : Math.abs(r - esperado) < 1e-9;
  check(`7. parseAmount(${JSON.stringify(entrada)}) → ${esperado} — ${porque}`, pasa, String(r));
}

// Y la vuelta: lo que se guardó se enseña en el campo como se escribe aquí.
check("8a. 11,5 se enseña con coma en el campo", formatAmountForInput(11.5) === "11,5");
check("8b. un entero no gana decimales", formatAmountForInput(13) === "13");
check("8c. sin valor, campo vacío", formatAmountForInput(null) === "");
// La ida y vuelta completa, que es lo que la pantalla hace al abrir una ficha.
// LA IDA Y VUELTA COMPLETA, que es lo que la pantalla hace al abrir una ficha.
// El caso de 1,125 es el que obliga al cero de más en `formatAmountForInput`:
// sin él, tres decimales se leerían como miles y 1,125 kilos volverían como
// 1.125. Es la pareja que sobrevive a que alguien cambie solo una mitad.
const IDA_Y_VUELTA = [11.5, 1234.56, 12000, 13, 0.5, 1.125, 0.25];
for (const n of IDA_Y_VUELTA) {
  check(
    `8d. ${n} → "${formatAmountForInput(n)}" → ${parseAmount(formatAmountForInput(n))}`,
    parseAmount(formatAmountForInput(n)) === n,
  );
}

// ── 8e. EL CAMPO «MONTO» DE LA HOJA DE COBRO ──────────────────────────────
//
// `formatAmountForInput` con `{ miles: true, maxDecimales: 4 }`. Lo pidió el
// dueño el 2026-10-23: la hoja se abría enseñando `5760,4761499999` — el total
// de la venta por la tasa, con toda la cola de la multiplicación.
//
// LO QUE DE VERDAD SE VIGILA AQUÍ ES LA IDA Y VUELTA, no el aspecto. Ese campo
// se vuelve a leer con `parseAmount` para calcular lo que se guarda, así que un
// formato que esta función no sepa releer no se vería mal: se guardaría MAL. Y
// la trampa está servida, porque el separador de miles es el punto y el decimal
// es la coma, o sea los dos caracteres que `parseAmount` tiene que desambiguar.
//
// El caso que lo resume: 1125 se escribe «1.125» y 1,125 se escribe «1,1250».
// Si alguien quitara el cero de más del formateador, el segundo pasaría a
// «1,125» y volvería como MIL CIENTO VEINTICINCO.
const MILES = { miles: true, maxDecimales: 4 };

check(
  `8e. el caso del dueño: 5760,4761499999 → "${formatAmountForInput(5760.4761499999, MILES)}"`,
  formatAmountForInput(5760.4761499999, MILES) === "5.760,4761",
);
check(
  "8e. un entero se agrupa y no gana decimales",
  formatAmountForInput(1234567, MILES) === "1.234.567",
);
check("8e. por debajo de mil no se agrupa nada", formatAmountForInput(999, MILES) === "999");
check(
  "8e. el quinto decimal se redondea, no se corta",
  formatAmountForInput(0.00006, MILES) === "0,0001",
);
check(
  "8e. SIN opciones, el formulario de productos se escribe igual que ayer",
  formatAmountForInput(1234.5) === "1234,5" && formatAmountForInput(1.125) === "1,1250",
);

const IDA_Y_VUELTA_MILES = [5760.4761, 1234567, 999, 12000, 1125, 1.125, 0.5, 11.5, 1234.56];
// A grouped field is read with `parseMoneyInput` (the comma is the decimal), never `parseAmount`.
// Since 2026-12-17 dollars and euros carry three decimals, so the grouped writer no longer pads
// «1,125» to «1,1250» and this round trip goes through the reader the app actually uses.
for (const n of IDA_Y_VUELTA_MILES) {
  const escrito = formatAmountForInput(n, MILES);
  check(`8e. ${n} → "${escrito}" → ${parseMoneyInput(escrito)}`, parseMoneyInput(escrito) === n);
}
check("8e2. $1,125 en un campo agrupado se escribe «1,125», sin un cuarto cero", formatAmountForInput(1.125, MILES) === "1,125");
check("8e3. y «1,125» tecleado en un precio es $1,125, no 1125", parseMoneyInput("1,125") === 1.125 && parseMoneyInput("1.125,5") === 1125.5);

// ── 8f. AGRUPAR MIENTRAS SE TECLEA ────────────────────────────────────────
//
// `formatAmountWhileTyping`, pedida por el dueño el 2026-10-23.
//
// SE PRUEBA PULSACIÓN A PULSACIÓN y no con el texto final, porque el fallo de
// esta clase de campo no está en el resultado: está en la tecla 5 de 5. Al
// teclear `12345`, tras el cuarto dígito el campo ya dice `1.234`, y el valor
// crudo que llega al insertar el `5` es `1.2345` — que leído «el último
// separador manda» es UNO COMA DOS TRES CUATRO CINCO. Una prueba que solo
// mirara el final no distingue las dos lecturas.
//
// Y SE COMPRUEBA EL CURSOR, que es la otra mitad. Un campo que agrupa bien y
// deja el cursor donde no es se vuelve inservible en cuanto hay que corregir
// un dígito del medio — que es justo lo que se hace con un monto.
const teclear = (teclas, desde = { texto: "", cursor: 0 }) => {
  let estado = desde;
  for (const t of teclas) {
    const bruto = estado.texto.slice(0, estado.cursor) + t + estado.texto.slice(estado.cursor);
    estado = formatAmountWhileTyping(bruto, estado.texto, estado.cursor + 1);
  }
  return estado;
};

const retroceso = (estado) => {
  if (estado.cursor === 0) return estado;
  const bruto = estado.texto.slice(0, estado.cursor - 1) + estado.texto.slice(estado.cursor);
  return formatAmountWhileTyping(bruto, estado.texto, estado.cursor - 1);
};

check(`8f. tecleando 12345 → "${teclear("12345").texto}"`, teclear("12345").texto === "12.345");
check(
  `8f. tecleando 1234567 → "${teclear("1234567").texto}"`,
  teclear("1234567").texto === "1.234.567",
);
check(`8f. por debajo de mil no agrupa → "${teclear("999").texto}"`, teclear("999").texto === "999");

// La coma, tecleada, abre los decimales y SE QUEDA aunque todavía no haya nada
// detrás: quitarla deshace la tecla que el tendero acaba de pulsar.
check(`8f. "5760," se queda con su coma → "${teclear("5760,").texto}"`, teclear("5760,").texto === "5.760,");
check(
  `8f. y los decimales entran detrás → "${teclear("5760,4761").texto}"`,
  teclear("5760,4761").texto === "5.760,4761",
);
check(
  `8f. el quinto decimal no entra → "${teclear("5760,47614").texto}"`,
  teclear("5760,47614").texto === "5.760,4761",
);
check(`8f. un cero final sobrevive → "${teclear("5,10").texto}"`, teclear("5,10").texto === "5,10");

// El punto tecleado TAMBIÉN abre decimales: un teclado Android lo ofrece
// aunque el teléfono esté en español, y este campo lo aceptaba antes.
check(`8f. el punto tecleado es decimal → "${teclear("12.5").texto}"`, teclear("12.5").texto === "12,5");

// Y la trampa al revés: un punto tecleado DESPUÉS de que ya agrupemos.
check(
  `8f. 1234 y luego punto y 5 → "${teclear("1234.5").texto}"`,
  teclear("1234.5").texto === "1.234,5",
);

check("8f. campo vacío", formatAmountWhileTyping("", "", 0).texto === "");
check(`8f. un cero a la izquierda se va → "${teclear("05").texto}"`, teclear("05").texto === "5");
check(`8f. pero 0, sigue siendo 0, → "${teclear("0,5").texto}"`, teclear("0,5").texto === "0,5");

// ── EL CURSOR ──────────────────────────────────────────────────────────
const tras12345 = teclear("12345");
check(
  `8f. el cursor queda al final tras teclear → ${tras12345.cursor} de ${tras12345.texto.length}`,
  tras12345.cursor === tras12345.texto.length,
);

// Corregir un dígito del MEDIO: el caso que de verdad usa el cursor.
// Insertar «9» en «1.234» con el cursor tras el «2» deja el crudo «1.2934» y
// el cursor en 4 --detras del 9 recien puesto--, no en 3.
const enMedio = formatAmountWhileTyping("1.2934", "1.234", 4);
check(
  `8f. meter un 9 en medio de 1.234 → "${enMedio.texto}" cursor ${enMedio.cursor}`,
  enMedio.texto === "12.934" && enMedio.cursor === 4,
);

// ── EL RETROCESO SOBRE UN PUNTO ────────────────────────────────────────
//
// Sin trato especial, borrar el punto de «1.234» no hace nada: se quita y se
// vuelve a poner. Aquí se borra además el dígito de su izquierda, que es lo
// que el tendero quería.
const borrandoElPunto = retroceso({ texto: "1.234", cursor: 2 });
check(
  `8f. retroceso sobre el punto de 1.234 → "${borrandoElPunto.texto}"`,
  borrandoElPunto.texto === "234",
);
const borrandoUnDigito = retroceso({ texto: "12.345", cursor: 6 });
check(
  `8f. retroceso normal sobre un dígito → "${borrandoUnDigito.texto}"`,
  borrandoUnDigito.texto === "1.234",
);

// ── PEGAR ──────────────────────────────────────────────────────────────
// A lone comma pasted whole is the field's decimal mark (2026-12-17): «10,125» is $10,125 now that
// dollars carry three decimals, not ten thousand. With both marks the order still decides.
const pega = (t) => formatAmountWhileTyping(t, "", t.length, 3).texto;
check("8p1. pegar «10,125» deja 10,125 y no 10.125", pega("10,125") === "10,125", pega("10,125"));
check("8p2. pegar «1234,567» deja 1.234,567", pega("1234,567") === "1.234,567", pega("1234,567"));
check("8p3. pegar «1.234,56» y «1,234.56» sigue leyendo el orden", pega("1.234,56") === "1.234,56" && pega("1,234.56") === "1.234,56", `${pega("1.234,56")} | ${pega("1,234.56")}`);
check("8p4. pegar «1250.50» sigue siendo 1.250,5", pega("1250.50") === "1.250,5", pega("1250.50"));

const pegado = formatAmountWhileTyping("5760.4761499999", "", 15);
check(
  `8f. pegar 5760.4761499999 → "${pegado.texto}"`,
  pegado.texto === "5.760,4761",
);

// ── Y LA IDA Y VUELTA, que es lo que decide lo que se GUARDA ───────────
for (const teclas of ["12345", "5760,4761", "1234.5", "999", "0,5", "1125"]) {
  const { texto } = teclear(teclas);
  check(
    `8f. tecleando "${teclas}" → "${texto}" → ${parseAmount(texto)}`,
    parseAmount(texto) === parseAmount(teclas.replace(".", ",")),
  );
}

// ── 9. USDT YA NO ES UNA MONEDA DE PRECIO (CT-171) ───────────────────────
//
// Replaces the CT-79 lock checks. The lock hid USDT from the sale price; on 2026-11-12
// the owner removed it from sale price AND cost, and migration 203 took it out of the
// schema. What can still reach this code is an old catalogue order line carrying the
// string, so the checks are: it is not offered, it is never converted into an invented
// number, and an old line still prints legibly.
check(
  "9a. la ficha venezolana ya no ofrece USDT",
  !VE_PRICE_CURRENCIES.includes("USDT"),
  JSON.stringify(VE_PRICE_CURRENCIES),
);
check(
  "9b. un USDT que llegue de datos viejos no se convierte: null, no un número",
  priceIn("USDT", BASE, TASAS, 3).amount === null,
  String(priceIn("USDT", BASE, TASAS, 3).amount),
);
check(
  "9c. una línea vieja en USDT se sigue leyendo, no sale «undefined»",
  formatPriceAmount(12, "USDT", 3) === "12,00 USDT",
  formatPriceAmount(12, "USDT", 3),
);

// ── COLOMBIA: NO RATES (2026-12-27) ──
check("10a. en pesos el costo da el precio sin ninguna tasa", priceFromCost(3000, "COP", 30, "COP", null, 2) === 3900 && marginFromPrice(3000, "COP", 3900, "COP", null) === 30, priceFromCost(3000, "COP", 30, "COP", null, 2));
check("10b. de dólares a pesos, sin tasa, no se inventa", priceFromCost(1, "USD", 30, "COP", null, 2) === null);
check("10c. en dólares sin tasas también se calcula, y con ellas da lo mismo", priceFromCost(1.1, "USD", 30, "USD", null, 2) === 1.43 && priceFromCost(1.1, "USD", 30, "USD", TASAS, 2) === 1.43);

const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
if (fallos) process.exitCode = 1;
