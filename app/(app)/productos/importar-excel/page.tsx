import { redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { PantallaCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { sesionPausada } from "@/lib/cuenta-pausada-server";
import { requirePageContext } from "@/lib/auth/session-context";
import { SpreadsheetImportFlow } from "@/components/spreadsheet-import/spreadsheet-import-flow";
import { cargarDatosDelFlujo } from "@/lib/products/datos-del-flujo";
import type { PriceCurrency } from "@/lib/products/price";
import type { ExistingProduct } from "@/lib/products/spreadsheet-import";
import { readAllByIds, readAllPages } from "@/lib/supabase/read-all";

export const metadata = { title: "Importar excel — Sevenz" };

// «IMPORTAR EXCEL» (owner's request of 2026-12-18). The file and the list live in the client
// (`SpreadsheetImportProvider`); this brings what the rows are compared with: the products he already
// has, their codes and their prices in other currencies.
export default async function ImportarExcelPage() {
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (await sesionPausada()) return <PantallaCuentaPausada />;

  const supabase = await getRequestClient();
  const { ownerId } = await requirePageContext();
  const [datos, products, codes] = await Promise.all([
    cargarDatosDelFlujo(supabase, ownerId),
    readAllPages<{ id: string; name: string; stock_opening: number | null; price_retail: number | null; base_currency_retail: PriceCurrency }>((from, to) =>
      supabase
        .from("products")
        .select("id, name, stock_opening, price_retail, base_currency_retail", { count: "exact" })
        .eq("owner_id", ownerId)
        .is("trashed_at", null)
        .order("id")
        .range(from, to),
    ),
    readAllPages<{ product_id: string; code: string }>((from, to) =>
      supabase.from("product_barcodes").select("product_id, code", { count: "exact" }).eq("owner_id", ownerId).order("code").range(from, to),
    ),
  ]);
  // A FAILED READ THROWS, on purpose: with an empty catalogue every row would look new, and the bulk
  // button would duplicate the products he already has.
  const overrides = await readAllByIds<{ product_id: string; currency: PriceCurrency; amount: number }>(
    products.map((p) => p.id),
    (batch, from, to) =>
      supabase
        .from("product_price_overrides")
        .select("product_id, currency, amount", { count: "exact" })
        .eq("tier", "retail")
        .in("product_id", batch)
        .order("product_id")
        .order("currency")
        .range(from, to),
  );

  const num = (v: number | null) => (v == null ? null : Number(v));
  const catalogue = new Map<string, ExistingProduct>(
    products.map((p) => [
      p.id,
      { id: p.id, name: p.name, stock: num(p.stock_opening), price: num(p.price_retail), priceCurrency: p.base_currency_retail, otherPrices: [], codes: [] },
    ]),
  );
  for (const c of codes) catalogue.get(c.product_id)?.codes.push(c.code);
  for (const o of overrides) catalogue.get(o.product_id)?.otherPrices.push({ currency: o.currency, amount: Number(o.amount) });

  return (
    <SpreadsheetImportFlow
      catalogue={[...catalogue.values()]}
      categories={datos.categorias.map((c) => c.name)}
      rates={datos.rates}
      home={datos.lastBaseCurrency && datos.lastBaseCurrency !== "VES" ? datos.lastBaseCurrency : datos.defaultCurrency}
      lastCostCurrency={datos.lastCostCurrency}
    />
  );
}
