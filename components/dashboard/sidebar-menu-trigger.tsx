"use client";

import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSidebar, useSidebarToggleLabel } from "@/components/ui/sidebar";

// The phone's way into the sidebar, since the bottom bar no longer carries
// "Menú". Deliberately not SidebarTrigger: that one is hardcoded to the
// panel-left glyph, which reads as "collapse this rail" — right for the
// desktop sidebar it toggles, wrong for a sheet that slides in over a phone,
// where a hamburger is what the owner is looking for.
export function SidebarMenuTrigger({ className }: { className?: string }) {
  const { toggleSidebar } = useSidebar();
  // On a computer this hamburger (Inicio's header) collapses the open sidebar too, so its name
  // follows the state like SidebarTrigger's; on a phone the sheet covers it, so it reads «Abrir menú».
  const label = useSidebarToggleLabel();

  return (
    <Button variant="ghost" size="icon-sm" className={className} onClick={toggleSidebar}>
      <Menu />
      <span className="sr-only">{label}</span>
    </Button>
  );
}
