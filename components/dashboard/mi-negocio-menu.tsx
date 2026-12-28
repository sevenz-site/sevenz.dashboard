import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Banknote, Bell, Building2, ChevronRight, HandCoins, ScanBarcode, ShieldAlert, ShoppingBag, Users } from "lucide-react";

import { cn } from "@/lib/utils";

// THE MI NEGOCIO MENU, frames MP-01 (375) and MP-01w (1280) of the Figma section «Mi negocio ·
// propuesta: un menú que abre pantallas (2026-12-28)». Every option has the same shape: icon,
// name, a line with its state, and a chevron; grouped under three labels. Until that day the
// screen mixed cards with the title inside, sections with the title outside, loose inputs and a
// folded accordion, and the owner could not find things in it (see lib/mi-negocio/routes.ts).
//
// Plain links, no unsaved-changes guard: the menu has nothing to lose. The screens with a form
// (Datos del negocio, Tasa y decimales) carry their own guard.
export type MiNegocioRow = {
  href: string;
  icon: LucideIcon;
  title: string;
  line: string;
  // A line that needs attention: today only an account deletion that is already scheduled.
  // It used to be a red card on the screen itself; folded behind a row it must still show.
  alert?: boolean;
};

export type MiNegocioGroup = { label: string; rows: MiNegocioRow[] };

export const MI_NEGOCIO_ICONS = {
  datos: Building2,
  catalogo: ShoppingBag,
  metodos: HandCoins,
  tasa: Banknote,
  notificaciones: Bell,
  codigos: ScanBarcode,
  equipo: Users,
  seguridad: ShieldAlert,
} satisfies Record<string, LucideIcon>;

export function MiNegocioMenu({ groups }: { groups: MiNegocioGroup[] }) {
  return (
    <nav aria-label="Opciones de Mi negocio" className="flex max-w-lg flex-col gap-6">
      {groups.map((group) => (
        <section key={group.label} className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">{group.label}</h2>
          <ul className="overflow-hidden rounded-[10px] border bg-background">
            {group.rows.map((row) => {
              const Icon = row.icon;
              return (
                <li key={row.href} className="border-b last:border-b-0">
                  <Link
                    href={row.href}
                    className="flex min-h-[63px] items-center gap-3 px-4 py-3 transition-colors hover:bg-muted"
                  >
                    <Icon className="size-5 shrink-0 text-primary" aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-sm leading-5 font-medium">{row.title}</span>
                      <span
                        className={cn(
                          "text-xs leading-4",
                          row.alert ? "font-medium text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {row.line}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}
