import { hasValidCheckDigit, normalizeBarcode } from "@/lib/barcodes/normalize";
import { tidyMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { normalizeName } from "@/lib/products/ai-reading";
import { MAX_NOMBRE_DE_CATEGORIA, limpiarNombreDeCategoria } from "@/lib/products/categories";
import { currencyName, marginFromPrice, priceFromCost, suggestedPrice, type BolivarRates, type CostCurrency, type PriceCurrency } from "@/lib/products/price";
import type { SheetCell, SheetCurrency, SheetData } from "@/lib/products/spreadsheet-read";

// «IMPORTAR EXCEL»: FROM ROWS OF CELLS TO PRODUCTS (owner's request of 2026-12-18: «estos
// formatos podrían estar organizados en diferentes columnas, diferentes orden de esas columnas»).
//
// Pure, with no screen and no database: `qa:spreadsheet-import` feeds it files as shopkeepers
// write them. Three steps, and the owner can correct the first two on screen:
//   1. `suggestMapping`: which row holds the titles and what each column is.
//   2. `readRows`: each row as a product, with what is missing or odd written beside it.
//   3. the screen saves them, one by one or all at once (his answer of that day).
//
// NOTHING IS INVENTED. A cell that cannot be read is empty and says so; it is never a zero.
// Margins are the one figure calculated here, and only with the margin he types.

export type ImportField =
  | "ignore"
  | "name"
  | "name_extra"
  | "price"
  | "wholesale"
  | "cost"
  | "stock"
  | "barcode"
  | "supplier"
  | "category"
  | "description";

export const FIELD_LABEL: Record<ImportField, string> = {
  ignore: "No importar",
  name: "Nombre del producto",
  name_extra: "Agregar al nombre (talla, color…)",
  price: "Precio de venta al detal",
  wholesale: "Precio de venta al mayor",
  cost: "Costo",
  stock: "Cantidad en inventario",
  barcode: "Código de barras",
  supplier: "Proveedor",
  category: "Categoría",
  description: "Descripción",
};

export const FIELD_ORDER: ImportField[] = ["name", "name_extra", "price", "wholesale", "cost", "stock", "barcode", "supplier", "category", "description", "ignore"];

export type Mapping = {
  // Index of the row with the titles, or -1 when the file has none.
  headerRow: number;
  // One entry per column of the sheet.
  fields: ImportField[];
  // The currency of every price and of every cost whose own cell does not show another one.
  priceCurrency: PriceCurrency;
  costCurrency: CostCurrency;
  // FALSE when nothing in the file says the price's currency and it was filled in with the last one
  // used. The screen then says so: on 2026-12-18 a list with no currency, loaded right after one in
  // euros, came out whole in euros with nothing on the way to notice it.
  priceCurrencyKnown: boolean;
};

// Title words, already normalised (no accents, lower case). Order matters: the first field that
// recognises a title keeps it, so «precio de costo» is a cost and «precio al mayor» wholesale.
const TITLES: [ImportField, RegExp][] = [
  ["barcode", /\b(barras?|ean|upc|gtin|barcode)\b/],
  ["cost", /\b(costos?|coste|cost|precio (de )?compra|p compra|compra|precio proveedor)\b/],
  ["wholesale", /\b(mayor|mayoreo|mayorista|wholesale)\b/],
  ["stock", /\b(cantidad(es)?|cant|stock|existencias?|inventario|disponibles?|unidades|und|uds|qty|quantity)\b/],
  ["supplier", /\b(proveedor(es)?|supplier|distribuidora?|vendor)\b/],
  ["category", /\b(categorias?|category|departamento|rubro|linea|familia|grupo)\b/],
  ["name_extra", /\b(tallas?|color(es)?|medidas?|presentacion|tamano|size)\b/],
  ["price", /\b(precios?|pvp|price|venta|valor|detal|p v p|p unitario|ref)\b/],
  ["description", /\b(descripcion|detalles?|description|observacion(es)?|notas?|notes?)\b/],
  ["name", /\b(nombres?|productos?|articulos?|items?|mercancia|name|product|title)\b/],
];
// «Total», «subtotal», «% ganancia», «precio total»: figures of the file's own sums.
const NOT_A_FIELD = /\b(total|subtotal|ganancia|margen|utilidad|iva|porcentaje|minimo|minima|fecha|sku)\b/;

function fieldOfTitle(title: string): ImportField | null {
  const t = normalizeName(title);
  if (t === "" || t.length > 60 || NOT_A_FIELD.test(t)) return null;
  // «Código de producto» is a code and not a name; alone, `suggestMapping` decides by its values.
  if (/\b(codigos?|cod|code|referencia|id)\b/.test(t) && !/\b(barras?|ean|upc)\b/.test(t)) return null;
  for (const [field, re] of TITLES) if (re.test(t)) return field;
  return null;
}

const isCodeTitle = (title: string) => /\b(codigos?|cod|code)\b/.test(normalizeName(title));

const text = (c: SheetCell | undefined): string => (c?.value == null ? "" : String(c.value).trim());
const hasLetters = (s: string) => /\p{L}{2,}/u.test(s);
const looksNumeric = (c: SheetCell | undefined) => typeof c?.value === "number" || (text(c) !== "" && !hasLetters(text(c).replace(/bs\.?|usd|eur|cop|ves|ref/gi, "")) && /\d/.test(text(c)));

// «$» in a Colombian shop is the peso; everywhere else this app works, the dollar.
function currencyShown(s: string, home: PriceCurrency): SheetCurrency | undefined {
  if (/€|\beuros?\b|\beur\b/i.test(s)) return "EUR";
  if (/\bbs\.?f?(?![a-z])|\bves\b|bol[ií]var/i.test(s)) return "VES";
  if (/\bcop\b|\bpesos?\b/i.test(s)) return "COP";
  if (/\busd\b|d[oó]lar/i.test(s)) return "USD";
  if (/\$/.test(s)) return home === "COP" ? "COP" : "USD";
  if (/\bref\b/i.test(s) && home !== "COP") return "USD";
  return undefined;
}

function cellCurrency(c: SheetCell | undefined, home: PriceCurrency): SheetCurrency | undefined {
  if (c?.currency) return c.currency === "USD" && home === "COP" ? "COP" : c.currency;
  return typeof c?.value === "string" ? currencyShown(c.value, home) : undefined;
}

// The currency a column says it is in, by its title or else by most of its cells. Also asked when he
// picks by hand what a column is: the reader had not looked at it as a price.
export function columnCurrency(rows: SheetCell[][], headerRow: number, index: number, home: PriceCurrency): SheetCurrency | undefined {
  if (index < 0) return undefined;
  const inTitle = headerRow >= 0 ? currencyShown(text(rows[headerRow][index]), home) : undefined;
  if (inTitle) return inTitle;
  const counts = new Map<SheetCurrency, number>();
  for (const r of rows.slice(headerRow + 1)) {
    const k = cellCurrency(r[index], home);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function suggestMapping(rows: SheetCell[][], home: PriceCurrency, lastCost: CostCurrency | null = null): Mapping {
  const width = rows[0]?.length ?? 0;

  // THE TITLES are the row, among the first 15, with the most recognised ones. Files carry the
  // shop's name, a date or a logo above them.
  let headerRow = -1;
  let best = 0;
  rows.slice(0, 15).forEach((row, i) => {
    // A title is words, so a row with figures is already a product («Harina para venta», 12, 3).
    if (row.some((c) => typeof c.value === "number")) return;
    const found = new Set(row.map((c) => fieldOfTitle(text(c)) ?? (isCodeTitle(text(c)) ? "barcode" : null)).filter(Boolean));
    if (found.size > best && (found.size >= 2 || row.filter((c) => text(c)).length <= 2)) {
      best = found.size;
      headerRow = i;
    }
  });

  const body = rows.slice(headerRow + 1);
  const titles = headerRow >= 0 ? rows[headerRow].map(text) : Array.from({ length: width }, () => "");
  const fields: ImportField[] = titles.map((t) => fieldOfTitle(t) ?? "ignore");
  const take = (i: number, f: ImportField) => {
    fields[i] = f;
  };
  const column = (i: number) => body.map((r) => r[i]).filter((c) => text(c) !== "");
  const share = (i: number, test: (c: SheetCell) => boolean) => {
    const cells = column(i);
    return cells.length === 0 ? 0 : cells.filter(test).length / cells.length;
  };

  // A «Código» column is a barcode only if its values are: an internal code (001, A-15) saved as
  // a barcode would answer the scanner with the wrong product. He can still choose it by hand.
  titles.forEach((t, i) => {
    if (fields[i] === "ignore" && (isCodeTitle(t) || headerRow === -1) && !fields.includes("barcode") && share(i, isRetailBarcode) >= 0.6) take(i, "barcode");
  });

  // NO COLUMN SAYS «NOMBRE»: «Descripción» usually is the name in a price list. Without titles at
  // all, the name is the column with the most different words.
  if (!fields.includes("name")) {
    const d = fields.indexOf("description");
    if (d >= 0) take(d, "name");
    else {
      let pick = -1;
      let most = 0;
      for (let i = 0; i < width; i++) {
        if (fields[i] !== "ignore") continue;
        const different = new Set(column(i).filter((c) => hasLetters(text(c)) && !looksNumeric(c)).map(text)).size;
        if (different > most) {
          most = different;
          pick = i;
        }
      }
      if (pick >= 0) take(pick, "name");
    }
  }

  // One column per field, except what is added to the name. The first one wins, and the rest are
  // «No importar» in sight: a file with «Precio $» and «Precio Bs» keeps the one Sevenz can use.
  for (const f of ["price", "wholesale", "cost"] as const) {
    const all = fields.flatMap((x, i) => (x === f ? [i] : []));
    if (all.length < 2) continue;
    const currencyAt = (i: number) => currencyShown(titles[i], home) ?? column(i).map((c) => cellCurrency(c, home)).find(Boolean);
    const keep = all.find((i) => currencyAt(i) === home) ?? all.find((i) => currencyAt(i) !== "VES") ?? all[0];
    for (const i of all) if (i !== keep) take(i, "ignore");
  }
  for (const f of FIELD_ORDER) {
    if (f === "ignore" || f === "name_extra") continue;
    const first = fields.indexOf(f);
    fields.forEach((x, i) => {
      if (x === f && i !== first) take(i, "ignore");
    });
  }

  const currencyOf = (f: ImportField) => columnCurrency(rows, headerRow, fields.indexOf(f), home);
  const price = currencyOf("price") ?? currencyOf("wholesale");
  return {
    headerRow,
    fields,
    // A price list in bolívares stays marked as bolívares: the screen explains that Sevenz prices
    // are in dollars or euros. Calling it dollars would sell a Bs. 900 flour at $900.
    priceCurrency: price ?? home,
    priceCurrencyKnown: price != null,
    costCurrency: currencyOf("cost") ?? price ?? (lastCost && lastCost !== "OTHER" ? lastCost : home),
  };
}

function isRetailBarcode(c: SheetCell): boolean {
  const code = normalizeBarcode(text(c));
  return code != null && /^\d{8}$|^\d{13}$|^\d{14}$/.test(code) && hasValidCheckDigit(code);
}

// ── NUMBERS WRITTEN AS TEXT ───────────────────────────────────────────
//
// A .xlsx number arrives as a number and is never guessed. In a .csv everything is text, and
// «1.250» is 1250 in one file and 1,25 in another. ONE FILE WRITES ONE WAY, so the column decides:
// if any value in it can only be read with the comma as decimal («1.250,50», «12,5»), a lone dot
// before three digits is thousands, and the other way round. When nothing in the column says, it
// is read as Venezuela writes it, and the row says it was a guess.
export type DecimalStyle = "comma" | "dot" | null;

const digitsOf = (s: string) => s.replace(/\bbs\.?f?(?![a-z])|\b(usd|eur|cop|ves|ref|und|uds?|unidades|kg|pesos?|euros?)\b\.?|d[oó]lar(es)?|bol[ií]var(es)?/gi, "").replace(/[$€\s\u00a0%]/g, "").replace(/^[.,:]+|[.,]+$/g, "");

export function decimalStyle(cells: readonly SheetCell[]): DecimalStyle {
  let comma = 0;
  let dot = 0;
  for (const c of cells) {
    if (typeof c.value !== "string") continue;
    const s = digitsOf(c.value);
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma >= 0 && lastDot >= 0) {
      if (lastComma > lastDot) comma++;
      else dot++;
    } else if (lastComma >= 0) {
      if (s.indexOf(",") !== lastComma) dot++;
      else if (s.length - lastComma - 1 !== 3) comma++;
    } else if (lastDot >= 0) {
      if (s.indexOf(".") !== lastDot) comma++;
      else if (s.length - lastDot - 1 !== 3) dot++;
    }
  }
  if (comma === dot) return null;
  return comma > dot ? "comma" : "dot";
}

export function readNumber(c: SheetCell | undefined, style: DecimalStyle, pesos = false): { value: number | null; guessed: boolean; unreadable: boolean } {
  const none = { value: null, guessed: false, unreadable: false };
  if (!c || c.value == null) return none;
  // Four decimals is what the columns keep; the rest is a formula's tail (1.2000000000000002).
  if (typeof c.value === "number") return { value: Math.round(c.value * 1e4) / 1e4, guessed: false, unreadable: false };
  let s = digitsOf(c.value);
  if (s === "" || /^[-–—]+$/.test(s) || /^n\/?a$/i.test(s)) return none;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (!/^-?\d[\d.,]*$/.test(s)) return { ...none, unreadable: true };
  const commas = (s.match(/,/g) ?? []).length;
  const dots = (s.match(/\./g) ?? []).length;
  let decimal: "," | "." | null = null;
  let guessed = false;
  if (commas > 0 && dots > 0) decimal = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
  else if (commas + dots === 1) {
    const sep = commas ? "," : ".";
    const behind = s.length - s.indexOf(sep) - 1;
    if (behind !== 3) decimal = sep;
    else if (style === "comma") decimal = sep === "," ? "," : null;
    else if (style === "dot") decimal = sep === "." ? "." : null;
    // PESOS ARE NOT WRITTEN WITH THREE DECIMALS: «$ 27.500» and «$ 27,500» are both twenty-seven
    // thousand. It is not a guess, so the row does not ask for a review: a Colombian list asked for
    // one on every row (2026-12-18).
    else if (pesos) decimal = null;
    else {
      // As Venezuela writes it: the comma is the decimal, the dot the thousands.
      decimal = sep === "," ? "," : null;
      guessed = true;
    }
  }
  const clean = decimal ? s.split(decimal === "," ? "." : ",").join("").replace(decimal, ".") : s.replace(/[.,]/g, "");
  const n = Number(clean);
  if (!Number.isFinite(n)) return { ...none, unreadable: true };
  return { value: Math.round((negative ? -n : n) * 1e4) / 1e4, guessed, unreadable: false };
}

// ── THE ROWS ──────────────────────────────────────────────────────────

export type ImportRow = {
  // The new product's own id, made once here: a save sent twice (the connection dropped and he
  // tapped again) finds the same id and creates nothing the second time.
  id: string;
  // As Excel numbers it, for «fila 12».
  line: number;
  name: string;
  price: number | null;
  priceCurrency: PriceCurrency;
  wholesale: number | null;
  wholesaleCurrency: PriceCurrency;
  cost: number | null;
  costCurrency: CostCurrency;
  stock: number | null;
  barcode: string | null;
  supplier: string | null;
  category: string | null;
  description: string | null;
  // What the file says in bolívares, which is not saved as a price. Apart from `notes` because it is
  // solved by typing a price, and a note that stays after that asks for something already done.
  priceInBs: number | null;
  wholesaleInBs: number | null;
  notes: string[];
};

export const MAX_NAME = 120;
const MAX_TEXT = 500;
const MAX_MONEY = 1e10;
const MAX_STOCK = 1e11;

const show = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 4 });

// SECTION TITLES («VÍVERES», «LÁCTEOS»): a row with its name in capitals and nothing else. Owner's
// decision of 2026-12-20: skip them. They came out as products without a price, one per section.
//
// A REAL PRODUCT WRITTEN THE SAME WAY is the worst case, so: a list that is mostly such rows is a
// list of names and none is skipped; the last row titles nothing; and the screen names every one.
function sectionTitles(body: SheetCell[][], nameAt: number): Set<number> {
  const none = new Set<number>();
  if (nameAt < 0) return none;
  const named = body.flatMap((r, i) => (text(r[nameAt]) !== "" ? [i] : []));
  const alone = named.filter((i) => {
    const t = text(body[i][nameAt]);
    return hasLetters(t) && t === t.toLocaleUpperCase("es") && body[i].every((c, k) => k === nameAt || text(c) === "") && i !== named[named.length - 1];
  });
  return alone.length * 2 > named.length ? none : new Set(alone);
}

export function readRows(
  { rows, lines }: Pick<SheetData, "rows" | "lines">,
  m: Mapping,
  home: PriceCurrency,
  ids: () => string = () => crypto.randomUUID(),
): { products: ImportRow[]; skipped: number; sections: string[] } {
  const body = rows.slice(m.headerRow + 1);
  const at = (f: ImportField) => m.fields.indexOf(f);
  const col = { name: at("name"), price: at("price"), wholesale: at("wholesale"), cost: at("cost"), stock: at("stock"), barcode: at("barcode"), supplier: at("supplier"), category: at("category"), description: at("description") };
  const extras = m.fields.flatMap((f, i) => (f === "name_extra" ? [i] : []));
  const styleAt = (i: number) => (i < 0 ? null : decimalStyle(body.map((r) => r[i]).filter(Boolean)));
  const style = { price: styleAt(col.price), wholesale: styleAt(col.wholesale), cost: styleAt(col.cost), stock: styleAt(col.stock) };

  const products: ImportRow[] = [];
  const seenNames = new Map<string, number>();
  const seenCodes = new Map<string, number>();
  let skipped = 0;
  const titles = sectionTitles(body, col.name);
  const sections: string[] = [];

  body.forEach((row, i) => {
    const line = lines[m.headerRow + 1 + i];
    const base = col.name < 0 ? "" : text(row[col.name]).replace(/\s+/g, " ");
    // The file's own sums and the rows with no name are not products.
    if (base === "" || /^(sub)?total(es)?\b/.test(normalizeName(base))) {
      skipped++;
      return;
    }
    if (titles.has(i)) {
      sections.push(base);
      return;
    }
    const notes: string[] = [];
    let name = base;
    for (const e of extras) {
      const part = text(row[e]).replace(/\s+/g, " ");
      // «Camisa M» with talla M stays «Camisa M».
      if (part && !` ${normalizeName(name)} `.includes(` ${normalizeName(part)} `)) name = `${name} ${part}`;
    }
    if (name.length > MAX_NAME) {
      notes.push(`El nombre pasa de ${MAX_NAME} letras y quedará cortado.`);
      name = name.slice(0, MAX_NAME).trim();
    }

    const money = (index: number, st: DecimalStyle, what: string, fallback: CostCurrency): { amount: number | null; currency: CostCurrency } => {
      const cell = index < 0 ? undefined : row[index];
      const shown = cellCurrency(cell, home);
      const currency = shown ?? fallback;
      const r = readNumber(cell, st, currency === "COP");
      if (r.unreadable) notes.push(`No entendimos ${what}: «${text(cell).slice(0, 40)}».`);
      if (r.value == null || r.value === 0) return { amount: null, currency };
      if (r.value < 0 || r.value >= MAX_MONEY) {
        notes.push(`${what[0].toUpperCase()}${what.slice(1)} no es válido: «${text(cell).slice(0, 40)}».`);
        return { amount: null, currency };
      }
      if (r.guessed) notes.push(`Revisa ${what}: el archivo dice «${text(cell)}» y lo leímos como ${show.format(r.value)}.`);
      return { amount: currency === "OTHER" ? r.value : tidyMoney(r.value, currency), currency };
    };

    // SEVENZ KEEPS NO PRICE IN BOLÍVARES: it would be wrong by tomorrow's rate. Not converted
    // either, because the result is a price he never wrote («SIEMPRE MANDA EL MONTO QUE TECLEÓ EL
    // TENDERO»). The row asks for its price, and a cost in bolívares does work for the margin.
    const priceOf = (index: number, st: DecimalStyle, what: string) => {
      const r = money(index, st, what, m.priceCurrency);
      if (r.currency === "VES" && r.amount != null) {
        return { amount: null, currency: home, inBs: r.amount };
      }
      return { amount: r.amount, currency: (r.currency === "VES" ? home : r.currency) as PriceCurrency, inBs: null };
    };

    const price = priceOf(col.price, style.price, "el precio");
    const wholesale = priceOf(col.wholesale, style.wholesale, "el precio al mayor");
    const cost = money(col.cost, style.cost, "el costo", m.costCurrency);

    let stock: number | null = null;
    if (col.stock >= 0) {
      const cell = row[col.stock];
      const r = readNumber(cell, style.stock);
      if (r.unreadable) notes.push(`No entendimos la cantidad: «${text(cell).slice(0, 40)}».`);
      else if (r.value != null && (r.value < 0 || r.value >= MAX_STOCK)) notes.push(`La cantidad del archivo es ${show.format(r.value)}. La dejamos vacía.`);
      else stock = r.value == null ? null : Math.round(r.value * 1000) / 1000;
      if (r.guessed && stock != null) notes.push(`Revisa la cantidad: el archivo dice «${text(cell)}» y la leímos como ${show.format(stock)}.`);
    }

    let barcode: string | null = null;
    const rawCode = col.barcode < 0 ? "" : text(row[col.barcode]);
    if (rawCode) {
      const code = normalizeBarcode(rawCode);
      // «7,59E+12»: Excel shortened the code when it saved the .csv, and its last digits are gone.
      if (/^\d+([.,]\d+)?e\+?\d+$/i.test(rawCode)) notes.push("Excel recortó el código de barras al guardar el archivo. Escanéalo en el producto.");
      else if (!code || !hasValidCheckDigit(code)) notes.push(`El código de barras «${rawCode.slice(0, 40)}» no es válido. No se guardará.`);
      else if (seenCodes.has(code)) notes.push(`El código ${code} ya está en la fila ${seenCodes.get(code)}. No se guardará en esta.`);
      else {
        barcode = code;
        seenCodes.set(code, line);
      }
    }

    const key = normalizeName(name);
    const before = seenNames.get(key);
    if (before != null) notes.push(`Este nombre ya está en la fila ${before} del archivo.`);
    else seenNames.set(key, line);

    const category = col.category < 0 ? "" : limpiarNombreDeCategoria(text(row[col.category]));
    if (category.length > MAX_NOMBRE_DE_CATEGORIA) notes.push(`La categoría «${category.slice(0, 40)}» pasa de ${MAX_NOMBRE_DE_CATEGORIA} letras. No se guardará.`);
    const description = col.description < 0 ? "" : text(row[col.description]);
    if (description.length > MAX_TEXT) notes.push(`La descripción pasa de ${MAX_TEXT} letras y quedará cortada.`);

    products.push({
      id: ids(),
      line,
      name,
      price: price.amount,
      priceCurrency: price.currency,
      wholesale: wholesale.amount,
      wholesaleCurrency: wholesale.currency,
      cost: cost.amount,
      costCurrency: cost.currency,
      stock,
      barcode,
      supplier: (col.supplier < 0 ? "" : text(row[col.supplier])).slice(0, 120) || null,
      category: category && category.length <= MAX_NOMBRE_DE_CATEGORIA ? category : null,
      description: description.slice(0, MAX_TEXT) || null,
      priceInBs: price.inBs,
      wholesaleInBs: wholesale.inBs,
      notes,
    });
  });
  return { products, skipped, sections };
}

// ── WHAT HE ALREADY HAS ───────────────────────────────────────────────

export type ExistingProduct = {
  id: string;
  name: string;
  stock: number | null;
  price: number | null;
  priceCurrency: PriceCurrency;
  // Prices he typed in other currencies. «Actualizar» does not touch them, and the card says so.
  otherPrices: { currency: PriceCurrency; amount: number }[];
  codes: string[];
};

// THE SAME NAME OR THE SAME BARCODE, not «looks like» as on a receipt. There he confirms a few
// lines; here a file can hold 300 and «Camisa Polo M» would be asked about once per shirt. What it
// costs: «Harina PAN» and «Harina P.A.N. 1 kg» are not matched, and a second product is created.
export function existingIndex(catalogue: readonly ExistingProduct[]): (row: Pick<ImportRow, "name" | "barcode">) => ExistingProduct | null {
  const byName = new Map<string, ExistingProduct>();
  const byCode = new Map<string, ExistingProduct>();
  for (const p of catalogue) {
    const key = normalizeName(p.name);
    if (key && !byName.has(key)) byName.set(key, p);
    for (const c of p.codes) byCode.set(c, p);
  }
  return (row) => (row.barcode ? byCode.get(row.barcode) : undefined) ?? byName.get(normalizeName(row.name)) ?? null;
}

// The price of a margin over the cost, or null when it cannot be worked out: no cost, a cost in
// «otra moneda», or one in another currency with no rate today.
// A WORKED-OUT PRICE, so it takes the business's two or three decimals.
export function priceWithMargin(row: Pick<ImportRow, "cost" | "costCurrency">, marginPct: number, target: PriceCurrency, rates: BolivarRates | null, usdEur: UsdEurDecimals): number | null {
  if (row.cost == null || !(marginPct >= 0)) return null;
  const p = row.costCurrency === target ? suggestedPrice(row.cost, marginPct, usdEur, target) : rates ? priceFromCost(row.cost, row.costCurrency, marginPct, target, rates, usdEur) : null;
  return p != null && p > 0 && p < MAX_MONEY ? p : null;
}

// ── WHERE EACH ROW STANDS ─────────────────────────────────────────────

export type RowState = "ready" | "no_price" | "exists" | "review";

// What the bulk button takes is only `ready`. The order is the order he has to solve them in: a
// product he already has is never created again by the bulk button, whatever else the row says.
export function rowState(row: ImportRow, ctx: { match: ExistingProduct | null; reviewed: boolean; rates: BolivarRates | null; home: PriceCurrency }): { state: RowState; notes: string[] } {
  const notes = [...row.notes];
  // BELOW COST IS ALWAYS SAID. Besides being a loss, it is what a swapped column looks like: with
  // the cost read as the price, every row of the file stops here instead of being sold at cost.
  for (const [price, currency, what] of [
    [row.price, row.priceCurrency, "precio"],
    [row.wholesale, row.wholesaleCurrency, "precio al mayor"],
  ] as const) {
    const pct = price == null ? null : marginFromPrice(row.cost, row.costCurrency, price, currency, ctx.rates);
    if (pct != null && pct < 0) notes.push(`El ${what} está por debajo del costo: pierdes ${show.format(-pct)} %.`);
  }
  const pending = notes.length > 0 && !ctx.reviewed;
  // Said without stopping the row: with both prices in bolívares, every row of the file would have to
  // be accepted one by one after the margin already solved them.
  if (row.priceInBs != null && row.price == null) notes.push(`El archivo trae el precio en bolívares (Bs. ${show.format(row.priceInBs)}). Escríbelo en ${currencyName(ctx.home)}.`);
  if (row.wholesaleInBs != null && row.wholesale == null) notes.push(`El precio al mayor está en bolívares (Bs. ${show.format(row.wholesaleInBs)}) y no se guardará.`);
  if (ctx.match) return { state: "exists", notes };
  if (row.price == null && row.wholesale == null) return { state: "no_price", notes };
  return { state: pending ? "review" : "ready", notes };
}

// What one row sends to be saved. Never the notes, nor the row number.
export type SheetProduct = Omit<ImportRow, "notes" | "line" | "priceInBs" | "wholesaleInBs">;
// How many travel in one save. Each chunk is a handful of queries whatever its size, and a dropped
// connection loses the answer of 50 rows, not of 2.000.
export const IMPORT_CHUNK = 50;
