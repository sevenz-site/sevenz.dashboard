"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ScreenHeader } from "@/components/dashboard/screen-header";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { forgivingFilter } from "@/lib/search/forgiving";
import { useSearchEvent } from "@/lib/analytics/use-search-event";
import { CREATE_WITH_AI_LABEL, CREATE_WITH_AI_ROUTE } from "@/lib/products/routes";
import { supplierHref } from "@/lib/suppliers/routes";
import { cn } from "@/lib/utils";

// «PROVEEDORES», a section of its own (CT-197). Owner's answer of 2026-12-20, asked whether the
// invoices lived in Reportes or in the menu: «Ambas, crear nueva sección de proveedores».

export type SupplierListRow = { key: string | null; name: string; products: number; invoices: number };

const many = (n: number, one: string, more: string) => `${new Intl.NumberFormat("es-VE").format(n)} ${n === 1 ? one : more}`;

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

export function SupplierList({ suppliers }: { suppliers: SupplierListRow[] }) {
  const [query, setQuery] = useState("");
  const shown = forgivingFilter(query, suppliers, (s) => s.name);
  useSearchEvent("suppliers", query, shown.length);

  return (
    <div className="flex flex-1 flex-col gap-4">
      <ScreenHeader
        title="Proveedores"
        subtitle="Los datos y las facturas de quienes te venden."
        search={suppliers.length > 0 ? <SearchField tone="dark" value={query} onChange={setQuery} placeholder="Buscar proveedor" /> : null}
        filters={null}
      />
      {suppliers.length === 0 ? (
        <EmptyState
          title="Todavía no tienes proveedores"
          subtitle="Sube la foto de una factura y guardamos aquí al proveedor, con la foto y todos los datos de la compra."
        >
          <Button asChild className="w-full">
            <Link href={CREATE_WITH_AI_ROUTE}>
              <Sparkles className="size-4" />
              {CREATE_WITH_AI_LABEL}
            </Link>
          </Button>
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState title="Sin resultados" subtitle={`Ningún proveedor se parece a «${query.trim()}».`} />
      ) : (
        <ul className="flex flex-col gap-2 md:mx-auto md:w-full md:max-w-[560px]">
          {shown.map((s) => (
            <li key={s.key ?? ""}>
              <Link href={supplierHref(s.key)} className="flex items-center gap-3 rounded-[10px] border p-3 transition-colors active:bg-accent">
                <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium", s.key === null && "text-muted-foreground")} aria-hidden>
                  {initials(s.name)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-semibold">{s.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {[s.invoices > 0 ? many(s.invoices, "factura", "facturas") : "Sin facturas", s.products > 0 ? many(s.products, "producto", "productos") : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
