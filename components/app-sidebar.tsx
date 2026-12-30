"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { leaveChat, onChatScreen } from "@/lib/navigation/chat-sheet";
import { Home, ChartColumn, Users, ShieldAlert, Package, Trash2, Truck, Upload, Building2, LogOut, Loader2, CircleHelp, Smartphone } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarTrigger,
  useSidebarToggleLabel,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { LogoutDialog } from "@/components/dashboard/logout-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useImportJobs } from "@/components/import/import-context";
import { useTour } from "@/components/dashboard/tour-context";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-context";
import { InstallAppDialog } from "@/components/install-app";
import { useInPlayStoreApp } from "@/hooks/use-in-play-store-app";
import { UnreadReportDot } from "@/components/dashboard/unread-report-context";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Inicio", icon: Home, dataTour: undefined },
  { href: "/reportes", label: "Reportes", icon: ChartColumn, dataTour: undefined },
  { href: "/clients", label: "Clientes", icon: Users, dataTour: undefined },
  { href: "/malas-pagas", label: "Malas pagas", icon: ShieldAlert, dataTour: undefined },
  // CATÁLOGO, y su entrada ha ido y venido dos veces — las dos razones se
  // dejan escritas porque la segunda desplaza a la primera, no la anula.
  //
  // RAZÓN VIEJA, 2026-10-09: entró aquí por la mañana y salió esa misma tarde,
  // cuando el dueño le dio un hueco en la barra de abajo (frame 1175:5881). Se
  // quitó en el mismo cambio a propósito — dos puertas al mismo cajón es lo
  // que el DESIGN-SYSTEM advierte, y dejarla era el atajo obvio.
  //
  // DECISIÓN NUEVA, 2026-10-14: el dueño la quiere en los dos sitios, al
  // retomar el catálogo con el frame 1192:4185. Así que el catálogo es hoy la
  // única pantalla con dos puertas, y eso es deliberado y suyo: en el teléfono
  // se llega por la barra, de un toque, y el lateral es por donde se busca lo
  // que no se usa a diario — que es justo donde un tendero mira cuando aún no
  // tiene el hábito de la función nueva.
  //
  // Va aquí, entre Malas pagas y Papelera, y no al final: es una pantalla del
  // día a día, no una ocasional. El `gapBefore` de Papelera marca esa frontera
  // y sigue marcándola igual.
  { href: "/productos", label: "Catálogo", icon: Package, dataTour: undefined },
  // Owner's answer of 2026-12-20, asked whether the invoices (CT-197) lived in Reportes or here:
  // «Ambas, crear nueva sección de proveedores». So two doors, on purpose, like Catálogo's.
  { href: "/proveedores", label: "Proveedores", icon: Truck, dataTour: undefined },
  // Directly below Malas pagas: the two screens answer the same question at
  // different strengths, and an owner looking for a client they can no longer
  // find will try both in order.
  //
  // gapBefore opens 20px above it. SidebarMenu is gap-0, so the items otherwise
  // read as one undifferentiated run; the space marks where the three
  // day-to-day screens end and the occasional ones begin, without a divider
  // line that would claim more separation than there is.
  { href: "/papelera", label: "Papelera", icon: Trash2, dataTour: undefined, gapBefore: true },
  // Upload y no Camera: el mismo icono que el botón "Subir libreta" de Inicio,
  // que es desde donde el dueño llega aquí la primera vez. Dos iconos
  // distintos para la misma función se leen como dos funciones.
  { href: "/import", label: "Subir libreta", icon: Upload, dataTour: undefined },
  { href: "/profile", label: "Mi negocio", icon: Building2, dataTour: undefined },
];

export function AppSidebar({ businessName }: { businessName: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const tour = useTour();
  const [instalar, setInstalar] = useState(false);
  // `false` on the server: the entry renders as it always has and only the Play Store app
  // drops it after hydration. The reason for each side is in hooks/use-in-play-store-app.ts.
  const inPlayStoreApp = useInPlayStoreApp(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const { setOpenMobile } = useSidebar();
  const { isProcessing, jobs } = useImportJobs();
  const { guard } = useUnsavedChangesGuard();
  const toggleLabel = useSidebarToggleLabel();
  const pendingCount = jobs.filter((j) => j.status === "queued" || j.status === "processing").length;

  return (
    // FOLDED, IT STAYS AS A STRIP OF ICONS (owner's approval of 2026-11-29, web proposal frames 7
    // and 8, `2363:28356` and `2363:28529`). It used to fold away entirely (`offcanvas`), and
    // inside a client's page, whose header has no menu button, nothing brought it back but
    // Ctrl+B. Now the strip keeps every destination one click away, each with its name on
    // hover (`tooltip`), and the sidebar carries its own fold button in its header, so it can
    // be folded and unfolded from any screen. The phone is untouched: below `md` it is a sheet.
    // `TooltipProvider` HERE because the names on hover are the only tooltips of the app shell,
    // and `Tooltip` throws without a provider: the first build of this, without it, took every
    // screen down with «Tooltip must be used within TooltipProvider» (2026-11-29, in dev).
    <TooltipProvider delayDuration={0}>
    <Sidebar collapsible="icon">
      <SidebarHeader className="flex-row items-center gap-2 px-3 py-3 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-2">
        <Image
          src="/fav-icon-primary.svg"
          alt=""
          width={36}
          height={36}
          className="size-9 shrink-0 rounded-md group-data-[collapsible=icon]:size-8"
        />
        <div className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
          <span className="text-lg font-semibold tracking-tight">Sevenz</span>
          <span className="truncate text-xs text-muted-foreground">{businessName}</span>
        </div>
        <SidebarTrigger className="hidden shrink-0 text-muted-foreground md:flex" title={`${toggleLabel} · Ctrl+B`} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV_ITEMS.map((item) => (
                <SidebarMenuItem key={item.href} className={item.gapBefore ? "mt-5" : undefined}>
                  <SidebarMenuButton asChild isActive={pathname.startsWith(item.href)} tooltip={item.label}>
                    <Link
                      href={item.href}
                      data-tour={item.dataTour}
                      onClick={(e) => {
                        // Let modifier/middle clicks open a new tab as usual —
                        // only a plain click actually leaves this page.
                        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                        e.preventDefault();
                        guard(() => {
                          setOpenMobile(false);
                          // From the assistant a soft navigation would open the screen in the
                          // chat's sheet (2026-12-30): the menu leaves the chat instead.
                          if (onChatScreen()) {
                            leaveChat(item.href, item.href === "/dashboard");
                            return;
                          }
                          // Cartera is the app's home screen — replacing (not
                          // pushing) its entry means it never sits stacked
                          // behind whatever screen the user came from, so
                          // physical back from Cartera can't bounce into
                          // that screen again.
                          if (item.href === "/dashboard") {
                            router.replace(item.href);
                          } else {
                            router.push(item.href);
                          }
                        });
                      }}
                    >
                      <item.icon />
                      <span>{item.label}</span>
                      {/* The red dot of an unread assistant analysis (2026-11-25), at
                          the end of the row like the libreta counter below. */}
                      {item.href === "/reportes" ? <UnreadReportDot className="ml-auto" /> : null}
                      {item.href === "/import" && isProcessing ? (
                        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" />
                          {pendingCount}
                        </span>
                      ) : null}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={tour.restart} tooltip="Ayuda">
              <CircleHelp />
              <span>Ayuda</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {/* Aquí está siempre, para quien cerró el aviso de Cartera y luego la
              quiere, o para quien cambió de teléfono. El aviso insiste dos veces
              y se calla; esta entrada no se va nunca. */}
          {/* EXCEPT inside the Play Store app. Owner's decision of 2026-11-20 (PL-48):
              «Esconde "Instalar app" solo en la app de la tienda». There it is already
              installed, and its steps ("open Chrome's menu, the three dots") describe a
              menu a Trusted Web Activity does not have. In the browser and in an app
              installed from the browser it stays, as decided above. */}
          {inPlayStoreApp ? null : (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => setInstalar(true)} tooltip="Instalar app">
                <Smartphone />
                <span>Instalar app</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            {/* The unsaved-changes guard runs first, then the dialog asks
                where to sign out. Inside the phone's Sheet the dialog opens
                on top of it, like «Instalar app». */}
            <SidebarMenuButton onClick={() => guard(() => setLogoutOpen(true))} tooltip="Cerrar sesión">
              <LogOut />
              <span>Cerrar sesión</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <InstallAppDialog open={instalar} onOpenChange={setInstalar} entryPoint="sidebar" />
      <LogoutDialog open={logoutOpen} onOpenChange={setLogoutOpen} />
    </Sidebar>
    </TooltipProvider>
  );
}
