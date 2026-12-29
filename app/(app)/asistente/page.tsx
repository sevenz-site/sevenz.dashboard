import { requirePageContext } from "@/lib/auth/session-context";
import { getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { conSusFiados, firmarFotos, turnosDeHoy } from "@/lib/sales-chat/assistant";
import { conSusTarjetas } from "@/lib/sales-chat/card-flow";
import { assistantBack, assistantOriginFrom } from "@/lib/assistant-origin";
import { AsistenteChat } from "@/components/dashboard/asistente-chat";

// THE ASSISTANT OF SEVENZ (MS-58, frame B1 `2831:23029`, W-B1 `2837:34983`; B8 and B9 for the
// photos, approved 2026-12-28). The day's conversation, the ones written here and by WhatsApp
// (D68), read on the server so it is in the first paint.
//
// `?venta=<draft>` or `?venta=nueva` is what the WhatsApp «Registrar venta» button links to (D64).
// Since D85 there is no form: a WhatsApp draft becomes a sale card in this chat, and «nueva» asks
// for the sale as the header's «Registrar» does (V8). `?escribir=1` puts the cursor in the field: the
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
  // Each card of the day with its state (V2, V4): the open one with its rows, the rest grey or saved.
  const turnos = await conSusTarjetas(supabase, ctx.ownerId, country, await conSusFiados(supabase, await turnosDeHoy(ctx.ownerId, country)));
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
