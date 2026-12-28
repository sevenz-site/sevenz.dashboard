// THE LINE UNDER EACH ROW OF THE MI NEGOCIO MENU: the state of what the row opens, so the owner
// can read it without opening the screen. Pure functions, computed on the server from what the
// page already reads.

/** «Equipo y permisos»: how many people out of the plan's cap. */
export type TeamSummary = { live: number; cap: number; chip: string };

export function teamSummaryLine(team: TeamSummary): string {
  if (team.cap <= 0) return `Sin equipo en tu plan · ${team.chip}`;
  return `${team.live} de ${team.cap} ${team.cap === 1 ? "persona" : "personas"} · ${team.chip}`;
}

export function paymentMethodsLine(count: number): string {
  if (count <= 0) return "Aún no tienes métodos de pago";
  return count === 1 ? "1 método de pago" : `${count} métodos de pago`;
}

export function currencySettingsLine(decimals: number): string {
  return `Tasa BCV automática · ${decimals} decimales`;
}

/**
 * «Notificaciones». The same sentences the folded accordion's header used until 2026-12-28, less
 * «en este teléfono»: whether push is on is a fact about the browser, which the server rendering
 * this menu cannot see. The screen itself still shows it.
 */
export function notificationsSummary({
  whatsapp,
  layaway,
  layawayWord,
}: {
  whatsapp: boolean;
  layaway: boolean;
  layawayWord: string;
}): string {
  if (whatsapp && layaway) return `Avisos por WhatsApp y de ${layawayWord} activados`;
  if (whatsapp) return "Avisos por WhatsApp activados";
  if (layaway) return `Avisos de ${layawayWord} activados`;
  return "Avisos por WhatsApp desactivados";
}
