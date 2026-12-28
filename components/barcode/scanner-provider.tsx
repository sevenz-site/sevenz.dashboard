"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { origenDeLaPantalla, productHref } from "@/lib/product-origin";
import { ArrowUpRight, Eye, Loader2, PackagePlus, Pencil, RotateCcw, ScanBarcode, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { CameraOverlay } from "@/components/barcode/camera-overlay";
import { useGunGuard } from "@/components/barcode/use-gun-guard";
import { QuickProductSheet } from "@/components/dashboard/quick-product-sheet";
import { OpeningScreen } from "@/components/dashboard/opening-screen";
import { productoPorCodigo, restoreProduct, type CodeLookup } from "@/app/(app)/productos/actions";
import { monedasDelNegocio, productoParaVentaPorId } from "@/app/(app)/ventas/actions";
import { gunOpensSheetsOn } from "@/lib/barcodes/routes";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { StockBadge } from "@/components/stock-badge";
import { formatBsHoy } from "@/lib/exchange-rate/format";
import { formatPriceAmount, priceIn, type PriceCurrency } from "@/lib/products/price";
import { track } from "@/lib/mixpanel";

// THE SCANNER, FOR THE WHOLE APP (CT-182). Frames 3 to 9, 14 and 15 of «Propuesta · Escáner
// de códigos: el flujo completo», approved by the owner on 2026-11-23.
//
// Three things live here, and one of them does not depend on the switch:
//   1. THE GUN GUARD, always on (owner's decision of 2026-11-23). A burst never lands in a
//      field and its Enter never submits a form, whether the business works with codes or
//      not -- the worst case is a code saved as the amount of a payment.
//   2. THE CAMERA: the floating button and the product forms open it through `openCamera`.
//   3. THE SHEETS of a scan made outside a sale: found, new code, in the bin. On a phone a
//      bottom sheet, on a computer a dialog (frames 14 and 15), with the same content.
//
// A SALE IN PROGRESS TAKES ITS OWN SCANS: it registers a handler and every code goes into
// its cart (continuous mode), never to these sheets.

type SaleHandler = (code: string) => void;

type ScannerContext = {
  enabled: boolean;
  /** Opens the full-screen camera. With a callback, the code goes there (a form's field);
   *  without one, it goes to the sheets below. */
  openCamera: (onCode?: (code: string) => void) => void;
  /** A sale registers itself while mounted; returns the unregister function. */
  registerSaleHandler: (handler: SaleHandler) => () => void;
};

const Ctx = createContext<ScannerContext>({
  enabled: false,
  openCamera: () => undefined,
  registerSaleHandler: () => () => undefined,
});

export function useBarcodeScanner() {
  return useContext(Ctx);
}

// What the product card of a sheet shows (frames 6 and 9): the same card for a product
// found and for one in the bin, the second dimmed.
type Card = {
  name: string;
  photoPath: string | null;
  price: string | null;
  bs: string | null;
  // `products.stock_opening`; null when nobody counts it. Drawn by `StockBadge`.
  stock: number | null;
};

type Found = Card & { code: string; productId: string };

type Panel =
  | { kind: "loading"; code: string }
  | { kind: "found"; data: Found }
  // `fromCatalog`: scanned on the Catálogo screen (frames 50 to 53, approved 2026-11-29).
  | { kind: "new"; code: string; fromCatalog: boolean }
  | { kind: "trashed"; code: string; productId: string; name: string; card: Card | null };

// The card from the same function the sale prices with, so the sheet and the cart can
// never quote two prices for one product. Null when it cannot be read: the sheet then
// shows the name alone rather than nothing.
async function loadCard(productId: string, fallbackName: string, usdEur: UsdEurDecimals, incluirPapelera = false): Promise<Card | null> {
  const p = await productoParaVentaPorId(productId, { incluirPapelera }).catch(() => null);
  const producto = p?.productos[0];
  if (!producto) return null;
  const retail = producto.producto.retail ?? producto.producto.wholesale ?? null;
  const bs =
    retail && p?.rates && retail.base !== "VES"
      ? priceIn("VES", { amount: retail.price, currency: retail.base }, p.rates, usdEur).amount
      : null;
  return {
    name: producto.name ?? fallbackName,
    photoPath: producto.photoPath ?? null,
    price: retail ? formatPriceAmount(retail.price, retail.base, usdEur) : null,
    bs: bs != null ? formatBsHoy(bs) : null,
    stock: producto.stock,
  };
}

export function BarcodeScannerProvider({
  enabled,
  ownerId,
  lowStockThreshold,
  children,
}: {
  enabled: boolean;
  ownerId: string;
  // `owners.low_stock_threshold`, for the card's `StockBadge`.
  lowStockThreshold: number;
  children: ReactNode;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const [camera, setCamera] = useState<{ onCode?: (code: string) => void } | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [creating, setCreating] = useState<{ code: string; monedas: PriceCurrency[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const saleHandlers = useRef<SaleHandler[]>([]);
  // Where the scan happened, read by `lookup` (a stable callback) once the code resolves.
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);
  // «ABRIENDO…» WHILE A SCAN'S DESTINATION LOADS (owner's report of 2026-11-28). Set in the same
  // render that closes the panel or the sheet, cleared once the destination route has the
  // screen. See `components/dashboard/opening-screen.tsx` for why a loading.tsx alone did not do.
  const [abriendo, setAbriendo] = useState<{ texto: string; destino: string } | null>(null);
  useEffect(() => {
    if (!abriendo) return;
    if (pathname === abriendo.destino || pathname.startsWith(`${abriendo.destino}/`)) {
      setAbriendo(null);
      return;
    }
    // A navigation that never lands (no connection) must not leave the app locked behind it.
    const t = window.setTimeout(() => setAbriendo(null), 30_000);
    return () => window.clearTimeout(t);
  }, [abriendo, pathname]);

  const lookup = useCallback(async (code: string, source: "camera" | "gun") => {
    setPanel({ kind: "loading", code });
    const r: CodeLookup = await productoPorCodigo(code);
    // «¿El escáner encuentra lo que se escanea, o la mayoría son códigos nuevos?» -- CT-182,
    // 2026-11-23. Mostly new means catalogues are not getting codes and the field needs
    // more weight; mostly found means the scanner is doing its job. A browser event, so
    // a floor. Filed under the owner.
    track("Barcode Scanned", { source, surface: "home", result: r.status });
    if (r.status === "found") {
      const card = await loadCard(r.productId, r.name, usdEur);
      setPanel({
        kind: "found",
        data: { code: r.code, productId: r.productId, ...(card ?? { name: r.name, photoPath: null, price: null, bs: null, stock: null }) },
      });
    } else if (r.status === "not_found") setPanel({ kind: "new", code: r.code, fromCatalog: pathRef.current === "/productos" });
    else if (r.status === "trashed") {
      const card = await loadCard(r.productId, r.name, usdEur, true);
      setPanel({ kind: "trashed", code: r.code, productId: r.productId, name: r.name, card });
    }
    else {
      setPanel(null);
      toast.error(r.status === "invalid" ? "Ese código no es válido." : "No pudimos buscar el código. Intenta de nuevo.");
    }
  }, [usdEur]);

  useGunGuard((code) => {
    const sale = saleHandlers.current.at(-1);
    if (sale) return sale(code);
    if (enabled && gunOpensSheetsOn(pathname) && !camera && !creating) void lookup(code, "gun");
  });

  const openCamera = useCallback((onCode?: (code: string) => void) => {
    setPanel(null);
    setCamera({ onCode });
  }, []);

  const registerSaleHandler = useCallback((handler: SaleHandler) => {
    saleHandlers.current.push(handler);
    return () => {
      saleHandlers.current = saleHandlers.current.filter((h) => h !== handler);
    };
  }, []);

  const value = useMemo(() => ({ enabled, openCamera, registerSaleHandler }), [enabled, openCamera, registerSaleHandler]);

  const go = (href: string) => {
    setPanel(null);
    setAbriendo({
      texto: href.startsWith("/ventas") ? "Abriendo la venta…" : "Abriendo el producto…",
      destino: href.split("?")[0],
    });
    router.push(href);
  };

  async function startCreating(code: string) {
    // The sale this sheet ends in, fetched ahead while the shopkeeper types.
    router.prefetch("/ventas/nueva");
    setBusy(true);
    const monedas = await monedasDelNegocio().catch(() => [] as PriceCurrency[]);
    setBusy(false);
    if (monedas.length === 0) {
      toast.error("No pudimos leer los datos de tu negocio. Intenta de nuevo.");
      return;
    }
    setPanel(null);
    setCreating({ code, monedas });
  }

  async function restoreAndSell(productId: string) {
    setBusy(true);
    const r = await restoreProduct(productId).catch(() => ({ error: "No pudimos restaurar el producto. Intenta de nuevo." }));
    setBusy(false);
    if (r.error) {
      toast.error(r.error);
      return;
    }
    go(`/ventas/nueva?producto=${productId}`);
  }

  const content = panel ? (
    <PanelContent
      panel={panel}
      isMobile={isMobile}
      threshold={lowStockThreshold}
      busy={busy}
      onClose={() => setPanel(null)}
      onSell={(id) => go(`/ventas/nueva?producto=${id}`)}
      onEdit={(id) => go(`/productos/${id}/editar`)}
      // VUELVE A LA PANTALLA DONDE SE ESCANEÓ, no al catálogo (encargo del dueño del
      // 2026-12-27). El escáner se monta una vez para toda la app, así que «de dónde
      // vino» es la pantalla que hay debajo: `lib/product-origin.ts` la pasa por una
      // tabla fija y lo que no reconoce cae en el catálogo, que es lo que hacía antes.
      onView={(id) => go(productHref(id, origenDeLaPantalla(pathname)))}
      onScanAgain={() => openCamera()}
      // FROM THE CATÁLOGO, the full «Crear producto» with the code already in (owner's request of
      // 2026-11-29: «redirigirá al flujo de crear el producto completo del catálogo solo cuando el
      // producto haya sido escaneado … desde la pantalla de "Catálogo"», frames 50 to 53). Anywhere
      // else the quick sheet and «Guardar y vender» stay as they were (frame 8, 2026-11-23).
      //
      // ANYWHERE ELSE, TWO DOORS since 2026-12-17 (owner: «se debe mostrar en componente sheet …
      // con opciones "Vender" y "Crear producto", si selecciona "Vender" abre el flujo de creación
      // del producto con hoja rápida y continúa con el flujo de venta, si selecciona "Crear
      // producto" abre el flujo de creación del producto del catálogo»). «Vender» is what the
      // single «Crear producto» did since 2026-11-23 (frame 8); «Crear producto» is now the
      // catalogue's full flow, as from the Catálogo. The Catálogo keeps its one door.
      onCreate={(code) => go(`/productos/nuevo?codigo=${encodeURIComponent(code)}`)}
      onCreateAndSell={(code) => void startCreating(code)}
      onRestore={(id) => void restoreAndSell(id)}
    />
  ) : null;

  return (
    <Ctx.Provider value={value}>
      {children}

      {camera ? (
        <CameraOverlay
          onClose={() => setCamera(null)}
          onCode={(code) => {
            const target = camera.onCode;
            setCamera(null);
            if (target) target(code);
            else void lookup(code, "camera");
          }}
        />
      ) : null}

      {/* A phone gets a bottom sheet, a computer a dialog: the same content either way. */}
      {isMobile ? (
        <Sheet open={panel !== null} onOpenChange={(o) => !o && setPanel(null)}>
          <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-xl" showCloseButton={false}>
            <SheetTitle className="sr-only">Resultado del escaneo</SheetTitle>
            {content}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={panel !== null} onOpenChange={(o) => !o && setPanel(null)}>
          <DialogContent className="max-w-md" showCloseButton={false}>
            <DialogTitle className="sr-only">Resultado del escaneo</DialogTitle>
            {content}
          </DialogContent>
        </Dialog>
      )}

      {/* MOUNTED ONLY WHILE CREATING, like the sale's own: Radix keeps a closed sheet in the
          DOM, and its state would reopen with the previous code. */}
      {creating ? (
        <QuickProductSheet
          open
          onOpenChange={(o) => !o && setCreating(null)}
          ownerId={ownerId}
          monedas={creating.monedas}
          codigos={[creating.code]}
          textoBoton="Guardar y vender"
          onCreado={(productId, cantidad) => {
            setCreating(null);
            // `creado=1`: its cart line gets «Editar», like one created inside the sale. Through
            // `go`, so «Abriendo la venta…» covers the screen in the same render the sheet closes.
            go(`/ventas/nueva?producto=${productId}&cantidad=${cantidad}&creado=1`);
          }}
        />
      ) : null}

      {abriendo ? <OpeningScreen text={abriendo.texto} /> : null}
    </Ctx.Provider>
  );
}

function OptionRow({ icon, label, onClick, disabled }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-14 w-full items-center gap-2 rounded-lg border border-border bg-background p-2.5 text-left outline-none transition-colors active:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
    >
      {icon}
      <span className="text-base font-semibold">{label}</span>
    </button>
  );
}

// THE PRODUCT CARD OF A SHEET. Found (frame 6): with the owner's `StockBadge`, the same
// chip as every other owner screen -- never its classes copied here. In the bin (frame 9):
// dimmed and without the chip, because what it has on the shelf is not what is asked.
function ProductCard({ card, threshold, dimmed = false }: { card: Card; threshold: number; dimmed?: boolean }) {
  return (
    <div className={`flex items-center gap-3 rounded-[10px] border p-2.5 ${dimmed ? "opacity-60" : ""}`}>
      {card.photoPath ? (
        // `ProductThumbnail`, like every other product photo: the whole product, never a
        // crop (owner's decision of 2026-11-15). Until 2026-11-27 this was an `<img>` drawn
        // by hand with `object-cover`, the one screen that still cropped, and it loaded the
        // full photo for a 56px square. The owner asked for it on that day: «Ajusta la foto
        // recortada en la tarjeta del escáner».
        <ProductThumbnail path={card.photoPath} alt="" width={56} height={56} fit="list" className="size-14 shrink-0 rounded-md" />
      ) : (
        <div className="size-14 shrink-0 rounded-md bg-muted" />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-semibold">{card.name}</span>
        {card.price ? <span className="font-semibold">{card.price}</span> : null}
        {card.bs ? <span className="text-xs text-muted-foreground">{card.bs}</span> : null}
      </div>
      {dimmed ? null : <StockBadge quantity={card.stock} threshold={threshold} />}
    </div>
  );
}

function PanelContent({
  panel,
  isMobile,
  threshold,
  busy,
  onClose,
  onSell,
  onEdit,
  onView,
  onScanAgain,
  onCreate,
  onCreateAndSell,
  onRestore,
}: {
  panel: Panel;
  isMobile: boolean;
  threshold: number;
  busy: boolean;
  onClose: () => void;
  onSell: (id: string) => void;
  onEdit: (id: string) => void;
  onView: (id: string) => void;
  onScanAgain: () => void;
  onCreate: (code: string) => void;
  // The quick sheet and «Guardar y vender». Not offered from the Catálogo.
  onCreateAndSell: (code: string) => void;
  onRestore: (id: string) => void;
}) {
  const title =
    panel.kind === "found"
      ? "Producto encontrado"
      : panel.kind === "new"
        ? "Código nuevo"
        : panel.kind === "trashed"
          ? "Está en la papelera"
          : "Buscando el código…";
  // On a computer «Escanear otro» is just scanning again with the gun (frames 14 and 15).
  const again = isMobile ? (
    <OptionRow icon={<ScanBarcode className="size-6" aria-hidden="true" />} label="Escanear otro" onClick={onScanAgain} />
  ) : (
    <p className="text-sm text-muted-foreground">Para otro producto, escanéalo con la pistola.</p>
  );

  return (
    <div className="flex flex-col gap-4 px-4 pt-3 pb-6 md:px-0 md:pt-0 md:pb-0">
      <div className="flex items-center justify-between">
        <span className={isMobile ? "text-lg" : "text-lg font-semibold"}>{title}</span>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-md p-1">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      {panel.kind === "loading" ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Código {panel.code}
        </div>
      ) : null}

      {panel.kind === "found" ? (
        <>
          <p className="text-sm text-muted-foreground">Código {panel.data.code}</p>
          <ProductCard card={panel.data} threshold={threshold} />
          <div className="flex flex-col gap-2">
            <OptionRow icon={<ArrowUpRight className="size-6" aria-hidden="true" />} label="Vender" onClick={() => onSell(panel.data.productId)} />
            <OptionRow icon={<Pencil className="size-6" aria-hidden="true" />} label="Editar producto" onClick={() => onEdit(panel.data.productId)} />
            <OptionRow icon={<Eye className="size-6" aria-hidden="true" />} label="Ver ficha" onClick={() => onView(panel.data.productId)} />
            {again}
          </div>
        </>
      ) : null}

      {panel.kind === "new" ? (
        <>
          <p className="text-base">
            {/* From the Catálogo the flow does not end in a sale, so the sentence says what it does.
                Elsewhere the two options say it themselves (2026-12-17), and «Créalo y véndelo de
                una vez» would only describe the first. */}
            El código {panel.code} no está en tus productos.
            {panel.fromCatalog ? " Créalo con todos sus datos." : null}
          </p>
          {/* «VENDER» FIRST, AS IN THE «REGISTRAR» SHEET: same row (`OptionRow`, the same classes
              as `RegisterSheet`) and the same icon as «Venta» there. */}
          {panel.fromCatalog ? null : (
            <OptionRow
              icon={busy ? <Loader2 className="size-6 animate-spin" aria-hidden="true" /> : <ArrowUpRight className="size-6" aria-hidden="true" />}
              label="Vender"
              disabled={busy}
              onClick={() => onCreateAndSell(panel.code)}
            />
          )}
          <OptionRow
            icon={<PackagePlus className="size-6" aria-hidden="true" />}
            label="Crear producto"
            disabled={busy}
            onClick={() => onCreate(panel.code)}
          />
          {again}
        </>
      ) : null}

      {panel.kind === "trashed" ? (
        <>
          <p className="text-base">{panel.name} tiene este código, pero lo mandaste a la papelera.</p>
          {panel.card ? <ProductCard card={panel.card} threshold={threshold} dimmed /> : null}
          <Button type="button" className="h-10 w-full" disabled={busy} onClick={() => onRestore(panel.productId)}>
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-5" aria-hidden="true" />}
            Restaurar y vender
          </Button>
          {isMobile ? (
            <Button type="button" variant="outline" className="h-10 w-full" onClick={onScanAgain}>
              <ScanBarcode className="size-5" aria-hidden="true" />
              Escanear otro
            </Button>
          ) : (
            again
          )}
        </>
      ) : null}
    </div>
  );
}
