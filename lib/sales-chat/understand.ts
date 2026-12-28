import "server-only";

// WHAT THE OWNER MEANT, AND NOTHING ELSE (MS-58).
//
// THE MODEL NEVER WRITES A FIGURE THE OWNER READS. It picks what kind of message this is and,
// for a question, which period; the server then reads that period's close and writes every
// number (plan §4, «El chat inventa una cifra»: the worst case, because nobody compares). For a
// sale it copies out what the owner said, field by field, and the owner checks all of it in the
// form before anything is saved (D43 rule 1). So a model mistake costs a wrong guess on screen,
// never a wrong figure in the books.
//
// GEMINI'S FREE API IN DEV, OPENROUTER BEFORE PRODUCTION (D41, D42). The key is read as
// `GEMINI_CHAT_API_KEY`, falling back to `GEMINI_API_KEY`, the one dev already has.

export type Periodo = "hoy" | "ayer" | "semana" | "mes";

export type ProductoDicho = {
  nombre: string;
  cantidad: number | null;
  precio: number | null;
  /** Whether `precio` is for the whole line or for each unit. `dudoso` makes the chat ask (D48). */
  precioEs: "total" | "unidad" | "dudoso" | null;
};

export type VentaDicha = {
  productos: ProductoDicho[];
  cliente: string | null;
  pago: "contado" | "fiado" | null;
  metodo: string | null;
  moneda: "USD" | "EUR" | "VES" | "COP" | null;
  /** What fits no field, as the owner wrote it (D43 rule 5). */
  nota: string | null;
};

export type Intencion =
  | { tipo: "consulta"; periodo: Periodo }
  | { tipo: "venta"; venta: VentaDicha; masDeUna: boolean }
  | { tipo: "intencion_venta" }
  | { tipo: "otro" };

const MODELOS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"] as const;

function prompt(texto: string): string {
  return `Eres el clasificador del chat de ventas de Sevenz, una app de tiendas en Venezuela y Colombia.
Lee el mensaje del dueño de la tienda y devuelve SOLO un JSON, sin texto alrededor:

{
  "tipo": "consulta" | "venta" | "intencion_venta" | "otro",
  "periodo": "hoy" | "ayer" | "semana" | "mes" | null,
  "ventas_distintas": número,
  "venta": {
    "productos": [{ "nombre": texto, "cantidad": número o null, "precio": número o null, "precio_es": "total" | "unidad" | "dudoso" | null }],
    "cliente": texto o null,
    "pago": "contado" | "fiado" | null,
    "metodo": texto o null,
    "moneda": "USD" | "EUR" | "VES" | "COP" | null,
    "nota": texto o null
  } o null
}

Reglas:
- "consulta": SOLO si pregunta cuánto vendió, cuántas ventas lleva o cuánto ganó con sus ventas. "periodo" es "hoy" si no dice otro.
- Lo que no es de ventas es "otro", aunque hable de dinero: lo que le deben, el saldo por cobrar, quién le debe, sus clientes, sus productos, su inventario, sus apartados, sus pedidos, sus gastos, o datos de otro negocio u otra persona.
- "venta": cuenta una venta con al menos un producto o un monto. Copia lo que dijo, no inventes nada: lo que no dijo va null.
- "precio_es": "unidad" solo si dice "cada uno", "c/u", "a 150 cada par"; "total" solo si dice "los dos por 150", "en total"; si dice "2 Vans en 150" o "por 150" sin aclarar, "dudoso". Con cantidad 1, "total".
- "moneda": "USD" si dice dólares o $, "EUR" si dice euros, "VES" si dice bolívares o Bs, "COP" si dice pesos. Si no lo dice, null.
- "pago": "fiado" si dice fiado, a crédito o que paga después; "contado" si dice de contado o que ya pagó. Si no, null.
- "ventas_distintas": 2 o más si el mensaje trae dos clientes o dos formas de pago distintas; si no, 1.
- "nota": el resto del mensaje que no cabe en ningún campo, tal cual lo escribió; null si no queda nada.
- "intencion_venta": quiere registrar una venta pero no da ningún dato.
- "otro": cualquier otra cosa.

Mensaje del dueño:
"""${texto.slice(0, 800)}"""`;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e9 ? v : null;
}

function txt(v: unknown, max = 200): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

/** Strict: anything outside the shape is dropped, and a sale with nothing in it is not a sale. */
export function validarIntencion(bruto: unknown): Intencion | null {
  if (!bruto || typeof bruto !== "object") return null;
  const b = bruto as Record<string, unknown>;
  if (b.tipo === "consulta") {
    const p = b.periodo;
    return { tipo: "consulta", periodo: p === "ayer" || p === "semana" || p === "mes" ? p : "hoy" };
  }
  if (b.tipo === "intencion_venta") return { tipo: "intencion_venta" };
  if (b.tipo === "otro") return { tipo: "otro" };
  if (b.tipo !== "venta" || !b.venta || typeof b.venta !== "object") return null;

  const v = b.venta as Record<string, unknown>;
  const productos = (Array.isArray(v.productos) ? v.productos : [])
    .slice(0, 10)
    .map((p): ProductoDicho | null => {
      if (!p || typeof p !== "object") return null;
      const q = p as Record<string, unknown>;
      const nombre = txt(q.nombre, 120);
      if (!nombre) return null;
      const pe = q.precio_es;
      return {
        nombre,
        cantidad: num(q.cantidad),
        precio: num(q.precio),
        precioEs: pe === "total" || pe === "unidad" || pe === "dudoso" ? pe : null,
      };
    })
    .filter((p): p is ProductoDicho => p !== null);
  const moneda = v.moneda === "USD" || v.moneda === "EUR" || v.moneda === "VES" || v.moneda === "COP" ? v.moneda : null;
  const venta: VentaDicha = {
    productos,
    cliente: txt(v.cliente, 80),
    pago: v.pago === "contado" || v.pago === "fiado" ? v.pago : null,
    metodo: txt(v.metodo, 60),
    moneda,
    nota: txt(v.nota, 500),
  };
  if (!productos.length && !venta.cliente && !venta.nota) return { tipo: "intencion_venta" };
  const distintas = typeof b.ventas_distintas === "number" ? b.ventas_distintas : 1;
  return { tipo: "venta", venta, masDeUna: distintas >= 2 };
}

/**
 * Without the model: Gemini down, out of quota or no key. Good enough to never leave the owner
 * without an answer: a question gets today's figures, a sale gets the empty form.
 */
export function intencionSinModelo(texto: string): Intencion {
  const t = texto.toLowerCase();
  // A sale without the model opens the EMPTY form: copying fields out by regex would put
  // guesses on screen as if the owner had said them (D43 rule 4).
  if (/\bvend[ií]|\bregistr|\bfiado/.test(t) && !/cu[aá]nto/.test(t)) return { tipo: "intencion_venta" };
  // What is owed is not sales: «¿cuánto me deben?» would otherwise get the day's sales.
  if (/\bdeb|cobrar|saldo|cartera|inventario|apartad|pedido/.test(t)) return { tipo: "otro" };
  if (/cu[aá]nto|ventas|vend[ií]do|llevo/.test(t)) {
    const periodo: Periodo = /\bayer\b/.test(t) ? "ayer" : /\bsemana\b/.test(t) ? "semana" : /\bmes\b/.test(t) ? "mes" : "hoy";
    return { tipo: "consulta", periodo };
  }
  return { tipo: "otro" };
}

export type Entendido = { intencion: Intencion; modelo: string | null };

export async function entender(texto: string): Promise<Entendido> {
  const key = (process.env.GEMINI_CHAT_API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (key.length < 30) {
    console.error("[chat] sin clave de Gemini: se contesta sin el modelo");
    return { intencion: intencionSinModelo(texto), modelo: null };
  }
  const arranque = Date.now();
  for (const modelo of MODELOS) {
    // Kapso wants its 200 within 10 s and the reply goes out after it; the whole budget for the
    // model is kept well under that so the reply still arrives promptly.
    const queda = 7_000 - (Date.now() - arranque);
    if (queda < 1_500) break;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        signal: AbortSignal.timeout(Math.min(4_000, queda)),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt(texto) }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
      if (!r.ok) {
        console.error(`[chat] ${modelo} respondió ${r.status}`);
        continue;
      }
      const payload = await r.json();
      const raw: string = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const limpio = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const i = validarIntencion(JSON.parse(limpio));
      if (i) return { intencion: i, modelo };
      console.error(`[chat] ${modelo} devolvió una forma que no vale`);
    } catch (e) {
      console.error(`[chat] ${modelo}:`, e instanceof Error ? e.message : e);
    }
  }
  return { intencion: intencionSinModelo(texto), modelo: null };
}
