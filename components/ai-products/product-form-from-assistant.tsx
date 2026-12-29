"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { ProductoFlujo, type ProductPrefill } from "@/components/dashboard/producto-flujo";
import { uploadProductPhoto } from "@/lib/products/upload-photo";
import { productoCreadoEnLaVenta } from "@/app/(app)/asistente/actions";

type FormProps = Omit<ComponentProps<typeof ProductoFlujo>, "prefill" | "exitHref" | "exitLabel" | "onCreated" | "source">;

// «CREAR PRODUCTO» OPENED FROM THE SALES CHAT (V6, frame `2874:42986`, built 2026-12-29), at
// `/productos/nuevo?desde=asistente&venta=<draft>&linea=<n>`. The same form as every other door
// (nothing it does is lost here), filled from the card by the page (`formularioDesdeLaVenta`).
//
// ON SAVE, THE PRODUCT ENTERS THE SALE before the chat is drawn again: `productoCreadoEnLaVenta` is
// waited for (the form awaits `onCreated`), then the form goes back to the chat, where the card now
// has it. The arrow and the phone's back button go back to the chat too (CLAUDE.md, «VOLVER
// REGRESA A DONDE SE ENTRÓ»).
//
// THE PHOTO is copied from the chat into the product's own bucket, through the same
// `uploadProductPhoto` every door uses, before the form mounts; in the photos step it can be
// removed or replaced like any other (the «Crear con AI» decision of 2026-12-13). If it cannot be
// copied, the form opens without it and says so.
export function ProductFormFromAssistant({
  prefill,
  photoUrl,
  draftId,
  linea,
  ...props
}: FormProps & { prefill: Omit<ProductPrefill, "photoPath">; photoUrl: string | null; draftId: string; linea: number }) {
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [photoReady, setPhotoReady] = useState(!photoUrl);

  useEffect(() => {
    if (!photoUrl) return;
    let cancelled = false;
    fetch(photoUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.blob();
      })
      .then((blob) => uploadProductPhoto(props.ownerId, new File([blob], "foto.jpg", { type: blob.type || "image/jpeg" })))
      .then((path) => {
        if (!cancelled) setPhotoPath(path);
      })
      .catch((e) => {
        console.error("[ProductFormFromAssistant] photo:", e);
        if (!cancelled) toast.error("No pudimos copiar la foto del chat. Puedes agregarla en el paso de fotos.");
      })
      .finally(() => {
        if (!cancelled) setPhotoReady(true);
      });
    return () => {
      cancelled = true;
    };
    // Once per opened form: re-running would upload the same photo twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoUrl]);

  if (!photoReady) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Preparando la foto del producto...
      </div>
    );
  }

  return (
    <ProductoFlujo
      {...props}
      prefill={{ ...prefill, photoPath }}
      source="assistant"
      exitHref="/asistente"
      exitLabel="Volver al asistente"
      onCreated={async (productId) => {
        if (!productId) return;
        const r = await productoCreadoEnLaVenta(draftId, linea, productId);
        if (!r.ok) toast.warning("El producto quedó en tu inventario. Si no ves la venta, escríbemela otra vez.");
      }}
    />
  );
}
