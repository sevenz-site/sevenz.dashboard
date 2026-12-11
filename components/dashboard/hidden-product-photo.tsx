"use client";

import { useState, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { MAX_PLAN_PRICE, MaxPlanNotice } from "@/components/dashboard/max-plan-notice";
import { MAX_PLAN_PRODUCT_PHOTOS } from "@/lib/products/photos";

// The Max notice's title for photos. One string for every door that opens it -- «Agregar»,
// «Foto» and a hidden photo -- so the price cannot drift between them.
export const PHOTOS_MAX_NOTICE_TITLE = `Hasta ${MAX_PLAN_PRODUCT_PHOTOS} fotos con el plan Max, de ${MAX_PLAN_PRICE} al mes`;

// A PHOTO THE CUSTOMER DOES NOT SEE, AS THE OWNER SEES IT: blurred, with a lock, and tapping
// it opens the Max notice. Owner's decisions of 2026-12-09: «el resto de fotos se ven
// blurred y el cliente solo puede ver 1 foto», then «Borrosa y un candado» and «Abre el
// aviso de Max». The lock is there because blur alone reads as a bad photo, and an owner who
// deletes it loses a photo Max would have given back.
//
// WHICH PHOTOS: the ones `isPhotoHiddenFromCustomer` picks, the same rule the database uses
// to leave them out of the customer's gallery (migration 245). This component only draws.
//
// ONE COMPONENT FOR THE TWO SCREENS THAT SHOW EXTRA PHOTOS: the photos step
// (`product-photos-input.tsx`) and the «Verifica» summary (`producto-flujo.tsx`). The image
// comes in as `children`, so each screen keeps the image component it already used.
//
// THE REMOVE BUTTON IS NOT HERE ON PURPOSE. The photos step draws its own on top, as on
// every other photo; a hidden photo can still be removed (owner's rule: nothing that
// existed is taken away).
export function HiddenProductPhoto({ children, label }: { children: ReactNode; label: string }) {
  const [avisoMax, setAvisoMax] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => setAvisoMax(true)}
        className="relative block size-16 shrink-0 overflow-hidden rounded-lg border"
      >
        {/* The blur on a wrapper, clipped by the button: on the image itself it bleeds past
            the rounded corners. */}
        <span aria-hidden className="block size-full blur-[6px]">
          {children}
        </span>
        <span aria-hidden className="absolute inset-0 flex items-center justify-center bg-black/25">
          <Lock className="size-5 text-white" />
        </span>
      </button>
      <MaxPlanNotice open={avisoMax} onOpenChange={setAvisoMax} title={PHOTOS_MAX_NOTICE_TITLE} feature="photos" />
    </>
  );
}
