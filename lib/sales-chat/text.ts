// EVERY SENTENCE THE SALES CHAT SENDS (MS-58), pure so `qa:chat-ventas` can read them all.
//
// FROM THE APPROVED FRAMES, word for word (section «Chat de ventas por WhatsApp · MS-58
// (2026-12-28)», page Foundations, Sevenz.site; owner's approval that day):
//   · C2: the answer to «¿Cuánto llevo hoy?» and the sale's button line.
//   · C3: the eighth question.
//   · C4: the shared number's question, and the answer that names the business.
//   · C1: the reply to «Detener recordatorio».
// NOT IN ANY FRAME, written by Claude and marked as proposals in the report of 2026-12-28:
//   the week / month / yesterday headers, «no registraste ventas», the help line, the unknown
//   number, the free plan, «solo leo texto», the reactivation offer and its two replies, the
//   price question (D48), the two-sales line (D46), and the failure line.

import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { CierreDelMes } from "@/lib/reports/cierre-del-mes";
import { monthlySalesSummary, profitSummary, type WeeklyTarget } from "@/lib/whatsapp/business-weekly-text";
import type { Periodo, ProductoDicho } from "@/lib/sales-chat/understand";

/** «3:42 p. m.», in the business's zone. Assembled by hand: `Intl` writes «p. m.» with odd spaces. */
export function horaDelNegocio(now: Date, country: string | null): string {
  const zone = country === "CO" ? "America/Bogota" : "America/Caracas";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const h24 = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const min = (parts.find((p) => p.type === "minute")?.value ?? "00").padStart(2, "0");
  return `${h24 % 12 || 12}:${min} ${h24 < 12 ? "a. m." : "p. m."}`;
}

function totalVentas(c: CierreDelMes): number {
  return Object.values(c.libros).reduce((n, b) => n + Number(b?.ventas ?? 0), 0);
}

/** «Hasta las 3:42 p. m.:», «Ayer:», «Esta semana, hasta las…:». C4 puts the business first. */
export function tituloDelPeriodo(opts: { periodo: Periodo; now: Date; country: string | null; negocio?: string | null }): string {
  const hora = horaDelNegocio(opts.now, opts.country);
  const cabeza =
    opts.periodo === "hoy"
      ? `hasta las ${hora}`
      : opts.periodo === "ayer"
        ? "ayer"
        : opts.periodo === "semana"
          ? `esta semana, hasta las ${hora}`
          : `este mes, hasta las ${hora}`;
  const conMayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return opts.negocio ? `${opts.negocio}, ${cabeza}:` : `${conMayuscula(cabeza)}:`;
}

/**
 * C2: «Hasta las 3:42 p. m.:\n• 12 ventas por $940,00 y 2 ventas por €30,00.\n• Ganancia: …».
 * C4 puts the business's name first when the number is shared.
 *
 * THE PROFIT LINE ONLY WHEN THE CLOSE IS COMPLETE (enough lines with a frozen cost), the same
 * guard as the push close and the Reportes card: otherwise the card shows «—», and a figure
 * here would invent one («Vacío no es cero», CLAUDE.md).
 */
export function respuestaConsulta(opts: {
  periodo: Periodo;
  cierre: CierreDelMes;
  country: string | null;
  now: Date;
  usdEur: UsdEurDecimals;
  negocio?: string | null;
}): string {
  const titulo = tituloDelPeriodo(opts);

  if (totalVentas(opts.cierre) === 0) return `${titulo}\n• No registraste ventas.`;

  const t = { country: opts.country } as WeeklyTarget;
  const lineas = [`• ${monthlySalesSummary(t, opts.cierre, opts.usdEur)}.`];
  if (opts.cierre.completo) lineas.push(`• Ganancia: ${profitSummary(t, opts.cierre, opts.usdEur)}.`);
  return `${titulo}\n${lineas.join("\n")}`;
}

// C2, the sale's line. The button below it says «Registrar venta».
export const VENTA_CON_BOTON = "Las ventas se registran en Sevenz. Toca el botón y se abre el formulario corto.";
// D46: one message, one sale.
export const DOS_VENTAS =
  "¿Son dos ventas? Te abro la primera en el formulario corto. Cuando la registres, escríbeme la segunda.";
export const BOTON_REGISTRAR = "Registrar venta";

/** The assistant's questions a day (D80, «límite más amplio»); why 100 is in `assistant.ts`. */
export const ASISTENTE_POR_DIA = 100;

// C3. Until 2026-12-28 it said «ahí no tienen límite», false once the assistant got its caps.
export const LIMITE_ALCANZADO = `Ya usaste tus 7 preguntas de hoy por WhatsApp. Sigue preguntando en el asistente de Sevenz, ahí tienes hasta ${ASISTENTE_POR_DIA} al día. Mañana vuelves a tener 7.`;
export const BOTON_ASISTENTE = "Abrir el asistente";

// C4.
export function preguntaNegocio(nombres: string[]): string {
  const cuantos = nombres.length === 2 ? "dos" : String(nombres.length);
  const lista = nombres.map((n, i) => `${i + 1}. ${n}`).join("\n");
  return `Tu número está en ${cuantos} negocios. ¿De cuál me preguntas?\n\n${lista}\n\nResponde con el número. Lo recordaré para las próximas.`;
}

// C1.
export const RECORDATORIO_DETENIDO =
  "Listo, ya no te mando el saludo de cada mañana.\n\nSi cambias de opinión, escríbeme por aquí. Y cuando quieras saber cómo van tus ventas, pregúntame.";

// D60 and D65: the offer, in its own message (a link button and reply buttons cannot share one).
export const OFERTA_REACTIVAR = "¿Quieres volver a recibir el saludo de las 8:00 con el botón para registrar tus ventas?";
export const BOTON_SI_REACTIVAR = "Sí, mándamelo";
export const BOTON_NO_REACTIVAR = "No, gracias";
export const REACTIVADO = "Listo, mañana a las 8:00 te escribo.";
export const NO_REACTIVADO = "Entendido, no te lo mando.";

// D48: one question per doubt, with the two readings as buttons.
export function preguntaPrecio(p: ProductoDicho, simbolo: string): { cuerpo: string; total: string; unidad: string } {
  const precio = String(p.precio ?? "").replace(".", ",");
  const cantidad = p.cantidad ?? 2;
  return {
    cuerpo: `¿${simbolo}${precio} por ${cantidad === 2 ? "los dos" : `los ${cantidad}`} o ${simbolo}${precio} cada uno?`,
    total: `${simbolo}${precio} en total`.slice(0, 20),
    unidad: `${simbolo}${precio} cada uno`.slice(0, 20),
  };
}

// D78 (2026-12-28): what the chat answers since part 1 of the whole business. Products, layaways
// and orders come in parts 2 and 3; until then this is the honest answer to them.
export const AYUDA =
  "Puedo contestarte sobre tus ventas, lo que te deben, quién te debe más, quién tiene el plazo vencido, la tasa del día y cómo hacer algo en Sevenz, y abrirte el formulario para registrar una venta. De tus productos, pedidos, apartados, proveedores y el puntaje de un cliente te contesto en el asistente de Sevenz. Pregúntame, por ejemplo: «¿Cuánto me deben?».";
export const SOLO_TEXTO = "Por ahora solo leo mensajes de texto. Escríbeme tu pregunta.";
export const NUMERO_DESCONOCIDO =
  "Este número no está en ninguna cuenta de Sevenz. Si tienes una, revisa el WhatsApp guardado en Mi negocio.";
export const FUERA_DEL_PLAN =
  "El chat de ventas por WhatsApp está en el plan Pro. Puedes seguir viendo tus ventas en Reportes, en Sevenz.";
export const NO_PUDE = "No pude consultar tus ventas ahora. Inténtalo en un momento.";
// The same failure for what is owed and the rate (D78): the figures could not be read.
export const NO_PUDE_NEGOCIO = "No pude leer los datos de tu negocio ahora. Inténtalo en un momento.";
// D80: what was collected in a period needs the close's four rows, which WhatsApp cannot read yet.
export const COBROS_EN_LA_APP =
  "Lo que cobraste, fiaste y te devolvieron en ese periodo te lo digo en el asistente de Sevenz. Por aquí te digo tus ventas, lo que te deben y quién tiene el plazo vencido.";
// D81: products, orders, layaways, the money in stock, scores and suppliers, read only with a
// session for now.
export const PRODUCTOS_EN_LA_APP =
  "Eso te lo digo en el asistente de Sevenz. Por aquí te digo tus ventas, lo que te deben y quién tiene el plazo vencido.";
// D79: a question whose figure the employee's permissions do not cover.
export function sinPermiso(permiso: string): string {
  return `No tienes el permiso «${permiso}» para ver eso. Pídeselo al dueño del negocio.`;
}
// D80 (2026-12-28): every WhatsApp answer to a counted question says how many are left, and that
// the assistant of Sevenz has more. The owner's words: «cada respuesta en whatsApp menciona las
// consultas restantes y menciona también que puede hacer más consultas con límite más amplio
// desde el asistente en la app de Sevenz».
export function consultasRestantes(quedan: number): string {
  const cuantas =
    quedan <= 0
      ? "Esta fue tu última consulta de hoy por WhatsApp."
      : `Te ${quedan === 1 ? "queda 1 consulta" : `quedan ${quedan} consultas`} por hoy en WhatsApp.`;
  return `${cuantas} En el asistente de Sevenz puedes preguntar mucho más.`;
}

// ── THE ASSISTANT INSIDE SEVENZ (frames B1, B8, B9) ─────────────────────────────────────────
// B1: the link under an answer with figures.
export const VER_CIERRE = "Ver cierre del día";
// NOT IN ANY FRAME, proposals of 2026-12-28 (the B9 note says the line is Claude's):
// `conTexto` false: photos sent with no words, so «con tu mensaje» would name a message nobody wrote
// (the owner's test of 2026-12-28 got exactly that).
export function appVentaArmada(fotos: number, conTexto = true): string {
  if (fotos === 0) return "Armé la venta con tu mensaje. Revísala antes de registrarla.";
  const lasFotos = fotos === 1 ? "tu foto" : `tus ${fotos} fotos`;
  return conTexto
    ? `Armé la venta con tu mensaje y ${lasFotos}. Revísala antes de registrarla.`
    : `Armé la venta con ${lasFotos}. Revísala antes de registrarla.`;
}
export const APP_DOS_VENTAS =
  "¿Son dos ventas? Armé la primera. Cuando la guardes, escríbeme la segunda.";
export const APP_FORMULARIO_VACIO = "Te abro el formulario para que registres la venta.";
// What anything outside sales gets («saldo por cobrar», «¿quién me debe más?»). Until 2026-12-28 it
// opened like a menu, and those questions were classified as sales and answered with the day's
// sales instead: a figure about a different thing. Saying first that it does not know is the fix.
export const AYUDA_APP =
  "Puedo contestarte sobre tus ventas, lo que cobraste, lo que te deben, quién te debe más, quién tiene el plazo vencido, la tasa del día, tus productos agotados o por agotarse, cuánto te queda de un producto y a cómo lo vendes, lo que más vendes, tus pedidos sin atender, tus apartados, cuánto tienes en mercancía, el puntaje de un cliente, tus proveedores y cómo hacer algo en Sevenz. También te armo una venta con lo que me escribas o con sus fotos. Pregúntame, por ejemplo: «¿Qué se me está acabando?».";
// NOT IN ANY FRAME, proposed on 2026-12-28 at the owner's request: the welcome of an empty day and its
// three questions, worded so the fallback without the model still reads them (`understand.ts`).
export const BIENVENIDA_APP =
  "Hola, soy tu asistente de ventas. Pregúntame cómo van tus ventas de hoy, de ayer, de la semana o del mes. También puedo armarte una venta con lo que me escribas o con sus fotos.";
export const PREGUNTAS_DE_BIENVENIDA = ["¿Cuánto llevo hoy?", "¿Cuánto vendí esta semana?", "¿Cuánto vendí este mes?"] as const;
export const APP_DEMASIADAS = "Me escribiste muchas veces en la última hora. Vuelve a intentarlo en un rato.";
// NOT IN ANY FRAME, written 2026-12-28 with the caps of `assistant.ts` (100 a day, the platform's minute).
export const APP_LIMITE_DEL_DIA = `Ya hiciste tus ${ASISTENTE_POR_DIA} preguntas de hoy en el asistente. Mañana vuelves a tener ${ASISTENTE_POR_DIA}.`;
export const APP_OCUPADO = "Hay muchas preguntas en Sevenz en este momento. Inténtalo otra vez en un minuto.";
export const APP_VACIO = "Escribe tu pregunta o adjunta una foto.";
export const APP_FOTOS_INVALIDAS = "No pude adjuntar esas fotos. Vuelve a elegirlas.";

// B7, after the short form saves: the sale, then how the day goes. Frame `2831:23330`.
export const VENTA_REGISTRADA = "Venta registrada";
export const VER_VENTA = "Ver venta";
/** «Así vas hoy, hasta las 3:45 p. m.:» and the same lines as the «¿cuánto vendí hoy?» answer. */
export function asiVasHoy(opts: Omit<Parameters<typeof respuestaConsulta>[0], "periodo" | "negocio">): string {
  return respuestaConsulta({ ...opts, periodo: "hoy" }).replace(/^Hasta las/, "Así vas hoy, hasta las");
}
/** «Vans Hilary × 2 y Gorra negra × 3.» Names as the form showed them, capped so a bubble stays a bubble. */
export function productosVendidos(lineas: { nombre: string; cantidad: number }[]): string {
  const partes = lineas.slice(0, 6).map((l) => `${l.nombre.slice(0, 60)} × ${formatCantidadCorta(l.cantidad)}`);
  const resto = lineas.length - partes.length;
  if (resto > 0) partes.push(`${resto} más`);
  return partes.length <= 1 ? `${partes[0] ?? ""}.` : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}.`;
}
function formatCantidadCorta(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toLocaleString("es-VE", { maximumFractionDigits: 3 });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// THE SALE CARD OF THE CHAT (MS-58, D85 to D88). Copied from the frames of «Chat de ventas · MS-58 ·
// venta por chat, sin formulario», page Foundations: V1 to V4, V8 and V12. The ones no frame
// draws are marked.
// ─────────────────────────────────────────────────────────────────────────────────────────────────
export const TARJETA_TITULO = "Así entendí la venta";
export const TARJETA_ANTERIOR = "Versión anterior";
// NOT IN ANY FRAME: the state of a card the owner discarded.
export const TARJETA_DESCARTADA = "Descartada";
export const TARJETA_CORREGIR = "Para corregir algo, escríbemelo: «fueron 50», «el proveedor es José».";
export const GUARDAR_VENTA = "Guardar venta";
export const DESCARTAR = "Descartar";
/** V3, owner's decision of 2026-12-28: «Solo el botón». */
/**
 * The model did not answer (a 503, a timeout; seen in DEV on 2026-12-29 with Gemini's free key).
 * Said as what it is, so the shopkeeper sends it again instead of thinking he said it wrong.
 */
export const SIN_MODELO_VENTA = "No pude leer tu mensaje ahora. Mándamelo otra vez en un momento; no se guardó nada.";
/** V5: the card of the products a photo or a name looks like, and its buttons. */
export const ES_ALGUNO = "¿Es alguno de tu inventario?";
export const ES_ESTE = "Es este";
export const VER_FICHA = "Ver ficha";
export const AVISO_DESCUENTO = "Si eliges uno, lo descuento de tu inventario cuando guardes la venta.";
// V9 (D86, owner's decision of 2026-12-29, «Pregunta cuál es»): it came from a colleague.
export const LO_TRAJE_DE_OTRO_LADO = "Lo traje de otro lado";
export const CUAL_DE_ESTOS = "¿Cuál de estos es?";
export const AVISO_SIN_DESCUENTO = "Lo trajiste de otro lado: no lo descuento de tu inventario.";
export const NINGUNO = "Ninguno";
// The client's way out when the name only looks like one (2026-12-30, NOT IN THE FRAMES).
export const NINGUNO_DE_ESTOS = "Ninguno de estos";
export const NINGUNO_MOSTRADOR = "Ninguno: venta de mostrador";
export const CREARLO_DE_OTRO_LADO = (cual: string) => `No es ninguno de tu inventario. Te propongo crearlo como «${cual}»; no se descuenta de tu inventario.`;
export const YA_LE_PAGUE = "Ya le pagué";
export const LE_DEBO = (monto: string) => `Le debo ${monto}`;

// V10 (frames `2874:43155`, `2875:43818`, `2875:43876`): a capture that does not cover the price at
// the BCV rate. The texts are the frames'.
export const noCubre = (metodo: string, aLaQuePusiste: boolean) =>
  `${metodo} no cubre el precio a ${aLaQuePusiste ? "la tasa que pusiste" : "tasa BCV"}. ¿Qué pasó?`;
export const FUE_UNA_REBAJA = (monto: string) => `Fue una rebaja: dejar ${monto}`;
/** Not in the frames: the owner's decision of 2026-12-30 for a sale with several products. */
export const aCualRebaja = (falta: string) => `¿A cuál producto le rebajaste ${falta}?`;
/** Not in the frames (2026-12-30): «me pagó con 10» for a sale of $15. */
export const recibioMenos = (recibido: string, total: string) => `Te dio ${recibido} y el total es ${total}. ¿Qué pasó?`;
export const rebajaEn = (nombre: string, antes: string, despues: string) => `${nombre}: ${antes} → ${despues}`;
export const VOLVER_A_LAS_OPCIONES = "Volver";
export const ME_DEBE_LA_DIFERENCIA = "Me debe la diferencia";
export const COBRE_A_OTRA_TASA = "Cobré a otra tasa";
export const A_QUE_TASA = "¿A qué tasa cobraste?";
export const USAR_ESTA_TASA = "Usar esta tasa";
export const conTuCapturaSale = (tasa: string, bs: string, precio: string, bcv: string) =>
  `Con tu captura sale ${tasa} (${bs} ÷ ${precio}). BCV hoy: ${bcv}.`;
/** Not in the frames: a rate more than 20 % from the BCV asks first (V10b's note). */
export const tasaLejos = (tasa: string, bcv: string) => `La tasa ${tasa} está lejos de la BCV de hoy (${bcv}). ¿La uso?`;
export const SI_USAR = (tasa: string) => `Sí, usar ${tasa}`;
export const CORREGIR_TASA = "Corregir la tasa";
export const tasaUsada = (tasa: string, bs: string, monto: string, justo: boolean) =>
  `Usé la tasa ${tasa}: los ${bs} que recibiste son ${monto}${justo ? ", justo el precio" : ""}.`;
export const ventaATasa = (tasa: string) => `Venta a tasa ${tasa}.`;
export const ESCRIBE_LA_TASA = "Escríbeme la tasa a la que cobraste. Por ejemplo: «a 945,45».";
export const NO_ES_NINGUNO = "No es ninguno: crear producto";
/** V6: nothing alike in the inventory. */
export const CREAR_PRODUCTO = "Crear producto";
// V6 (frame `2874:42986`, 2026-12-29).
export const VENDERLO_SIN_CREARLO = "Venderlo sin crearlo";
// Why V6 offers only «Crear producto» (owner's decisions of 2026-12-29). Not in the frame: mine.
export const CREARLO_POR_OTROS = "Como va junto a otros productos en la venta, tiene que estar en tu inventario.";
export const CREARLO_POR_COSTO = "Como dijiste su costo, tiene que estar en tu inventario para que Reportes cuente la ganancia.";
export const productoCreadoEnLaVenta = (nombre: string) => `Creé «${nombre}» en tu inventario y lo puse en la venta.`;
export const productoCreadoSinVenta = (nombre: string) => `Creé «${nombre}» en tu inventario. La venta ya no estaba abierta: escríbemela otra vez para registrarla.`;
export const TOCA_GUARDAR =
  "Para guardar la venta toca «Guardar venta» en la tarjeta. Si quieres cambiar algo, escríbemelo.";
/** V8, the header's «Registrar» and the WhatsApp «Registrar venta» with nothing said yet. */
export const CUENTAME =
  "Cuéntame la venta: mándame la foto del producto, la captura del pago o escríbemela. Por ejemplo: «vendí 2 harinas en 3$ pago móvil».";
export const QUE_VENDISTE = "¿Qué vendiste? Mándame la foto del producto o escríbemelo.";
export const VENTA_GUARDADA = "Venta guardada.";
// NOT IN ANY FRAME, proposed on 2026-12-29: the answer to «Descartar», to a second sale while one
// is open, and to a message that changes nothing the card can hold.
export const VENTA_DESCARTADA = "Descarté esa venta. No se guardó nada.";
export const OTRA_VENTA_ABIERTA = "Primero guarda o descarta la venta de arriba. Después mándame la otra.";
export const NO_ENTENDI_CAMBIO =
  "No te entendí. Si es para la venta de arriba, dímelo así: «fueron 50» o «el proveedor es José». Si es otra cosa, pregúntame.";
export const YA_NO_ABIERTA = "Esa venta ya se guardó o se cambió. Usa la tarjeta más reciente.";
export const CAPTURA_YA_ESTABA = "Listo, no la sumé.";
export const ES_OTRA_VENTA = "Es otra venta";
export const NO_YA_ESTABA = "No, ya estaba";

// THE SALE THAT WAITS (owner's decisions of 2026-12-29, after the ron saved with four photos and the
// bolívares of one capture and the reference of another). NOT IN ANY FRAME: the copy is mine and is
// named as such in the report. A message that may be another sale while one card is unsaved asks
// first; «Venta nueva» waits until the card above is saved or discarded, and then appears alone.
export const MISMA_O_NUEVA = "Tienes una venta sin guardar arriba. ¿Esto es de esa misma venta o es una venta nueva?";
export const MISMA_VENTA = "Misma venta";
export const VENTA_NUEVA = "Venta nueva";
export const NUEVA_EN_ESPERA =
  "Primero guarda o descarta la venta de arriba. Apenas lo hagas, te armo la nueva con lo que me mandaste.";
export const YA_HAY_UNA_EN_ESPERA =
  "Ya tengo otra venta esperando. Guarda o descarta la de arriba y después mándame esta otra vez.";
export const LA_QUE_ESPERABA = "Ahora la venta que tenías esperando:";
export const YA_NO_ESPERA = "Esa venta ya no está esperando. Mándamela otra vez.";
export const SUMAR_LOS_DOS = "Sumar los dos";

/** «Esta venta ya tiene una captura de Bs 1.900,00 y esta es de Bs 949,00. ¿Sumo los dos pagos o tomo uno?» */
export function dosCapturas(vieja: string, nueva: string): string {
  return `Esta venta ya tiene una captura de ${vieja} y esta es de ${nueva}. ¿Sumo los dos pagos o tomo uno solo?`;
}
/** «Solo Bs 949,00»: the capture kept; the other one's photo leaves the sale. */
export function soloLaCaptura(bs: string): string {
  return `Solo ${bs}`;
}

/** Owner's decision of 2026-12-29: coming back to an unsaved sale, the chat asks what to do with it. */
export function ventaSinGuardar(hayOtraEsperando: boolean, lista: boolean): string {
  const pregunta = lista
    ? "Dejaste esta venta sin guardar. ¿La guardas o la descartas?"
    : "Dejaste esta venta sin terminar. Contéstame lo que le falta o descártala.";
  return `${pregunta}${hayOtraEsperando ? " Después te armo la otra que me mandaste." : ""}`;
}
export const GUARDAR_VENTA_BOTON = "Guardar venta";
export const DESCARTAR_BOTON = "Descartar";

// A capture far from the price (owner's decision of 2026-12-29, «Pregunta antes»).
export const SI_GUARDAR_ASI = "Sí, guardar así";
export const CORREGIR_PRECIO = "Corregir el precio";
/**
 * An amount said with no currency (owner's decision of 2026-12-30, «Siempre preguntar»): «949.000»
 * after a capture in bolívares had been saved as $949.000.
 */
export const preguntaMoneda = (monto: number, libro: string) =>
  `¿Los ${monto.toLocaleString("es-VE", { maximumFractionDigits: 2 })} son bolívares o ${libro === "EUR" ? "euros" : "dólares"}?`;
export const ESCRIBE_EL_PRECIO = "Escríbeme el precio correcto. Por ejemplo: «fueron 2$» o «cada uno a 1,50$».";

/** V12: «Esa captura (ref. 89248772) ya está en la venta de contado de las 3:42 p. m. ¿Es otra venta?» */
export function capturaRepetida(referencia: string, cuando: string, mostrador: boolean, cliente: string | null): string {
  const venta = mostrador ? "la venta de contado" : `la venta de ${cliente ?? "un cliente"}`;
  // «las 12:00 p. m.» already ends in a period: one more read «p. m.. ¿Es otra venta?» (2026-12-29).
  // and «de el 27/12» is «del 27/12».
  const de = cuando.startsWith("el ") ? `del ${cuando.slice(3)}` : `de ${cuando}`;
  return `Esa captura (ref. ${referencia}) ya está en ${venta} ${de.replace(/\.$/, "")}. ¿Es otra venta?`;
}

/**
 * V12's link (frame `2874:43263`): «Ver venta de las 3:42 p. m.», «Ver venta del 27/12». Read back
 * from the warning itself, since a turn keeps only the sale's id and book; null for any other turn.
 */
export function verVentaRepetida(body: string): string | null {
  const m = /^Esa captura \(ref\. .+\) ya está en .+? (de las .+|del \d{1,2}\/\d{1,2})\. ¿Es otra venta\?$/.exec(body);
  if (!m) return null;
  return `${VER_VENTA} ${m[1]}${m[1].startsWith("de las") ? "." : ""}`;
}

// V7 (frame `2874:43023`): ««Hillary» puede ser el modelo o la clienta. ¿Qué es?». The frame's
// «el modelo» and «la clienta» are its example's; the app cannot know a client's gender or whether
// the product is a model, so it says «el producto» and «el cliente».
export const dosLecturas = (palabra: string) => `«${palabra}» puede ser el producto o el cliente. ¿Qué es?`;
export const lecturaProducto = (nombre: string) => `El producto: ${nombre}`;
export const lecturaCliente = (nombre: string) => `El cliente: ${nombre}`;

// ── V13 «Dos ventas en un mensaje» (frame `2874:43312`, owner's decisions of 2026-12-30) ──────────
const EN_LETRAS = ["", "una", "dos", "tres", "cuatro", "cinco"];
/** «Son dos ventas. Revisa cada una:», above the cards. */
export const sonVentas = (n: number) => `Son ${EN_LETRAS[n] ?? n} ventas. Revisa cada una:`;
/** «Venta 1 de 2», each card's title. */
export const ventaDeLote = (n: number, de: number) => `Venta ${n} de ${de}`;
/** Owner, 2026-12-30 («Hasta 5»): «Armé las primeras 5. Escríbeme la que falta.» */
export const armeLasPrimeras = (sobran: number) => `Armé las primeras 5. Escríbeme ${sobran === 1 ? "la que falta" : "las que faltan"}.`;
/**
 * Owner, 2026-12-30 («La que nombre»): a change that names no card. «¿En la venta de María o en la
 * de José?» with two named clients; otherwise «¿En cuál venta va eso?» (NOT IN THE FRAMES).
 */
export function enCualVenta(quienes: string[]): string {
  if (quienes.length === 2) return `¿En la venta de ${quienes[0]} o en la de ${quienes[1]}?`;
  return "¿En cuál venta va eso?";
}
export const botonDeVenta = (n: number, quien: string) => `Venta ${n}: ${quien}`.slice(0, 40);
/**
 * The frame's note: «Si queda una sin guardar, el asistente la recuerda en su siguiente respuesta.»
 * The wording is NOT IN THE FRAME.
 */
export function teFaltaGuardar(ventas: { quien: string; resumen: string }[]): string {
  if (ventas.length === 1) return `Te falta guardar la venta de ${ventas[0].quien}: ${ventas[0].resumen}.`;
  return `Te faltan por guardar ${ventas.length} ventas: ${ventas.map((v) => `la de ${v.quien}`).join(", ").replace(/, ([^,]*)$/, " y $1")}.`;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// V17 (frame `2874:43474`, «Fiado o apartado dicho en el texto»). The question and its two buttons
// are the frame's, except «se lo llevó»: the frame writes «se las llevó» for its vans, and the
// chat cannot know a product's gender, so it says «se lo» for every product (NOT IN THE FRAME).
// The date, the retention and «Apartado guardado.» lines are NOT IN THE FRAME either: the owner's
// decisions of 2026-12-30 («Botones en la tarjeta», «pregunta la fecha del día, sino especifica
// día propone a los 30 días») with words written by Claude.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export function comoLoAnoto(quien: string, abono: string, total: string): string {
  return `${quien} te dio ${abono} de ${total}. ¿Cómo lo anoto?`;
}
export const TIPO_FIADO = (debe: string) => `Fiado: se lo llevó, debe ${debe}`;
export const TIPO_APARTADO = "Apartado: se lo lleva cuando termine de pagar";
export const FIADO_O_APARTADO = "¿Cómo lo anoto: fiado o apartado?";
// V17, one of several sales of a message (owner's decision of 2026-12-31, «Siempre, en cada tarjeta»).
export const CONTADO_FIADO_O_APARTADO = "¿Cómo lo anoto: de contado, fiado o apartado?";
export const TIPO_CONTADO = "De contado: pagó todo";
export const hastaElDia = (dia: string) => `¿Hasta el ${dia}?`;
export const SI_ESA_FECHA = (corta: string) => `Sí, el ${corta}`;
export const queFechaEs = (dicho: string) => `¿Qué fecha es «${dicho}»? Escríbela, por ejemplo «15 de enero».`;
export const siCancela = (quien: string) => `Si ${quien} cancela, ¿cuánto te quedas? Es un porcentaje del total.`;
export const RET_NADA = "Nada, le devuelvo todo";
export const RET_OTRO = "Otro porcentaje";
export const QUE_PORCENTAJE = "¿Qué porcentaje del total te quedas si cancela? Escríbelo, por ejemplo «15».";
export const paraApartar = (nombre: string) => `Para apartar, ${nombre} tiene que estar en tu inventario: créalo con «Crear producto».`;
export const APARTAR_SOLO_CREANDO = "En un apartado el producto sale de tu inventario: créalo con «Crear producto».";
export const APARTAR_SIN_MOSTRADOR = "Para apartar tienes que elegir un cliente: «Mostrador» no puede.";
export const APARTADO_GUARDADO = "Apartado guardado.";
export const VER_APARTADO = "Ver apartado";
export const fichaDice = (ficha: string, queda: string, cambio: string) => `La ficha dice ${ficha}; el apartado queda en ${queda} (${cambio}).`;
export const TARJETA_TITULO_APARTADO = "Así entendí el apartado";
export const GUARDAR_APARTADO = "Guardar apartado";
export const clienteNoEncontradoDeContado = (quien: string) =>
  `No encontré a «${quien}» en tus clientes: queda como venta de mostrador. Si es otro nombre, escríbemelo.`;

// V18 «Anular una venta desde el chat» (frame `2874:43510`, D86 tanda 2). Owner's decisions of
// 2026-12-31: «Pregunta si hay varias», «Pregunta en la tarjeta» (its abonos) and «Sí, las dos
// juntas» (a correction is offered as cancel and build again).
export const ANULAR_TITULO = "¿Anular esta venta?";
export const ANULAR_VENTA = "Anular venta";
export const NO_DEJARLA = "No, dejarla";
export const ABONO_SE_QUEDA = "Se queda a favor";
export const ABONO_SE_BORRA = "Se borra también";
export const CUAL_ANULAR = "¿Cuál venta? Toca la que es:";
export const CUAL_CORREGIR = "¿En cuál venta va el cambio? Toca la que es:";
export const VENTA_SIGUE = "Listo, la venta sigue igual.";
export const VENTA_YA_ANULADA = "Esa venta ya está anulada.";
export const SIN_VENTAS_PARA_ANULAR = "No encontré ventas de los últimos 30 días para anular.";
export const VENTA_ANULADA = "Venta anulada.";
export const VER_NOTIFICACIONES = "Ver notificaciones";
export const AHORA_CON_EL_CAMBIO = "Ahora la venta con el cambio. Revísala y guárdala:";
export const CAMBIO_NO_ENTENDIDO = "No entendí qué cambia en esa venta. Escríbemelo así: «la venta de Ender fue en 60».";
export const VENTA_DE_DOS_MONEDAS = "Esa venta tiene productos en dos monedas: corrígela desde su ficha.";
export const ANULAR_SIN_PERMISO = "No tienes permiso para anular ventas. Pídeselo al dueño del negocio.";
export const sinVentaDe = (quien: string) =>
  quien === "hoy" || quien === "ayer" ? `No encontré ventas de ${quien}.` : `No encontré una venta de los últimos 30 días de «${quien}».`;
export const preguntaAbono = (monto: string) => `¿Y el abono de ${monto}?`;
export const NO_PUDE_CORREGIR = "No pude preparar la venta corregida. Inténtalo en un momento.";
