import { asUsdEurDecimals, roundMoney, tidyMoney } from "@/lib/money/decimals";
import { getRequestClient } from "@/lib/supabase/current-user";
import { readAllPages } from "@/lib/supabase/read-all";
import { PapeleraTable } from "@/components/dashboard/papelera-table";
import { ScreenHeader } from "@/components/dashboard/screen-header";
import { ClientFilterProvider, ClientFilterChipsRow } from "@/components/dashboard/client-filter-context";
import { ClientSearchFieldRow } from "@/components/dashboard/client-search-sheet";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import type { ClientSummaryAll } from "@/lib/types";
import { PapeleraApartados, type ApartadoEnPapelera } from "@/components/dashboard/papelera-apartados";
import type { PriceCurrency } from "@/lib/products/price";
import { requirePageContext } from "@/lib/auth/session-context";

export default async function PapeleraPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();

  const [summaries, ownerRate] = await Promise.all([
    // One of the three places allowed to read the unfiltered view. Clients
    // hidden definitivamente are excluded here too — deleted_at is what takes
    // them out of the owner's UI entirely, including this screen.
    // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
    // A failed read still draws an empty list, as when the error was dropped.
    readAllPages<ClientSummaryAll>((from, to) =>
      supabase
        .from("client_summary_all")
        .select("*", { count: "exact" })
        .eq("owner_id", ctx.ownerId)
        .not("trashed_at", "is", null)
        .is("deleted_at", null)
        .order("trashed_at", { ascending: false })
        .order("client_id")
        .range(from, to),
    ).catch((e: unknown) => {
      console.error("[papelera] client_summary_all:", e instanceof Error ? e.message : e);
      return [] as ClientSummaryAll[];
    }),
    // Display only: never waits for the BCV fetch (RefreshWait in ensure-fresh.ts).
    getOwnerRateContext(supabase, ctx.ownerId, { refresh: "background" }),
  ]);

  const rows = summaries;
  const { apartados, country } = await trashedLayaways(supabase, ctx.ownerId);

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* `balances="al-ocultar"`: los filtros y las ordenaciones leen el saldo
          congelado al ocultar al cliente, no el actual, para que cuadren con
          las cifras impresas en estas tarjetas. */}
      <ClientFilterProvider rows={rows} rateContext={ownerRate} balances="al-ocultar">
        <ScreenHeader
          title="Papelera"
          /* SÍ dice lo del capital, al contrario que el de Malas pagas, porque
             aquí es verdad: `client_summary` lleva `where trashed_at is null`,
             y es esa vista la que Inicio suma. Y conserva la frase del enlace a
             petición del dueño el 2026-10-04 — el spec la quitaba, y es
             justo lo que un tendero se pregunta al ocultar a alguien. */
          subtitle="Clientes en papelera no aparecen en la sección de clientes. Tampoco suman al capital por cobrar, pero su historial se conserva y su enlace de saldo sigue funcionando."
          search={<ClientSearchFieldRow tone="dark" />}
          filters={<ClientFilterChipsRow tone="dark" />}
        />

        {/* With layaways in the trash and no clients, the clients' «Tu papelera está vacía»
            would be false, so that section steps aside. */}
        {rows.length > 0 || apartados.length === 0 ? (
          <>
            <h2 className="text-base font-semibold">Clientes</h2>
            <PapeleraTable rows={rows} rateContext={ownerRate} />
          </>
        ) : null}
      </ClientFilterProvider>

      {apartados.length > 0 ? (
        <>
          <h2 className="text-base font-semibold">{country === "CO" ? "Planes separe" : "Apartados"}</h2>
          <PapeleraApartados apartados={apartados} country={country} />
        </>
      ) : null}
    </div>
  );
}

// CT-186, stage 4: the layaways sent to the trash. Read with an explicit `owner_id` filter, and
// their lines and payments only for the ids that passed it. A failed read draws no section rather
// than breaking the clients' list above it.
async function trashedLayaways(
  supabase: Awaited<ReturnType<typeof getRequestClient>>,
  ownerId: string,
): Promise<{ apartados: ApartadoEnPapelera[]; country: string | null }> {
  const [{ data: filas, error }, { data: owner }] = await Promise.all([
    supabase
      .from("layaways")
      .select("id, transaction_code, status, deleted_at, usd_eur_decimals, clients(name)")
      .eq("owner_id", ownerId)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .limit(200),
    supabase.from("owners").select("country").eq("id", ownerId).maybeSingle(),
  ]);
  if (error) console.error("[papelera] layaways:", error.message);
  const country = (owner?.country as string | null) ?? null;
  if (!filas?.length) return { apartados: [], country };

  const ids = filas.map((f) => f.id as string);
  const [{ data: lineas }, { data: pagos }] = await Promise.all([
    supabase.from("layaway_lines").select("layaway_id, name, quantity, unit_price, currency, created_at").in("layaway_id", ids).order("created_at"),
    supabase.from("layaway_payments").select("layaway_id, currency, amount").in("layaway_id", ids),
  ]);

  const apartados = filas.map((f) => {
    const mias = (lineas ?? []).filter((l) => l.layaway_id === f.id);
    const totales = new Map<PriceCurrency, { total: number; paid: number }>();
    for (const l of mias) {
      const c = l.currency as PriceCurrency;
      const t = totales.get(c) ?? { total: 0, paid: 0 };
      // Each line with the decimals the layaway was made with, like `layawayBook`.
      t.total = tidyMoney(t.total + roundMoney(Number(l.quantity) * Number(l.unit_price), c, asUsdEurDecimals(f.usd_eur_decimals)), c);
      totales.set(c, t);
    }
    for (const p of (pagos ?? []).filter((p) => p.layaway_id === f.id)) {
      const c = p.currency as PriceCurrency;
      const t = totales.get(c) ?? { total: 0, paid: 0 };
      t.paid = tidyMoney(t.paid + Number(p.amount), c);
      totales.set(c, t);
    }
    const cliente = f.clients as unknown as { name: string } | null;
    return {
      id: f.id as string,
      clientName: cliente?.name ?? "Cliente",
      code: (f.transaction_code as string | null) ?? null,
      status: f.status as ApartadoEnPapelera["status"],
      trashedAt: f.deleted_at as string,
      lines: mias.map((l) => ({ name: l.name as string, quantity: Number(l.quantity) })),
      totals: (["USD", "EUR", "COP"] as PriceCurrency[])
        .filter((c) => totales.has(c))
        .map((c) => ({ currency: c, ...totales.get(c)! })),
    };
  });
  return { apartados, country };
}
