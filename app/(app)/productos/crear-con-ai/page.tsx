import { requirePageContext } from "@/lib/auth/session-context";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { PantallaCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { sesionPausada } from "@/lib/cuenta-pausada-server";
import { CreateWithAiFlow } from "@/components/ai-products/create-with-ai-flow";
import { CREATE_WITH_AI_LABEL } from "@/lib/products/routes";

export const metadata = { title: `${CREATE_WITH_AI_LABEL} — Sevenz` };

// «CREAR CON AI», entered from the button beside «Crear producto» (owner's request of
// 2026-12-13). Everything lives in the client: the photos, their reading and the list are
// held by `CreateWithAiProvider` so they survive the trips to «Crear producto».
//
// A blocked account meets the paused-account screen here, like at the door of
// «Crear producto»: reading photos it cannot save from would spend the shared quota for
// nothing.
export default async function CrearConAiPage() {
  if (!isSupabaseConfigured()) return <SetupNotice />;
  // Its own door: a layout does not stop its page from being sent (lib/security/reset-gate.ts).
  await requirePageContext();
  if (await sesionPausada()) return <PantallaCuentaPausada />;
  return <CreateWithAiFlow />;
}
