import type { Metadata } from "next";
import { InvoiceForm } from "@/components/suppliers/invoice-form";
import { invoiceForPage } from "@/lib/suppliers/invoice-page";
import { invoiceHref } from "@/lib/suppliers/routes";

export const metadata: Metadata = { title: "Corregir factura — Sevenz" };

export default async function EditInvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ volver?: string }> }) {
  const [{ id }, { volver }] = await Promise.all([params, searchParams]);
  const { invoice, photos, country } = await invoiceForPage(id);
  return <InvoiceForm invoice={invoice} photos={photos} country={country} backHref={invoiceHref(invoice.id, volver === "reportes")} />;
}
