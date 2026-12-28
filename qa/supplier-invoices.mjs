// NO DATABASE, NO MODEL. The rules of a supplier's invoice (CT-197): what is kept of a reading, how
// two photos of one invoice become one, and what a correction may write.
//
// WHY A SUITE: none of these fails out loud. A second page that overwrites a correction, or a «no»
// where the paper says nothing, is found the day he claims a warranty.
//
// Run: npm run qa:supplier-invoices

import { normalizeReading, productReadingPrompt, supplierRecordOf } from "../lib/products/ai-reading.ts";
import { ALL_FIELDS, documentKeyOf, invoiceTitle, isSameInvoice, mergeInvoice, stockReceiptKeys, readCorrection, supplierKeyOrNull } from "../lib/suppliers/invoice.ts";
import { invoiceBack, invoiceOriginFrom, supplierHref, isSupplierInvoiceRoute } from "../lib/suppliers/routes.ts";
import { parseMoneyInput } from "../lib/products/price.ts";

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle !== undefined && !pasa ? `  — ${JSON.stringify(detalle)}` : ""}`);
}
let n = 0;
const ids = () => `l${++n}`;
const leer = (x) => supplierRecordOf(normalizeReading(x, ids));

const nevera = {
  tipo: "factura",
  comprobante: { numero: "00123", fecha: "2026-03-14", moneda: "USD", total: 522 },
  proveedor: { nombre: "Distribuidora Andina, C.A.", telefono: "0414-1234567" },
  compra: {
    cajero: "Luis", metodo_de_pago: "Tarjeta 4111 1111 1111 1234", comprador: "Marta Pérez", identificacion_comprador: "V-12345678",
    factura_fiscal: true, iva: "con_iva", monto_iva: 72, subtotal: 500, descuentos: "10% por pago de contado", monto_descuento: 50,
    garantia: "6 días", plazo_devoluciones: "15 días", politicas: ["No se realiza devolución de dinero", "Los productos refrigerados no tienen cambios"],
  },
  productos: [{ nombre: "Nevera 12 pies", texto_crudo: "NEVERA 12P", cantidad: 1, costo_unitario: 500, costo_total: 500, confianza: "alta" }],
};
const f = leer(nevera);
check("1a. los 13 datos que pidió el dueño van a su columna", f.cashier === "Luis" && f.buyer_name === "Marta Pérez" && f.buyer_tax_id === "V-12345678" && f.is_fiscal === true && f.tax_treatment === "taxed" && f.tax_amount === 72 && f.document_subtotal === 500 && f.discounts === "10% por pago de contado" && f.discount_amount === 50 && f.warranty === "6 días" && f.return_deadline === "15 días" && f.document_total === 522, f);
check("1b. cada política en su línea", f.policies === "No se realiza devolución de dinero\nLos productos refrigerados no tienen cambios", f.policies);
check("1c. de una tarjeta solo quedan los 4 últimos", f.payment_method === "Tarjeta •••• 1234", f.payment_method);
check("1d. un teléfono de pago móvil no se tapa", leer({ ...nevera, compra: { metodo_de_pago: "Pago móvil 0414-1234567" } }).payment_method === "Pago móvil 0414-1234567");
check("1e. guarda los productos como están en el papel", f.lines.length === 1 && f.lines[0].raw === "NEVERA 12P" && f.lines[0].total === 500);

const callada = leer({ tipo: "ticket", comprobante: { total: 10 }, proveedor: {}, productos: [] });
check("2a. lo que el papel no dice queda vacío, nunca «no» ni cero", callada.is_fiscal === null && callada.tax_treatment === null && callada.tax_amount === null && callada.warranty === null && callada.policies === null, callada);
check("2b. un ticket sin proveedor también se guarda, sin clave", callada.supplier_key === null && callada.document_total === 10);
check("2c. un valor inventado de IVA o de fiscal se descarta", (() => { const x = leer({ ...nevera, compra: { iva: "quizás", factura_fiscal: "sí" } }); return x.tax_treatment === null && x.is_fiscal === null; })());
check("2d. la foto de un producto, y una ilegible, no son facturas", leer({ tipo: "producto", productos: [{ nombre: "Nike" }] }) === null && leer({ tipo: "otro", productos: [] }) === null && leer({ tipo: "factura", productos: [] }) === null);
check("2e. cada campo del guardado cabe en su columna", (() => { const largo = "x".repeat(9000); const x = leer({ tipo: "factura", proveedor: {}, compra: { cajero: largo, metodo_de_pago: largo, comprador: largo, identificacion_comprador: largo, descuentos: largo, garantia: largo, plazo_devoluciones: largo, politicas: [largo] }, productos: [] }); return ALL_FIELDS.every((d) => !d.max || x[d.key] == null || x[d.key].length <= d.max); })());
check("2f. las instrucciones a la AI piden los datos nuevos", ["cajero", "comprador", "factura_fiscal", "garantia", "plazo_devoluciones", "politicas"].every((k) => productReadingPrompt().includes(`"${k}"`)));

const guardada = { ...f, photo_paths: ["b/facturas/1.jpg"], corrected_fields: [] };
const reverso = leer({ tipo: "factura", comprobante: { numero: "123" }, proveedor: { nombre: "Distribuidora Andina" }, compra: { garantia: "6 meses" }, productos: [{ nombre: "Cable", texto_crudo: "CABLE", cantidad: 2, costo_unitario: 11, costo_total: 22 }] });
check("3a. la segunda hoja no pisa lo guardado", !("warranty" in mergeInvoice(guardada, reverso, "b/facturas/2.jpg")));
const linea = (name, raw, total, quantity = 1) => ({ name, raw, quantity, unit_cost: null, total });
const dosVeces = { ...guardada, lines: [linea("Mortadela Alibal 20x500gr", "1,00 MORTADELA ALIBAL 20X500GR ( BULTO )", 28491.77), linea("Harina Juana", "HARINA", 95029.5, 6)] };
const releida = { ...reverso, lines: [linea("MORTADELA ALIBAL 20X500", "1,00 MORTADELA ALIBAL 20X500GR Total ( BULTO ) 28.491,77", 28491.77), linea("Jabón azul", "JABON", 95029.5, 6)] };
check("3b0. releída en otra foto, la misma línea escrita distinto no se duplica, y la nueva sí entra", mergeInvoice(dosVeces, releida, "b/facturas/9.jpg").lines?.length === 3, JSON.stringify(mergeInvoice(dosVeces, releida, "b/facturas/9.jpg").lines?.map((l) => l.name)));
check("3b1. la misma foto otra vez no añade ninguna línea", mergeInvoice({ ...dosVeces, photo_paths: ["b/facturas/9.jpg"] }, releida, "b/facturas/9.jpg").lines === undefined);
check("3b. y sí añade su foto y sus productos", (() => { const m = mergeInvoice(guardada, reverso, "b/facturas/2.jpg"); return m.photo_paths.length === 2 && m.lines.length === 2; })());
check("3c. rellena lo que faltaba", mergeInvoice({ ...guardada, warranty: null }, reverso, null).warranty === "6 meses");
check("3d. un campo que el dueño vació no se rellena", !("warranty" in mergeInvoice({ ...guardada, warranty: null, corrected_fields: ["warranty"] }, reverso, null)));
check("3e. la misma foto otra vez no cambia nada", Object.keys(mergeInvoice(guardada, f, "b/facturas/1.jpg")).length === 0, mergeInvoice(guardada, f, "b/facturas/1.jpg"));

// ── THE SAME INVOICE WITH NO NUMBER (2026-12-27) ──
const AHORA = Date.parse("2026-12-27T15:00:00Z"), hace = (h) => new Date(AHORA - h * 36e5).toISOString();
const prod = (nombre, cantidad, costo_total) => ({ nombre, texto_crudo: nombre.toUpperCase(), cantidad, costo_unitario: null, costo_total });
const nota = (over = {}, comprobante = {}) => leer({ tipo: "nota_entrega", comprobante: { fecha: "2026-12-20", moneda: "USD", total: 100, ...comprobante }, proveedor: { nombre: "Quesos La Pastora" }, productos: [prod("Queso blanco", 5, 30), prod("Jamón", 2, 20), prod("Mortadela", 3, 25), prod("Salchicha", 4, 15), prod("Mantequilla", 1, 10)], ...over });
const vieja = (over = {}, r = nota()) => ({ ...r, corrected_fields: [], photo_paths: ["b/facturas/1.jpg"], created_at: hace(24 * 5), ...over });
const misma = (g, r) => isSameInvoice(g, r, AHORA);
const cinco = () => [prod("Queso blanco", 5, 30), prod("Jamón", 2, 20), prod("Mortadela", 3, 25), prod("Salchicha", 4, 15), prod("Mantequilla", 1, 10)];
check("6a. sin número, otra foto de la misma nota es la misma", misma(vieja(), nota()));
check("6b. también si una línea se leyó distinta, y esa línea no se suma", (() => { const r = nota({ productos: [...cinco().slice(0, 4), prod("Mantequilla", 7, 10)] }); return misma(vieja(), r) && mergeInvoice(vieja(), r, "b/facturas/2.jpg", true).lines === undefined; })());
check("6c. otro día, otro total u otra moneda: otra compra", !misma(vieja(), nota({}, { fecha: "2026-12-21" })) && !misma(vieja(), nota({}, { total: 101 })) && !misma(vieja(), nota({}, { moneda: "EUR" })));
check("6d. otro proveedor: otra compra; el mismo RIF escrito distinto: la misma", !misma(vieja(), nota({ proveedor: { nombre: "Lácteos Juan" } })) && misma(vieja({ tax_id: "J-123-4" }), nota({ proveedor: { nombre: "Quesera Pastora", rif: "J1234" } })));
check("6e. dos números distintos nunca son la misma", !misma(vieja({}, nota({}, { numero: "10" })), nota({}, { numero: "11" })));
check("6f. si en una foto se ve el número y en la otra no, es la misma", misma(vieja({}, nota({}, { numero: "10" })), nota()) && misma(vieja(), nota({}, { numero: "10" })));
check("6g. otros productos con el mismo total: otra compra (o su segunda hoja)", !misma(vieja(), nota({ productos: cinco().slice(0, 3).concat(prod("Pan", 1, 15), prod("Leche", 1, 10)) })));
check("6h. sin fecha, el mismo pedido una semana después es otra compra", !misma(vieja({ created_at: hace(24 * 7) }, nota({}, { fecha: null })), nota({}, { fecha: null })));
check("6i. sin fecha, fotografiada otra vez el mismo día es la misma", misma(vieja({ created_at: hace(3) }, nota({}, { fecha: null })), nota({}, { fecha: null })));
check("6j. sin total, tienen que coincidir todos los productos", misma(vieja({}, nota({}, { total: null })), nota({}, { total: null })) && !misma(vieja({}, nota({}, { total: null })), nota({ productos: cinco().slice(0, 4) }, { total: null })));
check("6k. un ticket sin productos nunca se junta", !misma(vieja({}, nota({ productos: [] })), nota({ productos: [] })));
check("6l. lo que el dueño corrigió a mano no la separa", misma(vieja({ document_total: 99, corrected_fields: ["document_total"] }), nota()));

// ── STOCK ALREADY ADDED (2026-12-27) ──
const lec = (numero) => ({ tipo: "nota_entrega", comprobante: { numero }, proveedor: { nombre: "Quesos La Pastora" } });
const claves = (numero, kept) => stockReceiptKeys(lec(numero), kept);
check("7a. sin número se anota con la factura guardada", claves(null, { id: "x", numberKey: null }).add === "invoice|x" && claves(null, null).add === null && claves(null, null).look.length === 0);
check("7b. con número se anota con el número, como siempre", claves("88", { id: "x", numberKey: "quesos la pastora|88" }).add === "quesos la pastora|88" && claves("88", null).add === "quesos la pastora|88");
check("7c. sumada sin número y luego una foto donde sí se lee, y al revés: se encuentra", claves("88", { id: "x", numberKey: "quesos la pastora|88" }).look.includes(claves(null, { id: "x", numberKey: null }).add) && claves(null, { id: "x", numberKey: "quesos la pastora|88" }).look.includes(claves("88", null).add));
check("7d. otra factura no se confunde", !claves(null, { id: "y", numberKey: null }).look.includes("invoice|x"));

const corregir = (x) => readCorrection(x, f, parseMoneyInput);
check("4a. corrige la garantía y solo eso", (() => { const r = corregir({ warranty: "6 meses", cashier: "Luis" }); return r.ok && Object.keys(r.changed).join() === "warranty"; })());
check("4b. un monto escrito con miles y coma", corregir({ document_total: "1.522,50" }).changed?.document_total === 1522.5);
check("4c. vacío es «no lo dice»", corregir({ is_fiscal: "", tax_amount: "" }).changed?.is_fiscal === null && corregir({ tax_amount: "" }).changed?.tax_amount === null);
check("4d. «No es fiscal» se guarda como no", corregir({ is_fiscal: "false" }).changed?.is_fiscal === false);
check("4e. rechaza un monto con letras, una fecha imposible y opciones inventadas", [{ document_total: "abc" }, { document_total: "-5" }, { document_date: "2026-02-31" }, { document_currency: "XXX" }, { tax_treatment: "toString" }, { is_fiscal: "1" }].every((x) => !corregir(x).ok));
check("4f. un campo que no es de la factura se ignora", (() => { const r = corregir({ owner_id: "otro", photo_paths: "x", id: "y" }); return r.ok && Object.keys(r.changed).length === 0; })());
check("4g. rechaza un texto que no cabe", !corregir({ cashier: "x".repeat(201) }).ok);

check("4h. en Colombia la moneda solo se corrige a pesos", !readCorrection({ document_currency: "USD" }, { ...f, document_currency: null }, parseMoneyInput, "CO").ok && readCorrection({ document_currency: "COP" }, { ...f, document_currency: null }, parseMoneyInput, "CO").changed?.document_currency === "COP" && readCorrection({ document_currency: "EUR" }, { ...f, document_currency: null }, parseMoneyInput, "VE").ok);

check("5a. las claves salen del dato corregido", documentKeyOf("N° 00-123") === "n00123" && supplierKeyOrNull("Distribuidora Andina C.A.") === "distribuidora andina" && supplierKeyOrNull(" ") === null);
check("5b. «N°» no sale dos veces en el título", invoiceTitle({ document_kind: "factura", document_number: "N° 123" }) === "Factura N° 123" && invoiceTitle({ document_kind: "ticket", document_number: null }) === "Ticket sin número");
check("5c. volver regresa a donde se entró", invoiceBack(invoiceOriginFrom({ volver: "reportes" }), "makro").href === "/reportes?tab=proveedores&abrir=proveedor-makro" && invoiceBack(invoiceOriginFrom({ volver: "https://otro.com" }), "makro").href === "/proveedores/makro" && invoiceBack(invoiceOriginFrom({}), null).href === "/proveedores/sin-proveedor");
check("5d. la lista conserva la barra y la factura no", !isSupplierInvoiceRoute("/proveedores") && !isSupplierInvoiceRoute(supplierHref("facturas")) && isSupplierInvoiceRoute("/proveedores/facturas/x"));

const malas = filas.filter((x) => !x).length;
console.log(`\n${filas.length - malas}/${filas.length}`);
process.exit(malas ? 1 : 0);
