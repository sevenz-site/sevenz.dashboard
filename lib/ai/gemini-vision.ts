import "server-only";
import { ErrorParaElDueno } from "@/lib/errores-legibles";
import { createServiceClient } from "@/lib/supabase/service";

// ONE PHOTO, ONE PROMPT, BACK A PARSED JSON VALUE -- through Gemini, for «Crear con AI»
// (app/api/extract-productos). Written 2026-12-13.
//
// IT COPIES THE TIME RULES OF `app/api/extract/route.ts` («Subir libreta») ON PURPOSE, and
// does not import them: that route keeps its own, measured over months, and touching it
// would put the libreta import -- a flow with no change in this delivery -- back in scope
// for testing. The numbers below are that route's, with its reasons: a 50 s budget under the
// Hobby plan's 60 s, 15 s per attempt, the next model on a 429/5xx/timeout.
// If those numbers change there, change them here: PENDIENTES CT-195 records the copy.
//
// THE SAME RATE-LIMIT KEY, `gemini_extract`, and this one is not a copy: it is the point.
// The free-tier key is shared by every business AND by both features. A separate key name
// would give each feature its own clock and let the two together exceed the quota.

const RATE_LIMIT_KEY = "gemini_extract";
const MODELS = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-3.6-flash"] as const;
const BUDGET_MS = 50_000;
const ATTEMPT_MAX_MS = 15_000;
const MIN_TO_TRY_MS = 8_000;
const SPACING_BETWEEN_CALLS_MS = 4_000;
const WAIT_BETWEEN_MODELS_MS = 2_000;
const MAX_QUEUE_WAIT_MS = 20_000;

class RetryableError extends Error {
  constructor(readonly reason: "overloaded" | "quota" | "timeout") {
    super(reason);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForSlot() {
  const { data: waitUntil, error } = await createServiceClient().rpc("claim_rate_limit_slot", {
    p_key: RATE_LIMIT_KEY,
    p_spacing_ms: SPACING_BETWEEN_CALLS_MS,
  });
  if (error) {
    await sleep(SPACING_BETWEEN_CALLS_MS);
    return;
  }
  const waitMs = new Date(waitUntil as string).getTime() - Date.now();
  if (waitMs > MAX_QUEUE_WAIT_MS) {
    throw new ErrorParaElDueno("Hay muchas fotos leyéndose ahora mismo. Espera un minuto y vuelve a intentarlo.");
  }
  if (waitMs > 0) await sleep(waitMs);
}

async function attempt(model: string, prompt: string, mimeType: string, base64: string, timeoutMs: number): Promise<unknown> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey.length < 30) throw new Error("GEMINI_API_KEY no está configurada o está incompleta.");

  await waitForSlot();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw new RetryableError("timeout");
    throw e;
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 429) throw new RetryableError("quota");
  if (response.status >= 500) throw new RetryableError("overloaded");
  if (!response.ok) {
    console.error(`[gemini-vision] ${model} respondió ${response.status}:`, (await response.text()).slice(0, 500));
    throw new Error(`Gemini respondió ${response.status}`);
  }

  const payload = await response.json();
  const raw: string = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new ErrorParaElDueno("No pudimos interpretar lo que se leyó en la foto. Inténtalo otra vez.");
  }
}

export async function readImageWithGemini(dataUrl: string, prompt: string): Promise<{ json: unknown; model: string }> {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) throw new ErrorParaElDueno("Ese archivo no es una foto. Elige una imagen (JPG o PNG).");
  const [, mimeType, base64] = match;

  const start = Date.now();
  const left = () => BUDGET_MS - (Date.now() - start);
  let last: unknown = null;

  for (const model of MODELS) {
    const available = left() - SPACING_BETWEEN_CALLS_MS;
    if (available < MIN_TO_TRY_MS) break;
    try {
      return { json: await attempt(model, prompt, mimeType, base64, Math.min(ATTEMPT_MAX_MS, available)), model };
    } catch (e) {
      last = e;
      if (!(e instanceof RetryableError)) throw e;
      console.warn(`[gemini-vision] ${model} falló (${e.reason}); probando el siguiente`);
      if (left() - WAIT_BETWEEN_MODELS_MS - SPACING_BETWEEN_CALLS_MS < MIN_TO_TRY_MS) break;
      await sleep(WAIT_BETWEEN_MODELS_MS);
    }
  }

  if (last instanceof RetryableError) {
    throw new ErrorParaElDueno(
      last.reason === "quota"
        ? "Ahora mismo hay muchas fotos en cola. Espera un minuto y vuelve a intentarlo."
        : last.reason === "timeout"
          ? "La lectura está tardando más de lo normal y no pudimos terminarla. Inténtalo otra vez."
          : "El servicio que lee las fotos está saturado en este momento. Inténtalo otra vez en unos minutos.",
    );
  }
  throw last ?? new ErrorParaElDueno("No pudimos leer la foto. Inténtalo otra vez.");
}
