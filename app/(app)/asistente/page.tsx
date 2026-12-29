import { requirePageContext } from "@/lib/auth/session-context";
import { getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { conSusFiados, firmarFotos, turnosDeHoy } from "@/lib/sales-chat/assistant";
import { assistantBack, assistantOriginFrom } from "@/lib/assistant-origin";
import { AsistenteChat } from "@/components/dashboard/asistente-chat";

// THE ASSISTANT OF SEVENZ (MS-58, frame B1 `2831:23029`, W-B1 `2837:34983`; B8 and B9 for the
// photos, approved 2026-12-28). The day's conversation, the ones written here and by WhatsApp
// (D68), read on the server so it is in the first paint.
//
// `?venta=<draft>` or `?venta=nueva` opens the short form on arrival: it is what the WhatsApp
// «Registrar venta» button links to (D64). `?escribir=1` puts the cursor in the field: the
// «Pregunta por tus ventas» field of Reportes' card links here (A1, D44).

export default async function AsistentePage({
  searchParams,
}: {
  searchParams: Promise<{ venta?: string; volver?: string; escribir?: string }>;
}) {
  const ctx = await requirePageContext();
  const { venta, volver, escribir } = await searchParams;
  const supabase = await getRequestClient();
  const { data: owner } = await getOwnerShellRow(supabase, ctx.ownerId);
  const country = (owner?.country as string | undefined) ?? null;
  const turnos = await conSusFiados(supabase, await turnosDeHoy(ctx.ownerId, country));
  const fotos = await firmarFotos(ctx.ownerId, turnos);
  const abrir = venta === "nueva" || (venta && /^[0-9a-f-]{36}$/i.test(venta)) ? venta : null;

  return (
    <AsistenteChat
      ownerId={ctx.ownerId}
      country={country}
      turnosIniciales={turnos}
      fotosIniciales={fotos}
      abrirAlEntrar={abrir}
      escribirAlEntrar={escribir === "1"}
      back={assistantBack(assistantOriginFrom(volver))}
    />
  );
}
