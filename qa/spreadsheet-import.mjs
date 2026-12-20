// NO DATABASE. «Importar excel» (lib/products/spreadsheet-read.ts and spreadsheet-import.ts), fed
// with files as shopkeepers write them.
//
// WHY A SUITE: every failure here is silent and comes two hundred at a time. A cost read as a price
// sells the whole catalogue at cost; «1.250» read as 1,25 prices a chair at a dollar; a total row
// becomes a product called «TOTAL». Nothing errors.
//
// Run: npm run qa:spreadsheet-import

import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { readSpreadsheet, SheetError, MAX_SHEET_ROWS } from "../lib/products/spreadsheet-read.ts";
import { columnCurrency, decimalStyle, existingIndex, priceWithMargin, readNumber, readRows, rowState, suggestMapping } from "../lib/products/spreadsheet-import.ts";

const filas = [];
function check(nombre, pasa, detalle) {
  filas.push({ nombre, pasa });
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle !== undefined && !pasa ? `  — ${JSON.stringify(detalle)}` : ""}`);
}
let n = 0;
const ids = () => `r${++n}`;
const utf8 = (s) => new TextEncoder().encode(s);
const latin = (s) => Uint8Array.from(Buffer.from(s, "latin1"));
const csv = (s, home = "USD", lastCost = null) => {
  const sheet = readSpreadsheet(typeof s === "string" ? utf8(s) : s, "lista.csv")[0];
  const m = suggestMapping(sheet.rows, home, lastCost);
  return { sheet, m, ...readRows(sheet, m, home, ids) };
};
const fails = (bytes) => {
  try {
    readSpreadsheet(bytes, "x");
    return null;
  } catch (e) {
    return e instanceof SheetError ? e.message : `NO ES SheetError: ${e}`;
  }
};

// ── 1. A real .xlsx, written by another program ─────────────────────────
const bytes = new Uint8Array(readFileSync(new URL("./fixtures/inventory.xlsx", import.meta.url)));
const book = readSpreadsheet(bytes, "inventory.xlsx");
check("1a. lee las dos hojas visibles y salta la oculta", book.map((s) => s.name).join() === "Inventario,Ropa", book.map((s) => s.name));
const inv = suggestMapping(book[0].rows, "USD");
check("1b. encuentra los títulos debajo del nombre del negocio", inv.headerRow === 1, inv.headerRow);
check("1c. reconoce las columnas en cualquier orden, y «Total» no se importa", inv.fields.join() === "stock,cost,name,price,barcode,category,supplier,ignore", inv.fields);
check("1d. la moneda sale del formato de la celda: costo $ y precio €", inv.costCurrency === "USD" && inv.priceCurrency === "EUR", inv);
const invRows = readRows(book[0], inv, "USD", ids);
const [harina, azucar, aceite, refresco] = invRows.products;
check("1e. cuatro productos: la fila TOTAL y la vacía no lo son", invRows.products.length === 4 && invRows.skipped === 1, invRows);
check("1f. números exactos", harina.price === 1.5 && harina.cost === 1 && harina.stock === 20 && azucar.stock === 10.5, harina);
check("1g. el resto de una fórmula se redondea (1,2000000000000002)", azucar.cost === 1.2, azucar.cost);
check("1h. el código de barras no pierde dígitos", harina.barcode === "7591002000011", harina.barcode);
check("1i. acentos, & y < sobreviven", harina.supplier === "Distribuidora Lara & Hijos" && azucar.name === "Azúcar Montalbán" && aceite.name === "Aceite <Vatel> 1 L", [harina.supplier, aceite.name]);
check("1j. sin precio queda vacío, nunca cero", aceite.price === null && aceite.stock === 0, aceite);
check("1k. un código no válido se avisa y no se guarda", aceite.barcode === null && aceite.notes.some((x) => x.includes("«ABC»")), aceite.notes);
check("1l. una cantidad negativa queda vacía y avisa", refresco.stock === null && refresco.notes.some((x) => x.includes("-2")), refresco);
check("1m. el número de fila es el de Excel, contando las vacías", harina.line === 4 && aceite.line === 7, [harina.line, aceite.line]);
const ropa = suggestMapping(book[1].rows, "USD");
check("1n. entre «Precio Bs» y «Precio $» se queda con dólares", ropa.fields.join() === "name,name_extra,name_extra,ignore,price" && ropa.priceCurrency === "USD", ropa);
const ropaRows = readRows(book[1], ropa, "USD", ids).products.map((p) => p.name);
check("1o. talla y color van al nombre, sin repetir la talla que ya está", ropaRows.join("|") === "Camisa Polo M Azul|Camisa Polo L Azul|Camisa Polo M Rojo", ropaRows);

// ── 2. CSV: separators, encodings, quotes ───────────────────────────────
const es = csv(latin("Producto;Precio;Cantidad\r\nAzúcar;1,50;10\r\nCafé;1.250,50;3\r\n"));
check("2a. «;», coma decimal y la codificación de Excel en español", es.products[0].name === "Azúcar" && es.products[0].price === 1.5 && es.products[1].price === 1250.5, es.products);
const en = csv('\uFEFFname,price,qty\n"Rice, white",1.50,4\n"Screw 1/2""",0.1,9\n');
check("2b. «,» con comillas y BOM", en.products[0].name === "Rice, white" && en.products[0].price === 1.5 && en.products[1].name === 'Screw 1/2"' && en.products[1].stock === 9, en.products);
const tab = csv("Nombre\tCosto\nPan\t2\n");
check("2c. tabulador (pegado desde Excel)", tab.products[0].name === "Pan" && tab.products[0].cost === 2, tab);
const sci = csv("Producto;Código de barras;Precio\nHarina;7,59E+12;2\n");
check("2d. un código recortado por Excel (7,59E+12) avisa y no se guarda", sci.products[0].barcode === null && sci.products[0].notes[0].includes("recortó"), sci.products[0]);

// ── 3. Thousands and decimals written as text ───────────────────────────
const cells = (...v) => v.map((value) => ({ value }));
const read = (v, ...column) => readNumber({ value: v }, decimalStyle(cells(v, ...column)));
check("3a. «1.250» con una coma decimal en la columna es mil doscientos cincuenta", read("1.250", "12,50").value === 1250);
check("3b. «1.250» con puntos decimales en la columna es 1,25", read("1.250", "12.50").value === 1.25);
check("3c. «1,250» con puntos decimales es mil doscientos cincuenta", read("1,250", "12.50").value === 1250);
check("3d. «1,250.50» y «1.250,50» se leen igual", read("1,250.50").value === 1250.5 && read("1.250,50").value === 1250.5);
const guess = read("1.250");
check("3e. sin nada que lo diga, se lee como en Venezuela Y se avisa", guess.value === 1250 && guess.guessed, guess);
check("3f. símbolos y palabras fuera: «$ 1,50», «Bs. 900,00», «12 und»", read("$ 1,50").value === 1.5 && read("Bs. 900,00").value === 900 && read("12 und").value === 12, [read("$ 1,50"), read("Bs. 900,00"), read("12 und")]);
check("3g. lo que no es un número no se inventa", read("consultar").unreadable && read("consultar").value === null && read("-").value === null && !read("-").unreadable);
check("3h. «1.234.567» son millones", read("1.234.567").value === 1234567);
const avisa = csv("Producto;Precio\nSilla;1.250\n").products[0];
check("3i. la duda llega a la fila como aviso", avisa.price === 1250 && avisa.notes.some((x) => x.startsWith("Revisa el precio")), avisa);

// ── 4. Titles ───────────────────────────────────────────────────────────
const codigo = csv("Código;Descripción;Precio\n001;Martillo;5\n002;Clavo;1\n");
check("4a. «Código» interno no se guarda como código de barras", codigo.m.fields.join() === "ignore,name,price", codigo.m.fields);
const codigoBarras = csv("Código;Descripción;Precio\n7591002000011;Harina;5\n");
check("4b. «Código» con códigos de barras de verdad, sí", codigoBarras.m.fields[0] === "barcode", codigoBarras.m.fields);
const desc = csv("Nombre;Descripción;Precio de venta;Precio de compra;Precio al mayor\nA1 Taza;Blanca;5;3;4\n");
check("4c. descripción, venta, compra y mayor a la vez", desc.m.fields.join() === "name,description,price,cost,wholesale", desc.m.fields);
const sinTitulos = csv("Harina PAN;2,5;10\nArroz Mary;1,5;4\nAceite;3;1\n");
check("4d. sin títulos: la primera fila también es un producto", sinTitulos.m.headerRow === -1 && sinTitulos.products.length === 3 && sinTitulos.products[0].name === "Harina PAN", sinTitulos);
check("4e. sin títulos, los números no se adivinan: los elige el dueño", sinTitulos.m.fields.join() === "name,ignore,ignore", sinTitulos.m.fields);
const numeros = csv("Producto,2024\nVenta,12\n");
check("4f. no revienta con un archivo raro", Array.isArray(numeros.products));
const soloNombre = csv("Producto\nPan\nQueso\n");
check("4g. una sola columna con los nombres", soloNombre.products.map((p) => p.name).join() === "Pan,Queso", soloNombre);

// ── 5. Currencies ───────────────────────────────────────────────────────
const bs = csv("Producto;Precio Bs;Costo Bs\nPan;900;500\n").products[0];
check("5a. un precio en bolívares no se guarda como dólares ni se convierte: pide el precio", bs.price === null && bs.priceCurrency === "USD" && bs.priceInBs === 900, bs);
const estado = (row, match = null) => rowState(row, { match, reviewed: false, rates: null, home: "USD" });
check("5a2. y el aviso se va al ponerle precio, sin pedir otra revisión", estado(bs).state === "no_price" && estado(bs).notes[0].includes("bolívares") && estado({ ...bs, price: 2 }).state === "ready" && estado({ ...bs, price: 2 }).notes.length === 0, estado({ ...bs, price: 2 }));
check("5b. el costo en bolívares sí se queda en bolívares", bs.cost === 500 && bs.costCurrency === "VES", bs);
const mezcla = csv("Producto;Precio\nA uno;$5\nB dos;€6\nC tres;$7\n");
check("5c. cada celda manda sobre su columna", mezcla.m.priceCurrency === "USD" && mezcla.products[1].priceCurrency === "EUR", mezcla.products);
const co = csv("Producto;Precio\nArepa;$ 3.500\nPan;$ 12.000,50\n", "COP");
const miles = csv("Articulo;Valor;Costo\nBujía;$ 14.900;$ 9.800\nFiltro;$ 38,000;$ 27,500\n", "COP").products;
check("5d2. en pesos, punto o coma antes de tres cifras son miles, y no pide revisar", miles[0].price === 14900 && miles[0].cost === 9800 && miles[1].price === 38000 && miles[1].cost === 27500 && miles.every((x) => x.notes.length === 0), miles);
check("5d. en Colombia «$» son pesos", co.products[0].priceCurrency === "COP" && co.products[0].price === 3500, co.products[0]);
const ultimo = csv("Producto;Costo\nPan;5\n", "USD", "EUR");
check("5e. sin moneda a la vista, el costo usa la del último producto", ultimo.m.costCurrency === "EUR", ultimo.m);

// ── 6. Repeated, and what he already has ────────────────────────────────
const rep = csv("Producto;Precio;EAN\nHarina Pan;1;7591002000011\nharina  PAN;2;7591002000011\n").products;
check("6a. un nombre repetido en el archivo avisa con su fila", rep[1].notes.some((x) => x.includes("fila 2")), rep[1].notes);
check("6b. un código repetido se queda solo en la primera", rep[0].barcode === "7591002000011" && rep[1].barcode === null, rep);
const find = existingIndex([
  { id: "p1", name: "Harina Pan", stock: 5, price: 1.5, priceCurrency: "USD", otherPrices: [], codes: [] },
  { id: "p2", name: "Otra cosa", stock: null, price: 1, priceCurrency: "USD", otherPrices: [], codes: ["7591002000011"] },
]);
check("6c. mismo nombre sin mirar acentos ni mayúsculas", find({ name: "HARINA PÁN", barcode: null })?.id === "p1");
check("6d. mismo código de barras, aunque el nombre sea otro", find({ name: "Harina Pan", barcode: "7591002000011" })?.id === "p2");
check("6e. un nombre parecido no es el mismo producto", find({ name: "Harina Pan 2 kg", barcode: null }) === null);

check("6f. lo que ya tiene nunca entra en «Crear N productos»", estado({ ...rep[0] }, { id: "p1" }).state === "exists");
const alReves = csv("Producto;Costo;Precio\nPan;5;3\n").products[0];
check("6g. con las columnas de costo y precio cambiadas, la fila se para", estado(alReves).state === "review" && estado(alReves).notes[0].includes("por debajo del costo"), estado(alReves));

// ── 7. Margins ──────────────────────────────────────────────────────────
const rates = { usd: 100, eur: 120 };
const costo = (cost, costCurrency) => ({ cost, costCurrency });
check("7a. $1 al 30 % son $1,30", priceWithMargin(costo(1, "USD"), 30, "USD", null, 2) === 1.3);
check("7b. sin costo no hay precio", priceWithMargin(costo(null, "USD"), 30, "USD", rates, 2) === null);
check("7c. un costo en bolívares necesita la tasa", priceWithMargin(costo(100, "VES"), 30, "USD", null, 2) === null && priceWithMargin(costo(100, "VES"), 30, "USD", rates, 2) === 1.3, priceWithMargin(costo(100, "VES"), 30, "USD", rates));
check("7d. pesos sin tasa, en su moneda", priceWithMargin(costo(1000, "COP"), 50, "COP", null, 2) === 1500);

// ── 7z. The currency nobody wrote ─────────────────────────────────────────
{
  const mudo = csv("Nombre;Precio\nArroz;1,50\nPasta;2,00\n", "EUR");
  check("7z1. un archivo sin moneda lo dice, aunque la última fuera euros", mudo.m.priceCurrency === "EUR" && mudo.m.priceCurrencyKnown === false, mudo.m);
  check("7z2. con «Precio $» la moneda es del archivo, no la última usada", (({ m }) => m.priceCurrency === "USD" && m.priceCurrencyKnown)(csv("Nombre;Precio $\nArroz;1,50\n", "EUR")));
  check("7z3. con «€» en las celdas también se sabe", (({ m }) => m.priceCurrency === "EUR" && m.priceCurrencyKnown)(csv("Nombre;Precio\nArroz;€ 1,50\n")));
  const sinTitulos = csv("Arroz;€ 1,50\nPasta;€ 2,00\n").sheet;
  check("7z4. una columna elegida a mano dice su moneda", columnCurrency(sinTitulos.rows, -1, 1, "USD") === "EUR" && columnCurrency(sinTitulos.rows, -1, 0, "USD") === undefined);
  check("7z5. «Notes» es la descripción", csv("Product;Price;Notes\nCable;3.50;Un metro\n").products[0].description === "Un metro");
}

// ── 7y. Section titles ─────────────────────────────────────────────
{
  const conTitulos = csv("Nombre;Precio;Cantidad\nVÍVERES;;\nArroz;1,50;4\nPASTA;2,00;\nLÁCTEOS;;\nQueso blanco;;\nSAL;;\n");
  check("7y1. salta «VÍVERES» y «LÁCTEOS» y los nombra", conTitulos.sections.join() === "VÍVERES,LÁCTEOS", conTitulos.sections);
  check("7y2. se quedan: en mayúsculas con precio, en minúsculas sin precio, y la última fila", conTitulos.products.map((p) => p.name).join() === "Arroz,PASTA,Queso blanco,SAL", conTitulos.products.map((p) => p.name));
  const soloNombres = csv("Nombre;Precio\nARROZ;\nPASTA;\nSAL;\nQUESO;3,00\n");
  check("7y3. una lista casi toda de nombres en mayúsculas no pierde ninguno", soloNombres.products.length === 4 && soloNombres.sections.length === 0, soloNombres);
}

// ── 8. Files that cannot be read say what to do ─────────────────────────
check("8a. un .xls antiguo o con contraseña", fails(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]))?.includes(".xlsx"));
check("8b. un PDF", fails(utf8("%PDF-1.7"))?.includes("PDF"));
check("8c. vacío", fails(new Uint8Array())?.includes("vacío"));
check("8d. un zip dañado", fails(bytes.slice(0, 900))?.includes("dañado"), fails(bytes.slice(0, 900)));
check("8e. un binario cualquiera", fails(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]))?.includes("No podemos leer"));
const largo = `Producto;Precio\n${Array.from({ length: MAX_SHEET_ROWS + 50 }, (_, i) => `P${i};1`).join("\n")}`;
check("8f. demasiadas filas se rechaza, no se corta en silencio", fails(utf8(largo))?.includes("Divídelo"), fails(utf8(largo)));
const antes = performance.now();
csv(`Producto;Costo;Precio\n${Array.from({ length: MAX_SHEET_ROWS }, (_, i) => `Producto número ${i};1,5;2,5`).join("\n")}`);
check("8g. 2.000 filas se leen en menos de 2 segundos", performance.now() - antes < 2000, performance.now() - antes);


// ── 9. A file built to keep the server busy ─────────────────────────────
// A .xlsx is a zip, so a file of under 1 KB can hold megabytes of XML. Until the v0.21.0 checklist
// (2026-12-20) the reader found rows, cells and shared strings with lazy regexes, and XML that
// opens a tag without closing it cost the square of its size: 200 KB took 2,9 s, and the cap is
// 60 MB. These build such files in memory. The controls (9f to 9h) are what stops «fixing» it by
// refusing everything.
const xlsx = (parts) => {
  const enc = new TextEncoder();
  const local = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(parts)) {
    const n = enc.encode(name);
    const packed = deflateRawSync(enc.encode(text));
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(at, 42);
    local.push(head, n, packed);
    central.push(dir, n);
    at += 30 + n.length + packed.length;
  }
  const dirBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(dirBytes.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dirBytes, end]));
};
const workbookOf = (sheet, strings = "<sst></sst>") =>
  xlsx({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Hoja" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": strings,
    "xl/worksheets/sheet1.xml": sheet,
  });
const timed = (file) => {
  const t = performance.now();
  const error = fails(file);
  return { ms: performance.now() - t, error };
};
const KB200 = 200 * 1024;
const openRows = timed(workbookOf(`<worksheet><sheetData>${"<row>".repeat(KB200 / 5)}</sheetData></worksheet>`));
check("9a. 200 KB de filas sin cerrar se contestan en menos de 300 ms", openRows.ms < 300 && openRows.error !== null, openRows);
const openCells = timed(workbookOf(`<worksheet><sheetData><row r="1">${"<c>".repeat(KB200 / 3)}</row></sheetData></worksheet>`));
check("9b. 200 KB de celdas sin cerrar, igual", openCells.ms < 300 && openCells.error !== null, openCells);
const openStrings = timed(workbookOf('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>', `<sst>${"<si>".repeat(KB200 / 4)}</sst>`));
check("9c. 200 KB de textos compartidos sin cerrar, igual", openStrings.ms < 300, openStrings);
const brokenTag = timed(workbookOf(`<worksheet><sheetData>${"<row ".repeat(KB200 / 5)}</sheetData></worksheet>`));
check("9d. una etiqueta que abre otra por dentro es un archivo dañado, y rápido", brokenTag.ms < 300 && brokenTag.error?.includes("dañado"), brokenTag);
const longText = "x".repeat(20_000);
const manyCells = Array.from({ length: 1500 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c></row>`).join("");
const inflated = timed(workbookOf(`<worksheet><sheetData>${manyCells}</sheetData></worksheet>`, `<sst><si><t>${longText}</t></si></sst>`));
check("9e. miles de celdas apuntando a un mismo texto largo no inflan la respuesta", inflated.error?.includes("demasiado grande"), inflated);
{
  const rows = readSpreadsheet(
    workbookOf(
      '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>Precio</x:t></x:is></x:c></x:row>' +
        '<x:row r="2"/><x:row r="3"><x:c r="A3" t="s"><x:v>1</x:v></x:c><x:c r="B3"><x:v>1.5</x:v></x:c><x:c r="C3" s="1"/></x:row></x:sheetData></x:worksheet>',
      "<sst><si><t>Nombre</t></si><si><r><t>Arroz </t></r><rPh><t>guía</t></rPh><r><t>blanco</t></r></si><si/></sst>",
    ),
    "x.xlsx",
  )[0];
  check("9f. control: un libro con prefijo, fila vacía, texto en línea y guía fonética se lee igual", rows.rows.length === 2 && rows.rows[0].map((c) => c.value).join() === "Nombre,Precio" && rows.rows[1][0].value === "Arroz blanco" && rows.rows[1][1].value === 1.5, rows.rows);
  check("9g. control: el número de fila sigue siendo el de Excel", rows.lines.join() === "1,3", rows.lines);
}
const blankRows = '<row><c s="1"/></row>'.repeat(300_000);
const sparse = readSpreadsheet(workbookOf(`<worksheet><sheetData><row r="1"><c t="inlineStr"><is><t>Pan</t></is></c></row>${blankRows}<row><c t="inlineStr"><is><t>Queso</t></is></c></row></sheetData></worksheet>`), "x.xlsx")[0];
check("9i. control: 300.000 filas vacías con formato no cuentan, y la fila de después conserva su número", sparse.rows.length === 2 && sparse.lines.join() === "1,300002", sparse.lines);
const tooMany = timed(workbookOf(`<worksheet><sheetData>${"<row><c><v>1</v></c></row>".repeat(MAX_SHEET_ROWS + 500)}</sheetData></worksheet>`));
check("9j. un Excel con filas de más se rechaza diciendo cuántas tiene", tooMany.error?.includes("2.500 filas"), tooMany);
const millions = timed(workbookOf(`<worksheet><sheetData>${"<row><c><v>1</v></c></row>".repeat(400_000)}</sheetData></worksheet>`));
check("9k. 400.000 filas (25 KB de archivo) se rechazan en menos de 1 segundo", millions.ms < 1000 && millions.error?.includes("Divídelo"), millions);
const full = Array.from({ length: MAX_SHEET_ROWS }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>Producto número ${i} &amp; compañía</t></is></c><c r="B${i + 1}"><v>${i}.5</v></c></row>`).join("");
const fullRead = timed(workbookOf(`<worksheet><sheetData>${full}</sheetData></worksheet>`));
check("9h. control: un libro lleno (2.000 filas) se lee, y en menos de 2 segundos", fullRead.error === null && fullRead.ms < 2000, fullRead);

const mal = filas.filter((f) => !f.pasa).length;
console.log(`\n${filas.length - mal}/${filas.length}`);
process.exit(mal ? 1 : 0);
