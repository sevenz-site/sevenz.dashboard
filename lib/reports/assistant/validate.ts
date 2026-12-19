import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { FactsForTheModel } from "@/lib/reports/assistant/facts";
import { hechosEnTexto } from "@/lib/reports/assistant/prompt";
import { MAX_CHARS, noteLength, type AssistantNote } from "@/lib/reports/assistant/fallback";
import { comoEnlace, enlaceRespaldado, type Enlace } from "@/lib/reports/assistant/links";

// ═══════════════════════════════════════════════════════════════════════
// NINGUNA CIFRA LLEGA A LA PANTALLA SIN ESTAR EN LOS HECHOS
//
// This is the guarantee the whole feature rests on, and it is checked rather
// than trusted. The prompt forbids inventing numbers; prompts are asked, not
// obeyed, and a model that misreads one is indistinguishable from one that got
// it right unless somebody compares.
//
// WHAT IT COSTS TO GET WRONG, in the shopkeeper's terms: the banner says he is
// owed $1.185 when he is owed $11.852, and he stops chasing the client who
// owes him the difference. Or it says four products are running out when
// fourteen are. Nothing errors, nothing turns red, and the number is
// believable — which is exactly the failure mode this repo keeps paying for.
//
// ───────────────────────────────────────────────────────────────────────
// HOW IT WORKS, AND WHY IT IS NOT A REGEX OVER THE FACTS
//
// Every number-looking token in the generated text must appear, verbatim, in
// the pre-rendered fact list. The facts arrive already formatted -- «$11.852,69»
// and not `11852.69` -- precisely so that this comparison is a string match and
// not a numeric one. A numeric comparison would have to parse «11.852,69» back,
// and the parser would be a second place to get Venezuelan separators wrong.
//
// TOKENS, NOT SUBSTRINGS. «11.852,69» is one token; checking digit by digit
// would accept any number made of digits that happen to appear somewhere. And
// a token of the output must match a WHOLE token of the facts, so «1.185» does
// not pass by being a prefix of «11.852,69».
//
// WHAT IS DELIBERATELY ALLOWED: «30» (the days that define «crítico») and «7»
// (the window), because the prompt itself states them and a summary that says
// «más de 30 días» is quoting the app, not inventing. They are listed rather
// than inferred so that adding a third exception is a decision somebody makes
// on purpose.
// ═══════════════════════════════════════════════════════════════════════

export type Veredicto =
  | { ok: true; note: AssistantNote }
  | { ok: false; motivo: "validation"; detalle: string };

/**
 * Numbers the model may write without them being a fact: the ones the prompt
 * puts in its own mouth. Keep this list tiny -- every entry is a number nobody
 * will ever check again.
 */
const PERMITIDOS = new Set(["30", "7"]);

/**
 * Pulls out anything that reads as a figure: 1.234,56 · 45 · 12%
 *
 * UN NÚMERO TERMINA EN DÍGITO, y esa es la mitad importante del patrón.
 *
 * La primera versión era `\d[\d.,]*`, que es codicioso con los separadores y
 * se tragaba la PUNTUACIÓN de la frase: en «te fiaron €793,82, y además…» el
 * token salía como `793,82,` --con la coma de la oración pegada-- y eso no casa
 * jamás con el hecho `793,82`.
 *
 * QUÉ COSTÓ, el 2026-10-30, en la primera llamada real a Gemini: dos resúmenes
 * perfectamente correctos rechazados por «inventar» cifras que estaban en los
 * hechos, y el tendero viendo el texto de respaldo. El guardia contra números
 * falsos estaba produciendo acusaciones falsas, que es peor que no tenerlo: un
 * rechazo se registra como caída y manda a mirar al sitio equivocado.
 */
function cifras(texto: string): string[] {
  return texto.match(/\d[\d.,]*\d|\d/g) ?? [];
}

export function validarNota(bruto: unknown, f: FactsForTheModel, usdEur: UsdEurDecimals): Veredicto {
  if (typeof bruto !== "object" || bruto === null) {
    return { ok: false, motivo: "validation", detalle: "la respuesta no es un objeto" };
  }
  const o = bruto as Record<string, unknown>;
  const summary = typeof o.summary === "string" ? o.summary.trim() : "";
  // EACH RECOMMENDATION IS `{texto, enlace}` since 2026-11-17 (the assistant's links), and a
  // bare string is still read: an older prompt's answer, or a model that ignored the shape,
  // loses its link, not its text. A link the facts do not back, or that is not in the list,
  // becomes null -- never a reason to throw the note away.
  const crudas: { texto: string; enlace: Enlace | null }[] = Array.isArray(o.recommendations)
    ? o.recommendations
        .map((r) => {
          if (typeof r === "string") return { texto: r.trim(), enlace: null };
          if (typeof r === "object" && r !== null) {
            const x = r as Record<string, unknown>;
            const enlace = comoEnlace(x.enlace);
            return {
              texto: typeof x.texto === "string" ? x.texto.trim() : "",
              enlace: enlace && enlaceRespaldado(enlace, f) ? enlace : null,
            };
          }
          return { texto: "", enlace: null };
        })
        .filter((r) => r.texto)
    : [];
  const recommendations = crudas.map((r) => r.texto);
  const links = crudas.map((r) => r.enlace);

  if (!summary) {
    return { ok: false, motivo: "validation", detalle: "sin resumen" };
  }
  // THREE AT MOST, enforced here and not only asked for: a fourth bullet would
  // push the note over budget and get silently trimmed, which looks like the
  // model being cut off rather than the app holding a limit.
  if (recommendations.length > 3) {
    return { ok: false, motivo: "validation", detalle: `${recommendations.length} recomendaciones` };
  }

  const note: AssistantNote = { summary, recommendations, links };
  if (noteLength(note) > MAX_CHARS) {
    return { ok: false, motivo: "validation", detalle: `${noteLength(note)} caracteres` };
  }

  // ── LA COMPROBACIÓN QUE IMPORTA ───────────────────────────────────
  const permitidas = new Set(PERMITIDOS);
  for (const h of hechosEnTexto(f, usdEur)) for (const c of cifras(h.valor)) permitidas.add(c);

  const inventadas = [...new Set(cifras([summary, ...recommendations].join(" ")))].filter(
    (c) => !permitidas.has(c),
  );
  if (inventadas.length) {
    return {
      ok: false,
      motivo: "validation",
      detalle: `cifras que no están en los hechos: ${inventadas.join(", ")}`,
    };
  }

  // NOMBRES, POR SI ACASO. Los hechos no llevan ninguno, así que el modelo no
  // tiene de dónde sacarlos -- pero inventarse un nombre plausible es
  // justamente lo que un modelo sabe hacer, y un «Cóbrale a María» en la
  // pantalla de un tendero que no tiene ninguna María no se lee como un error
  // de la IA: se lee como que la app se confundió de negocio.
  const sospecha = /\b(cliente|producto|proveedor)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+/.test(
    [summary, ...recommendations].join(" "),
  );
  if (sospecha) {
    return { ok: false, motivo: "validation", detalle: "parece nombrar a alguien" };
  }

  return { ok: true, note };
}
