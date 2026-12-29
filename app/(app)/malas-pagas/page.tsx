import { readWalkInClientId } from "@/lib/clients/walk-in";
import { getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { countSummaryRows, readAllPagesWithRetry } from "@/lib/supabase/read-all";
import { ClientTable } from "@/components/dashboard/client-table";
import { ScreenHeader } from "@/components/dashboard/screen-header";
import { ClientFilterProvider, ClientFilterChipsRow } from "@/components/dashboard/client-filter-context";
import { ClientSearchFieldRow } from "@/components/dashboard/client-search-sheet";
import { RegisterButton } from "@/components/dashboard/register-button";
import { OwnerUnavailableDialog } from "@/components/owner-unavailable-dialog";
import { readOwnerCountry } from "@/lib/owner-country";
import { computeCreditScoresForClients } from "@/lib/credit-score-batch";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import type { ClientSummary, OwnerCountry } from "@/lib/types";
import { requirePageContext } from "@/lib/auth/session-context";

export default async function MalasPagasPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();

  const [summaries, { data: owner }, ownerRate, walkInId] = await Promise.all([
    // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
    // A FAILED READ THROWS, since 2026-12-28 (v0.23.1, owner's order of that night: «Arregla
    // PL-54 (…) «Malas pagas» sigue dibujando lista vacía si su lectura falla»). It drew «No
    // tienes clientes marcados como mala paga.» over a database that was timing out: a list the
    // owner built by hand, gone, with nothing saying it was a failed read. One more try, then the
    // error screen with «Reintentar», as Inicio, Clientes and the sale (lib/supabase/read-all.ts).
    // No `count: "exact"`: it computed these clients' balances twice (countSummaryRows).
    readAllPagesWithRetry<ClientSummary>(
      (from, to) =>
        supabase
          .from("client_summary")
          .select("*")
          .eq("owner_id", ctx.ownerId)
          .eq("is_flagged", true)
          .order("days_since_payment", { ascending: false })
          .order("client_id")
          .range(from, to),
      { total: countSummaryRows(supabase, ctx.ownerId, { flagged: true }) },
    ).catch((e: unknown) => {
      console.error("[malas pagas] client_summary:", e instanceof Error ? e.message : e);
      throw e;
    }),
    getOwnerShellRow(supabase, ctx.ownerId),
    // Display only: never waits for the BCV fetch (RefreshWait in ensure-fresh.ts).
    getOwnerRateContext(supabase, ctx.ownerId, { refresh: "background" }),
    // The Mostrador, so its row and menu drop what it cannot use (owner, 2026-12-27).
    readWalkInClientId(supabase, ctx.ownerId),
  ]);

  // Mismo criterio que Cartera: no saber el país no es saber que es CO. Esta
  // pantalla monta el alta de cliente con su primer movimiento, y sin país el
  // formulario sale sin selector de moneda para un negocio venezolano — que es
  // como el fiado acababa rechazado al guardar, sin nada que el dueño pudiera
  // corregir en pantalla.
  // Si la primera lectura no trajo país, readOwnerCountry lo reintenta antes de
  // rendirse: un parpadeo de red no debería taparle la pantalla a nadie. Y si
  // tampoco así, deja constancia de que este aviso apareció.
  const ownerCountry =
    (owner?.country as OwnerCountry | undefined) ?? (await readOwnerCountry(supabase, ctx.ownerId));
  if (!ownerCountry) return <OwnerUnavailableDialog />;
  // LO QUE ESTA PANTALLA YA NO PIDE A LA BASE. Hasta el 2026-10-24 leía además
  // la lista de clientes, la tasa derivada y la moneda habitual, y las tres
  // existían SOLO para alimentar el diálogo viejo de «Agregar movimiento». Al
  // sustituirlo por `RegisterButton` —que no necesita nada— se van con él: dos
  // consultas menos por carga de página.

  const rows = summaries;
  const scores = await computeCreditScoresForClients(supabase, rows, ownerRate?.effectiveRate ?? null);

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* El estado de los filtros sube al nivel de la pantalla desde el spec
          del 2026-10-04: el buscador y los chips viven ahora en la cabecera, y
          la lista de abajo se filtra con lo mismo. */}
      <ClientFilterProvider rows={rows} rateContext={ownerRate}>
        <ScreenHeader
          title="Malas pagas"
          /* Dice dónde NO aparecen, y deliberadamente no dice nada del capital
             por cobrar: un cliente marcado como mala paga SÍ sigue sumando al
             total de Inicio. El subtítulo de Papelera sí lo dice, porque allí
             es verdad. */
          subtitle="Clientes marcados como malas pagas no aparecen en el inicio ni en la sección de clientes."
          search={<ClientSearchFieldRow tone="dark" />}
          filters={<ClientFilterChipsRow tone="dark" />}
        />

        {/* EL MISMO BOTÓN QUE INICIO, Y EL MISMO COMPONENTE.
            Instrucción del dueño el 2026-10-24: *«ese botón debe ser el
            mismo que el del home "Registrar" (…) usa el mismo componente
            en todas las pantallas»*. Aquí había el disparador de
            `ClientSearchDialog` —«Agregar movimiento»— que abría el
            diálogo viejo «Agregar transacción», o sea el flujo jubilado.

            Solo escritorio: en teléfono esta acción vive en el botón
            flotante de la barra de abajo, y sin `hidden md:block`
            saldrían los dos.

            On the RIGHT (owner's adjustment of 2026-11-29 to the web frames: «"Registrar" (…)
            deben estar alineados a la derecha»). */}
        <div className="hidden md:flex md:justify-end">
          <RegisterButton />
        </div>

        <h2 className="text-base font-semibold">Clientes</h2>
        <ClientTable
          rows={rows}
          scores={scores}
          rateContext={ownerRate}
          emptyMessage="No tienes clientes marcados como mala paga."
          source="malas_pagas"
          walkInId={walkInId}
          ownerCountry={ownerCountry}
        />
      </ClientFilterProvider>
    </div>
  );
}
