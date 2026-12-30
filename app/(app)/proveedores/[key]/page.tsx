import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getRequestClient } from "@/lib/supabase/current-user";
import { can, requirePageContext } from "@/lib/auth/session-context";
import { loadSupplierPurchases } from "@/lib/products/purchases";
import { loadSuppliers } from "@/lib/suppliers/load";
import { NO_SUPPLIER, SUPPLIERS_ROUTE } from "@/lib/suppliers/routes";
import { loadSupplierDetails } from "@/lib/reports/supplier-details";
import { readOwnerCountry } from "@/lib/owner-country";
import { zonaDelNegocio } from "@/lib/format";
import { SupplierDebts } from "@/components/suppliers/supplier-debts";
import { SupplierDetailsCard } from "@/components/dashboard/supplier-details-card";
import { InvoiceRows } from "@/components/suppliers/invoice-rows";
import { SupplierCosts } from "@/components/suppliers/supplier-costs";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";

export const metadata: Metadata = { title: "Proveedor — Sevenz" };

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  // V16: «Ver proveedor» under the assistant's answer comes back to the chat (VOLVER REGRESA A DONDE
  // SE ENTRÓ). A fixed value, never a path from the URL.
  searchParams?: Promise<{ volver?: string }>;
}) {
  const raw = (await params).key;
  const delAsistente = (await searchParams)?.volver === "asistente";
  let asked: string;
  try {
    asked = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const [suppliers, details, country] = await Promise.all([loadSuppliers(supabase, ctx.ownerId, { debts: can(ctx, "catalog.costs") }), loadSupplierDetails(supabase, ctx.ownerId), readOwnerCountry(supabase, ctx.ownerId)]);
  const key = asked === NO_SUPPLIER ? null : asked;
  const supplier = suppliers.find((s) => s.key === key);
  if (!supplier) notFound();
  const d = key ? details[key] : undefined;
  const purchases = key && can(ctx, "catalog.costs") ? await loadSupplierPurchases(supabase, ctx.ownerId, key) : [];

  return (
    <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      <ScreenBackRow
        href={delAsistente ? "/asistente" : SUPPLIERS_ROUTE}
        label={delAsistente ? "Volver al asistente" : "Volver a Proveedores"}
        soloEnTelefono={false}
      />
      <ScreenTitle>{supplier.name}</ScreenTitle>
      {d ? <SupplierDetailsCard d={d} country={country} scrolls={false} /> : null}
      {/* V9 (MS-58): what he owes this supplier, and what he already paid. */}
      <SupplierDebts supplierName={supplier.name} deudas={supplier.debts} zona={zonaDelNegocio(country)} puedeMarcar={can(ctx, "catalog.supplier_debts")} />
      {purchases.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">Costos de sus productos</h2>
          <SupplierCosts purchases={purchases} />
        </section>
      ) : null}
      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Facturas{supplier.invoices.length > 0 ? ` (${supplier.invoices.length})` : ""}</h2>
        {supplier.invoices.length > 0 ? (
          <InvoiceRows invoices={supplier.invoices} />
        ) : (
          <EmptyState title="Sin facturas" subtitle="Cuando subas la foto de una factura de este proveedor, la verás aquí con todos sus datos." />
        )}
      </section>
    </div>
  );
}
