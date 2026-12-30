"use client";

// «LE DEBES» AND «YA LE PAGASTE» IN A SUPPLIER'S PAGE (MS-58, V9). Frames «V9 · Leonardo · lo que le
// debes · teléfono» (`2900:29491`) and «V9 · Leonardo · Marcar pagado · teléfono» (`2900:30185`),
// section «Cuentas por pagar al proveedor · V9 y V16 · MS-58 (2026-12-30)», approved by the owner
// that day («Aprobados, construye»).
//
// A debt is what he said he still owed a colleague at a sale from the assistant («Le debo $40,00»).
// «Marcar pagado» asks first: it is the only thing that moves a debt, and nothing undoes it from
// here. Only the owner sees the button; the database says the same (migration 311).
//
// NOT IN THE FRAMES: two books. The total reads «$80,00 y €20,00», never a sum (the app's rule).

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { marcarDeudaPagada } from "@/app/(app)/proveedores/actions";
import { formatPriceAmount } from "@/lib/products/price";
import { deQueVenta, fechaCorta, laVenta, textoDeDeuda, totalesPendientes, type DeudaConProveedor } from "@/lib/suppliers/debt";
import { cn } from "@/lib/utils";

const BOTON = "rounded-lg border border-[#272727] bg-white px-3 py-1.5 text-center text-sm font-medium text-[#272727] disabled:opacity-50";

export function SupplierDebts({
  supplierName,
  deudas,
  zona,
  puedeMarcar,
}: {
  supplierName: string;
  deudas: DeudaConProveedor[];
  zona: string;
  puedeMarcar: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const [abierta, setAbierta] = useState<DeudaConProveedor | null>(null);
  const [trabajando, start] = useTransition();
  const pendientes = deudas.filter((d) => !d.paidAt);
  const pagadas = deudas.filter((d) => d.paidAt);
  if (!deudas.length) return null;
  const ventas = new Set(pendientes.map((d) => d.saleId)).size;
  const monto = (d: DeudaConProveedor) => formatPriceAmount(d.amount, d.currency, usdEur);

  function marcar(d: DeudaConProveedor) {
    start(async () => {
      const r = await marcarDeudaPagada(d.id);
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      setAbierta(null);
      router.refresh();
    });
  }

  return (
    <>
      {pendientes.length ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-base font-semibold">Le debes</h2>
              <span className="text-right text-base font-semibold">{textoDeDeuda(totalesPendientes(pendientes), usdEur)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {ventas === 1
                ? "De 1 venta con productos que te pasó. Márcala cuando le pagues."
                : `De ${ventas} ventas con productos que te pasó. Márcalas cuando le pagues.`}
            </p>
          </div>
          <ul className="flex flex-col gap-2">
            {pendientes.map((d) => (
              <li key={d.id} className="flex flex-col gap-2.5 rounded-[10px] border bg-white p-3">
                <Fila nombre={d.productName ?? "Producto"} detalle={deQueVenta(d, zona)} monto={monto(d)} />
                <div className="flex gap-2">
                  <Link href={d.href} className={BOTON}>
                    Ver venta
                  </Link>
                  {puedeMarcar ? (
                    <button type="button" className={BOTON} onClick={() => setAbierta(d)} aria-label={`Marcar pagado: ${d.productName ?? "producto"}, ${monto(d)}`}>
                      Marcar pagado
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {pagadas.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">Ya le pagaste ({pagadas.length})</h2>
          <ul className="flex flex-col gap-2">
            {pagadas.map((d) => (
              <li key={d.id} className="rounded-[10px] border bg-white p-3">
                <Fila
                  gris
                  nombre={d.productName ?? "Producto"}
                  detalle={`Venta del ${fechaCorta(d.saleAt, zona)} · pagado el ${fechaCorta(d.paidAt!, zona)}`}
                  monto={monto(d)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Sheet open={abierta !== null} onOpenChange={(v) => !v && !trabajando && setAbierta(null)}>
        <SheetContent side="bottom" className="rounded-t-2xl md:mx-auto md:max-w-[560px]">
          {abierta ? (
            <div className="flex flex-col gap-4 px-4 pt-6 pb-4">
              <SheetHeader className="gap-1 p-0 text-left">
                <SheetTitle className="text-lg font-semibold">
                  ¿Ya le pagaste {monto(abierta)} a {supplierName}?
                </SheetTitle>
                <SheetDescription className="text-sm text-muted-foreground">
                  Por {abierta.productName ?? "este producto"}, de {laVenta(abierta, zona)}. Deja de salir en «Le debes» y pasa a «Ya le pagaste».
                </SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={trabajando}
                  onClick={() => marcar(abierta)}
                  className="flex h-11 items-center justify-center gap-2 rounded-lg bg-[#272727] px-4 text-base font-semibold text-white disabled:opacity-50"
                >
                  {trabajando ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                  Sí, ya le pagué
                </button>
                <button type="button" disabled={trabajando} onClick={() => setAbierta(null)} className={cn(BOTON, "h-11 text-base")}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}

function Fila({ nombre, detalle, monto, gris }: { nombre: string; detalle: string; monto: string; gris?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("text-sm font-semibold", gris && "text-muted-foreground")}>{nombre}</span>
        <span className="text-xs text-muted-foreground">{detalle}</span>
      </div>
      <span className={cn("shrink-0 text-sm font-medium", gris && "text-muted-foreground")}>{monto}</span>
    </div>
  );
}
