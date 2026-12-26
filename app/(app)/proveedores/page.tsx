import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { loadSuppliers } from "@/lib/suppliers/load";
import { SupplierList } from "@/components/suppliers/supplier-list";

export const metadata: Metadata = { title: "Proveedores — Sevenz" };

export default async function SuppliersPage() {
  const supabase = await getRequestClient();
  // v0.22.0 has no team yet (PL-52 stays in dev): the session's user is the owner.
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = { ownerId: user.id };
  const suppliers = await loadSuppliers(supabase, ctx.ownerId);
  return <SupplierList suppliers={suppliers.map((s) => ({ key: s.key, name: s.name, products: s.products, invoices: s.invoices.length }))} />;
}
