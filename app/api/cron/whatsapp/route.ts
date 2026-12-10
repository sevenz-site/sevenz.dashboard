import { NextResponse } from "next/server";
import { enviarResumenSemanal } from "@/lib/whatsapp/cartera-summary";
import { enviarAtencionSemanal } from "@/lib/whatsapp/cartera-attention";
import { diaIsoEnColombia } from "@/lib/whatsapp/send";
import { registrarLatido } from "@/lib/whatsapp/latido";
import { sendInstallmentNotices } from "@/lib/whatsapp/installment-notices";
import { sendLayawayInstallmentNotices } from "@/lib/whatsapp/layaway-notices";
import { createServiceClient } from "@/lib/supabase/service";
import { getRateHealth } from "@/lib/admin/rate-health";
import { avisarTasaRetenida } from "@/lib/whatsapp/tasa-retenida";
import { sendPendingAccountReady } from "@/lib/whatsapp/account-ready";
import { sendTrialEndingNotices } from "@/lib/whatsapp/trial-ending";
import { sendInactivityNudges } from "@/lib/whatsapp/inactivity-nudge";

export const runtime = "nodejs";

// LA ÚNICA ENTRADA PROGRAMADA. Corre TODOS LOS DÍAS y decide qué toca.
//
// ─────────────────────────────────────────────────────────────────────────
// POR QUÉ UNA SOLA Y NO SEIS
//
// El plan Hobby de Vercel permite **2 cron jobs** y cada uno dispara **una vez
// al día**. Uno ya está ocupado por la tasa de cambio, así que queda uno.
//
// OUTDATED SINCE AT LEAST 2026-11-02, and kept because it is why this route is
// shaped as it is: Vercel's usage page now gives Hobby **100 cron jobs per
// project**, each still at most once a day (checked that day, when
// `/api/cron/storage-cleanup` became the third). So "only one left" is no
// longer the constraint, and the six separate triggers below no longer wait on
// Vercel Pro -- only on somebody deciding the daily retry is worse than them.
// The design itself still works and was not changed.
//
// El diseño original eran tres disparos el lunes y tres el jueves, para que un
// fallo de Kapso de treinta segundos no dejara a dieciocho dueños sin su
// mensaje. No cabe. Esto lo sustituye, y sale ganando en un aspecto:
//
//   **el reintento pasa del mismo día al día siguiente, y eso cubre una caída
//   de un día entero en vez de una de media hora.**
//
// Funciona sin guardar estado porque la clave de periodo es semanal y una fila
// marcada como fallida libera el turno (índice parcial de la 067):
//
//   - `cartera_summary` se intenta todos los días. Sale el lunes; si el lunes
//     falló, sale el martes; el resto de la semana devuelve `ya_enviado`.
//   - `cartera_attention` se intenta de jueves en adelante, por lo mismo.
//
// Cuando el proyecto pase a Vercel Pro —lo pide `PL-3` por motivos más serios
// que éste, porque Hobby es para uso no comercial— esto se puede sustituir por
// los seis disparos usando /api/cron/whatsapp-cartera-summary y
// /api/cron/whatsapp-cartera-attention, que siguen existiendo.
//
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const dia = diaIsoEnColombia();

  // THE ACCOUNTS WHOSE TRIAL OR PAID PERIOD RAN OUT (migration 171, plan of
  // 2026-10-31). The block itself does not wait for this: `owner_puede_escribir`
  // already reads the dates. This only turns the state into bloqueada and
  // writes the history row, so /admin says what the rule already does.
  //
  // HERE AND NOT IN A CRON OF ITS OWN: Vercel Hobby allows two, and both are
  // taken. It runs FIRST so an account blocked today is already «paused» when
  // the recipients are chosen below. And a failure here is logged and nothing
  // more: the WhatsApp batch must not depend on it.
  let bloqueadasHoy: number | null = null;
  try {
    const { data, error } = await createServiceClient().rpc("bloquear_vencidas");
    if (error) console.error("cron whatsapp: bloquear_vencidas:", error.message);
    else bloqueadasHoy = Number(data ?? 0);
  } catch (e) {
    console.error("cron whatsapp: bloquear_vencidas:", e);
  }

  // The rate alert does not wait for GitHub: see lib/whatsapp/tasa-retenida.ts. It never
  // throws, and the batch below does not depend on it.
  await avisarTasaRetenida(await getRateHealth());

  // `account_ready` catch-up (2026-11-12): whoever confirmed in the last 3 days and still has
  // no successful send. Its own try, so a failure here never costs the weekly summary.
  let cuentasListas: Awaited<ReturnType<typeof sendPendingAccountReady>> | null = null;
  try {
    cuentasListas = await sendPendingAccountReady();
  } catch (e) {
    console.error("cron whatsapp: account_ready:", e);
  }

  // `prueba_por_vencer` (2026-11-12): trials ending exactly 7 days from today. The one
  // extraordinary third message of the week; never throws.
  const pruebaPorVencer = await sendTrialEndingNotices();

  try {
    // El resumen se intenta siempre: la clave semanal decide si sale o no.
    // `quietMondays` comes back with the owners whose Monday plan stayed silent (2026-11-17).
    const quietMondays = new Set<string>();
    const resumen = await enviarResumenSemanal(quietMondays);

    // THE INACTIVITY NUDGES (MS-53), Mondays only and right after the Monday batch, because
    // «is this Monday free» is that batch's answer. Never throws.
    const avisosInactividad = dia === 1 ? await sendInactivityNudges(quietMondays) : null;

    // Lo que necesita atención, de jueves en adelante. Antes del jueves no se
    // intenta para que no salga el lunes junto al resumen — las dos llevan
    // "clientes con plazo vencido" y el dueño leería la misma cifra dos veces
    // el mismo día.
    //
    // SINCE v0.6.0 (2026-11-13) both names lead to `lib/whatsapp/business-weekly.ts`: the
    // business family, one template per slot, two slots a week per phone (migration 205).
    const atencion = dia >= 4 ? await enviarAtencionSemanal() : null;

    // THE CLIENT'S NOTICES PER CUOTA, every day: `installment_due_soon` before each cuota and
    // `overdue_debt_warning` at 7 and 15 days past it (owner's request of 2026-11-19). They
    // replaced `payment_due_date_v2` on 2026-11-22; its database function stays, unused, so a
    // rollback of this code still finds it. No fixed day: each cuota's date decides, and a day
    // when nothing is due returns zero and writes nothing.
    //
    // AFTER the owners' messages on purpose. The 250 of the portfolio are shared (MS-37) and
    // the weekly summary is what already works: if the quota ever runs short, what stays out
    // has to be a client notice, not the summary. The gate also keeps 50 for owners.
    const avisosDeCuota = await sendInstallmentNotices();

    // THE LAYAWAY'S NOTICE BEFORE EACH INSTALLMENT (T4, CT-186), AFTER the fiado's on purpose:
    // they share one weekly cap per phone (T-tope), and the day both are due the fiado's goes
    // (owner's decision of 2026-11-30). Running second, this pass sees that send and holds its
    // own. Never throws.
    const avisosDeApartado = await sendLayawayInstallmentNotices();

    // Sin `detalle`: lleva ids de dueños y no tiene por qué existir en una
    // respuesta HTTP. Lo que hace falta para saber si la tanda fue bien son
    // los contadores; lo demás está en whatsapp_sends y en el log.
    const resultado = {
      resumen: {
        periodo: resumen.periodo,
        destinatarios: resumen.destinatarios,
        enviados: resumen.enviados,
        omitidos: resumen.omitidos,
        fallidos: resumen.fallidos,
      },
      atencion,
      avisosDeCuota,
      avisosDeApartado,
      cuentasListas,
      pruebaPorVencer,
      avisosInactividad,
      bloqueadasHoy,
    };

    // EL LATIDO, y va aquí aunque no se haya enviado nada. Una tanda sin
    // destinatarios no escribe en `whatsapp_sends`, igual que un cron que
    // nunca se disparó: sin esta fila, /admin no podría distinguirlos.
    await registrarLatido(dia, resultado);

    return NextResponse.json({ dia, ...resultado });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error desconocido.";
    console.error("cron whatsapp:", error);

    // También se late al reventar: "corrió y falló" es información distinta
    // de "no corrió", y es justo la que hace falta para diagnosticar. Si el
    // latido tampoco puede escribirse, no se toca la respuesta: el error que
    // se devuelve es el de la tanda, no el de la instrumentación.
    await registrarLatido(dia, null, message);

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
