import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { NotificationSettings } from "@/components/dashboard/notification-settings";
import { getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { MI_NEGOCIO_ROUTE } from "@/lib/mi-negocio/routes";
import type { Owner } from "@/lib/types";

// Mi negocio › «Notificaciones» (frame MP-05, 2026-12-28). Owner's choice that day: it opens as
// a screen like the rest, «igual que la opción anterior», instead of the folded accordion it was.
// Every switch saves on its own, as before.
export default async function NotificationSettingsPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const { data: owner } = await supabase.from("owners").select("*").eq("id", ctx.ownerId).single();
  if (!owner) return null;

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href={MI_NEGOCIO_ROUTE} label="Volver a Mi negocio" />
      <ScreenTitle>Notificaciones</ScreenTitle>
      <div className="w-full max-w-lg">
        <NotificationSettings owner={owner as Owner} />
      </div>
    </div>
  );
}
