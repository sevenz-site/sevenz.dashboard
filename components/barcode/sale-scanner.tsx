"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ScanBarcode } from "lucide-react";
import { toast } from "sonner";
import { scanFeedback } from "@/components/barcode/camera-feed";
import { CameraOverlay } from "@/components/barcode/camera-overlay";
import { cn } from "@/lib/utils";
import { useBarcodeScanner } from "@/components/barcode/scanner-provider";
import { productoPorCodigo } from "@/app/(app)/productos/actions";
import { monedasDelNegocio, productoParaVentaPorId } from "@/app/(app)/ventas/actions";
import type { LineaVenta } from "@/components/dashboard/paso-producto";
import { lineaParaProducto } from "@/lib/barcodes/sale-line";
import { track } from "@/lib/mixpanel";
import type { PriceCurrency } from "@/lib/products/price";
import { useRouter } from "next/navigation";

const QuickProductSheet = dynamic(
  () => import("@/components/dashboard/quick-product-sheet").then((m) => m.QuickProductSheet),
  { ssr: false },
);

// SCANNING INSIDE A SALE: THE CONTINUOUS MODE (CT-182). Frames 10, 11 and 12 of the scanner
// flow, approved by the owner on 2026-11-23, with his «Apruebo» to «cada escaneo suma una
// unidad al carrito, sin preguntar; un código desconocido abre la creación rápida y vuelve».
//
// FULL SCREEN SINCE 2026-12-17 (owner: «Todos los botones para abrir el scaner abrirán el scaner
// en pantalla completa», frame `2703:22643`). Until then the sale's camera was a 200px strip at
// the top of the cart. It is now the same `CameraOverlay` Home and the orders use, and its ✕
// leaves the shopkeeper on the cart (owner's answer of 2026-12-17, option a). The strip's
// flashlight, its «aleja el teléfono» hint and its message for a refused camera are the overlay's
// own.
//
// ONE READ CLOSES IT, since 2026-12-28. Owner: «el escaner queda abierto, usuarios mencionan que
// es confuso porque no saben si se escaneó o no el producto (…) al escanear el producto el escaner
// debe cerrarse». From 2026-11-23 to then it stayed open after each read (continuous mode, so a
// counter of products was scanned without reopening it) with «Aceite vegetal 1 L · ahora 1» over
// the picture; shopkeepers did not read that line as proof. Now the read closes the camera at
// once, BEFORE the server answers (so a second frame of the same code cannot add a second unit),
// and the proof is the cart itself plus the same «· ahora 1» pill the gun shows. What this costs,
// and the owner chose it: ten products are ten taps on the scan button. An order's «Detalle del
// pedido» keeps its continuous mode (`order-scanner.tsx`); the request named only the sale.
//
// TWO DOORS, ONE PATH. The camera (opened with «Escanear productos») and the gun
// (through the scanner provider, which hands every code to the sale while it is mounted)
// both end in `leer`.
//
// THE CART ONLY GROWS IN STEPS 1 AND 2. From the payment step on, the amounts per currency
// are already decided; a code read there would change a cart the shopkeeper already
// confirmed. So the gun is refused there with a sentence, never applied silently.
//
// A CODE ALREADY READ IN THIS SALE ANSWERS FROM MEMORY: the second Harina PAN adds a unit
// without going to the server, so a shop on a weak signal does not wait per unit. Only a
// code new to this sale costs a round trip. (Approved as «mapa de códigos cargado al abrir
// la venta»; built as a map filled while scanning, which removes the same waits without
// loading every code of the catalogue for a sale that may scan none.)
export function SaleScanner({
  cartOpen,
  closedMessage = "Para agregar productos, vuelve al carrito.",
  lineas,
  ownerId,
  monedas,
  onLinea,
  onIrAlCarrito,
  fabClassName,
}: {
  /** The floating button's `bottom`, clear of the bar the step has under it. */
  fabClassName?: string;
  // Steps 1 and 2: where a code may still change the cart.
  cartOpen: boolean;
  /** What a code read while the cart is closed answers. A sale with no product has no cart. */
  closedMessage?: string;
  lineas: LineaVenta[];
  ownerId: string;
  monedas: PriceCurrency[];
  onLinea: (linea: LineaVenta) => void;
  onIrAlCarrito: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const { enabled, registerSaleHandler } = useBarcodeScanner();
  const [camera, setCamera] = useState(false);
  const [ultimo, setUltimo] = useState<string | null>(null);
  const [creando, setCreando] = useState<string | null>(null);
  const known = useRef(new Map<string, string>());
  // The sale's currencies arrive with the product grid of step 1. A sale opened straight
  // on the cart (the scanner's «Vender») has not loaded it, so they are asked for once.
  const [monedasPropias, setMonedasPropias] = useState<PriceCurrency[]>([]);
  useEffect(() => {
    if (!enabled || monedas.length > 0) return;
    let vivo = true;
    monedasDelNegocio()
      .then((m) => vivo && setMonedasPropias(m))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [enabled, monedas.length]);
  const monedasDeLaHoja = monedas.length > 0 ? monedas : monedasPropias;
  const lineasRef = useRef(lineas);
  const cartOpenRef = useRef(cartOpen);
  useEffect(() => {
    lineasRef.current = lineas;
    cartOpenRef.current = cartOpen;
  });

  // The latest «Harina PAN 1 kg · ahora 3», cleared a moment later.
  useEffect(() => {
    if (!ultimo) return;
    const t = window.setTimeout(() => setUltimo(null), 2500);
    return () => window.clearTimeout(t);
  }, [ultimo]);

  async function leer(code: string, source: "camera" | "gun") {
    if (!cartOpenRef.current) {
      toast.error(closedMessage);
      return;
    }
    let productId = known.current.get(code);
    if (!productId) {
      const r = await productoPorCodigo(code);
      track("Barcode Scanned", { source, surface: "sale", result: r.status });
      if (r.status === "not_found") {
        setCamera(false);
        setCreando(code);
        return;
      }
      if (r.status === "trashed") {
        toast.error(`${r.name} está en la papelera. Restáuralo desde la papelera para venderlo.`);
        return;
      }
      if (r.status !== "found") {
        toast.error(r.status === "invalid" ? "Ese código no es válido." : "No pudimos buscar el código. Intenta de nuevo.");
        return;
      }
      productId = r.productId;
      known.current.set(code, productId);
    } else {
      track("Barcode Scanned", { source, surface: "sale", result: "found" });
    }

    // Already in the cart: one more unit, in the currency the line already has.
    const enCarrito = lineasRef.current.find((l) => l.productId === productId);
    if (enCarrito) {
      onLinea({ ...enCarrito, quantity: 1 });
      setUltimo(`${enCarrito.name} · ahora ${enCarrito.quantity + 1}`);
      onIrAlCarrito();
      return;
    }
    const linea = lineaParaProducto(await productoParaVentaPorId(productId), productId, 1, usdEur);
    if (!linea) {
      toast.error("Ese producto no tiene precio en una moneda de tu negocio. Edítalo para venderlo.");
      return;
    }
    onLinea(linea);
    setUltimo(`${linea.name} · ahora ${linea.quantity}`);
    onIrAlCarrito();
  }

  const leerRef = useRef(leer);
  useEffect(() => {
    leerRef.current = leer;
  });
  // While the sale is mounted, every gun scan comes here instead of to Home's sheets.
  useEffect(() => {
    if (!enabled) return;
    return registerSaleHandler((code) => {
      scanFeedback();
      void leerRef.current(code, "gun");
    });
  }, [enabled, registerSaleHandler]);

  if (!enabled) return null;

  return (
    <>
      {/* MOUNTED ONLY WHILE OPEN: a camera overlay left mounted is a camera left on. */}
      {cartOpen && camera ? (
        <CameraOverlay
          onCode={(code) => {
            // Closed first (see the header): the answer, good or bad, is read on the cart.
            setCamera(false);
            void leer(code, "camera");
          }}
          onClose={() => {
            setCamera(false);
            // ON THE CART, as the owner chose; with nothing scanned there is no cart to show, and
            // the shopkeeper stays where he opened it.
            if (lineasRef.current.length > 0) onIrAlCarrito();
          }}
        />
      ) : null}

      {cartOpen && !camera ? (
        // A FLOATING BUTTON ON THE RIGHT, steps 1 and 2 (owner's request of 2026-11-23,
        // «debe ser botón flotante a la derecha para que siempre se vea cuando se hace
        // scroll down»). It replaced a full-width button at the top that scrolled away
        // with the product grid. Phone only: on the web the gun scans and there is no
        // camera button (owner's decision of the same day, confirmed on 2026-12-17).
        <button
          type="button"
          aria-label="Escanear productos"
          onClick={() => setCamera(true)}
          className={cn(
            "fixed right-4 bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] z-40 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-colors active:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none md:hidden",
            fabClassName,
          )}
        >
          <ScanBarcode className="size-6" aria-hidden="true" />
        </button>
      ) : null}

      {/* «· AHORA 3», for the gun and, since one read closes the camera, for the camera too. */}
      {ultimo && !camera ? (
        <div
          role="status"
          // Above the floating scan button, so a long product name never runs under it.
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+10.75rem)] left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 truncate rounded-full bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-lg"
        >
          {ultimo}
        </div>
      ) : null}

      {creando ? (
        <QuickProductSheet
          open
          onOpenChange={(o: boolean) => !o && setCreando(null)}
          ownerId={ownerId}
          monedas={monedasDeLaHoja}
          codigos={[creando]}
          textoBoton="Guardar y agregar"
          onCreado={async (productId, cantidad, datos) => {
            known.current.set(creando, productId);
            // CT-184: a product created during a campaign may have just joined it (or left it), and the
            // page read the promotion when it opened. Refreshing re-reads it without losing the cart.
            router.refresh();
            setCreando(null);
            const linea = lineaParaProducto(await productoParaVentaPorId(productId), productId, cantidad, usdEur, datos);
            if (!linea) {
              toast.error("Guardamos el producto, pero no pudimos agregarlo a la venta. Búscalo por su nombre y agrégalo.");
              return;
            }
            onLinea(linea);
            setUltimo(`${linea.name} · ahora ${linea.quantity}`);
            onIrAlCarrito();
          }}
        />
      ) : null}
    </>
  );
}
