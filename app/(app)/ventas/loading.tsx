import { Skeleton } from "@/components/ui/skeleton";
import { CardSkeleton, ScreenLoading } from "@/components/dashboard/screen-loading";

// Skeleton only, from this page's own layout. NO FIGMA FRAME YET: it needs one (and its
// Drive document) before it goes to production. Why loading.tsx exists at all, and what
// it must not add (no app header), is in components/dashboard/screen-loading.tsx.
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
