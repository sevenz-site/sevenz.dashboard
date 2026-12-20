import type { Metadata } from "next";
import { InvoiceDetail } from "@/components/suppliers/invoice-detail";
import { invoiceForPage } from "@/lib/suppliers/invoice-page";
import { SUPPLIERS_ROUTE, invoiceBack } from "@/lib/suppliers/routes";

export const metadata: Metadata = { title: "Factura — Sevenz" };

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ volver?: string }> }) {
  const [{ id }, { volver }] = await Promise.all([params, searchParams]);
  const { invoice, photos, country } = await invoiceForPage(id);
  const fromReports = volver === "reportes";
  return (
    <InvoiceDetail
      invoice={invoice}
      photos={photos}
      country={country}
      back={invoiceBack(volver, invoice.supplier_key)}
      editHref={`${SUPPLIERS_ROUTE}/facturas/${invoice.id}/editar${fromReports ? "?volver=reportes" : ""}`}
    />
  );
}
