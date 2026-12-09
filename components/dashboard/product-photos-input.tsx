"use client";

import { useRef, useState } from "react";
import { Camera, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { useIsMobile } from "@/hooks/use-mobile";
import { createClient } from "@/lib/supabase/client";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { MAX_PLAN_PRODUCT_PHOTOS, isPhotoHiddenFromCustomer } from "@/lib/products/photos";
import { uploadProductPhoto } from "@/lib/products/upload-photo";
import { MaxPlanNotice } from "@/components/dashboard/max-plan-notice";
import { HiddenProductPhoto, PHOTOS_MAX_NOTICE_TITLE } from "@/components/dashboard/hidden-product-photo";

// THE PRODUCT'S PHOTOS, THE FIRST ONE IS THE COVER, UP TO THE PLAN'S CAP (`cap`): 5 with
// Max, 1 with Pro, Free or the trial. Owner's decision of 2026-12-02, built 2026-12-03
// (migration 235). Before: 2 for everyone from 2026-11-15, 5 from CT-171 (frames
// `2119:21556` and `2119:21629`, approved 2026-11-12: «Sí, la primera foto es la
// portada»).
//
// `value[0]` is saved to `products.photo_path` -- the cover every other screen already
// shows -- and the rest to `product_photos` (migration 204). Removing the cover promotes
// the next photo, so a product with photos never ends up with an empty cover.
//
// BELOW MAX, «AGREGAR» AND «FOTO» NEVER DISAPPEAR: at the cap they open the Max notice
// instead of the gallery or the camera. Owner's decision of 2026-12-03 («Siguen y abren el
// aviso»): hiding them, as the cap of two did, would leave a Pro shopkeeper no way to
// learn that more photos exist. Choosing several at once with room for fewer uploads the
// ones that fit and then shows the notice, instead of «Solo cabía 1 foto más». With Max at
// its 5 they hide as before: there is no plan above to offer.
//
// A PRODUCT OVER ITS CAP KEEPS ITS PHOTOS. `value` may arrive with more than `cap` -- from
// the cap of five before 2026-11-15, or from Max before going down to Pro: they are all
// drawn, all removable, and nothing is cut on the way in or out. Owner's decisions of
// 2026-11-15 («dejárselas») and 2026-12-02 («las conservan»). See
// `LEGACY_MAX_PRODUCT_PHOTOS` in `lib/products/photos.ts` for why nothing is trimmed.
// Since 2026-12-09 the ones over the cap are drawn BLURRED, with a lock, because the
// customer no longer sees them (migration 245); tapping one opens the Max notice. The
// sentence under them used to say «Este producto conserva sus N fotos.», true but silent
// about the customer; it now says what the customer sees (owner, 2026-12-09: «cliente solo
// ve la portada y el dueño ve blurred las otras»).
//
// NO REORDERING. The frame does not draw it; to change the cover the shopkeeper removes
// the first photo. Said here so it reads as a decision and not as something forgotten.
//
// UPLOADS GO TO THE OWNER'S OWN FOLDER, one by one, exactly as the single-photo input did
// (`product-photo-input.tsx`): the storage policy checks the folder, and the server
// checks it again with `ownPhotoPath` before writing any path.
// «Agregar» and «Foto» are the same tile: one class list, so they cannot drift apart.
const TILE =
  "flex size-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed text-muted-foreground disabled:opacity-50";

export function ProductPhotosInput({
  ownerId,
  value,
  onChange,
  cap,
  disabled,
}: {
  ownerId: string;
  value: string[];
  onChange: (paths: string[]) => void;
  // The plan's cap (migration 235, read by `readProductPhotoCap`). The save checks it again.
  cap: number;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const [uploading, setUploading] = useState(false);
  const [avisoMax, setAvisoMax] = useState(false);
  const lleno = value.length >= cap;
  // More photos than the plan allows today: kept from a higher cap.
  const sobreElTope = value.length > cap;
  // Below Max there is a plan to offer, so the tiles stay and the notice can open.
  const bajoMax = cap < MAX_PLAN_PRODUCT_PHOTOS;
  // The tiles show while there is room, and always below Max.
  const conCasillas = !lleno || bajoMax;

  // A tile at the cap opens the notice; with room it opens the picker it always opened.
  function alTocar(input: HTMLInputElement | null) {
    if (lleno) setAvisoMax(true);
    else input?.click();
  }

  async function handleFiles(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const caben = cap - value.length;
    // NO ROOM, NOTHING GOES UP. The tiles open the notice when full, but the gallery input
    // stays mounted; and over the cap `caben` is negative, where `slice(0, caben)` would
    // not mean "none" but "all except the last ones".
    if (caben <= 0) {
      if (bajoMax) setAvisoMax(true);
      return;
    }
    // MORE FILES THAN ROOM: the first ones that fit go up, and the shopkeeper is told why
    // the rest did not. Below Max, the notice says it (owner, 2026-12-03); on Max, which
    // has no plan above, the sentence of before. Silently dropping the rest would leave
    // them wondering where their photos went.
    const sobran = files.length > caben;
    if (sobran && !bajoMax) {
      toast.message(
        caben === 1
          ? "Solo cabía 1 foto más. Subimos la primera."
          : `Solo cabían ${caben} fotos más. Subimos las primeras ${caben}.`,
      );
    }
    setUploading(true);
    const subidas: string[] = [];
    try {
      const supabase = createClient();
      for (const file of files.slice(0, caben)) {
        // The photo and its 400px thumbnail; see `uploadProductPhoto` for why a
        // thumbnail that fails does not fail the photo.
        subidas.push(await uploadProductPhoto(supabase, ownerId, file));
      }
    } catch (error) {
      console.error("[ProductPhotosInput] upload:", error);
      toast.error("No pudimos subir una de las fotos. Intenta de nuevo.");
    } finally {
      // What did go up is kept even if a later file failed. No slice: at most `caben`
      // files went up, so the list cannot pass the cap from here.
      if (subidas.length) onChange([...value, ...subidas]);
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
      if (cameraInputRef.current) cameraInputRef.current.value = "";
      // After the upload, not before: the notice would cover the spinner of the photo
      // that is still going up.
      if (sobran && bajoMax) setAvisoMax(true);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Fotos (opcional)</span>
        {/* «4/1» would read as a mistake, so a product over the cap shows its count alone. */}
        <span className="text-xs text-muted-foreground">
          {sobreElTope ? `${value.length} fotos` : `${value.length}/${cap}`}
        </span>
      </div>

      {/* 4px AND NOT 6px BETWEEN THUMBNAILS: five 64px photos plus four 6px gaps are 344px,
          one more than the 343px a 375px phone leaves, so the fifth wrapped to a second row.
          Measured 2026-11-12 on the capture; the frame draws one row. Still true for a
          product that kept five photos from before the cap of two. */}
      <div className="flex flex-wrap gap-1">
        {value.map((path, i) => (
          <div key={path} className="relative size-16 shrink-0">
            {isPhotoHiddenFromCustomer(i, cap) ? (
              <HiddenProductPhoto label={`Foto ${i + 1}: tu cliente no la ve. Ver el plan Max`}>
                <ProductThumbnail path={path} alt="" width={64} height={64} className="size-16" />
              </HiddenProductPhoto>
            ) : (
              <ProductThumbnail
                path={path}
                alt={i === 0 ? "Portada del producto" : `Foto ${i + 1} del producto`}
                width={64}
                height={64}
                className="size-16 rounded-lg border"
              />
            )}
            {i === 0 ? (
              <span className="absolute bottom-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
                Portada
              </span>
            ) : null}
            <button
              type="button"
              aria-label={i === 0 ? "Quitar la portada" : `Quitar la foto ${i + 1}`}
              disabled={disabled || uploading}
              onClick={() => onChange(value.filter((p) => p !== path))}
              className="absolute right-1 top-1 z-10 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}

        {conCasillas ? (
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => alTocar(inputRef.current)}
            className={TILE}
          >
            {uploading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <>
                <Plus className="size-5" />
                <span className="text-[10px]">Agregar</span>
              </>
            )}
          </button>
        ) : null}

        {/* «TOMAR FOTO», PUT BACK ON 2026-11-15 AT THE OWNER'S REQUEST. The single-photo
            input this component replaced in v0.6.0 (`product-photo-input.tsx`) had it,
            and the replacement dropped it without anyone deciding to: «Se eliminó la
            opción de tomar foto del producto, al crear un producto, se debe volver a
            incluir». It is also what led to his rule that nothing existing is removed
            unless he asks.

            A TILE NEXT TO «AGREGAR», labelled «Foto» with a camera: owner's request of
            2026-11-15, the same day, with a capture of the first version (a full-width
            outline button under the thumbnails) and an arrow pointing beside «Agregar».
            Below Max the row holds one photo, «Agregar» and «Foto» (more only for a product
            kept over its cap). On Max with four photos it holds six 64px tiles: 384px with
            the gaps, more than the 343px of a 375px phone, so «Foto» wraps to a second row
            until the fifth photo hides both. Accepted: a wrapped tile still works.

            A SECOND INPUT, NOT THE ONE BELOW, because `multiple` is what hides the
            camera: Android's picker drops «Cámara» from the list when several files may
            be chosen. `capture="environment"` opens the rear camera straight away, and a
            capture returns exactly one image, so this input has no `multiple`.

            PHONES ONLY, as before: a desktop browser ignores `capture` and would open the
            same file dialog as «Agregar», which reads as a broken button. */}
        {isMobile && conCasillas ? (
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => alTocar(cameraInputRef.current)}
            className={TILE}
          >
            {uploading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <>
                <Camera className="size-5" />
                <span className="text-[10px]">Foto</span>
              </>
            )}
          </button>
        ) : null}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => handleFiles(e.target.files)}
      />
      {isMobile && !lleno ? (
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(e) => handleFiles(e.target.files)}
        />
      ) : null}

      {/* THE SENTENCES, owner's decision of 2026-12-03 («Con la invitación a Max»). Below
          Max: the cover and the invitation, or, over the cap, only that the photos are
          kept -- the old «quita fotos hasta que quede 1» stops making sense when 1 is
          already the cap. Max: the sentences of before, with its 5. */}
      <p className="text-xs text-muted-foreground">
        {sobreElTope
          ? `Tu cliente solo ve la portada. Con el plan Max vuelve a ver las ${value.length}.`
          : bajoMax
            ? `Es la portada de tu catálogo. Con el plan Max puedes subir hasta ${MAX_PLAN_PRODUCT_PHOTOS}.`
            : lleno
              ? `Llegaste al máximo de ${cap} fotos. Quita una para agregar otra.`
              : `La primera es la portada de tu catálogo. Puedes subir hasta ${cap}.`}
      </p>

      <MaxPlanNotice
        open={avisoMax}
        onOpenChange={setAvisoMax}
        title={PHOTOS_MAX_NOTICE_TITLE}
        feature="photos"
      />
    </div>
  );
}
