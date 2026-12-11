import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ApartadosLista } from "@/components/dashboard/apartados-lista";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { loadLiveLayawayCards } from "@/lib/layaways/load-cards";
import { readOwnerCountry } from "@/lib/owner-country";
import type { LayawayCard } from "@/lib/layaways/cards";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Apartados — Sevenz" };

// EVERY LIVE LAYAWAY OF THE BUSINESS (CT-186, stage 5) -- frames 22b (`2424:26807`) and 22bw
// (`2429:32321`), opened from Inicio's «Apartados» card.
//
// It reads with the same `loadLiveLayawayCards` as Inicio and the client's profile, so the card's
// count and this list's «Todos» are the same number. A failed read draws a sentence, never an
// empty list: «no tienes apartados» with three on the shelf would send the owner to look for
// merchandise he believes is free.
export default async function ApartadosPage() {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  const country = await readOwnerCountry(supabase, ctx.ownerId);
  let cards: LayawayCard[];
  try {
    cards = await loadLiveLayawayCards(supabase, ctx.ownerId, { country });
  } catch (e) {
    console.error("[Apartados] load:", e instanceof Error ? e.message : e);
    return (
      <div className="flex flex-1 flex-col">
        <ScreenBackRow href="/dashboard" label="Volver al inicio" soloEnTelefono={false} />
        <p className="mx-auto w-full max-w-[560px] py-6 text-sm text-muted-foreground">
          No se pudieron cargar los apartados. Recarga la página.
        </p>
      </div>
    );
  }

  return <ApartadosLista cards={cards} country={country} />;
}
