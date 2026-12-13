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
  };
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
  "proveedor": {"nombre": null, "rif_o_identificacion": null, "telefono": null, "redes_sociales": null, "direccion": null},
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
