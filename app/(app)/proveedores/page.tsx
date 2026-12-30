import type { Metadata } from "next";
import { getRequestClient } from "@/lib/supabase/current-user";
import { can, requirePageContext } from "@/lib/auth/session-context";
import { loadSuppliers } from "@/lib/suppliers/load";
import { totalesPendientes } from "@/lib/suppliers/debt";
import { SupplierList } from "@/components/suppliers/supplier-list";

export const metadata: Metadata = { title: "Proveedores — Sevenz" };

export default async function SuppliersPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  // V9: «Le debes $80,00» under a supplier, for whoever may see costs.
  const suppliers = await loadSuppliers(supabase, ctx.ownerId, { debts: can(ctx, "catalog.costs") });
  return (
    <SupplierList
      suppliers={suppliers.map((s) => ({ key: s.key, name: s.name, products: s.products, invoices: s.invoices.length, debt: totalesPendientes(s.debts) }))}
    />
  );
}
