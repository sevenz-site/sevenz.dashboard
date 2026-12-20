import type { Metadata } from "next";
import { getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { loadSuppliers } from "@/lib/suppliers/load";
import { SupplierList } from "@/components/suppliers/supplier-list";

export const metadata: Metadata = { title: "Proveedores — Sevenz" };

export default async function SuppliersPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const suppliers = await loadSuppliers(supabase, ctx.ownerId);
  return <SupplierList suppliers={suppliers.map((s) => ({ key: s.key, name: s.name, products: s.products, invoices: s.invoices.length }))} />;
}
