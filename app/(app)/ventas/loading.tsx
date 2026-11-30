import { Skeleton } from "@/components/ui/skeleton";
import { CardSkeleton, ScreenLoading } from "@/components/dashboard/screen-loading";

// Skeleton only, from this page's own layout. Its frames are 4 (375) and 8 (1280) of the
// v0.15.0 section in Figma (node 2349-21042), and it is in the release's Drive document
// «Escaneo-abriendo-la-venta-final». Why loading.tsx exists at all, and what it must not
// add (no app header), is in components/dashboard/screen-loading.tsx.
//
// WHAT IT COSTS, measured in the v0.15.0 checklist: with a loading.tsx Next answers 200 and
// streams the skeleton before the page decides, so `notFound()` in /ventas/[saleId] can no
// longer send a 404. An unknown or foreign sale answers 200, marked `noindex`, with the
// not-found screen and nothing of the sale: the same as /clients/[id] and /productos/[id].
// `qa:venta-resumen` rows 7 and 8 judge by that, not by the status.
//
// WHY THIS ONE (owner's report of 2026-11-28): after «Guardar y vender» on a product created
// from a scan, the sheet closed and Inicio stayed on screen for seconds while /ventas/nueva
// loaded, «da la sensación de que la app no sirve». /ventas had no loading.tsx, so Next kept
// the previous page until the whole new one arrived. The same wait hit every other way into
// a sale from Inicio («Registrar» › «Fiado o venta», the scanner's «Vender»).
//
// Covers /ventas/nueva and /ventas/[saleId], both drawn in the sale's centred column
// (`max-w-md`): the back row, the title and its step, and the first block.
export default function Loading() {
  return (
    <ScreenLoading className="mx-auto w-full max-w-md">
      <div aria-hidden className="-mx-4 -mt-4 flex items-center border-b px-4 py-3">
        <Skeleton className="size-9" />
      </div>
      <Skeleton aria-hidden className="h-8 w-44" />
      <Skeleton aria-hidden className="h-4 w-28" />
      <Skeleton aria-hidden className="h-1 w-full rounded-full" />
      <Skeleton aria-hidden className="h-10 w-full rounded-lg" />
      <CardSkeleton className="h-24" />
    </ScreenLoading>
  );
}
