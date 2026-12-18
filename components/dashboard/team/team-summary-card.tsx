import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ActivatePlanButton } from "./activate-plan-button";

// Mi negocio › «Equipo y permisos» (frames 1a and 1b of PL-52): its own block,
// apart from «Datos del negocio» and «Seguridad de la cuenta» (decision of
// 2026-12-11). Only the owner sees it.
export type TeamSummary = { live: number; cap: number; chip: string };

export function TeamSummaryCard({ team }: { team: TeamSummary }) {
  const none = team.cap <= 0;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-base font-semibold">Equipo y permisos</h2>
      <section className="flex flex-col gap-2 rounded-[10px] border p-4">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-sm font-medium">
            {none ? "Sin equipo en tu plan" : `${team.live} de ${team.cap} ${team.cap === 1 ? "persona" : "personas"}`}
          </p>
          <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {team.chip}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {none
            ? "Con el plan Pro puedes sumar hasta 2 personas, y con el plan Max hasta 10. Cada una entra con su propio correo y ve solo lo que tú le permitas."
            : "Las personas que trabajan contigo. Cada una entra con su propio correo y ve solo lo que tú le permitas."}
        </p>
        {none ? (
          <ActivatePlanButton className="self-start" />
        ) : (
          <Button asChild variant="outline" className="self-start">
            <Link href="/profile/equipo">Ver equipo</Link>
          </Button>
        )}
      </section>
    </section>
  );
}
