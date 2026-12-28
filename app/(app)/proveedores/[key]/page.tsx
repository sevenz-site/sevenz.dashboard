import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { loadSupplierPurchases } from "@/lib/products/purchases";
import { loadSuppliers } from "@/lib/suppliers/load";
import { NO_SUPPLIER, SUPPLIERS_ROUTE } from "@/lib/suppliers/routes";
import { loadSupplierDetails } from "@/lib/reports/supplier-details";
import { readOwnerCountry } from "@/lib/owner-country";
import { SupplierDetailsCard } from "@/components/dashboard/supplier-details-card";
import { InvoiceRows } from "@/components/suppliers/invoice-rows";
import { SupplierCosts } from "@/components/suppliers/supplier-costs";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";

export const metadata: Metadata = { title: "Proveedor — Sevenz" };

export default async function SupplierPage({ params }: { params: Promise<{ key: string }> }) {
  const raw = (await params).key;
  let asked: string;
  try {
    asked = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const supabase = await getRequestClient();
  // No team yet on main (PL-52 stays in dev): the session's user is the owner.
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = { ownerId: user.id };
  const [suppliers, details, country] = await Promise.all([loadSuppliers(supabase, ctx.ownerId), loadSupplierDetails(supabase, ctx.ownerId), readOwnerCountry(supabase, ctx.ownerId)]);
  const key = asked === NO_SUPPLIER ? null : asked;
  const supplier = suppliers.find((s) => s.key === key);
  if (!supplier) notFound();
  const d = key ? details[key] : undefined;
  const purchases = key ? await loadSupplierPurchases(supabase, ctx.ownerId, key) : [];

  return (
    <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      <ScreenBackRow href={SUPPLIERS_ROUTE} label="Volver a Proveedores" soloEnTelefono={false} />
      <ScreenTitle>{supplier.name}</ScreenTitle>
      {d ? <SupplierDetailsCard d={d} country={country} scrolls={false} /> : null}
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
