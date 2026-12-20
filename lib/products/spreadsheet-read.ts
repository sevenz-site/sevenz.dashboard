import { inflateRawSync } from "node:zlib";
import type { SheetFailReason } from "@/lib/analytics/events";

// READS A .xlsx OR A .csv INTO ROWS OF CELLS («Importar excel», owner's request of 2026-12-18).
//
// WRITTEN HERE INSTEAD OF INSTALLED. A .xlsx is a zip of XML files, and what an import needs from
// it is small: the sheet names, the text and number of each cell, and the currency its format
// shows. The usual packages read (and write) far more, and a new dependency needs its own risk
// review and the owner's approval (CLAUDE.md). What this does NOT read, said so nobody looks for
// it: the old binary .xls, a file with a password, .ods and .numbers. Each gets a sentence that
// says how to save the file as .xlsx.
//
// ON THE SERVER, not in the phone: unzipping in the browser needs an API iPhones before iOS 16.4
// do not have, and the failure would be «no pasa nada» (CLAUDE.md, «Every requirement must
// account for iPhone»).
//
// THE FILE COMES FROM OUTSIDE, so every size is capped: a 100 KB zip can hold gigabytes of XML.
// `inflateRawSync` stops at `maxOutputLength` instead of filling the server's memory.

// A number stays a number, exactly as the file holds it, so «1.250» is never guessed for a .xlsx.
// `currency` is what the cell's own format shows («$ 1,50»), when it shows one.
export type SheetCell = { value: string | number | null; currency?: SheetCurrency };
export type SheetCurrency = "USD" | "EUR" | "VES" | "COP";
// `lines[i]` is the number Excel shows beside `rows[i]`, so «fila 12» is the one he finds.
export type SheetData = { name: string; rows: SheetCell[][]; lines: number[] };

export const MAX_SHEET_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_SHEET_ROWS = 2000;
const MAX_COLUMNS = 60;
const MAX_INFLATED_BYTES = 60 * 1024 * 1024;
// A full list (2.000 rows of 60 columns) with 130 characters in every cell.
const MAX_SHEET_TEXT = 16 * 1024 * 1024;

// A message the owner can act on. Anything else thrown here is a bug or a damaged file.
// `reason` is for the event only («Product Excel Used»); the owner reads the message.
export class SheetError extends Error {
  reason: SheetFailReason;
  constructor(message: string, reason: SheetFailReason) {
    super(message);
    this.reason = reason;
  }
}

const tooManyRows = (rows: number) =>
  `El archivo tiene ${rows.toLocaleString("es-VE")} filas y el máximo es ${MAX_SHEET_ROWS.toLocaleString("es-VE")}. Divídelo en varios archivos.`;

const SAVE_AS_XLSX = "Ábrelo en Excel y usa «Guardar como» con el tipo «Libro de Excel (.xlsx)», o «CSV».";

export function readSpreadsheet(bytes: Uint8Array, fileName: string): SheetData[] {
  if (bytes.length === 0) throw new SheetError("El archivo está vacío.", "empty");
  if (bytes.length > MAX_SHEET_FILE_BYTES) {
    throw new SheetError("El archivo pesa más de 4 MB. Quítale las imágenes o divídelo en dos.", "too_large");
  }
  const is = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  // D0CF11E0: the container of the old .xls, and also of a .xlsx saved with a password.
  if (is(0xd0, 0xcf, 0x11, 0xe0)) {
    throw new SheetError(`Este archivo es un Excel antiguo (.xls) o tiene contraseña, y no podemos leerlo. ${SAVE_AS_XLSX}`, "old_format");
  }
  if (is(0x25, 0x50, 0x44, 0x46)) {
    throw new SheetError("Esto es un PDF, no un Excel. Para una factura en foto usa «Crear desde foto (AI)».", "pdf");
  }
  const sheets = is(0x50, 0x4b) ? readXlsx(bytes) : [numbered(fileName, readCsv(decodeText(bytes)))];
  const withData = sheets
    .map(trimSheet)
    .filter((s) => s.rows.length > 0);
  if (withData.length === 0) throw new SheetError("El archivo no tiene ninguna fila con datos.", "empty");
  const tooLong = withData.find((s) => s.rows.length > MAX_SHEET_ROWS + 20);
  if (tooLong) {
    // REFUSED, NOT CUT: importing the first 2.000 in silence would leave him believing the whole
    // list is in his catalogue.
    throw new SheetError(tooManyRows(tooLong.rows.length), "too_many_rows");
  }
  return withData;
}

const isBlank = (c: SheetCell | undefined) => !c || c.value === null || (typeof c.value === "string" && c.value.trim() === "");

const numbered = (name: string, rows: SheetCell[][]): SheetData => ({ name, rows, lines: rows.map((_, i) => i + 1) });

// Blank rows out, and columns cut at the last one with anything in it.
function trimSheet(s: SheetData): SheetData {
  const keep = s.rows.map((r, i) => (r.some((c) => !isBlank(c)) ? i : -1)).filter((i) => i >= 0);
  const kept = keep.map((i) => s.rows[i]);
  let width = 0;
  for (const r of kept) for (let i = 0; i < Math.min(r.length, MAX_COLUMNS); i++) if (!isBlank(r[i])) width = Math.max(width, i + 1);
  return {
    name: s.name,
    rows: kept.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? { value: null })),
    lines: keep.map((i) => s.lines[i]),
  };
}

// ── CSV ───────────────────────────────────────────────────────────────

// Excel in Spanish saves «CSV» in Windows-1252, not UTF-8: read as UTF-8, «Azúcar» would arrive
// broken. So UTF-8 first, strict, and Windows-1252 when that fails.
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  // A binary file renamed to .csv (an image, a .numbers) is not text in any of these.
  if (bytes.subarray(0, 2000).includes(0)) {
    throw new SheetError(`No podemos leer este tipo de archivo. ${SAVE_AS_XLSX}`, "unsupported");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// «;» is what Excel writes in Spanish and «,» in English; a tab is a copy and paste. The one that
// splits the first lines into the same number of columns most often wins, counted outside quotes.
function delimiterOf(text: string): string {
  const declared = /^sep=(.)\r?\n/i.exec(text);
  if (declared) return declared[1];
  const head = text.slice(0, 20_000);
  let best = ",";
  let bestScore = 0;
  for (const d of [";", "\t", ",", "|"]) {
    const counts = parseDelimited(head, d).slice(0, 20).map((r) => r.length);
    const widths = new Map<number, number>();
    for (const c of counts) if (c > 1) widths.set(c, (widths.get(c) ?? 0) + 1);
    for (const [columns, lines] of widths) {
      // Lines that agree weigh first; more columns break a tie.
      const score = lines * 100 + columns;
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
  }
  return best;
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsv(raw: string): SheetCell[][] {
  const text = raw.replace(/^\uFEFF/, "");
  const delimiter = delimiterOf(text);
  return parseDelimited(text.replace(/^sep=.\r?\n/i, ""), delimiter).map((r) =>
    r.map((v) => ({ value: v.trim() === "" ? null : v.trim() })),
  );
}

// ── XLSX ──────────────────────────────────────────────────────────────

const DAMAGED = `No pudimos abrir el archivo: está dañado o no es un Excel. ${SAVE_AS_XLSX}`;
const TOO_BIG = "El archivo es demasiado grande para leerlo. Divídelo en varios archivos.";

// The zip's own index, at its end: name → where its bytes are. Only what a .xlsx uses (stored or
// deflated entries, no zip64, no encryption).
function zipReader(bytes: Uint8Array): (name: string) => string | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new SheetError(DAMAGED, "damaged");
  const entries = new Map<string, { method: number; size: number; at: number }>();
  const names = new TextDecoder();
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw new SheetError(DAMAGED, "damaged");
    const nameLength = view.getUint16(p + 28, true);
    entries.set(names.decode(bytes.subarray(p + 46, p + 46 + nameLength)).replace(/^\//, "").toLowerCase(), {
      method: view.getUint16(p + 10, true),
      size: view.getUint32(p + 20, true),
      at: view.getUint32(p + 42, true),
    });
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  let budget = MAX_INFLATED_BYTES;
  return (name) => {
    const e = entries.get(name.toLowerCase());
    if (!e) return null;
    if (e.at + 30 > bytes.length || view.getUint32(e.at, true) !== 0x04034b50) throw new SheetError(DAMAGED, "damaged");
    const start = e.at + 30 + view.getUint16(e.at + 26, true) + view.getUint16(e.at + 28, true);
    const packed = bytes.subarray(start, start + e.size);
    let out: Uint8Array;
    try {
      if (budget <= 0) throw new Error("budget");
      if (e.method === 0) out = packed;
      else if (e.method === 8) out = inflateRawSync(packed, { maxOutputLength: budget });
      else throw new Error(`method ${e.method}`);
    } catch (error) {
      if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || budget <= 0) {
        throw new SheetError(TOO_BIG, "too_large");
      }
      throw new SheetError(DAMAGED, "damaged");
    }
    budget -= out.length;
    return new TextDecoder().decode(out);
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, e: string) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? whole;
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    // Excel's own escape for characters XML cannot hold («_x000D_» is a line break).
    .replace(/_x000D_/g, " ");
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]) : null;
};

// THE XML IS NEVER SCANNED TWICE FROM THE SAME PLACE (v0.21.0 checklist, 2026-12-20).
//
// Until that day the rows, the cells and the shared strings were found with lazy regexes
// (`<row>[\s\S]*?</row>`). On a file whose XML opens a tag and never closes it, such a regex runs
// to the end of the text from EVERY opening tag. Measured that day with «<row>» repeated: 50 KB
// took 0,1 s, 100 KB 0,9 s, 200 KB 2,9 s, and the cap is 60 MB of XML, which fits in a file under
// 1 KB. One request would have held a server instance until the platform killed it.
//
// Two pieces close it, and both are needed:
//   · `plainTags` refuses XML with a «<» inside a tag, so every `[^>]*` below stops at the end of
//     its own tag. Real writers never produce that: text carries «&lt;».
//   · `elements` finds each `<name>…</name>` with indexOf, and an opening tag with no closing one
//     ends the walk: nothing after it can close either.
function plainTags(xml: string | null): string | null {
  if (!xml) return xml;
  for (let at = xml.indexOf("<"); at >= 0; ) {
    const close = xml.indexOf(">", at + 1);
    const next = xml.indexOf("<", at + 1);
    if (close < 0 || (next >= 0 && next < close)) throw new SheetError(DAMAGED, "damaged");
    at = next;
  }
  return xml;
}

// Every `<name …>…</name>` or `<name …/>` of `xml`, in order. `inner` is null for the second form.
function* elements(xml: string, name: string): Generator<{ attrs: string; inner: string | null; start: number; end: number }> {
  const open = new RegExp(`<((?:\\w+:)?${name})(?=[\\s/>])`, "g");
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    const tagEnd = xml.indexOf(">", open.lastIndex);
    if (tagEnd < 0) return;
    if (xml[tagEnd - 1] === "/") {
      yield { attrs: xml.slice(open.lastIndex, tagEnd - 1), inner: null, start: m.index, end: tagEnd + 1 };
      open.lastIndex = tagEnd + 1;
      continue;
    }
    const closing = `</${m[1]}>`;
    const at = xml.indexOf(closing, tagEnd + 1);
    if (at < 0) return;
    yield { attrs: xml.slice(open.lastIndex, tagEnd), inner: xml.slice(tagEnd + 1, at), start: m.index, end: at + closing.length };
    open.lastIndex = at + closing.length;
  }
}

// All the text inside a <si> or <is>, without the phonetic guide Japanese files carry.
const textOf = (xml: string): string => {
  let kept = xml;
  if (xml.includes("rPh")) {
    kept = "";
    let at = 0;
    for (const e of elements(xml, "rPh")) {
      kept += xml.slice(at, e.start);
      at = e.end;
    }
    kept += xml.slice(at);
  }
  let out = "";
  for (const m of kept.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g)) out += m[1];
  return unescapeXml(out);
};

export function currencyInText(s: string): SheetCurrency | undefined {
  if (/€|\beur(os?)?\b/i.test(s)) return "EUR";
  if (/\bbs\.?f?\b|\bves\b|\bved\b|bol[ií]var/i.test(s)) return "VES";
  if (/\bcop\b|pesos?\b/i.test(s)) return "COP";
  if (/\$|\busd\b|d[oó]lar|\bref\b/i.test(s)) return "USD";
  return undefined;
}

// Style index → the currency its number format draws, if any. Codes like `[$€-407]` name it.
function currenciesOfStyles(xml: string | null): (SheetCurrency | undefined)[] {
  if (!xml) return [];
  const custom = new Map<string, string>();
  for (const m of xml.matchAll(/<(?:\w+:)?numFmt\s([^>]*)>/g)) custom.set(attr(m[1], "numFmtId") ?? "", attr(m[1], "formatCode") ?? "");
  const block = elements(xml, "cellXfs").next().value?.inner ?? "";
  // `[$-409]` is only a language, with no symbol: removed so its «$» is not read as dollars.
  return [...block.matchAll(/<(?:\w+:)?xf\s([^>]*)>/g)].map((m) => {
    const code = custom.get(attr(m[1], "numFmtId") ?? "");
    return code ? currencyInText(code.replace(/\[\$-[^\]]*\]/g, "").replace(/"/g, "")) : undefined;
  });
}

// «BC12» → column 54 (from 0).
function columnOf(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0) - 64;
    if (c < 1 || c > 26) break;
    n = n * 26 + c;
  }
  return n - 1;
}

function readXlsx(bytes: Uint8Array): SheetData[] {
  const unzip = zipReader(bytes);
  const read = (name: string) => plainTags(unzip(name));
  const workbook = read("xl/workbook.xml");
  if (!workbook) {
    throw new SheetError(`No podemos leer este tipo de archivo. ${SAVE_AS_XLSX}`, "unsupported");
  }
  const targets = new Map<string, string>();
  for (const m of (read("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)) {
    const target = attr(m[1], "Target") ?? "";
    targets.set(attr(m[1], "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const shared: string[] = [];
  for (const si of elements(read("xl/sharedStrings.xml") ?? "", "si")) shared.push(textOf(si.inner ?? ""));
  const styles = currenciesOfStyles(read("xl/styles.xml"));

  const sheets: SheetData[] = [];
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    // A hidden sheet is the file's own machinery (lists, formulas), not his products.
    if ((attr(m[1], "state") ?? "visible") !== "visible") continue;
    const id = /\sr:id="([^"]*)"/.exec(` ${m[1]}`)?.[1] ?? attr(m[1], "id") ?? "";
    const xml = read(targets.get(id) ?? "");
    if (!xml) continue;
    sheets.push({ name: attr(m[1], "name") ?? "Hoja", ...rowsOf(xml, shared, styles) });
  }
  return sheets;
}

function rowsOf(xml: string, shared: string[], styles: (SheetCurrency | undefined)[]): Pick<SheetData, "rows" | "lines"> {
  const rows: SheetCell[][] = [];
  const lines: number[] = [];
  // The text this sheet sends back, counted cell by cell: thousands of cells can point at ONE long
  // shared string, and the answer would weigh what the file never did.
  let text = 0;
  // ONLY ROWS WITH SOMETHING IN THEM ARE KEPT, and past the limit they are counted, not kept. A
  // sheet can carry two million rows in 137 KB of file: kept whole, as they were until the v0.21.0
  // checklist (2026-12-20), reading it took 950 MB of memory before `readSpreadsheet` refused it.
  let line = 0;
  let withData = 0;
  for (const rowTag of elements(xml, "row")) {
    // An empty row is written `<row r="3"/>`: it holds no cells and is not a row of the list.
    if (rowTag.inner === null) continue;
    line = Number(attr(rowTag.attrs, "r")) || line + 1;
    const row: SheetCell[] = [];
    let next = 0;
    for (const c of elements(rowTag.inner, "c")) {
      const ref = attr(c.attrs, "r");
      const at = ref ? columnOf(ref) : next;
      next = at + 1;
      if (at < 0 || at >= MAX_COLUMNS) continue;
      const type = attr(c.attrs, "t") ?? "n";
      const raw = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?v>/.exec(c.inner ?? "")?.[1];
      let value: string | number | null = null;
      if (type === "s") value = shared[Number(raw)] ?? null;
      else if (type === "inlineStr") value = textOf(c.inner ?? "");
      // `#REF!`, `#N/A`: the cell holds no value. Empty, never the error's text as a name.
      else if (type === "e") value = null;
      else if (type === "str" || type === "d") value = raw == null ? null : unescapeXml(raw);
      else if (type === "b") value = raw === "1" ? "Sí" : "No";
      else if (raw != null && raw.trim() !== "" && Number.isFinite(Number(raw))) value = Number(raw);
      if (typeof value === "string") value = value.trim() === "" ? null : value.trim();
      if (typeof value === "string" && (text += value.length) > MAX_SHEET_TEXT) throw new SheetError(TOO_BIG, "too_large");
      while (row.length < at) row.push({ value: null });
      const currency = typeof value === "number" ? styles[Number(attr(c.attrs, "s") ?? -1)] : undefined;
      row[at] = currency ? { value, currency } : { value };
    }
    if (!row.some((c) => !isBlank(c))) continue;
    // Far past any real list: the count in the message below would not be worth the seconds.
    if (++withData > MAX_SHEET_ROWS * 50) throw new SheetError(TOO_BIG, "too_many_rows");
    if (withData > MAX_SHEET_ROWS + 20) continue;
    rows.push(row);
    lines.push(line);
  }
  if (withData > MAX_SHEET_ROWS + 20) throw new SheetError(tooManyRows(withData), "too_many_rows");
  return { rows, lines };
}
