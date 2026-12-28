import type { Metadata } from "next";
import { InvoiceDetail } from "@/components/suppliers/invoice-detail";
import { invoiceForPage } from "@/lib/suppliers/invoice-page";
import { editInvoiceHref, invoiceBack, invoiceOriginFrom, type InvoiceSearch } from "@/lib/suppliers/routes";

export const metadata: Metadata = { title: "Factura — Sevenz" };

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<InvoiceSearch> }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const { invoice, photos, country } = await invoiceForPage(id);
  const origin = invoiceOriginFrom(search);
  return (
    <InvoiceDetail
      invoice={invoice}
      photos={photos}
      country={country}
      back={invoiceBack(origin, invoice.supplier_key)}
      editHref={editInvoiceHref(invoice.id, origin)}
    />
  );
}
