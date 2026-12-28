"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { ProductoFlujo, type ProductPrefill } from "@/components/dashboard/producto-flujo";
import { useCreateWithAi } from "@/components/ai-products/create-with-ai-provider";
import { uploadProductPhoto } from "@/lib/products/upload-photo";
import { recordFirstPurchase } from "@/app/(app)/productos/crear-con-ai/actions";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { registrationOf } from "@/lib/products/pack";
import { costToKeep, currencyQuestion } from "@/lib/products/pack-cost";
import { CREATE_WITH_AI_ROUTE } from "@/lib/products/routes";

type FormProps = Omit<ComponentProps<typeof ProductoFlujo>, "prefill" | "exitHref" | "exitLabel" | "onCreated">;

// «CREAR PRODUCTO», OPENED FROM A LINE OF «CREAR CON AI» (`/productos/nuevo?desde=ai`).
//
// It fills the form with what was read and sends the owner back to the list when he saves
// or goes back (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»).
//
// THE PHOTO OF A PRODUCT BECOMES ITS FIRST PHOTO, owner's decision of 2026-12-13: «Sí, queda
// como foto, pero en ese mismo paso el usuario puede reemplazarla por otra foto». It is
// uploaded here, before the form mounts, through the same `uploadProductPhoto` every other
// door uses; in the photos step he can remove it and add another, as with any photo. A photo
// of an INVOICE never becomes a product photo.
//
// A COST WITH NO VISIBLE CURRENCY IS NOT FILLED IN. The form would put it in the currency of
// the last product, and «15» read off a bolívar invoice would become $15 without a word. The
// list already says «No se ve en qué moneda están los costos».
//
// NO PENDING LINE (a reload, or the address typed by hand): back to the list, which says what
// is left; the reading lives in memory only.
export function ProductFormFromAi(props: FormProps) {
  const router = useRouter();
  const usdEur = useUsdEurDecimals();
  const { jobs, pending, outcomes, packs, costCurrency, setOutcome, setPending } = useCreateWithAi();
  const job = pending ? jobs.find((j) => j.id === pending.jobId) : undefined;
  const line = job?.response?.reading.productos.find((l) => l.id === pending?.lineId);
  const isProductPhoto = job?.response?.reading.tipo === "producto";

  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [photoReady, setPhotoReady] = useState(!isProductPhoto);

  useEffect(() => {
    // Already created: the phone's back or forward button reached the form again, and saving would
    // duplicate it (same guard as `ProductFormFromSheet`).
    if (!job || !line || outcomes[line.id]) {
      router.replace(CREATE_WITH_AI_ROUTE);
      return;
    }
    if (!isProductPhoto) return;
    let cancelled = false;
    uploadProductPhoto(props.ownerId, job.file)
      .then((path) => {
        if (!cancelled) setPhotoPath(path);
      })
      .catch((e) => {
        console.error("[ProductFormFromAi] photo upload:", e);
        if (!cancelled) toast.error("No pudimos subir la foto del producto. Puedes agregarla en el paso de fotos.");
      })
      .finally(() => {
        if (!cancelled) setPhotoReady(true);
      });
    return () => {
      cancelled = true;
    };
    // Once per opened line: re-running would upload the same photo twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, line?.id]);

  if (!job || !line || outcomes[line.id] || !photoReady) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {isProductPhoto ? "Preparando la foto del producto..." : "Abriendo el producto..."}
      </div>
    );
  }

  // BY PACK OR BY UNIT, AND IN THE CURRENCY HE CHOSE for this invoice (owner, 2026-12-27). The list
  // does not open this form until both are answered; if an answer were missing, the figures of the
  // pack are left out rather than guessed.
  const { option } = currencyQuestion(job.response!, costCurrency[job.id]);
  const entry = registrationOf(line, packs[line.id] ?? null);
  const prefill: ProductPrefill = {
    name: entry?.name ?? line.nombre,
    stock: entry?.quantity ?? null,
    cost: costToKeep(line, entry, option, usdEur),
    costCurrency: option?.currency ?? null,
    supplier: job.response!.reading.proveedor.nombre,
    photoPath,
  };

  return (
    <ProductoFlujo
      {...props}
      prefill={prefill}
      source="photo"
      exitHref={CREATE_WITH_AI_ROUTE}
      exitLabel="Volver a lo leído"
      onCreated={(productId) => {
        // Its first purchase, for «Compras» (owner, 2026-12-27). Not waited for: the product is saved.
        if (productId && !isProductPhoto) {
          const r = job.response!;
          void recordFirstPurchase({
            productId,
            quantity: entry?.quantity ?? null,
            invoiceId: r.invoiceId,
            supplierName: r.reading.proveedor.nombre,
            documentNumber: r.reading.comprobante.numero,
            documentDate: r.reading.comprobante.fecha,
            currency: r.reading.comprobante.moneda,
            unitCost: entry?.cost == null ? null : Math.round(entry.cost * 10_000) / 10_000,
            rawText: line.texto_crudo,
          }).catch((e) => console.error("[ProductFormFromAi] first purchase:", e));
        }
        setOutcome(line.id, { status: "created", productId });
        setPending(null);
      }}
    />
  );
}
