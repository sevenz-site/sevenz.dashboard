// A SUPPLIER'S INVOICE (CT-197): its fields, how two photos of one invoice become one, and what a
// correction may hold. Pure, so `qa:supplier-invoices` checks it without a database or a model.

import { receiptKeyOf, supplierKey, normalizeName, type InvoiceLine, type SupplierRecordInsert } from "@/lib/products/ai-reading";

export type InvoiceValues = Omit<SupplierRecordInsert, "supplier_key" | "document_key" | "document_kind" | "lines" | "raw_text">;
export type InvoiceField = keyof InvoiceValues;

export type SupplierInvoice = InvoiceValues & {
  id: string;
  supplier_key: string | null;
  document_kind: SupplierRecordInsert["document_kind"] | null;
  raw_text: string | null;
  lines: InvoiceLine[];
  photo_paths: string[];
  corrected_fields: string[];
  created_at: string;
};

type Kind = "text" | "long" | "date" | "amount" | "currency" | "fiscal" | "tax";
export type FieldDef = { key: InvoiceField; label: string; kind: Kind; max?: number };

// ONE LIST FOR THE THREE THAT USE IT: the detail draws it, the form edits it and the action reads
// it. `max` is the column's own limit (migrations 272 and 285).
export const PURCHASE_FIELDS: readonly FieldDef[] = [
  { key: "document_number", label: "Número", kind: "text", max: 100 },
  { key: "document_date", label: "Fecha", kind: "date" },
  { key: "document_currency", label: "Moneda", kind: "currency" },
  { key: "document_subtotal", label: "Subtotal", kind: "amount" },
  { key: "discounts", label: "Descuentos", kind: "text", max: 1000 },
  { key: "discount_amount", label: "Monto descontado", kind: "amount" },
  { key: "tax_treatment", label: "IVA", kind: "tax" },
  { key: "tax_amount", label: "Monto del IVA", kind: "amount" },
  { key: "document_total", label: "Total de la compra", kind: "amount" },
  { key: "payment_method", label: "Método de pago", kind: "text", max: 300 },
  { key: "is_fiscal", label: "Factura fiscal", kind: "fiscal" },
  { key: "cashier", label: "Cajero", kind: "text", max: 200 },
  { key: "buyer_name", label: "Cliente que compra", kind: "text", max: 300 },
  { key: "buyer_tax_id", label: "RIF o cédula del cliente", kind: "text", max: 100 },
];
export const TERMS_FIELDS: readonly FieldDef[] = [
  { key: "warranty", label: "Garantía", kind: "long", max: 1000 },
  { key: "return_deadline", label: "Plazo para devoluciones", kind: "long", max: 500 },
  { key: "policies", label: "Políticas", kind: "long", max: 4000 },
];
export const SUPPLIER_FIELDS: readonly FieldDef[] = [
  { key: "supplier_name", label: "Nombre del proveedor", kind: "text", max: 300 },
  { key: "tax_id", label: "RIF o cédula", kind: "text", max: 100 },
  { key: "phone", label: "Teléfono", kind: "text", max: 200 },
  { key: "email", label: "Correo", kind: "text", max: 200 },
  { key: "address", label: "Dirección", kind: "text", max: 500 },
  { key: "city", label: "Ciudad", kind: "text", max: 120 },
  { key: "state_region", label: "Estado", kind: "text", max: 120 },
  { key: "country", label: "País", kind: "text", max: 120 },
  { key: "website", label: "Página web", kind: "text", max: 300 },
  { key: "social_media", label: "Redes sociales", kind: "text", max: 500 },
  { key: "salesperson", label: "Vendedor", kind: "text", max: 200 },
  { key: "bank_details", label: "Datos bancarios", kind: "text", max: 1000 },
  { key: "payment_terms", label: "Condiciones de pago", kind: "text", max: 500 },
  { key: "other_details", label: "Otros datos", kind: "long", max: 2000 },
];
export const ALL_FIELDS: readonly FieldDef[] = [...PURCHASE_FIELDS, ...TERMS_FIELDS, ...SUPPLIER_FIELDS];

/** The currencies an invoice may be corrected to. In Colombia, only pesos (owner, 2026-12-27). */
export const currenciesFor = (country: string | null): readonly string[] => (country === "CO" ? ["COP"] : CURRENCIES);

/** Colombia writes NIT where Venezuela writes RIF. */
export const fieldLabel = (f: FieldDef, country: string | null) => (country === "CO" ? f.label.replace("RIF", "NIT") : f.label);

export const TAX_LABEL = { taxed: "Con IVA", exempt: "Exento de IVA", mixed: "Una parte con IVA y otra exenta" } as const;
export const FISCAL_LABEL = { true: "Sí", false: "No" } as const;
export const KIND_TITLE = { factura: "Factura", nota_entrega: "Nota de entrega", ticket: "Ticket" } as const;

/** «Factura N° 123», and never «Factura N° N° 123» when the paper already printed it. */
export function invoiceTitle(i: Pick<SupplierInvoice, "document_kind" | "document_number">): string {
  const kind = KIND_TITLE[i.document_kind ?? "factura"];
  const number = i.document_number?.replace(/^n\s*[°º.o]?\s*/i, "").trim();
  return number ? `${kind} N° ${number}` : `${kind} sin número`;
}

export const documentKeyOf = (number: string | null): string | null =>
  (number ? normalizeName(number).replace(/ /g, "").slice(0, 100) : "") || null;
export const supplierKeyOrNull = (name: string | null): string | null => (name ? supplierKey(name).slice(0, 300) : "") || null;

type Stored = Partial<Record<string, unknown>> & { lines: InvoiceLine[]; photo_paths: string[]; corrected_fields: string[]; raw_text: string | null };

// The words of a line that name the product; the pack, the measures and «Total» are in all of them.
const NOISE = new Set(["total", "bulto", "caja", "blister", "saco", "paquete", "unidad", "und"]);
function nameWords(l: InvoiceLine): string[] {
  return normalizeName(l.name ?? l.raw ?? "").split(" ").filter((w) => /^[a-z]{3,}$/.test(w) && !NOISE.has(w));
}

function sameLine(a: InvoiceLine, b: InvoiceLine): boolean {
  if (a.quantity !== b.quantity) return false;
  const sameAmount = a.total != null && b.total != null ? a.total === b.total : a.unit_cost === b.unit_cost;
  if (!sameAmount) return false;
  const wordsA = nameWords(a), wordsB = nameWords(b);
  // With no figure at all there is only the name to go by, so all of it must match.
  if (a.total == null && a.unit_cost == null) return wordsA.join(" ") === wordsB.join(" ");
  return (wordsA.length === 0 && wordsB.length === 0) || wordsA.some((w) => wordsB.includes(w));
}

type Comparable = Pick<Stored, "lines" | "corrected_fields"> & Partial<Record<InvoiceField | "supplier_key" | "document_key", unknown>> & { created_at: string };

const PHOTOGRAPHED_AGAIN_MS = 24 * 60 * 60 * 1000;

/**
 * THE SAME INVOICE WITH NO NUMBER TO TELL (owner's request of 2026-12-27: «Arregla las facturas sin
 * número que se guardan dos veces»). Number and supplier find the rest; a handwritten note, or a
 * photo where either cannot be read, became a second invoice every time.
 *
 * EVERY DOUBT ENDS IN TWO INVOICES. A repeated one is seen and deleted; a real purchase swallowed by
 * another is money he never sees, and nothing says so. So nothing here may contradict (number,
 * supplier, currency, date, total) and the products must be the same ones: 8 of 10, because the
 * model misreads a line now and then, or all of them when there is no total to back them up.
 *
 * WITH NO DATE on one of them, only within a day: the same order every week, on undated notes, is
 * several purchases. What he corrected by hand contradicts nothing: the paper still says the old one.
 */
export function isSameInvoice(stored: Comparable, read: SupplierRecordInsert, now: number): boolean {
  const compare = (key: InvoiceField): "same" | "differs" | "unknown" => {
    if (stored[key] == null || read[key] == null) return "unknown";
    if (stored[key] === read[key]) return "same";
    return stored.corrected_fields.includes(key) ? "unknown" : "differs";
  };
  const taxId = (v: unknown) => (typeof v === "string" ? v.toUpperCase().replace(/[^A-Z0-9]/g, "") : "");

  if (stored.document_key != null && read.document_key != null && stored.document_key !== read.document_key && !stored.corrected_fields.includes("document_number")) return false;
  if (stored.supplier_key != null && read.supplier_key != null && stored.supplier_key !== read.supplier_key && !stored.corrected_fields.includes("supplier_name")) {
    // One name read in two ways is still one supplier when the RIF is the same.
    if (taxId(stored.tax_id) === "" || taxId(stored.tax_id) !== taxId(read.tax_id)) return false;
  }
  if (compare("document_currency") === "differs") return false;
  const date = compare("document_date"), total = compare("document_total");
  if (date === "differs" || total === "differs") return false;
  if (date === "unknown" && now - Date.parse(stored.created_at) > PHOTOGRAPHED_AGAIN_MS) return false;

  const left = [...stored.lines];
  let matched = 0;
  for (const line of read.lines) {
    const i = left.findIndex((l) => sameLine(l, line));
    if (i < 0) continue;
    left.splice(i, 1);
    matched++;
  }
  const most = Math.max(stored.lines.length, read.lines.length);
  return matched > 0 && matched / most >= (total === "same" ? 0.8 : 1);
}

/**
 * WHAT TELLS THAT HIS STOCK FROM THIS INVOICE IS ALREADY IN (owner's order of 2026-12-27: the warning
 * also with no number). `add` is written when he adds; `look` is everything it may have been written
 * under: the number may be in one photo and not in the other, so the kept invoice joins them.
 *
 * THE NUMBER FIRST, when this photo shows it: it survives deleting the invoice, the id does not.
 */
export function stockReceiptKeys(reading: Parameters<typeof receiptKeyOf>[0], kept: { id: string; numberKey: string | null } | null): { add: string | null; look: string[] } {
  const number = receiptKeyOf(reading);
  const byId = kept ? `invoice|${kept.id}` : null;
  return { add: number ?? kept?.numberKey ?? byId, look: [...new Set([number, kept?.numberKey ?? null, byId].filter((k) => k !== null))] };
}

/**
 * A second photo of an invoice already kept: its other page, or the same page again. Returns only
 * what changes.
 *
 * WHAT IS THERE WINS. The new photo fills what was empty, because the warranty is often on the back;
 * it never replaces a value, which he may already have corrected. A field he EMPTIED is his
 * correction too, so it is not filled again.
 *
 * The same page twice does not double its lines: the SAME PHOTO adds none, and in another photo a
 * line is the same when its figures are and the names share a word. Until 2026-12-27 the printed text
 * had to match letter by letter, and the model copies it differently each time («… ( BULTO )» and
 * «… Total ( BULTO ) 28.491,77»): an invoice of 11 products read twice was kept with 22.
 */
export function mergeInvoice(stored: Stored, read: SupplierRecordInsert, photoPath: string | null, samePage = false): Record<string, unknown> {
  const change: Record<string, unknown> = {};
  for (const { key } of ALL_FIELDS) {
    if (stored[key] == null && read[key] != null && !stored.corrected_fields.includes(key)) change[key] = read[key];
  }
  const samePhoto = photoPath != null && stored.photo_paths.includes(photoPath);
  // `isSameInvoice` found it by its products: a line that does not match is that line misread, not one more.
  const nothingNew = (samePhoto && stored.lines.length > 0) || (samePage && read.lines.length <= stored.lines.length);
  const extra = nothingNew ? [] : read.lines.filter((l) => !stored.lines.some((s) => sameLine(s, l)));
  if (extra.length > 0) change.lines = [...stored.lines, ...extra].slice(0, 300);
  if (read.raw_text && !(stored.raw_text ?? "").includes(read.raw_text)) {
    change.raw_text = [stored.raw_text, read.raw_text].filter(Boolean).join("\n").slice(0, 8000);
  }
  if (photoPath && !stored.photo_paths.includes(photoPath) && stored.photo_paths.length < 20) {
    change.photo_paths = [...stored.photo_paths, photoPath];
  }
  return change;
}

const CURRENCIES = ["USD", "EUR", "VES", "COP"];

/**
 * What he typed, turned into columns. Comes from the browser, so every key and value is checked
 * here. Only the fields that really changed go in `changed`.
 */
export function readCorrection(
  input: Record<string, string>,
  current: InvoiceValues,
  parseAmount: (s: string) => number | null,
  country: string | null = null,
): { ok: true; changed: Partial<Record<InvoiceField, unknown>> } | { ok: false; error: string } {
  const changed: Partial<Record<InvoiceField, unknown>> = {};
  for (const f of ALL_FIELDS) {
    if (!(f.key in input)) continue;
    const typed = String(input[f.key] ?? "").trim();
    let value: unknown = null;
    if (typed !== "") {
      if (f.kind === "amount") {
        const n = parseAmount(typed);
        if (n == null || n < 0 || n >= 1e10) return { ok: false, error: `Revisa «${f.label}»: escribe solo el monto.` };
        value = n;
      } else if (f.kind === "date") {
        const d = new Date(`${typed}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(typed) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== typed) {
          return { ok: false, error: "Revisa la fecha de la factura." };
        }
        value = typed;
      } else if (f.kind === "currency") {
        if (!currenciesFor(country).includes(typed)) return { ok: false, error: "Elige la moneda de la factura." };
        value = typed;
      } else if (f.kind === "tax") {
        if (!Object.hasOwn(TAX_LABEL, typed)) return { ok: false, error: "Elige si la factura lleva IVA." };
        value = typed;
      } else if (f.kind === "fiscal") {
        if (typed !== "true" && typed !== "false") return { ok: false, error: "Elige si es factura fiscal." };
        value = typed === "true";
      } else {
        if (typed.length > f.max!) return { ok: false, error: `«${f.label}» es muy largo: caben ${f.max} letras.` };
        value = typed;
      }
    }
    if (value !== (current[f.key] ?? null)) changed[f.key] = value;
  }
  return { ok: true, changed };
}

/** One way to write a day in every screen of suppliers and invoices. */
export function invoiceDate(iso: string): string {
  // A plain calendar date: read at noon UTC so no time zone moves it a day.
  return new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${iso}T12:00:00Z`))
    .replace(".", "");
}
