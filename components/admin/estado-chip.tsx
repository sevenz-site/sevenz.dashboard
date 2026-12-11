import { Badge } from "@/components/ui/badge";
import { CUENTA_BADGE_CLASS } from "@/lib/types";
import type { Cuenta } from "@/lib/admin/subscriptions";
import { isPaidPlan, planLabel } from "@/lib/plans";

// El chip de estado de una cuenta.
//
// USA Badge, no un <span> con clases a mano. La primera versión de esta
// pantalla se dibujó su propio chip, y por eso no compartía ni el radio, ni la
// altura, ni el tamaño de letra con los de la cartera — dos cosas que hacen lo
// mismo y se ven distinto.
//
// Y los colores salen de CUENTA_BADGE_CLASS, en lib/types.ts, junto a los de
// los clientes: es la misma paleta. Escritos aquí, el día que alguien ajuste
// el ámbar de "plazo vencido" esta pantalla se quedaría con el viejo.
//
// variant="outline" en todos porque las clases traen su propio fondo y borde;
// lo que aporta la variante es la forma, no el color.
// SINCE MIGRATION 171 an expired demo or an overdue paid period is BLOCKED,
// even before the daily cron writes 'bloqueada': `motivo_de_bloqueo` is the
// same rule the policies apply. So the chip reads it first, and «Demo vencida»
// (an account that kept working) no longer exists.
function claseDe(cuenta: Cuenta): string {
  if (cuenta.motivo_de_bloqueo) return CUENTA_BADGE_CLASS.bloqueada;
  if (cuenta.estado === "cancelada") return CUENTA_BADGE_CLASS.cancelada;
  if (cuenta.estado === "demo") return CUENTA_BADGE_CLASS.demo;
  // Max wears Pro's colour: both are paid plans, and the label below names which.
  return isPaidPlan(cuenta.plan_code)
    ? CUENTA_BADGE_CLASS.activa_pro
    : CUENTA_BADGE_CLASS.activa_free;
}

function nombreDe(cuenta: Cuenta): string {
  const estado = cuenta.motivo_de_bloqueo === "prueba_vencida"
    ? "Bloqueada: fin de prueba"
    : cuenta.motivo_de_bloqueo === "pago_vencido"
      ? "Bloqueada: pago vencido"
      : cuenta.motivo_de_bloqueo
        ? "Bloqueada"
        : cuenta.estado === "demo"
      ? "Demo"
      : cuenta.estado === "activa"
        ? "Activa"
        : cuenta.estado === "bloqueada"
          ? "Bloqueada"
          : "Cancelada";
  return `${estado} · ${planLabel(cuenta.plan_code)}${cuenta.es_prueba ? " · Prueba" : ""}`;
}

// `eliminacion` (PL-48 step 1.3, 2026-11-28) comes from the deletion requests, not from the
// subscription: a deleted account keeps its plan row for its history, so without this its chip
// would still read «Activa». Deleted replaces the plan state; a pending request goes beside it,
// because the account still works during its 30 days.
export type EliminacionDeCuenta = "eliminada" | "por_eliminar" | null;

export function EstadoChip({ cuenta, eliminacion = null }: { cuenta: Cuenta; eliminacion?: EliminacionDeCuenta }) {
  if (eliminacion === "eliminada") {
    return (
      <Badge variant="outline" className={CUENTA_BADGE_CLASS.eliminada}>
        Eliminada
      </Badge>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant="outline" className={claseDe(cuenta)}>
        {nombreDe(cuenta)}
      </Badge>
      {eliminacion === "por_eliminar" ? (
        <Badge variant="outline" className={CUENTA_BADGE_CLASS.vencida}>
          Por eliminar
        </Badge>
      ) : null}
    </span>
  );
}
