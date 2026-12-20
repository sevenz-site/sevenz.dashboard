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
  receiptKeyOf,
  similarProduct,
  currentMatch,
  looksAbbreviated,
  supplierRecordOf,
  supplierKey,
} from "../lib/products/ai-reading.ts";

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

const fallos = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan.`);
process.exit(fallos === 0 ? 0 : 1);
