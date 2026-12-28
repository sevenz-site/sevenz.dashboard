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
//   · Only a figure the model read off a capture is taken. A product photo never fills a price.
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
};

export type FotosLeidas = { tipos: FotoTipo[]; pago: PagoLeido | null; modelo: string | null };

const MODELOS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"] as const;

// `n` is said in the prompt because a single photo can SHOW two pictures (the owner's test of
// 2026-12-28: a phone screen with a Tpago receipt above a shoe), and the model answered two labels
// for one photo; the strict check then threw away a receipt it had read perfectly.
const prompt = (n: number) => `Eres el lector de fotos del chat de ventas de Sevenz, una app de tiendas en Venezuela y Colombia.
El dueño de la tienda adjuntó ${n === 1 ? "1 foto" : `${n} fotos`} al registrar una venta. Devuelve SOLO un JSON, sin texto alrededor:

{
  "fotos": ["pago" | "producto", ...],
  "pago": { "monto": número, "moneda": "VES" | "USD" | "EUR" | "COP", "referencia": texto o null, "banco": texto o null } o null
}

Reglas:
- "fotos" tiene exactamente ${n} ${n === 1 ? "entrada" : "entradas"}, una por archivo adjunto, en el mismo orden en que llegan. Si una foto muestra varias cosas (por ejemplo, la pantalla de un teléfono con un comprobante y un producto), sigue siendo UNA entrada: "pago" si en ella se ve un comprobante.
- "pago": una captura o foto de un comprobante de pago (pago móvil, transferencia, Zelle, Binance, recibo de punto de venta, Cashea). "producto": cualquier otra cosa (la mercancía, un estante, una factura de compra).
- "pago" (el objeto) solo si alguna foto es un comprobante y su monto se lee sin dudas. Copia el monto como número, sin separadores de miles: "Bs. 133.000,00" es 133000. Si dudas de una cifra, "pago" va null.
- "moneda": "VES" si dice Bs o bolívares, "USD" si dice $ o USD, "EUR" si dice €, "COP" si es un pago en pesos colombianos.
- No inventes nada. Lo que no se lee va null.`;

function validar(bruto: unknown, n: number): { tipos: FotoTipo[]; pago: PagoLeido | null } | null {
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
    const monto = typeof p.monto === "number" && Number.isFinite(p.monto) && p.monto > 0 && p.monto < 1e12 ? p.monto : null;
    const moneda = p.moneda === "VES" || p.moneda === "USD" || p.moneda === "EUR" || p.moneda === "COP" ? p.moneda : null;
    const t = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    if (monto != null && moneda) pago = { monto, moneda, referencia: t(p.referencia, 40), banco: t(p.banco, 40) };
  }
  return { tipos, pago };
}

/** Without the model: a lone photo is the payment's, more keep no guess (all «Producto»). */
export function fotosSinModelo(n: number): FotosLeidas {
  return { tipos: Array.from({ length: n }, () => (n === 1 ? "pago" : "producto")), pago: null, modelo: null };
}

export async function leerFotos(imagenes: { mime: string; base64: string }[]): Promise<FotosLeidas> {
  if (!imagenes.length) return { tipos: [], pago: null, modelo: null };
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
