import { HELP_TOPICS_DATA } from "@/lib/sales-chat/help-topics";

// «¿CÓMO HAGO…?», ANSWERED FROM THE HELP CENTRE AND NOTHING ELSE (MS-58, D78).
//
// Owner's rule of 2026-12-28: *«Si el usuario pregunta algo de como ejecutar una acción dentro del
// app el asistente debe responder de manera precisa y enviarle el enlace de ayuda de donde sacó
// esa información, nunca inventar: https://sevenz.site/ayuda»*.
//
// So the model only PICKS a topic, by its slug, from the list below; it never writes a step. The
// server then quotes that topic's steps as the help centre has them and links its page. A slug
// the model makes up is not in the list, and gets the index instead of an invented answer.
//
// The steps are a copy of `Web/lib/soporte.ts` (see `scripts/help/sync-help-topics.mjs`). The
// help centre describes production, so a button that only exists in dev is not in it yet.

export type HelpTopic = { slug: string; titulo: string; resumen: string; pasos: string[] };

export const HELP_TOPICS: readonly HelpTopic[] = HELP_TOPICS_DATA;
export const HELP_INDEX_URL = "https://sevenz.site/ayuda";

export function helpTopic(slug: string | null | undefined): HelpTopic | null {
  return HELP_TOPICS.find((t) => t.slug === slug) ?? null;
}

/** One line per topic for the classifier: the slug and what it covers. */
export function topicsForTheModel(): string {
  return HELP_TOPICS.map((t) => `- ${t.slug}: ${t.titulo}. ${t.resumen}`).join("\n");
}

/** `[[Agregar abono]]` marks a button in the help centre; in a message it reads «Agregar abono». */
function plain(text: string): string {
  return text.replace(/\[\[(.+?)\]\]/g, "«$1»");
}

export function helpAnswer(slug: string | null): string {
  const t = helpTopic(slug);
  if (!t) {
    return `No encontré eso en la Ayuda de Sevenz, y prefiero no inventarte los pasos. Aquí están todos los temas: ${HELP_INDEX_URL}`;
  }
  const pasos = t.pasos.map((p, i) => `${i + 1}. ${plain(p)}`).join("\n");
  return `Así se hace «${t.titulo}», según la Ayuda de Sevenz:\n${pasos}\nCon fotos, paso a paso: ${HELP_INDEX_URL}/${t.slug}`;
}
