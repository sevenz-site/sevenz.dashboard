import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// While the screen is read, the sheet is already up: without this the tap seemed to do nothing for
// the second or two the server takes (the screens' own `loading.tsx` do not apply here).
export default function CargandoLaHoja() {
  return (
    <HojaDelChat>
      <div className="space-y-3" aria-busy="true" aria-label="Cargando">
        <div className="h-6 w-1/2 animate-pulse rounded bg-muted" />
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
      </div>
    </HojaDelChat>
  );
}
