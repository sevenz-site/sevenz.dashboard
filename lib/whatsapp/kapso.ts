import "server-only";
import { trackServer } from "@/lib/mixpanel-server";

// La llamada cruda a Kapso, y nada más. Sin contador, sin reglas de negocio:
// eso vive en send.ts, que es lo único que debería llamar a este archivo.
//
// ─────────────────────────────────────────────────────────────────────────
// NO SE INSTALA EL SDK, Y LA RAZÓN NO ES EL TAMAÑO
//
// Kapso publica `@kapso/whatsapp-cloud-api`. Esto es un POST con una cabecera
// y un JSON, así que el SDK no ahorra código que justifique una dependencia —
// y añadirlo dispararía `new-api-risk-review` por la regla de CLAUDE.md, una
// reseña entera para envolver un `fetch`.
//
// Pero lo que decide es otra cosa: **el contador de whatsapp_sends tiene que
// ser inesquivable**. Un SDK invita a importarlo desde cualquier sitio y
// llamar a `sendTemplate` directamente, saltándose la reserva del turno. Una
// función propia no: si no pasa por send.ts, no hay forma de mandar nada.
//
// ─────────────────────────────────────────────────────────────────────────
// LA AUTENTICACIÓN ES `X-API-Key`, NO UN BEARER DE META
//
// Kapso hace de proxy sobre el Cloud API. Un `Authorization: Bearer <token>`
// de Meta aquí no vale — lo dice su propia documentación, y es fácil de
// equivocar porque el endpoint imita la forma del de Meta.

const BASE = "https://api.kapso.ai/meta/whatsapp/v24.0";

// DOS NÚMEROS, UNO POR AUDIENCIA (MS-24, 2026-10-12).
//
// Antes había uno solo para toda la plataforma, y era la decisión abierta nº1
// del plan: Meta mide la calidad POR NÚMERO, así que unos cuantos clientes
// marcando como no deseado el recordatorio de su deuda estrangulaban el mismo
// número que lleva los avisos a los 24 dueños — que ya funcionan en producción.
// Un experimento se habría llevado por delante lo que ya iba bien.
//
// EL VIEJO SE QUEDA CON LOS DUEÑOS, y ese reparto no es arbitrario: ese número
// lleva meses de historial limpio, y el tráfico arriesgado es el nuevo. Darle
// los clientes al número con reputación sería apostar justo lo que no hay que
// apostar.
//
// LO QUE ESTO **NO** ARREGLA, y conviene no darlo por cerrado: separar aisla la
// CALIDAD, no la CAPACIDAD. Kapso confirmó el 2026-10-10 que el techo de 250
// conversaciones/24h es del **business portfolio**, no del número: dos números
// no son 500, y los avisos al dueño compiten por el mismo cupo que los del
// cliente. Eso es `MS-37`.
//
// Y TAMPOCO ARREGLA `MS-17`: el número nuevo es **+1 201 908 5747**, otra vez
// de EE. UU. Un cliente venezolano sigue recibiendo un mensaje sobre su deuda
// desde un número estadounidense, que es la forma exacta de la estafa más
// corriente del país. El pie antifraude de las plantillas refuerza; lo que
// resuelve es un número local.
const PHONE_ID_OWNERS = "1373508439159674"; // +1 202 915 8501
const PHONE_ID_CLIENTS = "1329482340254222"; // +1 201 908 5747

export type Audience = "owner" | "client";

function phoneIdFor(audience: Audience): string {
  return audience === "client" ? PHONE_ID_CLIENTS : PHONE_ID_OWNERS;
}

// `NEXT_PUBLIC_` NUNCA. Se lee dentro de la función y no en el módulo para
// que importar este archivo no reviente en un entorno donde no esté puesta —
// el error tiene que salir al intentar mandar, no al arrancar.
function apiKey(): string {
  const key = process.env.KAPSO_API_KEY;
  if (!key) throw new Error("KAPSO_API_KEY no está configurada.");
  return key;
}

export type ParametroPlantilla = { nombre: string; texto: string };

// `phoneNumberId` travels back on BOTH branches on purpose. It is the id this
// call really put in the URL, not one recomputed from the audience, and it is
// what gets written to `whatsapp_sends` (migration 105). A failed send is
// exactly when you want to know which number it failed from.
export type ResultadoKapso =
  | { ok: true; messageId: string | null; phoneNumberId: string }
  | { ok: false; error: string; phoneNumberId: string };

// `to` va en dígitos con prefijo de país y SIN `+`, que es exactamente como
// `owners.whatsapp` y `clients.whatsapp` lo guardan ya. No hay conversión que
// escribir — y por eso mismo conviene comprobarlo en el primer envío real en
// vez de darlo por cierto.
// «¿Los recibos y avisos salen?» In October 12 of 12 receipts failed and nobody saw it: the
// shopkeeper's screen said fine and the rejection sat in a `whatsapp_sends` row nobody read.
// If `failed` appears, a template and the code have drifted apart (see `error_code`, Meta's
// own number: 132018 was that one). Written from the one function every send goes through, on
// the server, so it is an exact count and not a floor. Filed under the business, never with
// the phone number or the message's parameters.
function reportSend(
  opciones: { ownerId: string; audience: Audience; plantilla: string },
  resultado: ResultadoKapso,
): ResultadoKapso {
  const errorCode = resultado.ok ? undefined : resultado.error.match(/\b(1\d{5})\b/)?.[1];
  trackServer("WhatsApp Message Sent", opciones.ownerId, {
    template: opciones.plantilla,
    audience: opciones.audience,
    status: resultado.ok ? "sent" : "failed",
    ...(errorCode ? { error_code: errorCode } : {}),
  });
  return resultado;
}

export async function enviarPlantilla(opciones: {
  // Sin valor por defecto a propósito: desde qué número sale un mensaje decide
  // qué reputación se arriesga, y eso no puede quedar en manos de una omisión
  // que nadie ve en el sitio de la llamada.
  audience: Audience;
  // Whose business the message belongs to: what `WhatsApp Message Sent` is filed under.
  ownerId: string;
  to: string;
  plantilla: string;
  parametrosCuerpo: ParametroPlantilla[];
  // Sufijo variable del botón de URL, cuando la plantilla lleva uno. Las dos
  // de dueño no llevan; las de cliente sí.
  parametroBoton?: ParametroPlantilla;
  // AN AUTHENTICATION TEMPLATE (Meta's OTP category, C1 of PL-22) is POSITIONAL: its
  // body has one `{{1}}` that Meta writes itself, so the parameter travels WITHOUT
  // `parameter_name`, and the copy-code button is sent as `sub_type: "url"` carrying the
  // same code again. Meta's own docs, read 2026-11-05: «this value must appear twice in
  // the payload». `parametroBoton` is still what carries it, so one code path serves both.
  cuerpoPosicional?: boolean;
}): Promise<ResultadoKapso> {
  const componentes: unknown[] = [
    {
      type: "body",
      parameters: opciones.parametrosCuerpo.map((p) =>
        opciones.cuerpoPosicional
          ? { type: "text", text: p.texto }
          : { type: "text", parameter_name: p.nombre, text: p.texto },
      ),
    },
  ];

  // THE URL SUFFIX TRAVELS WITHOUT A NAME, AND THAT COST 12 SENDS AND TWO WEEKS.
  //
  // The body uses `parameter_format: NAMED` and its parameters DO carry
  // `parameter_name`. A URL button's suffix is POSITIONAL and does not, even
  // when the body is named. Confirmed in writing by Kapso on 2026-10-15,
  // after Meta rejected 12 of 12 receipts with
  // `132018: Button at index 0 of type Url does not require parameters`.
  //
  // `nombre` is still required by the type but does NOT travel: it documents,
  // at the call site, that this text is the template's `{{1}}` -- which would
  // otherwise be a loose string with nothing saying what it stands for.
  if (opciones.parametroBoton) {
    componentes.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: opciones.parametroBoton.texto }],
    });
  }

  // RESOLVED ONCE AND REUSED. Calling `phoneIdFor` for the URL and again when
  // returning the result would leave room for the recorded number not to be
  // the one actually used -- which is exactly what the column exists to rule
  // out.
  const phoneNumberId = phoneIdFor(opciones.audience);

  let respuesta: Response;
  try {
    respuesta = await fetch(`${BASE}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        "X-API-Key": apiKey(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: opciones.to,
        type: "template",
        template: {
          name: opciones.plantilla,
          language: { code: "es" },
          components: componentes,
        },
      }),
      // Sin esto, una llamada colgada bloquea el cron entero: dieciocho
      // dueños esperando detrás de uno.
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    // Red caída, DNS, timeout. El texto se guarda en whatsapp_sends.error y no
    // sale a ninguna respuesta HTTP.
    return reportSend(opciones, {
      ok: false,
      error: error instanceof Error ? error.message : "Error de red.",
      phoneNumberId,
    });
  }

  const cuerpo = await respuesta.text();

  if (!respuesta.ok) {
    return reportSend(opciones, { ok: false, error: `HTTP ${respuesta.status}: ${cuerpo.slice(0, 500)}`, phoneNumberId });
  }

  // El id del mensaje es informativo: sirve para rastrear una entrega con
  // Kapso, no para decidir nada. Si el JSON cambia de forma, un envío bueno no
  // debe contarse como fallido solo porque no encontramos el id.
  try {
    const json = JSON.parse(cuerpo) as { messages?: { id?: string }[] };
    return reportSend(opciones, { ok: true, messageId: json.messages?.[0]?.id ?? null, phoneNumberId });
  } catch {
    return reportSend(opciones, { ok: true, messageId: null, phoneNumberId });
  }
}

// ─────────────────────────────────────────────────────────────────────────
// THE SALES CHAT'S REPLIES (MS-58, 2026-12-28)
//
// Not templates: a reply inside the 24-hour window the owner's own message opens, so it goes
// out as plain text or as an interactive message, and does not pass through `send.ts`'s
// `whatsapp_sends` counter (that counter is the weekly cap on what Sevenz sends unasked; these
// are answers, outside the cap by CLAUDE.md, «La excepción: el chat de ventas por WhatsApp»).
//
// THE REPLY LEAVES FROM THE NUMBER THE MESSAGE CAME IN ON, and only from one of the two below.
// That is what keeps DEV off the owners' number: DEV's webhook is registered on Kapso's sandbox
// number, so its replies leave from the sandbox. A payload naming any other number is refused
// here, whatever the webhook let through.
export function chatPhoneNumberIds(): string[] {
  const sandbox = process.env.KAPSO_SANDBOX_PHONE_NUMBER_ID?.trim();
  return sandbox ? [PHONE_ID_OWNERS, sandbox] : [PHONE_ID_OWNERS];
}

export type ChatReply =
  | { kind: "text"; body: string }
  // One link button (WhatsApp's `cta_url`). It cannot share a message with reply buttons.
  | {
      kind: "link";
      body: string;
      buttonText: string;
      url: string;
      // Not sent: what the in-app chat keeps of this button when the turn is saved (an answer's
      // source, MS-58, 2026-12-29).
      enLaApp?: { id: string; title: string; href?: string; lista?: { tipo: string; dias?: number } };
    }
  // Up to three reply buttons. Their ids come back in the webhook when tapped.
  | { kind: "buttons"; body: string; buttons: { id: string; title: string }[] };

export async function sendChatReply(opciones: {
  phoneNumberId: string;
  to: string;
  reply: ChatReply;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!chatPhoneNumberIds().includes(opciones.phoneNumberId)) {
    return { ok: false, error: "número de salida no permitido" };
  }
  const r = opciones.reply;
  const message =
    r.kind === "text"
      ? { type: "text", text: { body: r.body, preview_url: false } }
      : r.kind === "link"
        ? {
            type: "interactive",
            interactive: {
              type: "cta_url",
              body: { text: r.body },
              action: { name: "cta_url", parameters: { display_text: r.buttonText, url: r.url } },
            },
          }
        : {
            type: "interactive",
            interactive: {
              type: "button",
              body: { text: r.body },
              action: { buttons: r.buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
            },
          };

  try {
    const respuesta = await fetch(`${BASE}/${opciones.phoneNumberId}/messages`, {
      method: "POST",
      headers: { "X-API-Key": apiKey(), "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: opciones.to, ...message }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!respuesta.ok) {
      return { ok: false, error: `HTTP ${respuesta.status}: ${(await respuesta.text()).slice(0, 300)}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Error de red." };
  }
}

// THE WHATSAPP BUSINESS ACCOUNT both numbers belong to. A template belongs to the account, not
// to a number (WHATSAPP-PLANTILLAS.md), so this is where Meta keeps its category and status.
const WABA_ID = "1094204173127828";

export type TemplateState = { status: string; category: string };

/**
 * What Meta holds today for one template in Spanish: its status (APPROVED, PENDING, REJECTED…)
 * and its category (UTILITY, MARKETING…). `template: null` means Meta has no template by that
 * name. Read live because Meta can change an approved template's category without notice: it did
 * with `cuenta_lista`, and the morning greeting must not go out as Marketing (D63 of
 * WHATSAPP-CHAT-VENTAS-PLAN.md). Kapso's proxy of Meta's `GET /{waba}/message_templates`.
 */
export async function readTemplate(
  name: string,
): Promise<{ ok: true; template: TemplateState | null } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${BASE}/${WABA_ID}/message_templates?name=${encodeURIComponent(name)}`, {
      headers: { "X-API-Key": apiKey() },
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: `Kapso ${res.status}` };
    const body = (await res.json()) as { data?: { name?: string; language?: string; status?: string; category?: string }[] };
    // Meta's `name` filter matches partially, so `sales_day_start_v2` would come back too.
    const t = (body.data ?? []).find((x) => x.name === name && (x.language ?? "").startsWith("es"));
    return { ok: true, template: t ? { status: String(t.status ?? ""), category: String(t.category ?? "") } : null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Error de red." };
  }
}
