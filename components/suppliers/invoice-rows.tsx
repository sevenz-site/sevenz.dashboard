"use client";

import Link from "next/link";
import { ChevronRight, ReceiptText } from "lucide-react";
import { money } from "@/components/ai-products/create-with-ai-flow";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { invoiceDate, invoiceTitle } from "@/lib/suppliers/invoice";
import { invoiceHref } from "@/lib/suppliers/routes";
import type { InvoiceRow } from "@/lib/suppliers/load";

// THE INVOICES OF ONE SUPPLIER, the same list in «Proveedores» and in its sheet of Reportes
// (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un componente»).
export function InvoiceRows({ invoices, fromReports = false }: { invoices: InvoiceRow[]; fromReports?: boolean }) {
  const usdEur = useUsdEurDecimals();
  return (
    <ul className="flex flex-col gap-2">
      {invoices.map((i) => (
        <li key={i.id}>
          <Link href={invoiceHref(i.id, fromReports ? "reportes" : null)} className="flex items-center gap-3 rounded-[10px] border p-3 transition-colors active:bg-accent">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground" aria-hidden>
              <ReceiptText className="size-5" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="break-words text-sm font-semibold">{invoiceTitle(i)}</span>
              <span className="text-xs text-muted-foreground">
                {i.document_date ? invoiceDate(i.document_date) : `Subida el ${invoiceDate(i.created_at.slice(0, 10))}`}
              </span>
            </span>
            {i.document_total != null ? (
              <span className="shrink-0 text-sm font-medium tabular-nums">{money(i.document_total, i.document_currency as Parameters<typeof money>[1], usdEur)}</span>
            ) : null}
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
