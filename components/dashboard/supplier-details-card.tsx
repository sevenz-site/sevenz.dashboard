import { cn } from "@/lib/utils";
import { ALL_FIELDS, fieldLabel, invoiceDate } from "@/lib/suppliers/invoice";
import type { SupplierDetails } from "@/lib/reports/supplier-details";

// «DATOS DEL PROVEEDOR», at the top of a supplier's sheet in Reportes > Proveedores (owner's
// request and choice of 2026-12-17). What the newest invoice read with «Crear con AI» says about
// that supplier: one row per datum it had, and the full text folded underneath.
//
// NO FRAME: built without one, so it borrows the sheet's own shapes (the bordered card and the
// label-left, value-right rows of the transaction detail). Said out loud in the report.
//
// ONLY WHAT WAS READ. A datum the invoice did not show has no row, rather than a «—» that would
// read as «this supplier has none».
//
// ITS OWN SCROLL, capped at 40% of the screen: the products below are what the sheet is for, and
// a supplier with ten data and a long footer must not push them out of a phone. The supplier's own
// page (CT-197) scrolls whole, so there it goes without it.

const KIND: Record<string, string> = { factura: "factura", nota_entrega: "nota de entrega", ticket: "ticket" };
// The invoice's own label, so both screens say NIT in Colombia and RIF in Venezuela.
const TAX_ID = ALL_FIELDS.find((f) => f.key === "tax_id");

export function SupplierDetailsCard({ d, country, scrolls = true }: { d: SupplierDetails; country: string | null; scrolls?: boolean }) {
  const place = [d.city, d.stateRegion, d.country].filter(Boolean).join(", ");
  const rows: [string, string | null][] = [
    [TAX_ID ? fieldLabel(TAX_ID, country) : "Identificación", d.taxId],
    ["Teléfono", d.phone],
    ["Correo", d.email],
    ["Dirección", d.address],
    ["Ciudad", place || null],
    ["Página web", d.website],
    ["Redes sociales", d.socialMedia],
    ["Vendedor", d.salesperson],
    ["Datos bancarios", d.bankDetails],
    ["Condiciones de pago", d.paymentTerms],
    ["Otros datos", d.otherDetails],
  ];
  const shown = rows.filter((r): r is [string, string] => r[1] != null && r[1] !== "");
  const source = [
    d.documentKind ? KIND[d.documentKind] ?? d.documentKind : "factura",
    d.documentNumber ? `N° ${d.documentNumber.replace(/^n[°º.]?\s*/i, "")}` : null,
    d.documentDate ? `del ${invoiceDate(d.documentDate)}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section
      aria-label="Datos del proveedor"
      className={cn("flex shrink-0 flex-col gap-2 rounded-[10px] border p-4", scrolls && "max-h-[40svh] overflow-y-auto")}
    >
      <div className="flex flex-col gap-0.5">
        <h3 className="text-base font-semibold">Datos del proveedor</h3>
        <p className="text-xs text-muted-foreground">Leídos de la {source}.</p>
      </div>

      {shown.length ? (
        <dl className="flex flex-col">
          {shown.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-3 py-1.5 text-sm">
              <dt className="shrink-0 text-xs leading-5 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 whitespace-pre-line break-words text-right">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {d.rawText ? (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 text-sm font-medium">Texto completo de la factura</summary>
          <p className="whitespace-pre-line break-words pt-1 text-xs text-muted-foreground">{d.rawText}</p>
        </details>
      ) : null}
    </section>
  );
}
