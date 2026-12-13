import { CatalogEntryCard } from "@/components/dashboard/catalog-entry-card";
import { MORADO_PROMOCIONES, PromocionesIcon } from "@/components/icons/promociones";

// «PROMOCIONES», beside «Pedidos» in Catálogo. Owner's request of 2026-12-11: «crea la card
// promociones, al lado de pedidos, y elimina la opción promociones desde el menú en el botón
// more». It replaces that menu item as the owner's way into the promotions list.
//
// THE COUNT is what is running today: «Activa» and «Extendida» both still discount, so both
// count. A scheduled one does not yet. The frame draws «1 Activa»; at zero the line says
// «Ninguna activa», which the frame does not draw (said to the owner).
export function PromotionsCard({ running }: { running: number }) {
  return (
    <CatalogEntryCard
      href="/productos/promociones"
      icon={<PromocionesIcon className="size-8 shrink-0" style={{ color: MORADO_PROMOCIONES }} />}
      title="Promociones"
      subtitle={running === 0 ? "Ninguna activa" : `${running} ${running === 1 ? "Activa" : "Activas"}`}
    />
  );
}
