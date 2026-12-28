"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { money } from "@/components/ai-products/create-with-ai-flow";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { track } from "@/lib/mixpanel";
import { deleteInvoice } from "@/app/(app)/proveedores/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import {
  FISCAL_LABEL,
  PURCHASE_FIELDS,
  SUPPLIER_FIELDS,
  TAX_LABEL,
  TERMS_FIELDS,
  fieldLabel,
  invoiceDate,
  invoiceTitle,
  type FieldDef,
  type SupplierInvoice,
} from "@/lib/suppliers/invoice";
import { plural } from "@/lib/products/pack";
import { SUPPLIERS_ROUTE, supplierHref } from "@/lib/suppliers/routes";

// ONE INVOICE: its photo first, because it is the proof, and under it everything read from it
// (CT-197, owner's request of 2026-12-20). What it is for is claiming a warranty or checking a
// purchase months later, so the terms come right after the purchase.
//
// ONLY WHAT THE PAPER SAYS. A field not read has no row: «IVA: No» on an invoice that says nothing
// would be a lie he could take to his accountant.

type Currency = Parameters<typeof money>[1];
const quantity = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 3 });

export function InvoiceDetail({
  invoice,
  photos,
  back,
  editHref,
  country,
}: {
  invoice: SupplierInvoice;
  photos: string[];
  back: { href: string; label: string };
  editHref: string;
  country: string | null;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, startTransition] = useTransition();
  const currency = invoice.document_currency as Currency;

  // BUSINESS QUESTION, proposed and not yet confirmed by the owner: do they come back to an invoice?
  // He asked for this «para auditar, reclamar garantías, comparar precios». If invoices are kept and
  // almost never opened, the next step is to remind him of a warranty, not more fields. From his
  // browser, under his own id: a floor. Once per visit (the ref survives React's double run in dev).
  // `product` since 2026-12-27: from «Compras» in a product, to see what that price was on paper.
  const entryPoint = back.href.startsWith("/reportes") ? "reports" : back.href.startsWith("/productos/") ? "product" : "suppliers";
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current === invoice.id) return;
    sent.current = invoice.id;
    track("Supplier Invoice Opened", { entry_point: entryPoint });
  }, [invoice.id, entryPoint]);

  const show = (f: FieldDef): string | null => {
    const v = invoice[f.key];
    if (v == null || v === "") return null;
    if (f.kind === "amount") return money(Number(v), currency, usdEur);
    if (f.kind === "date") return invoiceDate(String(v));
    if (f.kind === "tax") return TAX_LABEL[v as keyof typeof TAX_LABEL];
    if (f.kind === "fiscal") return FISCAL_LABEL[String(v) as keyof typeof FISCAL_LABEL];
    return String(v);
  };

  const block = (title: string, fields: readonly FieldDef[]) => {
    // The currency is in every amount, and the number in the title: alone they say nothing new.
    const rows = fields.flatMap((f) => {
      const value = f.key === "document_currency" || f.key === "document_number" ? null : show(f);
      return value ? [{ f, value }] : [];
    });
    if (rows.length === 0) return null;
    return (
      <section className="flex flex-col gap-2 rounded-[10px] border p-4">
        <h2 className="text-base font-semibold">{title}</h2>
        <dl className="flex flex-col">
          {rows.map(({ f, value }) => {
            const corrected = invoice.corrected_fields.includes(f.key);
            return (
              <div key={f.key} className={f.kind === "long" ? "flex flex-col gap-0.5 py-1.5" : "flex items-start justify-between gap-3 py-1.5"}>
                <dt className="max-w-[45%] shrink-0 text-xs leading-5 text-muted-foreground">{fieldLabel(f, country)}</dt>
                <dd className={f.kind === "long" ? "whitespace-pre-line break-words text-sm" : "min-w-0 whitespace-pre-line break-words text-right text-sm tabular-nums"}>
                  {value}
                  {corrected ? <span className="block text-xs text-muted-foreground">Corregido por ti</span> : null}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
    );
  };

  function remove() {
    startTransition(async () => {
      const r = await deleteInvoice(invoice.id);
      if ("error" in r) {
        if (!avisarCuentaPausada(r.error)) toast.error(r.error);
        return;
      }
      toast.success("Factura eliminada.");
      // The supplier may have had only this invoice, and then its own page is gone.
      router.replace(/^\/(reportes|productos\/)/.test(back.href) ? back.href : SUPPLIERS_ROUTE);
    });
  }

  return (
    <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      <ScreenBackRow href={back.href} label={back.label} soloEnTelefono={false} />
      <div className="flex flex-col gap-1">
        <ScreenTitle>{invoiceTitle(invoice)}</ScreenTitle>
        {invoice.supplier_key ? (
          <Link href={supplierHref(invoice.supplier_key)} className="w-fit text-sm text-muted-foreground underline underline-offset-4">
            {invoice.supplier_name}
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">Sin proveedor</p>
        )}
      </div>

      {photos.length > 0 ? (
        <section className="flex flex-col gap-2">
          <div className={photos.length > 1 ? "grid grid-cols-2 gap-2" : "flex"}>
            {photos.map((url, n) => (
              <a key={url} href={url} target="_blank" rel="noopener noreferrer" aria-label={`Abrir la foto ${n + 1} de la factura`} className="w-full overflow-hidden rounded-[10px] border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived URL */}
                <img src={url} alt={`Foto ${n + 1} de la factura`} className="max-h-80 w-full object-contain" />
              </a>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Toca la foto para verla completa.</p>
        </section>
      ) : (
        <p className="rounded-[10px] border p-4 text-sm text-muted-foreground">Esta factura se leyó antes de que guardáramos las fotos, o su foto no se pudo guardar.</p>
      )}

      {block("Datos de la compra", PURCHASE_FIELDS)}
      {block("Garantía y devoluciones", TERMS_FIELDS)}

      {invoice.lines.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-[10px] border p-4">
          <h2 className="text-base font-semibold">Productos ({invoice.lines.length})</h2>
          <ul className="flex flex-col divide-y">
            {invoice.lines.map((l, n) => (
              <li key={n} className="flex items-start justify-between gap-3 py-2 text-sm">
                <span className="flex min-w-0 flex-col">
                  <span className="break-words">{l.name ?? l.raw ?? "Sin nombre"}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {[l.quantity != null ? `${quantity.format(l.quantity)} ${l.pack ? plural(l.pack, l.quantity) : "und"}` : null, l.unit_cost != null ? `${money(l.unit_cost, currency, usdEur)} c/u` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {l.total != null ? <span className="shrink-0 font-medium tabular-nums">{money(l.total, currency, usdEur)}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {block("Datos del proveedor", SUPPLIER_FIELDS)}

      {invoice.raw_text ? (
        <details className="rounded-[10px] border p-4 text-sm">
          <summary className="cursor-pointer font-medium">Texto completo de la factura</summary>
          <p className="whitespace-pre-line break-words pt-2 text-xs text-muted-foreground">{invoice.raw_text}</p>
        </details>
      ) : null}

      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">La AI leyó estos datos de la foto. Compáralos con ella antes de reclamar.</p>
        <Button asChild className="w-full">
          <Link href={editHref}>
            <Pencil className="size-4" />
            Corregir datos
          </Link>
        </Button>
        <Button type="button" variant="outline" className="w-full text-destructive" disabled={busy} onClick={() => setAsking(true)}>
          <Trash2 className="size-4" />
          Eliminar factura
        </Button>
      </div>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar esta factura?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borran su foto y sus datos, y no se pueden recuperar. Tus productos y tu inventario no cambian.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>Eliminar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
