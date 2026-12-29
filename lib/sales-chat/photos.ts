import "server-only";

// THE PHOTOS OF A SALE WRITTEN IN THE CHAT OF SEVENZ (MS-58, D70 to D72, owner's decisions of
// 2026-12-28).
//
// D71: one uploader for every photo, and Sevenz tells the payment's from the product's
// («el sistema debe identificar la foto del producto a la del pago»). D72: a payment capture is
// READ to fill the payment («Sí, que la lea»), told the worst case first: reading 133.000 as
// 13.300.
//
// WHAT KEEPS THAT WORST CASE FROM REACHING THE BOOKS, since the owner accepted the risk and not
// the loss:
//   · The form never saves on its own (D43 rule 1). What was read arrives in the payment field
//     with «Leído de la captura: … Revísalo antes de registrar.» under it (frame B2).
//   · Only a figure the model read off a capture is taken as paid. A product photo fills a price
//     only when a price is WRITTEN on it (D84, «vans Hillary … 55$»), read like a chat message
//     and marked «Leído de la foto» next to the catalogue's; what the model merely sees (a shoe)
//     never fills a figure, it only searches the inventory for cards nobody has picked yet.
//   · A capture that does not match the sale's total is said with both figures (proposal 3,
//     approved with the frames on 2026-12-28) and the owner decides.
//
// A FAILURE IS NEVER A LOST SALE. No key, the model down, a shape that does not validate: every
// photo goes as «Pago» if it is the only one and as «Producto» when there are more, nothing is read, and the
// form opens as if the photos had no text in them. The owner moves a label with one tap.
//
// GEMINI'S FREE API IN DEV, OPENROUTER BEFORE PRODUCTION (D41, D42), the same key as the chat.
// Sending the photos there is new data to a processor: the Política de privacidad names it
// before production (D72).

export type FotoTipo = "pago" | "producto";

export type PagoLeido = {
  monto: number;
  moneda: "VES" | "USD" | "EUR" | "COP";
  referencia: string | null;
  banco: string | null;
  // D84 (owner's proposal of 2026-12-28): what the payment card at the top of step 1 shows, and
  // what the «not today» warning compares. Optional because drafts written before D84 lack them.
  /** «pago móvil», «transferencia»… as printed on the capture. */
  metodo?: string | null;
  /** YYYY-MM-DD, as printed on the capture. */
  fecha?: string | null;
  /** «11:08 a. m.», as printed. */
  hora?: string | null;
};

// D84: WHAT A PRODUCT PHOTO SHOWS. Owner's request of 2026-12-28: «la AI podría deducir el
// producto, asignarle un nombre y mostrar referencias similares en cards con lo que encuentra en
// el inventario», and «el usuario también puede adjuntar la foto del producto con su nombre y
// detalles». Nothing here picks a product or a price by itself: the form searches the
// inventory with `descripcion`/`busqueda` and offers cards; the text written on the photo is read
// like a chat message, and its price arrives marked «Leído de la foto».
export type ProductoLeido = {
  /** «Zapatos deportivos azul marino con blanco». */
  descripcion: string | null;
  /** A short name to create it with: «Zapatos deportivos azul marino». */
  nombre: string | null;
  /** Words to search the inventory with: brand, kind, colour. */
  busqueda: string[];
  /** The text written on the photo, verbatim, line by line. */
  texto: string | null;
  /** What that text says about the sale, when it says something. */
  venta: {
    nombre: string | null;
    cantidad: number | null;
    precio: number | null;
    moneda: "VES" | "USD" | "EUR" | "COP" | null;
    pagos: { metodo: string; monto: number | null }[];
    /**
     * Who the money or the goods went to, when the text names someone: «pago móvil Leonardo» →
     * «Leonardo». The owner reads it as the product's supplier (decision of 2026-12-28, «Campo en
     * el paso 2»): it prefills step 2's «Proveedor».
     */
    proveedor: string | null;
    /**
     * The sale's whole profit when the text writes it («Ganancia: 13.25$»), in the price's currency.
     * It sets THIS sale's cost (price − profit), never the catalogue's: owner's decision of
     * 2026-12-28, «Costo de esta venta».
     */
    ganancia: number | null;
    nota: string | null;
  } | null;
};

export type FotosLeidas = { tipos: FotoTipo[]; pago: PagoLeido | null; producto: ProductoLeido | null; modelo: string | null };

const MODELOS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"] as const;

// `n` is said in the prompt because a single photo can SHOW two pictures (the owner's test of
// 2026-12-28: a phone screen with a Tpago receipt above a shoe), and the model answered two labels
// for one photo; the strict check then threw away a receipt it had read perfectly.
const prompt = (n: number) => `Eres el lector de fotos del chat de ventas de Sevenz, una app de tiendas en Venezuela y Colombia.
El dueño de la tienda adjuntó ${n === 1 ? "1 foto" : `${n} fotos`} al registrar una venta. Devuelve SOLO un JSON, sin texto alrededor:

{
  "fotos": ["pago" | "producto", ...],
  "pago": { "monto": número, "moneda": "VES" | "USD" | "EUR" | "COP", "referencia": texto o null, "banco": texto o null, "metodo": texto o null, "fecha": "AAAA-MM-DD" o null, "hora": texto o null } o null,
  "producto": {
    "descripcion": texto o null,
    "nombre": texto o null,
    "busqueda": [texto, ...],
    "texto": texto o null,
    "venta": { "nombre": texto o null, "cantidad": número o null, "precio": número o null, "moneda": "VES" | "USD" | "EUR" | "COP" | null, "pagos": [{ "metodo": texto, "monto": número o null }], "proveedor": texto o null, "ganancia": número o null, "nota": texto o null } o null
  } o null
}

Reglas:
- "fotos" tiene exactamente ${n} ${n === 1 ? "entrada" : "entradas"}, una por archivo adjunto, en el mismo orden en que llegan. Si una foto muestra varias cosas (por ejemplo, la pantalla de un teléfono con un comprobante y un producto), sigue siendo UNA entrada: "pago" si en ella se ve un comprobante.
- "pago": una captura o foto de un comprobante de pago (pago móvil, transferencia, Zelle, Binance, recibo de punto de venta, Cashea). "producto": cualquier otra cosa (la mercancía, un estante, una factura de compra).
- "pago" (el objeto) solo si alguna foto es un comprobante y su monto se lee sin dudas. Copia el monto como número, sin separadores de miles: "Bs. 133.000,00" es 133000. Si dudas de una cifra, "pago" va null.
- "moneda": "VES" si dice Bs o bolívares, "USD" si dice $ o USD, "EUR" si dice €, "COP" si es un pago en pesos colombianos.
- En "pago": "banco" es el banco que aparece en el comprobante; "metodo" es el tipo de pago tal como se lee ("pago móvil", "transferencia", "Zelle"…); "fecha" y "hora" son las del comprobante. Lo que no se ve va null.
- "producto" si alguna foto muestra un producto (la mercancía), TAMBIÉN cuando está en la misma foto que un comprobante (por ejemplo, la pantalla de un teléfono con un comprobante arriba y unos zapatos abajo). Si hay varios, el primero.
  - "descripcion": qué es, en una frase corta en español, con las palabras completas y sin abreviar ("Zapatos deportivos azul marino con blanco", nunca "Z deportivo").
  - "nombre": un nombre corto para crearlo en un catálogo ("Zapatos deportivos azul marino"). Si se lee la marca o el modelo, úsalos.
  - "busqueda": de 1 a 4 palabras para buscarlo en un inventario: marca, modelo, tipo, color ("vans", "zapatos", "azul").
  - "texto": el texto ESCRITO sobre la foto o junto al producto (una nota, un mensaje), copiado tal cual, una línea por renglón. null si no hay texto escrito. No copies textos impresos en el producto mismo (la marca en una etiqueta no cuenta como texto escrito) ni los de la pantalla del teléfono o de la app donde sale la foto (nombres de contactos, horas, botones, el nombre del banco).
  - "venta": solo si ese texto describe la venta. "nombre": el producto que dice; "precio": el precio unitario como número; "moneda": "USD" si dice $ o dólares, "VES" si dice Bs; "pagos": cada forma de pago que nombra, con su monto si lo dice. Con Cashea el cliente paga una «inicial» en la tienda con OTRO método y Cashea paga el resto: "cashea inicial 20$ pago móvil" quiere decir que la inicial de 20 se pagó por pago móvil, así que son dos y en este orden: { "metodo": "pago móvil", "monto": 20 } y { "metodo": "cashea", "monto": null }. El monto de la inicial NUNCA va en cashea; "proveedor": la persona o el negocio que el texto nombra junto a un pago o a la mercancía ("pago móvil Leonardo" → "Leonardo"), o null si no nombra a nadie; "ganancia": la ganancia que el texto escribe, como número ("Ganancia: 13.25$" → 13.25), o null si no la escribe; "nota": lo demás que no es nombre, precio, cantidad, forma de pago, proveedor ni ganancia (una talla, un color), copiado con sus palabras, en frases cortas terminadas en punto. Si el texto nombra la tasa ("BCV", "tasa BCV", "paralelo"), va en la nota como "Venta a tasa BCV." (o la tasa que diga). Ejemplo: "Talla: 36. Venta a tasa BCV.". NO pongas en "nota" el proveedor, una ganancia ni un costo.
- No inventes nada. Lo que no se lee va null.`;

const MONEDAS = ["VES", "USD", "EUR", "COP"] as const;
type Moneda = (typeof MONEDAS)[number];
const esMoneda = (v: unknown): v is Moneda => typeof v === "string" && (MONEDAS as readonly string[]).includes(v);
const texto = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e12 ? v : null);

function validarProducto(bruto: unknown): ProductoLeido | null {
  if (!bruto || typeof bruto !== "object") return null;
  const p = bruto as Record<string, unknown>;
  const busqueda = Array.isArray(p.busqueda)
    ? p.busqueda.map((w) => texto(w, 30)).filter((w): w is string => w !== null).slice(0, 4)
    : [];
  let venta: ProductoLeido["venta"] = null;
  const v = p.venta as Record<string, unknown> | null | undefined;
  if (v && typeof v === "object") {
    const pagos = Array.isArray(v.pagos)
      ? v.pagos
          .map((x) => {
            const o = x as Record<string, unknown> | null;
            const metodo = o && typeof o === "object" ? texto(o.metodo, 40) : null;
            return metodo ? { metodo, monto: numero(o!.monto) } : null;
          })
          .filter((x): x is { metodo: string; monto: number | null } => x !== null)
          .slice(0, 4)
      : [];
    venta = {
      nombre: texto(v.nombre, 120),
      cantidad: numero(v.cantidad),
      precio: numero(v.precio),
      moneda: esMoneda(v.moneda) ? v.moneda : null,
      pagos,
      proveedor: texto(v.proveedor, 80),
      ganancia: numero(v.ganancia),
      nota: texto(v.nota, 300),
    };
    if (!venta.nombre && venta.precio == null && !venta.pagos.length && !venta.nota && !venta.proveedor && venta.ganancia == null) venta = null;
  }
  const leido: ProductoLeido = {
    descripcion: texto(p.descripcion, 160),
    nombre: texto(p.nombre, 120),
    busqueda,
    texto: texto(p.texto, 600),
    venta,
  };
  return leido.descripcion || leido.nombre || leido.texto || venta ? leido : null;
}

function validar(bruto: unknown, n: number): { tipos: FotoTipo[]; pago: PagoLeido | null; producto: ProductoLeido | null } | null {
  if (!bruto || typeof bruto !== "object") return null;
  const b = bruto as Record<string, unknown>;
  if (!Array.isArray(b.fotos)) return null;
  let tipos = b.fotos.map((t) => (t === "pago" ? "pago" : "producto")) as FotoTipo[];
  if (tipos.length !== n) {
    // One photo with more than one label: it is «Pago» if any label says so. With several photos the
    // labels cannot be matched to them, so the answer is dropped as before.
    if (n !== 1) return null;
    tipos = [tipos.includes("pago") ? "pago" : "producto"];
  }
  let pago: PagoLeido | null = null;
  const p = b.pago as Record<string, unknown> | null | undefined;
  if (p && typeof p === "object" && tipos.includes("pago")) {
    const monto = numero(p.monto);
    const moneda = esMoneda(p.moneda) ? p.moneda : null;
    const fecha = typeof p.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.fecha.trim()) ? p.fecha.trim() : null;
    if (monto != null && moneda) {
      pago = {
        monto,
        moneda,
        referencia: texto(p.referencia, 40),
        banco: texto(p.banco, 40),
        metodo: texto(p.metodo, 40),
        fecha,
        hora: texto(p.hora, 20),
      };
    }
  }
  // A product reading needs a photo labelled «producto», or one photo that shows both (the
  // owner's test: a Tpago receipt above a shoe, one photo, labelled «pago»).
  const producto = tipos.includes("producto") || n === 1 ? validarProducto(b.producto) : null;
  return { tipos, pago, producto };
}

/** Without the model: a lone photo is the payment's, more keep no guess (all «Producto»). */
export function fotosSinModelo(n: number): FotosLeidas {
  return { tipos: Array.from({ length: n }, () => (n === 1 ? "pago" : "producto")), pago: null, producto: null, modelo: null };
}

export async function leerFotos(imagenes: { mime: string; base64: string }[]): Promise<FotosLeidas> {
  if (!imagenes.length) return { tipos: [], pago: null, producto: null, modelo: null };
  const key = (process.env.GEMINI_CHAT_API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (key.length < 30) return fotosSinModelo(imagenes.length);
  const arranque = Date.now();
  for (const modelo of MODELOS) {
    const queda = 20_000 - (Date.now() - arranque);
    if (queda < 3_000) break;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        signal: AbortSignal.timeout(Math.min(12_000, queda)),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt(imagenes.length) },
                ...imagenes.map((i) => ({ inline_data: { mime_type: i.mime, data: i.base64 } })),
              ],
            },
          ],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
      if (!r.ok) {
        console.error(`[chat] fotos ${modelo} respondió ${r.status}`);
        continue;
      }
      const payload = await r.json();
      const raw: string = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const limpio = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const v = validar(JSON.parse(limpio), imagenes.length);
      if (v) return { ...v, modelo };
      console.error(`[chat] fotos ${modelo} devolvió una forma que no vale`);
    } catch (e) {
      console.error(`[chat] fotos ${modelo}:`, e instanceof Error ? e.message : e);
    }
  }
  return fotosSinModelo(imagenes.length);
}

export { validar as validarFotos };
