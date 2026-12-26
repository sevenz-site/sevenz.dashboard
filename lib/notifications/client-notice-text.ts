// WHAT THE BELL SAYS ABOUT AN AUTOMATIC WHATSAPP TO A CLIENT (MS-56).
//
// Built from `whatsapp_sends.body_params`: the parameters exactly as they went to Meta, so
// every figure here is the one the client READ that day, never one recomputed today
// (CLAUDE.md, «UNA CIFRA DEL PASADO NO SE CALCULA CON DATOS DE HOY»). The layaway's «abonó»
// already carries its percentage, because the template does (CLAUDE.md, «En el apartado,
// todo monto va con su porcentaje»).
//
// One function for the popover and for /notificaciones, which share the row component.
// Pure, so a suite can feed it a stored row.

export type ClientNoticeParams = Record<string, string>;

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

// A parameter Meta received is never empty (W2 of the layaway plan), but an old or partial
// row could lack one: then the line falls back to the generic text rather than print «de  ».
function all(p: ClientNoticeParams, keys: string[]): boolean {
  return keys.every((k) => typeof p[k] === "string" && p[k].trim() !== "");
}

export function clientNoticeSummary(template: string, p: ClientNoticeParams | null): string {
  const params = p ?? {};
  switch (template) {
    // Each pair is the version in use and the one before it: a row keeps the name it was sent
    // with, so the old names stay for the notices stored before the switch (2026-12-22).
    case "abono_confirmation_v3":
    case "abono_confirmation_v4":
      if (all(params, ["payment_amount", "new_balance"])) {
        return `Recibo de su abono de ${params.payment_amount} · Le queda ${params.new_balance}`;
      }
      return "Recibo de su abono";
    case "installment_due_soon":
    case "installment_due_soon_v2":
      if (all(params, ["installment", "installment_due", "due_date"])) {
        return `${capitalize(params.installment)} (${params.installment_due}) vence el ${params.due_date}`;
      }
      return "Recordatorio de una cuota por vencer";
    case "overdue_debt_warning":
    case "overdue_debt_warning_v2":
      if (all(params, ["installment", "installment_due", "days_overdue"])) {
        const days = params.days_overdue === "1" ? "1 día" : `${params.days_overdue} días`;
        // «pago» when the fiado has a single payment, «cuota N de M» otherwise: the adjective
        // follows it («el pago vencido», «la cuota vencida»). Seen on screen 2026-12-11.
        const overdue = params.installment.trim().toLowerCase().startsWith("pago") ? "vencido" : "vencida";
        return `${capitalize(params.installment)} (${params.installment_due}) lleva ${days} ${overdue}`;
      }
      return "Aviso de una cuota vencida";
    case "layaway_created":
      if (all(params, ["layaway_name", "total", "paid"])) {
        return `Su ${params.layaway_name}: total ${params.total} · abonó ${params.paid}`;
      }
      return "Comprobante de su apartado";
    case "layaway_ready_for_pickup":
      if (all(params, ["layaway_name"])) {
        return `Su ${params.layaway_name} está pagado y listo para retirar`;
      }
      return "Su apartado está listo para retirar";
    case "layaway_installment_due":
    case "layaway_installment_due_v2":
      if (all(params, ["installment", "layaway_name", "installment_due", "due_date"])) {
        return `${capitalize(params.installment)} del ${params.layaway_name} (${params.installment_due}) vence el ${params.due_date}`;
      }
      return "Recordatorio de una cuota del apartado";
    default:
      return "Aviso por WhatsApp";
  }
}
