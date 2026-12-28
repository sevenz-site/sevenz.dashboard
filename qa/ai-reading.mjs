// NO DATABASE, NO MODEL. Pure logic of «Crear con AI» (lib/products/ai-reading.ts), fed with
// the JSON shapes Gemini returns, including the wrong ones.
//
// WHY A SUITE: every failure here is silent. A misread cost that is not flagged becomes the
// product's cost and then a frozen `sale_lines.unit_cost`; an invented zero becomes a full
// margin; a duplicate match adds stock to the wrong product. None of those errors anything.
//
// Run: npm run qa:ai-reading

import {
  normalizeReading,
  undoThousandDots,
  receiptKeyOf,
  similarProduct,
  currentMatch,
  looksAbbreviated,
  supplierRecordOf,
  supplierKey,
  unitsInText,
} from "../lib/products/ai-reading.ts";

import { costCurrencyOptions, packOptions, rateLooksOff, readPerPack, registrationOf } from "../lib/products/pack.ts";

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
}
let n = 0;
const ids = () => `l${++n}`;

// ── 1. Una factura completa y que cuadra ─────────────────────────────────
const completa = normalizeReading(
  {
    tipo: "factura",
    comprobante: { numero: "000123", fecha: "2026-12-10", hora: "14:35", moneda: "usd", total: 32 },
    proveedor: { nombre: "Distribuidora Lara", rif_o_identificacion: "J-12345678-9", telefono: "0414-1234567", redes_sociales: "@distlara", direccion: "Barquisimeto" },
    productos: [
      { nombre: "Harina PAN 1kg", texto_crudo: "HARINA PAN 1KG 20 1,00 20,00", cantidad: 20, costo_unitario: 1, costo_total: 20, confianza: "alta", observacion: null },
      { nombre: "Arroz Mary 1kg", texto_crudo: "ARROZ MARY 1KG 10 1,20 12,00", cantidad: 10, costo_unitario: 1.2, costo_total: 12, confianza: "alta", observacion: null },
    ],
    textos_visibles: [],
    observaciones: [],
  },
  ids,
);
check("1a. la moneda en minúscula se reconoce", completa.comprobante.moneda === "USD", completa.comprobante.moneda);
check("1b. proveedor con RIF, teléfono, redes y dirección", completa.proveedor.rif === "J-12345678-9" && completa.proveedor.redes === "@distlara" && completa.proveedor.direccion === "Barquisimeto");
check("1c. ninguna línea pide revisión", completa.productos.every((p) => !p.requiere_revision), JSON.stringify(completa.productos.map((p) => p.observaciones)));
check("1d. sin observaciones del comprobante", completa.observaciones.length === 0, JSON.stringify(completa.observaciones));
check("1e. se guarda el texto crudo de cada línea", completa.productos[0].texto_crudo === "HARINA PAN 1KG 20 1,00 20,00");
check("1f. fecha y hora válidas pasan", completa.comprobante.fecha === "2026-12-10" && completa.comprobante.hora === "14:35");

// ── 2. Datos que faltan: null, nunca un número inventado ─────────────────
const incompleta = normalizeReading(
  {
    tipo: "nota_entrega",
    comprobante: { numero: null, fecha: "31-02-2026", hora: "25:99", moneda: null, total: null },
    proveedor: { nombre: null },
    productos: [
      { nombre: "Aceite Vatel 1L", cantidad: null, costo_unitario: "ilegible", costo_total: null, confianza: "baja", observacion: "Mancha sobre el costo" },
    ],
  },
  ids,
);
const linea = incompleta.productos[0];
check("2a. cantidad que no vino queda null, no 0", linea.cantidad === null);
check("2b. costo que vino como texto queda null y lo dice", linea.costo_unitario === null && linea.observaciones.includes("El costo unitario no se lee bien."), JSON.stringify(linea.observaciones));
check("2c. la observación del modelo se conserva", linea.observaciones.includes("Mancha sobre el costo"));
check("2d. confianza baja pide revisión", linea.requiere_revision === true);
check("2e. una fecha imposible no se guarda", incompleta.comprobante.fecha === null);
check("2f. una hora imposible no se guarda", incompleta.comprobante.hora === null);
check("2g. sin número no hay clave de factura", receiptKeyOf(incompleta) === null);
check("2h. proveedor ausente queda null, no ''", incompleta.proveedor.nombre === null && incompleta.proveedor.rif === null);

// ── 3. Discrepancias en los cálculos ─────────────────────────────────────
const descuadrada = normalizeReading(
  {
    tipo: "factura",
    comprobante: { numero: "45", moneda: "VES", total: 500 },
    proveedor: { nombre: "Makro" },
    productos: [
      { nombre: "Jabón Las Llaves", cantidad: 3, costo_unitario: 50, costo_total: 160, confianza: "alta" },
      { nombre: "Detergente Ace 1kg", cantidad: 2, costo_unitario: 100, costo_total: 200, confianza: "alta" },
    ],
  },
  ids,
);
check("3a. cantidad × unitario ≠ total de la línea pide revisión", descuadrada.productos[0].requiere_revision && descuadrada.productos[0].observaciones.some((o) => o.startsWith("La cuenta no cuadra")), JSON.stringify(descuadrada.productos[0].observaciones));
check("3b. la línea que sí cuadra no se marca", descuadrada.productos[1].requiere_revision === false);
check("3c. líneas que no suman el total lo dicen en el comprobante", descuadrada.observaciones.some((o) => o.includes("suman 360 ")), JSON.stringify(descuadrada.observaciones));
const redondeo = normalizeReading({ tipo: "ticket", comprobante: { total: 10.01, moneda: "USD" }, productos: [{ nombre: "Galletas María", cantidad: 3, costo_unitario: 3.3367, costo_total: 10.01, confianza: "alta" }] }, ids);
check("3d. un céntimo de redondeo no es un descuadre", redondeo.productos[0].requiere_revision === false && redondeo.observaciones.length === 0, JSON.stringify([redondeo.productos[0].observaciones, redondeo.observaciones]));
const sinMoneda = normalizeReading({ tipo: "factura", comprobante: {}, productos: [{ nombre: "Azúcar Montalbán", cantidad: 1, costo_unitario: 2, confianza: "alta" }] }, ids);
check("3e. costos sin moneda visible lo dicen", sinMoneda.observaciones.includes("No se ve en qué moneda están los costos."));
const negativa = normalizeReading({ tipo: "factura", productos: [{ nombre: "Café Fama de América", cantidad: -2, costo_unitario: 3, confianza: "alta" }] }, ids);
check("3f. una cantidad negativa no entra como número", negativa.productos[0].cantidad === null && negativa.productos[0].requiere_revision);

// «9.000» copied as it is into JSON (2026-12-27).
{
  const co = (productos, comprobante = { moneda: "USD", total: 164.4 }, compra = {}) => normalizeReading(undoThousandDots({ tipo: "factura", comprobante, compra, productos }, "CO"), ids);
  const cafe = { nombre: "Café", texto_crudo: "CAFÉ MOLIDO 500 G 10 9.000 90.000", cantidad: 10, costo_unitario: 9, costo_total: 90, confianza: "alta" };
  const azucar = { nombre: "Azúcar blanca", texto_crudo: "AZÚCAR 1 KG 12 3.200 38.400", cantidad: 12, costo_unitario: 3.2, costo_total: 38.4, confianza: "alta" };
  const panela = { nombre: "Panela", texto_crudo: "PANELA 8 4.500 36.000", cantidad: 8, costo_unitario: 4.5, costo_total: 36, confianza: "alta" };
  let r = co([cafe, azucar, panela], { moneda: "USD", total: 164.4 }, { subtotal: 138.151, monto_iva: 26.249 });
  check("3h. en pesos «9.000» son nueve mil, en la línea, el total y el IVA", r.productos[0].costo_unitario === 9000 && r.productos[0].costo_total === 90000 && r.productos[1].costo_unitario === 3200 && r.comprobante.total === 164400 && r.compra.monto_iva === 26249 && r.compra.subtotal === 138151 && r.observaciones.length === 0, JSON.stringify(r));
  r = co([{ ...cafe, costo_unitario: 9000, costo_total: 90000 }], { moneda: "COP", total: 90000 });
  check("3i. lo bien leído no se toca", r.productos[0].costo_unitario === 9000 && r.comprobante.total === 90000);
  r = co([{ ...cafe, costo_unitario: 9, costo_total: 90000 }], { moneda: "COP", total: 90000 });
  check("3j. a medias: solo se corrige la que estaba mal", r.productos[0].costo_unitario === 9000 && r.productos[0].costo_total === 90000 && r.comprobante.total === 90000 && !r.productos[0].requiere_revision);
  r = co([{ ...cafe, costo_unitario: 9000, costo_total: 90000 }], { moneda: "COP", total: 90 }, { monto_iva: 14.37 });
  check("3o. las líneas bien y el total mal", r.comprobante.total === 90000 && r.compra.monto_iva === 14370 && r.observaciones.length === 0, JSON.stringify(r));
  r = co([{ ...cafe, cantidad: 100, costo_unitario: 9000, costo_total: 900000 }], { moneda: "COP", total: 900000 }, { monto_descuento: 500 });
  check("3p. un descuento de 500 pesos es de 500 pesos", r.compra.monto_descuento === 500, JSON.stringify(r.compra));
  r = co([{ nombre: "Bolsa plástica", texto_crudo: "BOLSA 100 150 15.000", cantidad: 100, costo_unitario: 150, costo_total: 15, confianza: "alta" }], { moneda: "COP", total: 15 });
  check("3k. un costo de 150 pesos es de 150 pesos", r.productos[0].costo_unitario === 150 && r.productos[0].costo_total === 15000 && r.comprobante.total === 15000, JSON.stringify(r.productos[0]));
  r = co([{ ...cafe, costo_total: "1.090.000" }], { moneda: "COP", total: "1.090.000" });
  check("3l. un millón, que no cabe en un número JSON", r.productos[0].costo_total === 1090000 && r.comprobante.total === 1090000, JSON.stringify(r));
  const ve = (moneda) => normalizeReading(undoThousandDots({ tipo: "factura", comprobante: { moneda, total: 90 }, productos: [cafe] }, "VE"), ids).productos[0].costo_unitario;
  check("3m. en Venezuela: en bolívares sí, en dólares no", ve("VES") === 9000 && ve("USD") === 9);
  const suelto = normalizeReading(undoThousandDots({ tipo: "factura", comprobante: { moneda: "VES", total: 12.5 }, productos: [{ nombre: "Caramelo", texto_crudo: "CARAMELO 1 12,50 12,50", cantidad: 1, costo_unitario: 12.5, costo_total: 12.5, confianza: "alta" }] }, "VE"), ids);
  check("3n. Bs. 12,50 sigue siendo 12,50", suelto.productos[0].costo_unitario === 12.5 && suelto.comprobante.total === 12.5);
}
const decimales = normalizeReading({ tipo: "factura", comprobante: { moneda: "USD" }, productos: [{ nombre: "Salsa de tomate Pampero 397 g", cantidad: 6, costo_unitario: 1.5, costo_total: 10, confianza: "alta" }] }, ids);
check("3g. el aviso escribe los decimales con coma, como los lee el dueño", decimales.productos[0].observaciones.includes("La cuenta no cuadra: 6 × 1,5 no da 10."), JSON.stringify(decimales.productos[0].observaciones));

// ── 4. Ticket con abreviaturas y errores ─────────────────────────────────
const ticket = normalizeReading(
  {
    tipo: "ticket",
    comprobante: { numero: "T-0098", moneda: "USD", total: 4.5 },
    proveedor: { nombre: "Bodegón El Sol" },
    productos: [
      { nombre: "H. PAN", cantidad: 1, costo_unitario: 1.5, costo_total: 1.5, confianza: "alta" },
      { nombre: "MRGRN MVLA", cantidad: 1, costo_unitario: 3, costo_total: 3, confianza: "baja" },
      { nombre: "Ar", cantidad: 1, costo_unitario: 0, costo_total: 0, confianza: "alta" },
    ],
  },
  ids,
);
check("4a. «H. PAN» se marca como abreviado", ticket.productos[0].requiere_revision && ticket.productos[0].observaciones.some((o) => o.includes("abreviado")), JSON.stringify(ticket.productos[0].observaciones));
check("4b. consonantes sueltas con confianza baja piden revisión", ticket.productos[1].requiere_revision);
check("4c. un nombre de dos letras se marca", ticket.productos[2].requiere_revision);
check("4d. «Harina PAN 1kg» no se toma por abreviado", !looksAbbreviated("Harina PAN 1kg"));
check("4e. «Caucho Pirelli 165/70 R14» no se toma por abreviado", !looksAbbreviated("Caucho Pirelli 165/70 R14"));

// ── 5. Foto de un producto con su etiqueta ───────────────────────────────
const foto = normalizeReading(
  {
    tipo: "producto",
    productos: [{ nombre: "Pantalón Nike talla XL azul", cantidad: null, costo_unitario: null, costo_total: null, confianza: "alta" }],
    textos_visibles: ["NIKE", "XL", "100% algodón", "  ", "Hecho en Vietnam"],
  },
  ids,
);
check("5a. el nombre propuesto lleva los textos de la etiqueta", foto.productos[0].nombre === "Pantalón Nike talla XL azul");
check("5b. los textos visibles se guardan tal cual y sin vacíos", JSON.stringify(foto.textos_visibles) === JSON.stringify(["NIKE", "XL", "100% algodón", "Hecho en Vietnam"]));
check("5c. sin costo en la foto no se avisa de moneda", foto.observaciones.length === 0, JSON.stringify(foto.observaciones));
check("5d. sin cantidad ni costo no se piden revisión", foto.productos[0].requiere_revision === false);
check("5e. una foto de producto no tiene clave de factura", receiptKeyOf(foto) === null);
const ilegible = normalizeReading({ tipo: "producto", productos: [], observaciones: ["La etiqueta está desenfocada"] }, ids);
check("5f. foto ilegible: sin productos y con la razón", ilegible.productos.length === 0 && ilegible.observaciones[0] === "La etiqueta está desenfocada");
const basura = normalizeReading("no es json", ids);
check("5g. una respuesta rota no inventa nada", basura.tipo === "otro" && basura.productos.length === 0);

// ── 6. La factura repetida y el producto que ya existe ───────────────────
const otra = normalizeReading({ tipo: "factura", comprobante: { numero: "000 123" }, proveedor: { nombre: "DISTRIBUIDORA  LARA" } }, ids);
check("6a. la misma factura se reconoce con espacios y caja distintos", receiptKeyOf(completa) === receiptKeyOf(otra), `${receiptKeyOf(completa)} / ${receiptKeyOf(otra)}`);
const deOtroProveedor = normalizeReading({ tipo: "factura", comprobante: { numero: "000123" }, proveedor: { nombre: "Makro" } }, ids);
check("6b. el mismo número de otro proveedor es otra factura", receiptKeyOf(completa) !== receiptKeyOf(deOtroProveedor));

const catalogo = [
  { id: "p1", name: "Harina PAN", stock_opening: 5 },
  { id: "p2", name: "Harina de maíz Juana", stock_opening: null },
  { id: "p3", name: "Arroz Mary 1kg", stock_opening: 12 },
  { id: "p4", name: "Café", stock_opening: 3 },
];
check("6c. «Harina PAN 1kg» encuentra «Harina PAN»", similarProduct("Harina PAN 1kg", catalogo)?.id === "p1");
check("6d. «ARROZ MARY 1KG» encuentra «Arroz Mary 1kg» sin caja", similarProduct("ARROZ MARY 1KG", catalogo)?.id === "p3");
check("6e. «Harina» sola no reclama nada distinto", similarProduct("Harina Juana integral", catalogo) === null);
check("6f. «Café Fama de América» encuentra «Café» (sin tilde también)", similarProduct("Cafe Fama de America", catalogo)?.id === "p4");
check("6g. un producto nuevo no encuentra nada", similarProduct("Caucho Pirelli 165/70 R14", catalogo) === null);
check("6h. palabras de menos de 3 letras no bastan para emparejar", similarProduct("1 kg", catalogo) === null);

// ── 6i. Lo que coincide HOY, no cuando se leyó la foto (reporte del dueño, 2026-12-19) ──
const azucar = { id: "n1", name: "Azúcar refinada 1 kg", stock_opening: 1 };
const creados = [{ name: "Azúcar Refinada 1 kg", productId: "n1" }];
check("6i. el mismo producto en otra foto deja de salir «Por crear»", currentMatch({ nombre: "AZUCAR REFINADA 1 KG" }, null, [...catalogo, azucar], creados)?.id === "n1");
check("6j. también si al crearlo se le cambió el nombre", currentMatch({ nombre: "Azúcar refinada 1 kg" }, null, [{ ...azucar, name: "Azúcar Montalbán" }], creados)?.id === "n1");
check("6k. crear el de 1 kg no reclama el de 5 kg", currentMatch({ nombre: "Azúcar refinada 5 kg" }, null, [...catalogo, azucar], creados) === null);
check("6l. lo que coincidía al leer trae la cantidad de hoy", currentMatch({ nombre: "Café" }, { id: "p4", name: "Café", stock_opening: 99 }, catalogo, [])?.stock_opening === 3);
check("6m. si ese producto se borró, ya no coincide", currentMatch({ nombre: "Café" }, { id: "borrado", name: "Café", stock_opening: 3 }, [], []) === null);
check("6o. un producto con el mismo nombre cuenta aunque la lista no sepa que se creó", currentMatch({ nombre: "azucar refinada 1 kg" }, null, [...catalogo, azucar], [])?.id === "n1");
check("6n. sin poder leer el catálogo, vale lo que se vio al leer", currentMatch({ nombre: "Café" }, { id: "p4", name: "Café", stock_opening: 3 }, null, [])?.id === "p4");

// ── 7. El proveedor, guardado aparte (migración 272, pedido del dueño el 2026-12-17) ──
const conTodo = normalizeReading(
  {
    tipo: "factura",
    comprobante: { numero: "N° 000 123", fecha: "2026-12-10", moneda: "USD", total: 32 },
    proveedor: {
      nombre: "Distribuidora Lara, C.A.",
      rif_o_identificacion: "J-12345678-9",
      telefono: "0414-1234567, 0251-7654321",
      correo: "ventas@distlara.com",
      direccion: "Av. 20 con calle 30",
      ciudad: "Barquisimeto",
      estado: "Lara",
      pais: "Venezuela",
      sitio_web: "distlara.com",
      redes_sociales: "@distlara",
      vendedor: "Pedro",
      datos_bancarios: "Pago móvil 0102 0414-1234567",
      condiciones_de_pago: "Crédito a 15 días",
      otros_datos: "Sucursal Cabudare",
      texto_completo: "DISTRIBUIDORA LARA, C.A.\n  RIF J-12345678-9  \n\nAv. 20 con calle 30",
    },
    productos: [],
  },
  ids,
);
const fila = supplierRecordOf(conTodo);
check("7a. cada dato del proveedor va a su columna", fila?.email === "ventas@distlara.com" && fila?.city === "Barquisimeto" && fila?.state_region === "Lara" && fila?.salesperson === "Pedro" && fila?.bank_details?.startsWith("Pago móvil") && fila?.payment_terms === "Crédito a 15 días" && fila?.other_details === "Sucursal Cabudare", JSON.stringify(fila));
check("7b. el texto completo conserva sus saltos de línea y quita los vacíos", fila?.raw_text === "DISTRIBUIDORA LARA, C.A.\nRIF J-12345678-9\nAv. 20 con calle 30", JSON.stringify(fila?.raw_text));
check("7c. la clave quita la forma jurídica: «Distribuidora Lara, C.A.» es «Distribuidora Lara»", fila?.supplier_key === "distribuidora lara" && supplierKey("Distribuidora Lara") === fila?.supplier_key, fila?.supplier_key);
check("7c2. S.A., S.R.L. y F.P. también se quitan; el nombre solo nunca", supplierKey("Makro, S.A.") === "makro" && supplierKey("Inversiones X S.R.L.") === "inversiones x" && supplierKey("Juan Pérez F.P.") === "juan perez" && supplierKey("S.A.") === "s a" && supplierKey("Casa") === "casa");
check("7d. el número de factura se normaliza para no guardar dos veces la misma", fila?.document_key === "n000123" && fila?.document_number === "N° 000 123", fila?.document_key);
check("7e. la foto de un producto no guarda proveedor", supplierRecordOf(normalizeReading({ tipo: "producto", proveedor: { nombre: "Nike" }, productos: [] }, ids)) === null);
check("7f. un comprobante sin ningún dato del proveedor no guarda fila", supplierRecordOf(normalizeReading({ tipo: "ticket", proveedor: {}, productos: [] }, ids)) === null);
check("7g. un dato suelto sin nombre sí se guarda, sin clave", (() => { const f = supplierRecordOf(normalizeReading({ tipo: "ticket", proveedor: { telefono: "0414" }, productos: [] }, ids)); return f?.phone === "0414" && f?.supplier_key === null; })());
check("7h. un campo larguísimo se corta al límite de su columna", supplierRecordOf(normalizeReading({ tipo: "factura", proveedor: { nombre: "x".repeat(900) }, productos: [] }, ids))?.supplier_name?.length === 300);

// ── 8. Bultos, blísteres y sacos (pedido del dueño el 2026-12-27, con la factura de J & L) ──
const jl = normalizeReading(
  {
    tipo: "ticket",
    comprobante: { numero: "0000129529", fecha: "2026-12-23", moneda: "VES", total: 192_300.37, total_ref: 202.65 },
    proveedor: { nombre: "J & L Distribuciones C.A" },
    productos: [
      { nombre: "Mortadela Punta del Monte 10x1kg", cantidad: 1, costo_total: 30888.86, presentacion: "bulto", unidades_por_presentacion: 10, nombre_unidad: "Mortadela Punta del Monte 1 kg", confianza: "alta" },
      { nombre: "Harina Juana 20X900GR", cantidad: 6, costo_total: 95029.5, presentacion: "BULTO", nombre_unidad: "Harina Juana 900 g", confianza: "alta" },
      { nombre: "Cigarros Consul (20C) 10CAJETILLA", cantidad: 5, costo_total: 66311.4, presentacion: "blíster", unidades_por_presentacion: 20, confianza: "alta" },
      { nombre: "Cerdo Especial Delpatio 20KG", cantidad: 4, costo_total: 50936.72, presentacion: "saco", kilos_por_presentacion: 20, nombre_unidad: "Cerdo Especial Delpatio", confianza: "alta" },
      { nombre: "Jabón azul", cantidad: 2, costo_unitario: 10, costo_total: 20, presentacion: "caja", confianza: "alta" },
      { nombre: "Refresco 2 L", cantidad: 3, costo_total: 10, presentacion: "UND", confianza: "alta" },
    ],
  },
  ids,
);
const [mortadela, harina, cigarros, cerdo, jabon, refresco] = jl.productos;
const casi = (a, b) => a != null && Math.abs(a - b) < 1e-6;
const porUnidad = (l) => registrationOf(l, { as: "unit", perPack: readPerPack(l, "unit") });
check("8a. 1 bulto de 10x1kg por unidad: 10 unidades a la décima parte", porUnidad(mortadela).quantity === 10 && casi(porUnidad(mortadela).cost, 3088.886), JSON.stringify(porUnidad(mortadela)));
check("8b. por unidad entra con el nombre de la unidad", porUnidad(mortadela).name === "Mortadela Punta del Monte 1 kg");
check("8c. el mismo bulto como bulto: 1 a su precio entero", (() => { const r = registrationOf(mortadela, { as: "pack", perPack: null }); return r.quantity === 1 && casi(r.cost, 30888.86) && r.name.includes("10x1kg"); })());
check("8d. sin respuesta no hay nada que registrar", registrationOf(mortadela, null) === null && packOptions(mortadela).join() === "unit,pack");
check("8e. 6 bultos de 20: 120 unidades, leídas del nombre si el modelo calla", harina.unidades_por_presentacion === 20 && porUnidad(harina).quantity === 120 && casi(porUnidad(harina).cost, 791.9125), JSON.stringify(porUnidad(harina)));
check("8f. si el modelo dice 20 y el texto 10 cajetillas, se avisa", cigarros.requiere_revision && cigarros.observaciones.some((o) => o.includes("el texto dice 10")), JSON.stringify(cigarros.observaciones));
check("8g. un saco de 20 kg ofrece saco o kilo, nunca unidad", packOptions(cerdo).join() === "pack,kilo");
check("8h. 4 sacos por kilo: 80 kilos", (() => { const r = registrationOf(cerdo, { as: "kilo", perPack: 20 }); return r.quantity === 80 && casi(r.cost, 636.709); })());
check("8i. una caja que no dice cuántas trae no se puede desglosar hasta escribirlo", porUnidad(jabon) === null && registrationOf(jabon, { as: "unit", perPack: 0 }) === null && registrationOf(jabon, { as: "unit", perPack: 24 }).quantity === 48);
check("8j. lo comprado suelto no pregunta nada y saca su costo del total", packOptions(refresco).length === 0 && casi(registrationOf(refresco, null).cost, 10 / 3) && registrationOf(refresco, null).quantity === 3);
check("8k. la línea guarda lo impreso: 6 bultos, no 120", harina.cantidad === 6 && supplierRecordOf(jl).lines[1].quantity === 6 && supplierRecordOf(jl).lines[1].pack === "bulto" && supplierRecordOf(jl).lines[1].total === 95029.5);
check("8l. las unidades que él corrige mandan", registrationOf(mortadela, { as: "unit", perPack: 12 }).quantity === 12);
const textos = [["Mortadela 10X1KG", 10], ["Savoy 16 (5X130GR)", 5], ["Aceite 12 x 1 L", 12], ["Consul (20C) 10CAJETILLA", 10], ["Caucho 165/70 R14", null], ["Harina PAN 1kg", null], ["Tornillo 3x40", null], ["Leche 1x1kg", null], ["Agua 24X0,5L", 24]];
for (const [t, v] of textos) check(`8m. «${t}» trae ${v ?? "nada que contar"}`, unitsInText(t) === v, String(unitsInText(t)));
const suelto = normalizeReading({ tipo: "producto", productos: [{ nombre: "Leche 6x1L", cantidad: null, presentacion: "paquete", confianza: "alta" }] }, ids).productos[0];
check("8n. la foto de un producto no pregunta por bultos", packOptions(suelto).length === 0);
check("8o. la unidad no se confunde con el bulto ni 1 kg con 5 kg", similarProduct("Arroz Mary 1 kg", [{ id: "z", name: "Arroz Mary 5 kg", stock_opening: 1 }]) === null && similarProduct("Mortadela Alibal 500 gr", [{ id: "m", name: "Mortadela Alibal 500g", stock_opening: 8 }])?.id === "m");

// ── 9. La moneda de los costos, por factura ──────────────────────────────
const bcv = { date: "2026-12-23", usd: 948.9664, eur: 1015.7641 };
const ops = costCurrencyOptions(jl.comprobante, bcv, "VE");
check("9a. la REF da el cambio de la factura", Math.abs(jl.comprobante.tasa - 948.93) < 0.01, String(jl.comprobante.tasa));
check("9b. en bolívares con REF: Bs como está, dólares al cambio de la factura, euros al BCV", ops.map((o) => `${o.currency}:${o.source}`).join() === "VES:printed,USD:invoice,EUR:official", JSON.stringify(ops));
check("9c. sin REF, dólares al BCV del día de la factura", costCurrencyOptions({ moneda: "VES", tasa: null }, bcv, "VE")[1].rate === 948.9664);
check("9d. sin REF ni tasa conocida, no se inventa un cambio", costCurrencyOptions({ moneda: "VES", tasa: null }, null, "VE").length === 1);
check("9e. sin moneda a la vista se pregunta cuál es, sin convertir", costCurrencyOptions({ moneda: null, tasa: null }, bcv, "VE").every((o) => o.factor === 1 && o.source === "assumed"));
check("9f. un negocio colombiano en pesos no tiene nada que elegir", costCurrencyOptions({ moneda: "COP", tasa: null }, null, "CO").length === 1);
check("9f-bis. en Colombia, sin moneda a la vista o en dólares, también pesos y sin preguntar", [null, "USD"].every((moneda) => { const o = costCurrencyOptions({ moneda, tasa: null }, bcv, "CO"); return o.length === 1 && o[0].currency === "COP" && o[0].factor === 1; }));
check("9g. una REF mal leída se nota contra el BCV", rateLooksOff(94.8, bcv) && !rateLooksOff(948.96, bcv) && !rateLooksOff(null, bcv));
check("9h. la tasa escrita manda y si no cuadra con la REF se avisa", (() => { const r = normalizeReading({ tipo: "factura", comprobante: { moneda: "VES", total: 1000, total_ref: 2, tasa_de_cambio: 900 }, productos: [] }, ids); return r.comprobante.tasa === 900 && r.observaciones.some((o) => o.includes("no coinciden")); })());
check("9i. una factura en dólares no toma tasa del papel", normalizeReading({ tipo: "factura", comprobante: { moneda: "USD", total: 10, total_ref: 10 }, productos: [] }, ids).comprobante.tasa === null);

const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
process.exit(fallos === 0 ? 0 : 1);
