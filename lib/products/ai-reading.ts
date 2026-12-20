// «CREAR CON AI»: WHAT A PHOTO READ BY THE MODEL TURNS INTO, AS PURE FUNCTIONS.
//
// Owner's request of 2026-12-13: a «Crear con AI» button on «Crear producto» that reads a
// supplier's invoice, a handwritten delivery note, a till ticket or a photo of the product
// itself, and lists what it found the way «Subir libreta» lists clients.
//
// EVERYTHING THAT CAN BE WRONG IN SILENCE LIVES HERE, not in the route or the screen, so
// `qa/ai-reading.mjs` can test it without a model or a browser:
//
// - NEVER INVENT DATA. A field the model did not see, or sent as something other than what
//   the contract says, becomes `null` with an observation. Never `0`: a zero cost would
//   become a 100 % margin, and a zero quantity would add nothing while saying it added.
// - THE ARITHMETIC IS CHECKED HERE, NOT TRUSTED. Quantity × unit cost against the line
//   total, and the lines against the receipt total. CT-13 measured that the same photo
//   gives different AMOUNTS between reads; a mismatch is the only cheap signal of that.
// - A SUGGESTION IS NEVER APPLIED ALONE. `requiere_revision` only colours a row; nothing in
//   this module writes anywhere.

export type ReadingKind = "factura" | "nota_entrega" | "ticket" | "producto" | "otro";
export type ReadCurrency = "USD" | "EUR" | "VES" | "COP";

export type ReadLine = {
  // Stable within one upload, so the list can mark a line as created or added.
  id: string;
  nombre: string | null;
  // What the model saw written, before any cleaning. Kept for traceability.
  texto_crudo: string | null;
  cantidad: number | null;
  costo_unitario: number | null;
  costo_total: number | null;
  requiere_revision: boolean;
  observaciones: string[];
};

// Null always means «the document does not say it», never «no».
export type PurchaseReading = {
  cajero: string | null;
  metodo_de_pago: string | null;
  comprador: string | null;
  identificacion_comprador: string | null;
  factura_fiscal: boolean | null;
  iva: TaxTreatment | null;
  monto_iva: number | null;
  subtotal: number | null;
  descuentos: string | null;
  monto_descuento: number | null;
  garantia: string | null;
  plazo_devoluciones: string | null;
  politicas: string | null;
};
export type TaxTreatment = "taxed" | "exempt" | "mixed";

export type AiReading = {
  tipo: ReadingKind;
  comprobante: {
    numero: string | null;
    fecha: string | null; // ISO YYYY-MM-DD
    hora: string | null; // HH:MM
    moneda: ReadCurrency | null;
    total: number | null;
  };
  proveedor: {
    nombre: string | null;
    rif: string | null;
    telefono: string | null;
    redes: string | null;
    direccion: string | null;
    // EVERYTHING ELSE THE INVOICE SAYS ABOUT THE SUPPLIER, since 2026-12-17 (migration 272): the
    // owner asked to keep all of it apart, for the supplier card and a future marketplace.
    correo: string | null;
    ciudad: string | null;
    estado: string | null;
    pais: string | null;
    sitio_web: string | null;
    vendedor: string | null;
    datos_bancarios: string | null;
    condiciones_de_pago: string | null;
    otros_datos: string | null;
    // Every supplier text on the document, verbatim, line breaks kept: the owner's «texto plano».
    texto_completo: string | null;
  };
  // What the document says about the PURCHASE (CT-197, owner's request of 2026-12-20).
  compra: PurchaseReading;
  productos: ReadLine[];
  // Every legible text on a label or packaging, verbatim (product photos mostly).
  textos_visibles: string[];
  observaciones: string[];
};

// One cent, plus a relative slack for long totals: a receipt rounds every line and the sum
// of rounded lines can differ from the printed total by a few cents without anyone erring.
const ABSOLUTE_TOLERANCE = 0.011;
const RELATIVE_TOLERANCE = 0.005;

function addsUp(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(ABSOLUTE_TOLERANCE, Math.abs(b) * RELATIVE_TOLERANCE);
}

// Numbers inside the notes are read by the owner: Spanish separators, no trailing zeros
// («6 × 1,5 no da 10»), never the JavaScript «1.5» that reads as one and a half thousand.
const noteNumber = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 4 });
const n = (v: number) => noteNumber.format(v);

function cleanText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/\s+/g, " ").trim();
  return cleaned === "" ? null : cleaned;
}

// Like cleanText, but keeps the line breaks: the supplier's full text is read as the document
// lays it out. Spaces inside a line collapse; blank lines go.
function cleanBlock(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const cleaned = v
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l) => l !== "")
    .join("\n");
  return cleaned === "" ? null : cleaned;
}

// A JSON number, or a numeric string the model sent anyway. Anything else is null: guessing
// whether «1.500» is 1.5 or 1500 is the prompt's job, with its confidence flag, not ours.
function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return null;
}

function isoDate(v: unknown): string | null {
  const t = cleanText(v);
  if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(`${t}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? null : t;
}

function clockTime(v: unknown): string | null {
  const t = cleanText(v);
  return t && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null;
}

const CURRENCIES: readonly ReadCurrency[] = ["USD", "EUR", "VES", "COP"];
const TAX: Record<string, TaxTreatment> = { con_iva: "taxed", exento: "exempt", mixto: "mixed" };

// A till slip can print the buyer's card. The prompt asks for the last four digits only; this is
// for the day the model copies it whole.
function maskLongNumbers(v: string | null): string | null {
  return v?.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (m) => `•••• ${m.replace(/\D/g, "").slice(-4)}`) ?? null;
}

const KINDS: readonly ReadingKind[] = ["factura", "nota_entrega", "ticket", "producto", "otro"];

// A name that reads like shorthand the owner would never type into his catalogue: a word
// cut with a dot («H. PAN», «Arr.»), or nothing longer than two letters. Till tickets are
// written like this, and the owner asked for those lines to be flagged.
export function looksAbbreviated(name: string): boolean {
  if (/(^|\s)[A-Za-zÁÉÍÓÚÑáéíóúñ]{1,4}\.(\s|$)/.test(name)) return true;
  const words = name.split(/\s+/).filter((p) => /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(p));
  return words.length > 0 && words.every((p) => p.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, "").length <= 2);
}

/**
 * Turns whatever the model returned into a `AiReading`, never trusting its types, and
 * flags every line that needs the owner's eye. `ids` makes the line ids deterministic in
 * tests; the route passes `crypto.randomUUID`.
 */
export function normalizeReading(raw: unknown, ids: () => string = () => crypto.randomUUID()): AiReading {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const c = (r.comprobante && typeof r.comprobante === "object" ? r.comprobante : {}) as Record<string, unknown>;
  const p = (r.proveedor && typeof r.proveedor === "object" ? r.proveedor : {}) as Record<string, unknown>;

  const b = (r.compra && typeof r.compra === "object" ? r.compra : {}) as Record<string, unknown>;

  const kind = KINDS.includes(r.tipo as ReadingKind) ? (r.tipo as ReadingKind) : "otro";
  const rawCurrency = cleanText(c.moneda)?.toUpperCase() ?? null;
  const currency = CURRENCIES.includes(rawCurrency as ReadCurrency) ? (rawCurrency as ReadCurrency) : null;

  const notes: string[] = [];
  const lines: ReadLine[] = (Array.isArray(r.productos) ? r.productos : [])
    .filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
    .map((x) => {
      const name = cleanText(x.nombre);
      const quantity = toNumber(x.cantidad);
      const unitCost = toNumber(x.costo_unitario);
      const total = toNumber(x.costo_total);
      const lineNotes: string[] = [];
      const fromModel = cleanText(x.observacion);
      if (fromModel) lineNotes.push(fromModel);

      if (!name) lineNotes.push("No se lee el nombre del producto.");
      else if (looksAbbreviated(name)) lineNotes.push("El nombre parece abreviado: revisa cómo se llama.");
      if (x.cantidad != null && quantity == null) lineNotes.push("La cantidad no se lee bien.");
      if (x.costo_unitario != null && unitCost == null) lineNotes.push("El costo unitario no se lee bien.");
      if (quantity === 0) lineNotes.push("La cantidad leída es cero.");
      if (quantity != null && unitCost != null && total != null && !addsUp(quantity * unitCost, total)) {
        lineNotes.push(`La cuenta no cuadra: ${n(quantity)} × ${n(unitCost)} no da ${n(total)}.`);
      }

      return {
        id: ids(),
        nombre: name,
        texto_crudo: cleanText(x.texto_crudo),
        cantidad: quantity,
        costo_unitario: unitCost,
        costo_total: total,
        requiere_revision: x.confianza !== "alta" || lineNotes.length > 0,
        observaciones: lineNotes,
      };
    });

  const receiptTotal = toNumber(c.total);
  if (kind !== "producto") {
    const lineTotals = lines.map((x) =>
      x.costo_total ?? (x.cantidad != null && x.costo_unitario != null ? x.cantidad * x.costo_unitario : null),
    );
    if (receiptTotal != null && lineTotals.length > 0 && lineTotals.every((t) => t != null)) {
      const sum = lineTotals.reduce<number>((s, t) => s + (t as number), 0);
      if (!addsUp(sum, receiptTotal)) {
        notes.push(
          `Las líneas suman ${n(Math.round(sum * 100) / 100)} y el total del comprobante dice ${n(receiptTotal)}. Puede faltar una línea, haber un impuesto o un descuento, o un monto mal leído.`,
        );
      }
    }
    if (currency == null && lines.some((x) => x.costo_unitario != null)) {
      notes.push("No se ve en qué moneda están los costos.");
    }
  }
  const modelNotes = Array.isArray(r.observaciones) ? r.observaciones.map(cleanText).filter((x): x is string => !!x) : [];

  return {
    tipo: kind,
    comprobante: {
      numero: cleanText(c.numero),
      fecha: isoDate(c.fecha),
      hora: clockTime(c.hora),
      moneda: currency,
      total: receiptTotal,
    },
    proveedor: {
      nombre: cleanText(p.nombre),
      rif: cleanText(p.rif_o_identificacion ?? p.rif),
      telefono: cleanText(p.telefono),
      redes: cleanText(p.redes_sociales ?? p.redes),
      direccion: cleanText(p.direccion),
      correo: cleanText(p.correo ?? p.email),
      ciudad: cleanText(p.ciudad),
      estado: cleanText(p.estado),
      pais: cleanText(p.pais),
      sitio_web: cleanText(p.sitio_web ?? p.web),
      vendedor: cleanText(p.vendedor),
      datos_bancarios: cleanText(p.datos_bancarios),
      condiciones_de_pago: cleanText(p.condiciones_de_pago),
      otros_datos: cleanText(p.otros_datos),
      texto_completo: cleanBlock(p.texto_completo),
    },
    compra: {
      cajero: cleanText(b.cajero),
      metodo_de_pago: maskLongNumbers(cleanText(b.metodo_de_pago)),
      comprador: cleanText(b.comprador),
      identificacion_comprador: cleanText(b.identificacion_comprador),
      factura_fiscal: typeof b.factura_fiscal === "boolean" ? b.factura_fiscal : null,
      iva: TAX[cleanText(b.iva)?.toLowerCase() ?? ""] ?? null,
      monto_iva: toNumber(b.monto_iva),
      subtotal: toNumber(b.subtotal),
      descuentos: cleanText(b.descuentos),
      monto_descuento: toNumber(b.monto_descuento),
      garantia: cleanText(b.garantia),
      plazo_devoluciones: cleanText(b.plazo_devoluciones),
      // One policy per line: a list on paper is read as a list on screen.
      politicas: cleanBlock(Array.isArray(b.politicas) ? b.politicas.filter((x) => typeof x === "string").join("\n") : b.politicas),
    },
    productos: lines,
    textos_visibles: (Array.isArray(r.textos_visibles) ? r.textos_visibles : [])
      .map(cleanText)
      .filter((x): x is string => !!x),
    observaciones: [...modelNotes, ...notes],
  };
}

// Lowercase, no accents, no punctuation, single spaces: «Éxito, C.A.» and «exito ca» match.
export function normalizeName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * The key that recognises the same receipt uploaded again: supplier + document number,
 * normalised. No number, no key -- two tickets from the same shop are not the same receipt,
 * and guessing they are would block a real second purchase.
 */
export function receiptKeyOf(l: Pick<AiReading, "tipo" | "comprobante" | "proveedor">): string | null {
  if (l.tipo === "producto" || l.tipo === "otro") return null;
  const number = l.comprobante.numero ? normalizeName(l.comprobante.numero).replace(/ /g, "") : "";
  if (number === "") return null;
  const supplier = l.proveedor.nombre ? normalizeName(l.proveedor.nombre) : "";
  return `${supplier}|${number}`;
}

export type CatalogProduct = { id: string; name: string; stock_opening: number | null };

/**
 * The catalogue product a read line most likely is, or null. A match needs every
 * meaningful word of one name inside the other («Harina PAN» ⊂ «Harina PAN 1kg»), so
 * «Harina» alone does not claim «Harina de maíz Juana». Ties go to the closer length.
 *
 * It only PROPOSES: the screen says «Ya tienes …» and the owner still chooses between
 * adding to it and creating a new one, because «Harina PAN 1kg» and «Harina PAN 2kg» are
 * different products that this rule cannot tell apart.
 */
export function similarProduct(readName: string, catalogue: readonly CatalogProduct[]): CatalogProduct | null {
  const words = (s: string) => new Set(normalizeName(s).split(" ").filter((w) => w.length >= 2));
  const readWords = words(readName);
  if (![...readWords].some((w) => w.length >= 3)) return null;

  let best: CatalogProduct | null = null;
  let bestDistance = Infinity;
  for (const p of catalogue) {
    const theirWords = words(p.name);
    if (theirWords.size === 0) continue;
    const theirsInRead = [...theirWords].every((w) => readWords.has(w));
    const readInTheirs = [...readWords].every((w) => theirWords.has(w));
    if (!theirsInRead && !readInTheirs) continue;
    const distance = Math.abs(theirWords.size - readWords.size);
    if (distance < bestDistance || (distance === bestDistance && best && p.name.localeCompare(best.name, "es") < 0)) {
      best = p;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * What a read line matches NOW. `similarProduct` runs once, when the photo is read, so a product
 * created afterwards was invisible: the same article in two photos kept offering «Crear este
 * producto» on the second card after the first one had been created (owner's report, 2026-12-19).
 *
 * After the reading, only the SAME name matches, never `similarProduct`'s loose rule: an invoice
 * brings «Arroz 1 kg» and «Arroz 5 kg» together, and creating one must not offer to add the other
 * to its stock. `created` are the lines of this list already turned into products, for when the
 * name was changed on saving. A product in the catalogue with the read name counts even if this
 * list never knew it was created: the answer to «Crear producto» can be lost on weak data with the
 * product already saved.
 *
 * `catalogue` is today's, or null when it could not be read; then the reading's own match stands.
 */
export function currentMatch(
  line: Pick<ReadLine, "nombre">,
  matchAtReading: CatalogProduct | null,
  catalogue: readonly CatalogProduct[] | null,
  created: readonly { name: string; productId: string }[],
): CatalogProduct | null {
  if (catalogue === null) return matchAtReading;
  // Found again in today's catalogue: its stock may have moved, and it may be in the trash.
  const before = matchAtReading && catalogue.find((p) => p.id === matchAtReading.id);
  if (before) return before;
  const key = line.nombre ? normalizeName(line.nombre) : "";
  if (key === "") return null;
  for (const c of created) {
    if (normalizeName(c.name) !== key) continue;
    const product = catalogue.find((p) => p.id === c.productId);
    if (product) return product;
  }
  return catalogue.find((p) => normalizeName(p.name) === key) ?? null;
}

// The instructions sent with every photo. Spanish, because the owner's products are named
// in Spanish and the model answers in the language it is asked in.
export function productReadingPrompt(): string {
  const hoy = new Date().toISOString().slice(0, 10);
  return `Eres un asistente que ayuda a una tienda de barrio en Venezuela o Colombia a cargar su inventario.
La foto puede ser: una FACTURA de un proveedor, una NOTA DE ENTREGA (a veces escrita a mano), un TICKET de caja,
o la FOTO DE UN PRODUCTO (una prenda, un caucho, un empaque, una etiqueta).

REGLA PRINCIPAL: NO INVENTES DATOS. Si un campo no aparece o no se lee, usa null y explica en "observacion".

Devuelve ÚNICAMENTE un objeto JSON válido, sin texto adicional, con esta forma:
{
  "tipo": "factura" | "nota_entrega" | "ticket" | "producto" | "otro",
  "comprobante": {"numero": null, "fecha": null, "hora": null, "moneda": null, "total": null},
  "proveedor": {"nombre": null, "rif_o_identificacion": null, "telefono": null, "correo": null, "direccion": null, "ciudad": null, "estado": null, "pais": null, "sitio_web": null, "redes_sociales": null, "vendedor": null, "datos_bancarios": null, "condiciones_de_pago": null, "otros_datos": null, "texto_completo": null},
  "compra": {"cajero": null, "metodo_de_pago": null, "comprador": null, "identificacion_comprador": null, "factura_fiscal": null, "iva": null, "monto_iva": null, "subtotal": null, "descuentos": null, "monto_descuento": null, "garantia": null, "plazo_devoluciones": null, "politicas": []},
  "productos": [{"nombre": "...", "texto_crudo": "...", "cantidad": null, "costo_unitario": null, "costo_total": null, "confianza": "alta", "observacion": null}],
  "textos_visibles": [],
  "observaciones": []
}

Reglas por campo:
- fecha: ISO "YYYY-MM-DD". Hoy es ${hoy}. El DÍA VA PRIMERO: "02-09" es el 2 de septiembre. Si no hay año, usa el año en curso.
- hora: "HH:MM" en 24 horas, o null.
- moneda: "USD" si ves $ o dólares, "EUR" si ves € o euros, "VES" si ves Bs, Bs.S o bolívares, "COP" si ves pesos colombianos. Si no se ve, null.
- Números como número JSON con PUNTO decimal y sin símbolo. Dos cifras detrás de la coma o el punto son decimales ("3,50" = 3.5);
  tres cifras son miles ("1.500" = 1500). Si dudas, marca esa línea con confianza "baja".
- productos[].nombre: el nombre del producto como lo escribiría el dueño en su catálogo, con marca y presentación si se ven
  ("Harina PAN 1kg"). No completes words abreviadas que no puedas leer: deja la abreviatura y marca confianza "baja".
- productos[].texto_crudo: la línea tal cual aparece en la foto.
- proveedor: TODO lo que el comprobante diga de quien vende, cada dato en su campo y tal cual está escrito: nombre o razón social,
  RIF o cédula, teléfonos (todos, separados por coma), correo, dirección, ciudad, estado, país, página web, redes sociales,
  el vendedor que atendió, cuentas bancarias o pago móvil, condiciones de pago o crédito. Lo que no encaje en ninguno va en
  "otros_datos". En "texto_completo" copia, tal cual y con sus saltos de línea, todo el texto del comprobante que hable del
  proveedor (encabezado, pie, sellos), sin los productos. En la FOTO DE UN PRODUCTO, todo "proveedor" va en null.
- compra: lo que el comprobante diga de la compra. Lo que no aparezca va en null: NO lo deduzcas.
  cajero: quien cobró. metodo_de_pago: como está escrito ("Pago móvil", "Tarjeta débito"); de una tarjeta, solo los 4 últimos dígitos.
  comprador: el nombre del cliente que compra, NUNCA el del proveedor; identificacion_comprador: su RIF o cédula.
  factura_fiscal: true solo si dice que es factura fiscal o trae número de control o de máquina fiscal; false solo si dice que NO es fiscal
  ("sin valor fiscal", "nota de entrega no fiscal"); si no lo dice, null.
  iva: "con_iva" si cobra IVA, "exento" si dice exento o (E), "mixto" si trae productos de los dos; si no lo dice, null. monto_iva: solo el monto.
  descuentos: como está escrito ("10% por pago de contado"); monto_descuento: lo que se restó.
  garantia: tiempo y condiciones, tal cual ("6 meses solo por defectos de fábrica en productos electrónicos").
  plazo_devoluciones: el plazo, tal cual. politicas: cada política escrita en el comprobante, tal cual, una por elemento
  ("No se realiza devolución de dinero").
- productos[].cantidad: unidades compradas. Si dice bultos, cajas o docenas, pon la cantidad de bultos tal cual y explica en "observacion"
  ("2 bultos; no se ve cuántas unidades trae cada uno").
- productos[].confianza: "alta" SOLO si nombre, cantidad y costo se leen sin ninguna duda. Si no, "baja".
- Para la FOTO DE UN PRODUCTO: tipo "producto", un solo elemento en "productos" con un nombre propuesto a partir de los textos
  legibles de la etiqueta o el empaque (marca, modelo, talla, medida, color, género) y cantidad y costos en null salvo que se vean.
  Por ejemplo, un pantalón con etiqueta "Nike" y talla "XL" se propone "Pantalón Nike talla XL"; un caucho con "Pirelli" y
  "165/70 R14" se propone "Caucho Pirelli 165/70 R14". Pon TODOS los textos legibles en "textos_visibles", tal cual.
- Si la foto no muestra nada legible, devuelve "productos": [] y explica en "observaciones".
- Escribe "observaciones" en español y para el dueño de la tienda, con los números como se escriben en Venezuela: coma para los decimales (1,50), sin repetir lo que ya dice una línea.`;
}


// WHAT A READ INVOICE SAYS ABOUT ITS SUPPLIER, as a `supplier_records` row (migration 272).
//
// Owner's request of 2026-12-17: keep everything the invoice says about the supplier, apart,
// in plain text and one column per field, «para irla nutriendo con el objetivo de crear nuestro
// market place propio». The route writes this row; the owner's card in Reportes > Proveedores
// reads the newest one for a supplier name.
//
// PURE, so `qa:ai-reading` checks it without a database or a model.

export type SupplierRecordInsert = {
  supplier_name: string | null;
  supplier_key: string | null;
  tax_id: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state_region: string | null;
  country: string | null;
  website: string | null;
  social_media: string | null;
  salesperson: string | null;
  bank_details: string | null;
  payment_terms: string | null;
  other_details: string | null;
  raw_text: string | null;
  document_kind: "factura" | "nota_entrega" | "ticket";
  document_number: string | null;
  document_key: string | null;
  document_date: string | null;
  document_currency: string | null;
  document_total: number | null;
  cashier: string | null;
  payment_method: string | null;
  buyer_name: string | null;
  buyer_tax_id: string | null;
  is_fiscal: boolean | null;
  tax_treatment: TaxTreatment | null;
  tax_amount: number | null;
  document_subtotal: number | null;
  discounts: string | null;
  discount_amount: number | null;
  warranty: string | null;
  return_deadline: string | null;
  policies: string | null;
  lines: InvoiceLine[];
};

/** A product of the invoice, as printed. Amounts in the invoice's own currency. */
export type InvoiceLine = {
  name: string | null;
  raw: string | null;
  quantity: number | null;
  unit_cost: number | null;
  total: number | null;
};

// THE KEY THAT TIES AN INVOICE TO THE OWNER'S SUPPLIER NAME. `normalizeName`, and then the
// company-type suffix goes: the invoice prints «DISTRIBUIDORA ANDINA, C.A.» and the owner types
// «Distribuidora Andina» in the product. Found on 2026-12-17 with the first real reading: without
// this the card in Reportes never showed for the supplier it was read from.
const LEGAL_SUFFIX = /\s+(c\s?a|s\s?a|s\s?r\s?l|s\s?a\s?s|s\s?c|f\s?p|ltda|c\s?por\s?a|cia)$/;

export function supplierKey(name: string): string {
  let k = normalizeName(name);
  // Twice, for «… C.A. F.P.»-style tails; never down to nothing («S.A.» alone stays).
  for (let i = 0; i < 2; i++) {
    const shorter = k.replace(LEGAL_SUFFIX, "");
    if (shorter === "" || shorter === k) break;
    k = shorter;
  }
  return k;
}

// The column limits of migration 272: a model that returns a page of text for one field must
// not cost the whole row its insert.
const cut = (v: string | null, max: number) => (v == null ? null : v.slice(0, max));

/**
 * The row to store, or null when there is nothing to store: a product photo, an unreadable photo,
 * or a receipt with neither a legible datum nor a product. A receipt that names nobody IS kept
 * since 2026-12-20 (owner: «Guardar todas»); the list shows it under «Sin proveedor».
 */
export function supplierRecordOf(r: AiReading): SupplierRecordInsert | null {
  if (r.tipo !== "factura" && r.tipo !== "nota_entrega" && r.tipo !== "ticket") return null;
  const p = r.proveedor;
  const b = r.compra;
  const anything = r.productos.length > 0 || r.comprobante.numero != null || r.comprobante.total != null || Object.values(b).some((v) => v != null) || [
    p.nombre, p.rif, p.telefono, p.correo, p.direccion, p.ciudad, p.estado, p.pais, p.sitio_web,
    p.redes, p.vendedor, p.datos_bancarios, p.condiciones_de_pago, p.otros_datos, p.texto_completo,
  ].some((v) => v != null);
  if (!anything) return null;

  const key = p.nombre ? supplierKey(p.nombre) : "";
  const docKey = r.comprobante.numero ? normalizeName(r.comprobante.numero).replace(/ /g, "") : "";
  return {
    supplier_name: cut(p.nombre, 300),
    supplier_key: key === "" ? null : key.slice(0, 300),
    tax_id: cut(p.rif, 100),
    phone: cut(p.telefono, 200),
    email: cut(p.correo, 200),
    address: cut(p.direccion, 500),
    city: cut(p.ciudad, 120),
    state_region: cut(p.estado, 120),
    country: cut(p.pais, 120),
    website: cut(p.sitio_web, 300),
    social_media: cut(p.redes, 500),
    salesperson: cut(p.vendedor, 200),
    bank_details: cut(p.datos_bancarios, 1000),
    payment_terms: cut(p.condiciones_de_pago, 500),
    other_details: cut(p.otros_datos, 2000),
    raw_text: cut(p.texto_completo, 8000),
    document_kind: r.tipo,
    document_number: cut(r.comprobante.numero, 100),
    document_key: docKey === "" ? null : docKey.slice(0, 100),
    document_date: r.comprobante.fecha,
    document_currency: r.comprobante.moneda,
    document_total: r.comprobante.total,
    cashier: cut(b.cajero, 200),
    payment_method: cut(b.metodo_de_pago, 300),
    buyer_name: cut(b.comprador, 300),
    buyer_tax_id: cut(b.identificacion_comprador, 100),
    is_fiscal: b.factura_fiscal,
    tax_treatment: b.iva,
    tax_amount: b.monto_iva,
    document_subtotal: b.subtotal,
    discounts: cut(b.descuentos, 1000),
    discount_amount: b.monto_descuento,
    warranty: cut(b.garantia, 1000),
    return_deadline: cut(b.plazo_devoluciones, 500),
    policies: cut(b.politicas, 4000),
    lines: r.productos.slice(0, 300).map((x) => ({
      name: cut(x.nombre, 300),
      raw: cut(x.texto_crudo, 500),
      quantity: x.cantidad,
      unit_cost: x.costo_unitario,
      total: x.costo_total,
    })),
  };
}
