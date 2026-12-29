"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Camera, ChevronDown, ChevronLeft, Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CuotasSelect } from "@/components/dashboard/cuotas-select";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { StepProgress } from "@/components/dashboard/step-progress";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { ProductInitials } from "@/components/product-initials";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useZonaDelNegocio } from "@/components/fecha";
import { useSaleCatalog, loadSaleCatalog } from "@/lib/products/sale-catalog";
import { formatAmountForInput, formatPriceAmount, marginFromPrice, parseMoneyInput, type PriceCurrency } from "@/lib/products/price";
import { formatBs, formatBsHoy } from "@/lib/exchange-rate/format";
import { forgivingScore, forgivingSearch } from "@/lib/search/forgiving";
import { precioEnMoneda } from "@/lib/products/public-pricing";
import { methodLabel, methodsForBook, type PaymentMethod } from "@/lib/payments/methods";
import { FALTA_METODO, mostrarCampo } from "@/lib/payments/required-method";
import { PLAZO_PAGO_OPTIONS } from "@/lib/types";
import { addDaysYmd, autoCuotaYmds, splitCuotas, ymdInZone } from "@/lib/cuotas-dates";
import { roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { fileToResizedBlob } from "@/lib/image";
import { uploadFile, discardUploads } from "@/lib/storage/upload";
import { productosVendidos } from "@/lib/sales-chat/text";
import { preciosParaElAsistente, resolverMostrador, type ProductoParaVenta } from "@/app/(app)/ventas/actions";
import { cambiarProveedorDesdeVenta, createProduct } from "@/app/(app)/productos/actions";
import {
  borradorDelFormulario,
  clientesDelFormulario,
  leerFotosDelFormularioAccion,
  referenciaDelPagoUsada,
  registrarVentaDelAsistente,
  type ClienteDelFormulario,
  type ReferenciaUsada,
} from "@/app/(app)/asistente/actions";
import type { CamposDelBorrador, FotoDeVenta, Turno } from "@/lib/sales-chat/assistant";
import type { PagoLeido, ProductoLeido } from "@/lib/sales-chat/photos";

// THE SHORT SALE FORM OF THE ASSISTANT (MS-58). Frames B2 (one product, cash), B3 (fiado), B5
// (two products or more, each with its own figures, D69) and B6 (the review), in the
// «Chat de ventas por WhatsApp · casos» frame of Figma. On the phone a sheet, on a computer a
// centred 560 px window with its overlay (D50).
//
// IT SAVES WITH `registrarVenta` (D30), the same action as «Registrar», through the assistant's
// door (`registrarVentaDelAsistente`), so every rule of a sale holds: tiers, promotion, plazo,
// cuotas, walk-in counter, the frozen cost. What only this door adds, each by a decision:
//   · Price and cost typed for THIS sale (D74, D75): the line keeps the catalogue's too.
//   · «Comisiones e impuestos» per line (D66, D69), subtracted from the profit; owner's eyes only.
//   · Up to 5 photos labelled «Pago» or «Producto» (D71), and the payment capture read (D72).
//   · A product that is not in the catalogue is created with name, price and cost (D40).
//
// THREE STEPS SINCE 2026-12-28 (D84, frames B10 to B19 in «Chat de ventas · MS-58 · producto y
// pago leídos de la foto»). Owner's request that day: «veo muy largo el sheet, dividámoslo en
// pantallas con progress bar». Step 1 «Producto»: the payment read from the capture and the photos
// (a tap opens one whole), and the product (search, cards suggested from the photo, create).
// Step 2 «Precio»: quantity, price, cost, commissions, profit, «Agregar otro producto». Step 3
// «Pago»: how it is paid, the payments, note, photos. Back steps back one, the phone's too
// (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»): each step is a position of the page's history.
//
// TWO PAYMENTS OR MORE in a cash sale (owner's decision of 2026-12-28, «Dos pagos»): Cashea with a
// down payment by Pago móvil is two payments, each with its method, so Reportes matches the bank.
// They MUST add up to the total (owner's decision the same day, «No, debe cuadrar»), with his
// error text. A fiado's abono keeps one method.
//
// WHAT IS NOT IN THE FRAMES AND IS HERE, said so it is not taken for the design:
//   · B5 draws each product card with price, cost, commissions and profit only. The product and
//     its quantity are in the card too, and a «Quitar» to remove it; without them a second
//     product could not be chosen.
//   · One currency for the whole sale. The frame's currency selectors on price and cost change
//     it for every line: a sale in two currencies goes through «Registrar».

/** «foto» is step 1 with one photo open whole: its own position, so the phone's back closes it. */
export type PasoVenta = "producto" | "foto" | "precio" | "pago" | "review";
type Paso = PasoVenta;
const PASO_ANTERIOR: Partial<Record<Paso, Paso>> = { foto: "producto", precio: "producto", pago: "precio", review: "pago" };
type Pago = "contado" | "fiado";
type MonedaAbono = PriceCurrency | "VES";

type Linea = {
  key: string;
  productId: string | null;
  nombre: string;
  // To create on save (D40), with this line's price and cost.
  nuevo: boolean;
  // What the chat said when it matched no product, or more than one: the search opens with it.
  dicho: string | null;
  cantidad: string;
  precio: string;
  costo: string;
  comision: string;
  // What the catalogue charges and costs for this line, from `preciosParaElAsistente`.
  catalogo: { precio: number | null; costo: number | null; stock: number | null; proveedor: string | null } | null;
  // Typed by the shopkeeper or said in the chat: the catalogue no longer overwrites it.
  precioPuesto: boolean;
  costoPuesto: boolean;
  // D84: the line the photo speaks about (cards suggested under it), and a price written on it.
  deFoto: boolean;
  precioDeFoto: boolean;
  // D84, owner's decisions of 2026-12-28: «Proveedor» per product («Campo en el paso 2»), prefilled
  // from the photo or the catalogue; and the profit written on the photo, which set this line's
  // cost («Costo de esta venta»). `gananciaDeFoto` stays only while that cost is untouched.
  proveedor: string;
  proveedorPuesto: boolean;
  proveedorDeFoto: boolean;
  gananciaDeFoto: number | null;
};

// One payment of a cash sale beyond the first (D84, «Dos pagos»). `puesto`: typed by the
// shopkeeper or read from the photo; the last one, while untouched, carries what is missing.
type OtroPago = { key: string; metodo: PaymentMethod | ""; monto: string; puesto: boolean; deFoto?: boolean };

const nuevaLinea = (parcial: Partial<Linea> = {}): Linea => ({
  key: crypto.randomUUID(),
  productId: null,
  nombre: "",
  nuevo: false,
  dicho: null,
  cantidad: "1",
  precio: "",
  costo: "",
  comision: "",
  catalogo: null,
  precioPuesto: false,
  costoPuesto: false,
  deFoto: false,
  precioDeFoto: false,
  proveedor: "",
  proveedorPuesto: false,
  proveedorDeFoto: false,
  gananciaDeFoto: null,
  ...parcial,
});

const MAX_FOTOS = 5;
// Words that say nothing about which product it is, left out of the photo's search (D84).
const COLORES = new Set(["azul", "azules", "blanco", "blanca", "blancos", "blancas", "negro", "negra", "negros", "negras", "rojo", "roja", "rojos", "rojas", "verde", "verdes", "gris", "grises", "marino", "amarillo", "amarilla", "rosado", "rosada", "rosa", "morado", "morada", "marron", "marrón", "beige", "naranja", "dorado", "dorada", "plateado", "plateada", "celeste", "vinotinto"]);
const PALABRAS_VACIAS = new Set(["con", "sin", "para", "por", "del", "los", "las", "una", "uno", "unos", "unas", "color", "tipo", "par"]);
const PLAZOS = PLAZO_PAGO_OPTIONS.filter((o) => o.days != null);
const NOMBRE_MONEDA: Record<string, string> = { USD: "Dólares", EUR: "Euros", COP: "Pesos", VES: "Bolívares" };
const SIMBOLO: Record<string, string> = { USD: "$", EUR: "€", COP: "$", VES: "Bs." };

// The method the chat wrote, in the shopkeeper's words, to a stored method. Only an exact
// family of words: anything else leaves the field empty and required (2026-11-26).
const METODO_DICHO: [RegExp, PaymentMethod][] = [
  [/pago\s*m[oó]vil|pagomovil/i, "mobile_payment"],
  // Mercantil's app; what its capture prints as the method (D84, the owner's test of 2026-12-28).
  [/tpago/i, "mobile_payment"],
  // «cash» as a whole word only: «cashea» starts with it, and before 2026-12-28 every Cashea the
  // chat or a photo named was prefilled as Efectivo (found testing D84's two payments).
  [/cashea/i, "cashea"],
  [/efectivo|\bcash\b/i, "cash"],
  [/punto|tarjeta|d[eé]bito/i, "card"],
  [/biopago/i, "biopago"],
  [/transferencia/i, "bank_transfer"],
  [/binance|usdt/i, "binance_usdt"],
  [/zelle/i, "zelle"],
  [/paypal/i, "paypal"],
  [/zinli/i, "zinli"],
  [/nequi/i, "nequi"],
];

function metodoDicho(texto: string | null | undefined, moneda: PriceCurrency): PaymentMethod | null {
  if (!texto) return null;
  const hallado = METODO_DICHO.find(([re]) => re.test(texto))?.[1] ?? null;
  return hallado && methodsForBook(moneda).some((m) => m.value === hallado) ? hallado : null;
}

const num = (s: string) => parseMoneyInput(s);
// A prefilled amount reads like the frame's «75,00»: two decimals when it has two or fewer.
const paraCampo = (n: number) =>
  Math.abs(n * 100 - Math.round(n * 100)) < 1e-9 ? n.toFixed(2).replace(".", ",") : formatAmountForInput(n);

export function VentaDelAsistente({
  ownerId,
  abrir,
  paso,
  onPaso,
  atrasRef,
  onCerrar,
  onRegistrada,
}: {
  ownerId: string;
  /** The draft the chat armed, or "nueva" for the empty form. */
  abrir: string;
  paso: Paso;
  onPaso: (paso: Paso) => void;
  /** Filled by the form: the phone's back asks through it, and it answers whether it asked. */
  atrasRef?: RefObject<(() => boolean) | null>;
  onCerrar: () => void;
  onRegistrada: (turnos: Turno[]) => void;
}) {
  const isMobile = useIsMobile();
  const titulo = paso === "review" ? "Revisa la venta" : "Registrar venta";
  // LEAVING THE WHOLE FORM ASKS FIRST when something is in it (CLAUDE.md, «VOLVER REGRESA A DONDE
  // SE ENTRÓ»: leaving a flow is its own button, and it asks). The ×, the overlay, a swipe and
  // Escape all come through here. The phone's back steps back one step (review → Pago → Precio → Producto → chat), and from
  // the first step to the chat it asks too: owner's decision of 2026-12-28, «Que pregunte». A draft the
  // chat armed is still in its bubble either way.
  const sucio = useRef(false);
  const [preguntar, setPreguntar] = useState(false);
  // The question lives in its own portal, outside the sheet: a tap on «Seguir editando» is also
  // a tap outside the sheet, which asked again and left the question on screen (measured
  // 2026-12-28). While it is open, the sheet does not ask.
  const pedirCerrar = () => (sucio.current ? setPreguntar(true) : onCerrar());
  useEffect(() => {
    if (!atrasRef) return;
    atrasRef.current = () => {
      if (!sucio.current) return false;
      setPreguntar(true);
      return true;
    };
    return () => {
      atrasRef.current = null;
    };
  }, [atrasRef]);
  const cuerpo = (
    <Formulario
      ownerId={ownerId}
      abrir={abrir}
      paso={paso}
      onPaso={onPaso}
      onCerrar={pedirCerrar}
      onSucio={(v) => {
        sucio.current = v;
      }}
      onRegistrada={onRegistrada}
    />
  );
  const confirmar = (
    <AlertDialog open={preguntar} onOpenChange={setPreguntar}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Salir sin registrar la venta?</AlertDialogTitle>
          <AlertDialogDescription>Lo que escribiste en el formulario se pierde.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Seguir editando</AlertDialogCancel>
          <AlertDialogAction onClick={onCerrar}>Salir</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  if (isMobile) {
    return (
      <>
        <Sheet open onOpenChange={(o) => !o && !preguntar && pedirCerrar()}>
          {/* A FULL SCREEN on the phone, like «Venta»: owner's decision of 2026-12-28, «solo en el
              teléfono, en la computadora y tablet se ven como popups». Displaces the sheet that
              rose from the bottom; from md up it stays D50's centred window. */}
          <SheetContent side="bottom" showCloseButton={false} className="max-h-[100dvh] gap-0 overflow-y-auto rounded-none p-0 data-[side=bottom]:h-[100dvh] data-[side=bottom]:border-t-0">
            <SheetTitle className="sr-only">{titulo}</SheetTitle>
            {cuerpo}
          </SheetContent>
        </Sheet>
        {confirmar}
      </>
    );
  }
  return (
    <>
      <Dialog open onOpenChange={(o) => !o && !preguntar && pedirCerrar()}>
        <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-4rem)] gap-0 overflow-y-auto p-0 sm:max-w-[560px]">
          <DialogTitle className="sr-only">{titulo}</DialogTitle>
          {cuerpo}
        </DialogContent>
      </Dialog>
      {confirmar}
    </>
  );
}

function Formulario({
  ownerId,
  abrir,
  paso,
  onPaso,
  onCerrar,
  onSucio,
  onRegistrada,
}: {
  ownerId: string;
  abrir: string;
  paso: Paso;
  onPaso: (paso: Paso) => void;
  onCerrar: () => void;
  onSucio: (sucio: boolean) => void;
  onRegistrada: (turnos: Turno[]) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const zona = useZonaDelNegocio();
  const { data: catalogo } = useSaleCatalog(ownerId);
  const productos = useMemo(() => catalogo?.productos ?? [], [catalogo]);
  const monedas = useMemo(
    () => (catalogo?.monedasDelLibro?.length ? catalogo.monedasDelLibro : (["USD"] as PriceCurrency[])),
    [catalogo],
  );
  const rates = catalogo?.rates ?? null;
  const venezuela = !monedas.includes("COP");

  const [cargando, setCargando] = useState(abrir !== "nueva");
  const [campos, setCampos] = useState<CamposDelBorrador | null>(null);
  const [moneda, setMoneda] = useState<PriceCurrency>(monedas[0]);
  const [lineas, setLineas] = useState<Linea[]>([nuevaLinea()]);
  const [pago, setPago] = useState<Pago>("contado");
  const [metodo, setMetodo] = useState<PaymentMethod | "">("");
  const [clienteId, setClienteId] = useState<string | null>(null);
  const [clienteDicho, setClienteDicho] = useState<string | null>(null);
  const [clientes, setClientes] = useState<ClienteDelFormulario[] | null>(null);
  const [abono, setAbono] = useState("");
  const [monedaAbono, setMonedaAbono] = useState<MonedaAbono>(monedas[0]);
  const [plazo, setPlazo] = useState("15");
  const [cuotas, setCuotas] = useState("1");
  const [nota, setNota] = useState("");
  const [fotos, setFotos] = useState<FotoDeVenta[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [pagoLeido, setPagoLeido] = useState<PagoLeido | null>(null);
  const [productoLeido, setProductoLeido] = useState<ProductoLeido | null>(null);
  // The first payment's amount when there are more (D84); alone, it is the total.
  const [montoPrimero, setMontoPrimero] = useState("");
  // The first payment's amount came from the photo's text, and nobody has changed it (B18).
  const [primeroDeFoto, setPrimeroDeFoto] = useState(false);
  const [otrosPagos, setOtrosPagos] = useState<OtroPago[]>([]);
  const [fotoAbierta, setFotoAbierta] = useState(0);
  const [refUsada, setRefUsada] = useState<ReferenciaUsada>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const subidasPropias = useRef<string[]>([]);
  const galeria = useRef<HTMLInputElement>(null);
  const camara = useRef<HTMLInputElement>(null);

  // The currency list arrives with the catalogue copy: a Colombian business starts in pesos.
  // Adjusted while rendering, the React pattern for state that follows a value.
  if (catalogo && !monedas.includes(moneda)) {
    setMoneda(monedas[0]);
    setMonedaAbono(monedas[0]);
  }

  // ── The draft the chat armed ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (abrir === "nueva") return;
    let vivo = true;
    borradorDelFormulario(abrir).then((r) => {
      if (!vivo) return;
      setCargando(false);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setCampos(r.campos);
      setUrls(r.fotos);
    });
    return () => {
      vivo = false;
    };
  }, [abrir]);

  // Prefilled once both the draft and the catalogue copy are here (the copy is instant when
  // the app already loaded it; the draft is one read).
  // Done while rendering, once, when both are in (React's pattern for state set from a value
  // that arrives later); `prellenadoDe` remembers which draft was already applied.
  const [prellenadoDe, setPrellenadoDe] = useState<CamposDelBorrador | null>(null);
  if (campos && catalogo && prellenadoDe !== campos) {
    setPrellenadoDe(campos);
    const m: PriceCurrency =
      campos.moneda && campos.moneda !== "VES" && monedas.includes(campos.moneda as PriceCurrency) ? (campos.moneda as PriceCurrency) : monedas[0];
    setMoneda(m);
    setMonedaAbono(m);
    const dichas = campos.productos.length ? campos.productos : [];
    const leidoProducto = campos.productoLeido ?? null;
    setProductoLeido(leidoProducto);
    if (!dichas.length && leidoProducto) setLineas([lineaDeLaFoto(leidoProducto, m)]);
    if (dichas.length) {
      setLineas(
        dichas.map((p) => {
          const cantidad = p.cantidad && p.cantidad > 0 ? p.cantidad : 1;
          // D48: only one reading of the chat's words picks a product by itself.
          const halladas = forgivingSearch(p.nombre, productos, (x) => x.name);
          const elegido = halladas.length === 1 ? halladas[0] : null;
          // A price said in bolívares is not carried over: the line is in dollars or euros, and
          // converting what was said would show a figure nobody said (CLAUDE.md, «SIEMPRE MANDA
          // EL MONTO QUE TECLEÓ EL TENDERO»).
          const unitario =
            p.precio != null && campos.moneda !== "VES" ? (p.precioEs === "total" ? p.precio / cantidad : p.precio) : null;
          return nuevaLinea({
            productId: elegido?.id ?? null,
            nombre: elegido?.name ?? "",
            dicho: elegido ? null : p.nombre,
            cantidad: formatAmountForInput(cantidad),
            precio: unitario != null ? paraCampo(roundMoney(unitario, m, usdEur)) : "",
            precioPuesto: unitario != null,
          });
        }),
      );
    }
    if (campos.pago === "fiado") setPago("fiado");
    if (campos.cliente) setClienteDicho(campos.cliente);
    const notaDeLaFoto = !dichas.length && leidoProducto ? notaLeida(leidoProducto, m, usdEur) : null;
    const notas = [campos.nota, notaDeLaFoto].filter(Boolean).join(" ");
    if (notas) setNota(notas.slice(0, 500));
    if (campos.fotos?.length) setFotos(campos.fotos.slice(0, MAX_FOTOS));
    const leido = campos.pagoLeido ?? null;
    setPagoLeido(leido);
    const pagosDeLaFoto = !dichas.length ? leidoProducto?.venta?.pagos ?? [] : [];
    const dicho =
      metodoDicho(campos.metodo, m) ??
      metodoDicho(pagosDeLaFoto[0]?.metodo, m) ??
      metodoDicho(leido?.metodo, m) ??
      (leido?.moneda === "VES" ? metodoDicho("pago móvil", m) : null);
    if (dicho) setMetodo(dicho);
    if (campos.pago !== "fiado") aplicarPagosDeLaFoto(pagosDeLaFoto, leidoProducto?.venta?.moneda ?? null, m);
    if (leido && campos.pago === "fiado") prellenarAbono(leido, m);
  }

  // D84: a photo with its name and price written («Vendido: vans Hillary · 55$») reads like a chat
  // message. Only ONE inventory match picks the product by itself (the D48 rule); a price in
  // bolívares is not carried over, as for a chat price.
  function lineaDeLaFoto(leido: ProductoLeido, m: PriceCurrency): Linea {
    const v = leido.venta;
    const halladas = v?.nombre ? forgivingSearch(v.nombre, productos, (x) => x.name) : [];
    const elegido = halladas.length === 1 ? halladas[0] : null;
    const precio = v?.precio != null && (v.moneda == null || v.moneda === m) ? v.precio : null;
    const cantidad = v?.cantidad && v.cantidad > 0 ? v.cantidad : 1;
    const costoUnidad = costoDesdeGanancia(v, m, usdEur);
    const conCosto = costoUnidad != null;
    const proveedor = v?.proveedor?.trim() ?? "";
    return nuevaLinea({
      deFoto: true,
      productId: elegido?.id ?? null,
      nombre: elegido?.name ?? "",
      dicho: elegido ? null : v?.nombre ?? null,
      cantidad: formatAmountForInput(cantidad),
      precio: precio != null ? paraCampo(roundMoney(precio, m, usdEur)) : "",
      precioPuesto: precio != null,
      precioDeFoto: precio != null,
      costo: conCosto ? paraCampo(costoUnidad!) : "",
      costoPuesto: conCosto,
      gananciaDeFoto: conCosto ? v!.ganancia : null,
      proveedor,
      proveedorPuesto: proveedor !== "",
      proveedorDeFoto: proveedor !== "",
    });
  }

  // «cashea inicial 20$ pago móvil»: Pago móvil $20,00 first, Cashea with what is missing (D84).
  // A single payment changes nothing: its amount is the total. Amounts in bolívares are left to
  // the shopkeeper, as everywhere in this form.
  function aplicarPagosDeLaFoto(pagos: { metodo: string; monto: number | null }[], monedaLeida: string | null, m: PriceCurrency) {
    if (pagos.length < 2) return;
    const enLibro = (n: number | null) => (n != null && (monedaLeida == null || monedaLeida === m) ? paraCampo(roundMoney(n, m, usdEur)) : "");
    setMontoPrimero(enLibro(pagos[0].monto));
    setPrimeroDeFoto(enLibro(pagos[0].monto) !== "");
    setOtrosPagos(
      pagos.slice(1).map((p) => {
        const monto = enLibro(p.monto);
        return { key: crypto.randomUUID(), metodo: metodoDicho(p.metodo, m) ?? "", monto, puesto: monto !== "", deFoto: monto !== "" };
      }),
    );
  }

  function prellenarAbono(leido: PagoLeido, m: PriceCurrency) {
    if (leido.moneda === "VES" && venezuela) {
      setMonedaAbono("VES");
      setAbono(paraCampo(leido.monto));
    } else if (leido.moneda === m) {
      setMonedaAbono(m);
      setAbono(formatAmountForInput(leido.monto));
    }
  }

  // ── What the catalogue charges, per line ───────────────────────────────────────────────────
  // Asked of the server (the price `registrarVenta` will charge: tier and today's promotion),
  // once the product, quantity or currency settles. Not a search: the product list itself is
  // the phone's copy (CLAUDE.md, «LA BÚSQUEDA DE PRODUCTOS SE HACE EN EL TELÉFONO»).
  const firma = lineas.map((l) => `${l.productId}:${num(l.cantidad) ?? 0}`).join("|") + `|${moneda}`;
  useEffect(() => {
    const conProducto = lineas.filter((l) => l.productId && (num(l.cantidad) ?? 0) > 0);
    if (!conProducto.length) return;
    const t = setTimeout(async () => {
      const r = await preciosParaElAsistente(
        conProducto.map((l) => ({ productId: l.productId!, quantity: num(l.cantidad)!, currency: moneda })),
      );
      if ("error" in r) return;
      setLineas((todas) =>
        todas.map((l) => {
          const i = conProducto.findIndex((c) => c.key === l.key);
          if (i < 0) return l;
          const cat = r[i];
          return {
            ...l,
            catalogo: { precio: cat.unitPrice, costo: cat.unitCost, stock: cat.stock, proveedor: cat.supplier },
            precio: l.precioPuesto ? l.precio : cat.unitPrice != null ? paraCampo(cat.unitPrice) : l.precio,
            costo: l.costoPuesto ? l.costo : cat.unitCost != null ? paraCampo(cat.unitCost) : "",
            proveedor: l.proveedorPuesto ? l.proveedor : (cat.supplier ?? ""),
          };
        }),
      );
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma]);

  // ── Clients, only once fiado is chosen ─────────────────────────────────────────────────────
  useEffect(() => {
    if (pago !== "fiado" || clientes) return;
    clientesDelFormulario().then((lista) => {
      setClientes(lista);
      if (!clienteId && clienteDicho) {
        const halladas = forgivingSearch(clienteDicho, lista, (c) => c.name);
        if (halladas.length === 1) setClienteId(halladas[0].id);
      }
    });
  }, [pago, clientes, clienteId, clienteDicho]);

  useEffect(() => {
    onSucio(lineas.some((l) => l.productId || l.nuevo || l.precio.trim()) || nota.trim().length > 0 || fotos.length > 0);
  }, [lineas, nota, fotos, onSucio]);

  // ── The figures ─────────────────────────────────────────────────────────────────────────────
  const cuentas = lineas.map((l) => cuentaDeLinea(l));
  const total = roundMoney(cuentas.reduce((s, c) => s + (c.importe ?? 0), 0), moneda, usdEur);
  const ganancias = cuentas.map((c) => c.ganancia);
  const gananciaVenta = ganancias.every((g) => g != null) ? (ganancias as number[]).reduce((s, g) => s + g, 0) : null;
  const tasa = venezuela && rates ? (moneda === "EUR" ? rates.eur : rates.usd) : null;
  const fmt = (n: number) => formatPriceAmount(n, moneda, usdEur);

  function cuentaDeLinea(l: Linea) {
    const cantidad = num(l.cantidad);
    const precio = num(l.precio);
    const costo = num(l.costo);
    const comision = num(l.comision) ?? 0;
    const importe = cantidad != null && precio != null ? roundMoney(cantidad * precio, moneda, usdEur) : null;
    const ganancia =
      cantidad != null && precio != null && costo != null ? roundMoney(cantidad * (precio - costo) - comision, moneda, usdEur) : null;
    const pct = ganancia != null && costo != null && cantidad != null && costo > 0 ? Math.round((ganancia / (cantidad * costo)) * 100) : null;
    return { cantidad, precio, costo, comision, importe, ganancia, pct };
  }

  // The abono, in the book and as typed.
  const abonoTecleado = num(abono);
  const abonoEnLibro =
    abonoTecleado == null
      ? 0
      : monedaAbono === "VES"
        ? tasa
          ? roundMoney(abonoTecleado / tasa, moneda, usdEur)
          : 0
        : roundMoney(abonoTecleado, moneda, usdEur);
  const queda = roundMoney(total - abonoEnLibro, moneda, usdEur);
  const cliente = clientes?.find((c) => c.id === clienteId) ?? null;
  const debeHoy = cliente ? (moneda === "EUR" ? cliente.eur : moneda === "COP" ? cliente.cop : cliente.usd) : 0;

  // The capture against the total, in the capture's own currency (D72 and the approved proposal:
  // a different amount warns with both figures and still lets the sale through).
  const capturaVsTotal = (() => {
    if (!pagoLeido || pago !== "contado" || total <= 0 || otrosPagos.length) return null;
    if (pagoLeido.moneda === "VES" && tasa) {
      const totalBs = total * tasa;
      return Math.abs(pagoLeido.monto - totalBs) > Math.max(1, totalBs * 0.005) ? { captura: formatBs(pagoLeido.monto), venta: formatBsHoy(totalBs) } : null;
    }
    if (pagoLeido.moneda === moneda) {
      return Math.abs(pagoLeido.monto - total) > 0.005 ? { captura: fmt(pagoLeido.monto), venta: fmt(total) } : null;
    }
    return null;
  })();

  // ── The payments of a cash sale (D84) ───────────────────────────────────────────────────────
  // One payment is the total. With more, each has its amount; the LAST one, while nobody typed it,
  // carries what is missing, so «Pago móvil 20» leaves «Cashea 35» by itself.
  const filasDePago: OtroPago[] = [{ key: "primero", metodo, monto: montoPrimero, puesto: montoPrimero.trim() !== "", deFoto: primeroDeFoto }, ...otrosPagos];
  const montosDePago: number[] = (() => {
    if (!otrosPagos.length) return [total];
    const tecleados = filasDePago.map((f) => (f.puesto ? num(f.monto) ?? 0 : 0));
    const ultimo = filasDePago.length - 1;
    if (!filasDePago[ultimo].puesto) {
      const otros = tecleados.slice(0, ultimo).reduce((a, b) => a + b, 0);
      tecleados[ultimo] = Math.max(0, roundMoney(total - otros, moneda, usdEur));
    }
    return tecleados.map((n) => roundMoney(n, moneda, usdEur));
  })();
  const pagadoEnFilas = roundMoney(montosDePago.reduce((a, b) => a + b, 0), moneda, usdEur);
  const descuadre = roundMoney(total - pagadoEnFilas, moneda, usdEur);
  // Owner's text of 2026-12-28: «Los pagos no cuadran. Pago móvil $20 + Cashea $20, faltan $15.»,
  // with the app's cents.
  const textoDescuadre = () => {
    const partes = filasDePago.map((f, i) => `${f.metodo ? methodLabel(f.metodo, moneda) : `Pago ${i + 1}`} ${fmt(montosDePago[i])}`);
    return `Los pagos no cuadran. ${partes.join(" + ")}, ${descuadre > 0 ? "faltan" : "sobran"} ${fmt(Math.abs(descuadre))}.`;
  };
  function agregarPago() {
    // The first amount stops being «the total» and becomes a figure of its own.
    if (!otrosPagos.length && !montoPrimero.trim()) setMontoPrimero("");
    setOtrosPagos((ps) => [
      // The one that was last keeps the figure it was showing.
      ...ps.map((p, i) => (i === ps.length - 1 && !p.puesto ? { ...p, monto: paraCampo(montosDePago[i + 1]), puesto: true } : p)),
      { key: crypto.randomUUID(), metodo: "", monto: "", puesto: false },
    ]);
    setErrores((e) => ({ ...e, pagos: "" }));
  }

  // ── What the capture says that deserves a second look (D84, B10 and B14) ───────────────────
  const hoyYmd = ymdInZone(new Date(), zona);
  const capturaVieja = pagoLeido?.fecha && pagoLeido.fecha !== hoyYmd ? pagoLeido.fecha : null;
  useEffect(() => {
    const ref = pagoLeido?.referencia?.trim();
    if (!ref) return;
    let vivo = true;
    referenciaDelPagoUsada(ref).then((r) => vivo && setRefUsada(r));
    return () => {
      vivo = false;
    };
  }, [pagoLeido?.referencia]);

  // ── The cards suggested from a product photo (D84, B10) ────────────────────────────────────
  // Only products that exist, at most 3, none picked by itself. A name written on the photo
  // searches as typed; without one, each word of what Sevenz saw scores the product's name.
  const sugerencias = useMemo(() => {
    if (!productoLeido) return [] as ProductoParaVenta[];
    const escrito = productoLeido.venta?.nombre;
    if (escrito) return forgivingSearch(escrito, productos, (x) => x.name).slice(0, 3);
    const palabras = [productoLeido.nombre, productoLeido.descripcion, ...productoLeido.busqueda]
      .filter((x): x is string => Boolean(x))
      .flatMap((x) => x.toLowerCase().split(/[^a-záéíóúñü0-9]+/i))
      .filter((w) => w.length >= 3 && !PALABRAS_VACIAS.has(w));
    const unicas = [...new Set(palabras)];
    // A colour only breaks ties between products that already match by WHAT they are: alone,
    // «blanco» from a pair of shoes brought «Arroz blanco» and «Queso blanco» (measured in DEV on
    // 2026-12-28 with the owner's photo).
    const que = unicas.filter((w) => !COLORES.has(w));
    const colores = unicas.filter((w) => COLORES.has(w));
    if (!que.length) return [];
    return productos
      .map((p, i) => {
        const base = que.reduce((acc, w) => acc + forgivingScore(w, p.name), 0);
        return { p, i, score: base > 0 ? base + colores.reduce((acc, w) => acc + forgivingScore(w, p.name), 0) : 0 };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, 3)
      .map((x) => x.p);
  }, [productoLeido, productos]);

  // ── Lines ───────────────────────────────────────────────────────────────────────────────────
  function cambiarLinea(key: string, cambio: Partial<Linea>) {
    setLineas((ls) => ls.map((l) => (l.key === key ? { ...l, ...cambio } : l)));
    setErrores((e) => {
      const resto = { ...e };
      for (const k of [`linea-${key}`, `precio-${key}`, `cantidad-${key}`]) delete resto[k];
      return resto;
    });
  }
  function elegirProducto(key: string, p: ProductoParaVenta) {
    cambiarLinea(key, { productId: p.id, nombre: p.name, nuevo: false, dicho: null, catalogo: null, costoPuesto: false });
  }
  function crearProducto(key: string, nombre: string) {
    cambiarLinea(key, { productId: null, nombre: nombre.trim().slice(0, 120), nuevo: true, dicho: null, catalogo: null, precioPuesto: true, costoPuesto: true });
  }

  // ── Photos (D71) ────────────────────────────────────────────────────────────────────────────
  async function subirFotos(lista: FileList | null) {
    if (!lista?.length) return;
    const libres = MAX_FOTOS - fotos.length;
    const archivos = Array.from(lista).slice(0, libres);
    if (lista.length > libres) toast.error(`Son ${MAX_FOTOS} fotos como máximo.`);
    if (!archivos.length) return;
    setSubiendo(true);
    const rutas: string[] = [];
    const locales: Record<string, string> = {};
    try {
      for (const file of archivos) {
        const path = `${ownerId}/chat/${crypto.randomUUID()}.jpg`;
        const blob = await fileToResizedBlob(file);
        await uploadFile("attachments", path, blob, { contentType: "image/jpeg" });
        rutas.push(path);
        locales[path] = URL.createObjectURL(blob);
      }
    } catch (e) {
      console.error("[asistente] subir foto:", e);
      toast.error("No pudimos subir la foto. Vuelve a intentarlo.");
    }
    if (!rutas.length) {
      setSubiendo(false);
      return;
    }
    subidasPropias.current.push(...rutas);
    setUrls((u) => ({ ...u, ...locales }));
    const r = await leerFotosDelFormularioAccion(rutas);
    setSubiendo(false);
    const nuevas: FotoDeVenta[] = r.ok ? r.fotos : rutas.map((path) => ({ path, kind: "producto" as const }));
    setFotos((f) => [...f, ...nuevas].slice(0, MAX_FOTOS));
    if (r.ok && r.pagoLeido && !pagoLeido) {
      setPagoLeido(r.pagoLeido);
      if (!metodo) {
        const pm = metodoDicho(r.pagoLeido.metodo, moneda) ?? (r.pagoLeido.moneda === "VES" ? metodoDicho("pago móvil", moneda) : null);
        if (pm) setMetodo(pm);
      }
      if (pago === "fiado" && !abono) prellenarAbono(r.pagoLeido, moneda);
    }
    // A product photo added here fills only an EMPTY first line, never one already chosen.
    if (r.ok && r.productoLeido && !productoLeido) {
      setProductoLeido(r.productoLeido);
      const primera = lineas[0];
      if (lineas.length === 1 && primera && !primera.productId && !primera.nuevo && !primera.precio.trim()) {
        setLineas([{ ...lineaDeLaFoto(r.productoLeido, moneda), key: primera.key }]);
        const n = notaLeida(r.productoLeido, moneda, usdEur);
        if (n && !nota.trim()) setNota(n.slice(0, 500));
        if (!otrosPagos.length) aplicarPagosDeLaFoto(r.productoLeido.venta?.pagos ?? [], r.productoLeido.venta?.moneda ?? null, moneda);
      }
    }
  }
  function quitarFoto(path: string) {
    setFotos((f) => f.filter((x) => x.path !== path));
    // Only what this form uploaded is deleted: a photo from the chat stays in its bubble.
    if (subidasPropias.current.includes(path)) discardUploads("attachments", [path]);
  }
  function cambiarEtiqueta(path: string) {
    setFotos((f) => f.map((x) => (x.path === path ? { ...x, kind: x.kind === "pago" ? "producto" : "pago" } : x)));
  }

  // ── Checks, step by step ────────────────────────────────────────────────────────────────────
  // Each step checks its own fields before the next opens; the first one missing from the top is
  // scrolled to (CLAUDE.md, «UN CAMPO OBLIGATORIO QUE FALTA, LA PANTALLA VA HASTA ÉL»).
  function siguiente(desde: "producto" | "precio" | "pago") {
    const e: Record<string, string> = {};
    const orden: string[] = [];
    if (desde === "producto") {
      lineas.forEach((l) => {
        if (!l.productId && !l.nuevo) e[`linea-${l.key}`] = l.dicho ? `Elige cuál es «${l.dicho}».` : "Elige el producto.";
        orden.push(`linea-${l.key}`);
      });
    } else if (desde === "precio") {
      lineas.forEach((l) => {
        if (!((num(l.cantidad) ?? 0) > 0)) e[`cantidad-${l.key}`] = "Escribe la cantidad.";
        if (!((num(l.precio) ?? 0) > 0)) e[`precio-${l.key}`] = "Escribe el precio.";
        orden.push(`cantidad-${l.key}`, `precio-${l.key}`);
      });
    } else {
      if (pago === "contado") {
        if (!metodo) e.metodo = FALTA_METODO;
        otrosPagos.forEach((p) => {
          if (!p.metodo) e[`metodo-${p.key}`] = FALTA_METODO;
        });
        // Owner's decision of 2026-12-28, «No, debe cuadrar»: the payments add up to the total.
        if (otrosPagos.length && Math.abs(descuadre) > 0.000001) e.pagos = textoDescuadre();
      }
      if (pago === "fiado") {
        if (!clienteId) e.cliente = "Elige el cliente.";
        if (abonoTecleado != null && abonoTecleado > 0 && !metodo) e.metodo = FALTA_METODO;
        if (abonoTecleado != null && abonoTecleado > 0 && monedaAbono === "VES" && !tasa) e.abono = "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.";
        if (abonoEnLibro > total) e.abono = "El abono es más que la venta.";
        if (total > 0 && queda <= 0) e.abono = "Si paga todo hoy, es de contado.";
      }
      orden.push("cliente", "abono", "metodo", ...otrosPagos.map((p) => `metodo-${p.key}`), "pagos");
    }
    setErrores(e);
    const primero = orden.find((k) => e[k]);
    if (primero) {
      mostrarCampo(`campo-${primero}`);
      return;
    }
    onPaso(desde === "producto" ? "precio" : desde === "precio" ? "pago" : "review");
  }

  // ── Save ────────────────────────────────────────────────────────────────────────────────────
  async function registrar() {
    setGuardando(true);
    try {
      // D40: the new products first. If one fails, nothing else is written.
      const ids: Record<string, string> = {};
      for (const l of lineas.filter((x) => x.nuevo)) {
        const c = cuentaDeLinea(l);
        const margen = c.costo != null && c.precio != null && c.costo > 0 ? marginFromPrice(c.costo, moneda, c.precio, moneda, rates) : null;
        const r = await createProduct({
          analitica: { source: "assistant" },
          name: l.nombre,
          unit: null,
          activeCurrenciesRetail: [moneda],
          activeCurrenciesWholesale: [moneda],
          priceRetail: l.precio,
          priceWholesale: null,
          fixedRetail: {},
          fixedWholesale: {},
          cost: c.costo != null ? l.costo : null,
          costCurrency: c.costo != null ? moneda : null,
          costCurrencyOther: null,
          marginRetailPct: margen != null ? String(margen) : null,
          marginWholesalePct: null,
          stockOpening: null,
          supplier: l.proveedor.trim() || null,
          wholesaleMinQuantity: null,
          publishedRetail: false,
          publishedWholesale: false,
          photoPath: null,
          description: null,
        });
        if (r.error || !r.id) {
          toast.error(r.error ?? "No pudimos crear el producto.");
          return;
        }
        ids[l.key] = r.id;
        // Into the phone's copy at once, so the next sale finds it (rule 2 of the search rule).
        cambiarLinea(l.key, { productId: r.id, nuevo: false });
      }

      // D84, «Campo en el paso 2»: a supplier that differs from the catalogue's changes the
      // product first, so the sale's line freezes the new one. Empty never wipes it.
      for (const l of lineas) {
        const prov = l.proveedor.trim();
        if (!l.productId || l.nuevo || !prov || prov === (l.catalogo?.proveedor ?? "")) continue;
        const r = await cambiarProveedorDesdeVenta(l.productId, prov);
        if (r.error) {
          toast.error(r.error);
          return;
        }
      }

      let clientId = clienteId;
      if (pago === "contado") {
        const m = await resolverMostrador();
        if ("error" in m) {
          toast.error(m.error);
          return;
        }
        clientId = m.id;
      }
      if (!clientId) return;

      const lineasVenta = lineas.map((l) => {
        const c = cuentaDeLinea(l);
        const cat = l.catalogo;
        const canal: { precio?: number; costo?: number; comision?: number } = {};
        // Only what differs from the catalogue travels: an untouched price keeps the promotion.
        if (c.precio != null && (cat?.precio == null || Math.abs(c.precio - cat.precio) > 0.000001)) canal.precio = c.precio;
        if (c.costo != null && (cat?.costo == null || Math.abs(c.costo - cat.costo) > 0.000001)) canal.costo = c.costo;
        if (c.comision > 0) canal.comision = c.comision;
        return {
          productId: (l.productId ?? ids[l.key])!,
          quantity: c.cantidad!,
          currency: moneda,
          ...(Object.keys(canal).length ? { canal } : {}),
        };
      });

      const pagos =
        pago === "contado" && otrosPagos.length
          ? // D84: one payment per row, each with its method, adding up to the total (checked in
            // `siguiente`, and `registrarVenta` refuses more than the sale anyway).
            filasDePago
              .map((f, i) => ({ currency: moneda, amount: montosDePago[i], paymentMethod: (f.metodo || null) as PaymentMethod | null }))
              .filter((p) => p.amount > 0)
          : pago === "contado"
          ? [
              {
                currency: moneda,
                amount: total,
                paymentMethod: (metodo || null) as PaymentMethod | null,
                // The capture's bolívares are what was paid, as read (approved proposal of the
                // capture): stored as typed, never recomputed from the total.
                ...(pagoLeido?.moneda === "VES" && venezuela ? { entryCurrency: "VES" as const, entryAmount: pagoLeido.monto } : {}),
              },
            ]
          : abonoTecleado != null && abonoTecleado > 0
            ? [
                {
                  currency: moneda,
                  amount: abonoEnLibro,
                  paymentMethod: (metodo || null) as PaymentMethod | null,
                  ...(monedaAbono === "VES" ? { entryCurrency: "VES" as const, entryAmount: abonoTecleado } : {}),
                },
              ]
            : [];

      const credito =
        pago === "fiado" ? [{ currency: moneda, plazoDias: Number(plazo), cuotas: Number(cuotas) > 1 ? Number(cuotas) : null }] : [];

      const r = await registrarVentaDelAsistente({
        draftId: abrir === "nueva" ? null : abrir,
        referencia: pagoLeido?.referencia ?? null,
        resumen: resumen(),
        venta: {
          clientId,
          lineas: lineasVenta,
          pagos,
          credito,
          nota: nota.trim() ? nota.trim().slice(0, 500) : null,
          canal: "assistant",
          fotos,
        },
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      // A product created here reaches the phone's copy with its real price block, from the server.
      if (Object.keys(ids).length) void loadSaleCatalog(ownerId);
      subidasPropias.current = [];
      onRegistrada(r.turnos);
    } finally {
      setGuardando(false);
    }
  }

  // «Pago móvil» alone; «Pago móvil $20,00 + Cashea $35,00» with two payments (D84).
  const comoSePaga = otrosPagos.length
    ? filasDePago.map((f, i) => `${f.metodo ? methodLabel(f.metodo, moneda) : `Pago ${i + 1}`} ${fmt(montosDePago[i])}`).join(" + ")
    : metodo
      ? methodLabel(metodo, moneda)
      : "";

  function resumen(): string {
    const productos = productosVendidos(lineas.map((l) => ({ nombre: l.nombre, cantidad: num(l.cantidad) ?? 1 })));
    const como = pago === "contado" ? `de contado${comoSePaga ? ` · ${comoSePaga}` : ""}` : `a fiado de ${cliente?.name ?? ""}`;
    const lineasResumen = [productos, `${fmt(total)} ${como}.`];
    if (gananciaVenta != null) lineasResumen.push(`Ganancia: ${fmt(gananciaVenta)}.`);
    return lineasResumen.join("\n");
  }

  // Leaving without saving: the photos this form uploaded go (the chat's own stay).
  useEffect(
    () => () => {
      if (subidasPropias.current.length) discardUploads("attachments", subidasPropias.current);
    },
    [],
  );

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  if (cargando) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (paso === "review") {
    return (
      <Revision
        lineas={lineas}
        cuentas={cuentas}
        fmt={fmt}
        total={total}
        gananciaVenta={gananciaVenta}
        como={
          pago === "contado"
            ? `De contado${comoSePaga ? ` · ${comoSePaga}` : ""}`
            : `Fiado · ${cliente?.name ?? ""}`
        }
        abono={pago === "fiado" && abonoEnLibro > 0 ? { abona: fmt(abonoEnLibro), queda: fmt(queda) } : null}
        nota={nota.trim().length > 0}
        nFotos={fotos.length}
        guardando={guardando}
        onRegistrar={registrar}
        onVolver={() => onPaso("pago")}
      />
    );
  }

  const varias = lineas.length > 1;
  const plazoDias = Number(plazo);
  const hoy = ymdInZone(new Date(), zona);
  const nCuotas = Number(cuotas);
  const numeroDePaso = paso === "precio" ? 2 : paso === "pago" ? 3 : 1;
  const montoLeido = (p: PagoLeido) =>
    p.moneda === "VES" ? formatBs(p.monto) : formatPriceAmount(p.monto, p.moneda as PriceCurrency, usdEur);

  // The title, the × and the bar stay at the top while the step scrolls (D50's border: in the
  // window and on the phone's full screen, the title and the step's button stay in view).
  const cabecera = (
    <div className="sticky top-0 z-10 -mx-4 -mt-4 flex flex-col gap-4 bg-background px-4 pt-4 pb-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          {numeroDePaso > 1 ? (
            <button
              type="button"
              aria-label="Volver al paso anterior"
              onClick={() => onPaso(PASO_ANTERIOR[paso] ?? "producto")}
              className="-ml-1 flex size-8 items-center justify-center rounded-md hover:bg-muted"
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : null}
          <h2 className="text-lg font-semibold">Registrar venta</h2>
        </div>
        <button type="button" aria-label="Cerrar" onClick={onCerrar} className="flex size-8 items-center justify-center rounded-md hover:bg-muted">
          <X className="size-5" />
        </button>
      </div>
      <StepProgress step={numeroDePaso} total={3} label={numeroDePaso === 1 ? "Producto" : numeroDePaso === 2 ? "Precio" : "Pago"} />
    </div>
  );

  const miniaturas = fotos.length ? (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1">
        {fotos.map((f, i) => (
          <button
            key={f.path}
            type="button"
            aria-label={`Ver la foto ${i + 1} completa`}
            onClick={() => {
              setFotoAbierta(i);
              onPaso("foto");
            }}
            className="relative size-16 shrink-0"
          >
            {urls[f.path] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={urls[f.path]} alt="" className="size-16 rounded-lg border object-cover" />
            ) : (
              <span className="block size-16 rounded-lg border bg-muted" />
            )}
            <span className="absolute bottom-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
              {f.kind === "pago" ? "Pago" : "Producto"}
            </span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Toca la foto para verla completa.</p>
    </div>
  ) : null;

  // ── Step 1 · Producto ───────────────────────────────────────────────────────────────────────
  if (paso === "producto" || paso === "foto") {
    const avisos = [
      capturaVieja ? `La captura es del ${diaCorto(capturaVieja)} y hoy es ${diaCorto(hoy)}. Revisa que no sea un pago viejo.` : null,
      refUsada && pagoLeido?.referencia
        ? `La ref. ${pagoLeido.referencia} ya está en ${refUsada.mostrador || !refUsada.cliente ? "una venta de contado" : `la venta de ${refUsada.cliente}`} del ${diaCorto(ymdInZone(new Date(refUsada.fecha), zona))}. Revisa que no sea la misma captura.`
        : null,
    ].filter((x): x is string => Boolean(x));
    // Only a text that says something about the sale gets its card: a stray caption is noise.
    const textoLeido = productoLeido?.venta ? productoLeido.texto : null;
    return (
      <div className="flex min-h-full shrink-0 flex-col gap-4 px-4 pt-4">
        {cabecera}

        {pagoLeido ? (
          <div className="flex flex-col gap-1 rounded-lg bg-[#f5f5f5] p-3 dark:bg-muted">
            <span className="text-sm font-medium">Pago leído de la captura</span>
            <span className="text-base font-semibold tabular-nums">
              {montoLeido(pagoLeido)}
              {pagoLeido.referencia ? ` · ref. ${pagoLeido.referencia}` : ""}
            </span>
            {detalleDelPago(pagoLeido, moneda) ? <span className="text-xs text-muted-foreground">{detalleDelPago(pagoLeido, moneda)}</span> : null}
            <span className="text-xs text-muted-foreground">Revísalo antes de registrar.</span>
            {avisos.map((a) => (
              <p key={a} className="rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
                {a}
              </p>
            ))}
            {!textoLeido ? miniaturas : null}
          </div>
        ) : null}

        {textoLeido ? (
          <div className="flex flex-col gap-1 rounded-lg bg-[#f5f5f5] p-3 dark:bg-muted">
            <span className="text-sm font-medium">Texto leído de la foto</span>
            <p className="whitespace-pre-line text-xs text-[#525252] dark:text-muted-foreground">{textoLeido}</p>
            <span className="text-xs text-muted-foreground">Cada dato va a su campo en los pasos siguientes. Lo que no tiene campo va a la nota.</span>
            {miniaturas}
          </div>
        ) : null}

        {!pagoLeido && !textoLeido ? miniaturas : null}

        {lineas.map((l, i) => {
          const sinElegir = !l.productId && !l.nuevo;
          // The cards stay once one is picked, that one marked, so another tap changes it (B11).
          const escrito = productoLeido?.venta?.nombre ?? null;
          // A name WRITTEN in the photo that found its product picks it like a name said in the
          // chat, with no cards (B15); cards picked from what the photo shows stay, marked (B11).
          const conSugerencias =
            l.deFoto && productoLeido && (sinElegir || (!escrito && sugerencias.some((p) => p.id === l.productId)));
          const ayudaFoto = conSugerencias && sinElegir
            ? escrito
              ? sugerencias.length
                ? `Leído de la foto: «${escrito}». Elige cuál es, o créalo.`
                : `No encontré «${escrito}» ni nada parecido en tu inventario.`
              : productoLeido.descripcion
                ? `En la foto: ${productoLeido.descripcion.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase())}.`
                : undefined
            : undefined;
          const nombreParaCrear = escrito ?? productoLeido?.nombre ?? null;
          return (
            <div key={l.key} className="flex flex-col gap-3">
              <CamposDeLinea
                parte="producto"
                etiqueta={varias ? `Producto ${i + 1}` : "Producto"}
                ayudaExtra={ayudaFoto}
                onQuitar={varias ? () => setLineas((ls) => ls.filter((x) => x.key !== l.key)) : undefined}
                linea={l}
                cuenta={cuentas[i]}
                productos={productos}
                moneda={moneda}
                monedas={monedas}
                onMoneda={setMoneda}
                tasa={tasa}
                fmt={fmt}
                errores={errores}
                enTarjeta={false}
                onCambio={(cambio) => cambiarLinea(l.key, cambio)}
                onElegir={(p) => elegirProducto(l.key, p)}
                onCrear={(nombre) => crearProducto(l.key, nombre)}
              />
              {conSugerencias && sugerencias.length ? (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">¿Es alguno de estos?</span>
                  <div className="grid grid-cols-3 gap-2">
                    {sugerencias.map((p) => {
                      const precio = precioEnMoneda(p.producto.retail, moneda, rates, usdEur);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => elegirProducto(l.key, p)}
                          aria-pressed={l.productId === p.id}
                          className={cn(
                            "flex flex-col gap-1 rounded-lg border bg-background p-1.5 pb-2 text-left",
                            l.productId === p.id && "border-2 border-foreground",
                          )}
                        >
                          <span className="relative block aspect-square w-full overflow-hidden rounded-md bg-muted">
                            {p.photoPath ? (
                              <ProductThumbnail path={p.photoPath} alt="" fill sizes="110px" fit="card" />
                            ) : (
                              <ProductInitials name={p.name} className="text-sm" />
                            )}
                          </span>
                          <span className="line-clamp-2 text-xs font-medium">{p.name}</span>
                          {precio != null ? <span className="text-xs tabular-nums">{fmt(precio)}</span> : null}
                          {p.stock != null ? <span className="text-xs text-muted-foreground">Disponible: {formatAmountForInput(p.stock)}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {conSugerencias && sinElegir && nombreParaCrear ? (
                <button
                  type="button"
                  onClick={() => crearProducto(l.key, nombreParaCrear)}
                  className="flex items-center gap-2 self-start text-sm font-medium"
                >
                  <Plus className="size-4" /> Crear «{nombreParaCrear}»
                </button>
              ) : null}
            </div>
          );
        })}

        <StickyActions>
          <Button type="button" className="h-10 w-full text-base" disabled={subiendo} onClick={() => siguiente("producto")}>
            Siguiente
          </Button>
        </StickyActions>

        {paso === "foto" && fotos.length ? (
          <FotoCompleta
            fotos={fotos}
            urls={urls}
            inicial={Math.min(fotoAbierta, fotos.length - 1)}
            pagoLeido={pagoLeido ? `${montoLeido(pagoLeido)}${pagoLeido.referencia ? ` · ref. ${pagoLeido.referencia}` : ""}` : null}
            onCerrar={() => onPaso("producto")}
          />
        ) : null}
      </div>
    );
  }

  // ── Step 2 · Precio ─────────────────────────────────────────────────────────────────────────
  if (paso === "precio") {
    return (
      <div className="flex min-h-full shrink-0 flex-col gap-4 px-4 pt-4">
        {cabecera}
        {lineas.map((l, i) => {
          const c = cuentas[i];
          const campos = (
            <CamposDeLinea
              parte="cifras"
              linea={l}
              cuenta={c}
              productos={productos}
              moneda={moneda}
              monedas={monedas}
              onMoneda={setMoneda}
              tasa={tasa}
              fmt={fmt}
              errores={errores}
              enTarjeta={varias}
              onCambio={(cambio) => cambiarLinea(l.key, cambio)}
              onElegir={(p) => elegirProducto(l.key, p)}
              onCrear={(nombre) => crearProducto(l.key, nombre)}
            />
          );
          if (!varias) {
            return (
              <div key={l.key} className="flex flex-col gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-base font-semibold">{l.nombre}</span>
                  {ayudaDeProducto(l) ? <span className="text-xs text-muted-foreground">{ayudaDeProducto(l)}</span> : null}
                </div>
                {campos}
              </div>
            );
          }
          return (
            <div key={l.key} className="flex flex-col gap-3 rounded-lg bg-[#f5f5f5] px-3 py-2.5 dark:bg-muted">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {l.nombre || l.dicho || "Producto"} × {formatAmountForInput(c.cantidad ?? 0)}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-sm font-medium tabular-nums">{c.importe != null ? fmt(c.importe) : "—"}</span>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline"
                    onClick={() => setLineas((ls) => ls.filter((x) => x.key !== l.key))}
                  >
                    Quitar
                  </button>
                </span>
              </div>
              {campos}
            </div>
          );
        })}

        {/* «+ Agregar otro producto» goes back to step 1 for the next one (frame B12's note). */}
        <button
          type="button"
          onClick={() => {
            setLineas((ls) => [...ls, nuevaLinea()]);
            onPaso("producto");
          }}
          className="flex items-center gap-2 self-start text-sm font-medium"
        >
          <Plus className="size-4" /> Agregar otro producto
        </button>

        {varias ? (
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Ganancia de la venta</span>
            <span className="text-base font-semibold tabular-nums">{gananciaVenta != null ? fmt(gananciaVenta) : "—"}</span>
          </div>
        ) : null}

        <StickyActions>
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Total</span>
            <span className="text-lg font-semibold tabular-nums">{fmt(total)}</span>
          </div>
          <Button type="button" className="h-10 w-full text-base" onClick={() => siguiente("precio")}>
            Siguiente
          </Button>
        </StickyActions>
      </div>
    );
  }

  // ── Step 3 · Pago ───────────────────────────────────────────────────────────────────────────
  const ayudaMetodo = pagoLeido
    ? `Leído de la captura: ${montoLeido(pagoLeido)}${pagoLeido.referencia ? `, ref. ${pagoLeido.referencia}` : ""}. Revísalo antes de registrar.`
    : undefined;
  const selectorDeMetodo = (valor: PaymentMethod | "", onValor: (m: PaymentMethod) => void, className?: string) => (
    <Select value={valor} onValueChange={(v) => onValor(v as PaymentMethod)}>
      <SelectTrigger className={cn("w-full", className)}>
        <SelectValue placeholder="Seleccionar opción" />
      </SelectTrigger>
      <SelectContent>
        {methodsForBook(moneda).map((m) => (
          <SelectItem key={m.value} value={m.value}>
            {m.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return (
    <div className="flex min-h-full shrink-0 flex-col gap-4 px-4 pt-4">
      {cabecera}

      <Campo label="¿Cómo paga?">
        <div className="flex gap-6">
          {(["contado", "fiado"] as const).map((p) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="como-paga"
                checked={pago === p}
                onChange={() => setPago(p)}
                className="size-4 accent-[#272727]"
              />
              {p === "contado" ? "De contado" : "Fiado o crédito"}
            </label>
          ))}
        </div>
      </Campo>

      {pago === "fiado" ? (
        <>
          <Campo
            id="campo-cliente"
            label="Cliente"
            error={errores.cliente}
            ayuda={
              cliente
                ? debeHoy > 0
                  ? `Debe hoy ${fmt(debeHoy)}. Con esta venta quedaría en ${fmt(roundMoney(debeHoy + Math.max(0, queda), moneda, usdEur))}.`
                  : `No debe nada hoy. Con esta venta quedaría en ${fmt(Math.max(0, queda))}.`
                : clienteDicho && clientes
                  ? `Dijiste «${clienteDicho}». Elige cuál es.`
                  : undefined
            }
          >
            <Buscador
              valor={cliente?.name ?? ""}
              placeholder="Elige el cliente"
              inicial={clienteDicho ?? ""}
              cargando={!clientes}
              opciones={clientes ?? []}
              nombre={(x) => x.name}
              onElegir={(x) => {
                setClienteId(x.id);
                setErrores((e) => ({ ...e, cliente: "" }));
              }}
            />
          </Campo>
          <Campo
            id="campo-abono"
            label="Abono (paga ahora)"
            error={errores.abono}
            ayuda={
              abonoTecleado != null && abonoTecleado > 0 && abonoEnLibro > total
                ? `Es más que la venta, que suma ${fmt(total)}.`
                : abonoTecleado != null && abonoTecleado > 0
                ? monedaAbono === "VES"
                  ? `${fmt(abonoEnLibro)} hoy. Queda por pagar ${fmt(Math.max(0, queda))}.`
                  : `${tasa ? `${formatBsHoy(abonoTecleado * tasa)}. ` : ""}Queda por pagar ${fmt(Math.max(0, queda))}.`
                : `Si no abona nada, queda por pagar ${fmt(total)}.`
            }
          >
            <div className="flex gap-2">
              <Input inputMode="decimal" value={abono} onChange={(e) => setAbono(e.target.value)} placeholder="0,00" className="flex-1" />
              <Select value={monedaAbono} onValueChange={(v) => setMonedaAbono(v as MonedaAbono)}>
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[moneda, ...(venezuela ? (["VES"] as const) : [])].map((m) => (
                    <SelectItem key={m} value={m}>
                      {SIMBOLO[m]} {NOMBRE_MONEDA[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Campo>
        </>
      ) : null}

      {pago === "contado" && otrosPagos.length ? (
        // D84 (frames B18 and B19): one row per payment, method and amount.
        <div id="campo-pagos" className="flex flex-col gap-2">
          <span className="text-sm font-medium">Pagos</span>
          {filasDePago.map((f, i) => {
            const errorMetodo = i === 0 ? errores.metodo : errores[`metodo-${f.key}`];
            const esUltimoAuto = i === filasDePago.length - 1 && !f.puesto;
            return (
              <div key={f.key} id={i === 0 ? "campo-metodo" : `campo-metodo-${f.key}`} className="flex flex-col gap-1">
                <div className="flex gap-2">
                  {selectorDeMetodo(
                    f.metodo,
                    (m) => {
                      if (i === 0) setMetodo(m);
                      else setOtrosPagos((ps) => ps.map((p) => (p.key === f.key ? { ...p, metodo: m } : p)));
                      setErrores((e) => ({ ...e, [i === 0 ? "metodo" : `metodo-${f.key}`]: "", pagos: "" }));
                    },
                    "flex-1",
                  )}
                  <div className={cn("flex h-9 w-32 shrink-0 items-center gap-1 rounded-md border px-3", errores.pagos && i === filasDePago.length - 1 && "border-destructive")}>
                    <span className="text-sm text-muted-foreground">{SIMBOLO[moneda]}</span>
                    <input
                      inputMode="decimal"
                      aria-label={`Monto del pago ${i + 1}`}
                      value={esUltimoAuto ? (montosDePago[i] > 0 ? paraCampo(montosDePago[i]) : "") : f.monto}
                      placeholder="0,00"
                      onChange={(e) => {
                        const v = e.target.value;
                        if (i === 0) {
                          setMontoPrimero(v);
                          setPrimeroDeFoto(false);
                        } else setOtrosPagos((ps) => ps.map((p) => (p.key === f.key ? { ...p, monto: v, puesto: true, deFoto: false } : p)));
                        setErrores((er) => ({ ...er, pagos: "" }));
                      }}
                      className="w-full min-w-0 bg-transparent text-sm tabular-nums outline-none"
                    />
                  </div>
                </div>
                {errorMetodo ? (
                  <p className="text-xs text-destructive">{errorMetodo}</p>
                ) : f.deFoto ? (
                  <p className="text-xs text-muted-foreground">Leído de la foto.</p>
                ) : i === 0 && ayudaMetodo ? (
                  <p className="text-xs text-muted-foreground">{ayudaMetodo}</p>
                ) : esUltimoAuto && i > 0 ? (
                  // B18: the sum it comes from, and who pays it when the method says so.
                  <p className="text-xs text-muted-foreground">
                    {`Lo que falta: ${fmt(total)} − ${fmt(montosDePago.slice(0, i).reduce((a, b) => a + b, 0))}.`}
                    {f.metodo === "cashea" ? " Cashea te lo paga después." : ""}
                  </p>
                ) : null}
                {i > 0 ? (
                  <button
                    type="button"
                    className="self-start text-xs text-muted-foreground underline"
                    onClick={() => {
                      setOtrosPagos((ps) => ps.filter((p) => p.key !== f.key));
                      if (otrosPagos.length === 1) setMontoPrimero("");
                      setErrores((e) => ({ ...e, pagos: "" }));
                    }}
                  >
                    Quitar pago
                  </button>
                ) : null}
              </div>
            );
          })}
          <button type="button" onClick={agregarPago} className="flex items-center gap-2 self-start text-sm font-medium">
            <Plus className="size-4" /> Agregar otro pago
          </button>
          <p className="rounded-md bg-[#f5f5f5] px-2.5 py-2 text-xs text-[#525252] tabular-nums dark:bg-muted dark:text-muted-foreground">
            Pagado: {fmt(pagadoEnFilas)} de {fmt(total)}.
          </p>
          {errores.pagos ? <p className="text-xs text-destructive">{errores.pagos}</p> : null}
        </div>
      ) : pago === "contado" || (abonoTecleado != null && abonoTecleado > 0) ? (
        <Campo
          id="campo-metodo"
          label={pago === "contado" ? "Método de pago" : "Método de pago del abono"}
          error={errores.metodo}
          ayuda={ayudaMetodo}
        >
          {selectorDeMetodo(metodo, (m) => {
            setMetodo(m);
            setErrores((e) => ({ ...e, metodo: "" }));
          })}
        </Campo>
      ) : null}
      {pago === "contado" && !otrosPagos.length ? (
        <button type="button" onClick={agregarPago} className="-mt-2 flex items-center gap-2 self-start text-sm font-medium">
          <Plus className="size-4" /> Agregar otro pago
        </button>
      ) : null}
      {capturaVsTotal && pago === "contado" ? (
        <p className="-mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400">
          La captura dice {capturaVsTotal.captura} y la venta suma {capturaVsTotal.venta}. Se registra igual, con lo de la captura como pagado.
        </p>
      ) : null}

      {pago === "fiado" ? (
        <>
          <Campo label="Plazo de pago">
            <Select value={plazo} onValueChange={setPlazo}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLAZOS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label} · hasta el {fechaLarga(addDaysYmd(hoy, o.days!))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Campo>
          <div className="flex flex-col gap-1">
            <CuotasSelect value={cuotas} onValueChange={setCuotas} plazoDias={plazoDias} />
            {nCuotas > 1 && queda > 0 ? (
              <p className="text-xs text-muted-foreground">
                {frasesDeCuotas(splitCuotas(queda, nCuotas, moneda), autoCuotaYmds(new Date(), plazoDias, nCuotas, zona), fmt)}
              </p>
            ) : null}
          </div>
        </>
      ) : null}

      <Campo label="Nota (opcional)">
        <Textarea
          value={nota}
          onChange={(e) => setNota(e.target.value.slice(0, 500))}
          placeholder={pago === "fiado" ? "Ej.: se lleva un par para su hija" : "Ej.: el cliente pidió factura a nombre de la tienda"}
          rows={2}
        />
      </Campo>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Fotos (opcional)</span>
          <span className="text-xs text-muted-foreground">
            {fotos.length}/{MAX_FOTOS}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {fotos.map((f) => (
            <div key={f.path} className="relative size-16 shrink-0">
              {urls[f.path] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={urls[f.path]} alt="" className="size-16 rounded-lg border object-cover" />
              ) : (
                <div className="size-16 rounded-lg border bg-muted" />
              )}
              <button
                type="button"
                onClick={() => cambiarEtiqueta(f.path)}
                className="absolute bottom-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground"
              >
                {f.kind === "pago" ? "Pago" : "Producto"}
              </button>
              <button
                type="button"
                aria-label="Quitar foto"
                onClick={() => quitarFoto(f.path)}
                className="absolute right-1 top-1 z-10 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
          {fotos.length < MAX_FOTOS ? (
            <>
              <button type="button" disabled={subiendo} onClick={() => galeria.current?.click()} className={TILE}>
                {subiendo ? <Loader2 className="size-5 animate-spin" /> : <><Plus className="size-5" /><span className="text-[10px]">Agregar</span></>}
              </button>
              {/* The camera on its own input: `multiple` hides it from the picker on Android
                  (the CT-171 lesson, CLAUDE.md «NUNCA SE ELIMINA UNA FUNCIÓN»). Phones only:
                  a desktop browser ignores `capture`. */}
              <button type="button" disabled={subiendo} onClick={() => camara.current?.click()} className={cn(TILE, "md:hidden")}>
                <Camera className="size-5" />
                <span className="text-[10px]">Foto</span>
              </button>
            </>
          ) : null}
        </div>
        <input ref={galeria} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { subirFotos(e.target.files); e.target.value = ""; }} />
        <input ref={camara} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { subirFotos(e.target.files); e.target.value = ""; }} />
        <p className="text-xs text-muted-foreground">
          La captura del pago y la foto del producto van juntas. Sevenz las separa; toca la etiqueta si se equivocó.
        </p>
      </div>

      <StickyActions>
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Total</span>
          <span className="text-lg font-semibold tabular-nums">{fmt(total)}</span>
        </div>
        <Button type="button" className="h-10 w-full text-base" disabled={subiendo} onClick={() => siguiente("pago")}>
          Revisar venta
        </Button>
      </StickyActions>
    </div>
  );
}

const TILE =
  "flex size-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed text-muted-foreground disabled:opacity-50";

function fechaLarga(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/** «17 dic»: the capture's day, for the D84 warnings. */
function diaCorto(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(Date.UTC(y, m - 1, d, 12)))
    .replace(".", "");
}

/** «Pago móvil a Bancamiga · 17 dic 2026, 11:08 a. m.», with what the capture showed. */
function detalleDelPago(p: PagoLeido, moneda: PriceCurrency): string {
  const conocido = metodoDicho(p.metodo, moneda);
  const metodo = conocido ? methodLabel(conocido, moneda) : p.metodo ? p.metodo.charAt(0).toUpperCase() + p.metodo.slice(1) : null;
  // «Bancamiga, Banco Universal» reads «Bancamiga»: the bank's legal tail says nothing here.
  const banco = p.banco ? p.banco.split(",")[0].trim() : null;
  const quien = metodo && banco ? `${metodo} a ${banco}` : metodo ?? banco;
  const hora = horaDoce(p.hora);
  const cuando = p.fecha ? `${diaCorto(p.fecha)} ${p.fecha.slice(0, 4)}${hora ? `, ${hora}` : ""}` : hora;
  return [quien, cuando].filter(Boolean).join(" · ");
}

/** «11:08» → «11:08 a. m.», «15:30» → «3:30 p. m.»: the app's way of writing an hour (frame B10). */
function horaDoce(hhmm: string | null | undefined): string | null {
  const m = hhmm?.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return hhmm ?? null;
  const h = Number(m[1]);
  if (h > 23) return hhmm ?? null;
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "a. m." : "p. m."}`;
}

/** What the product field says under it: from the catalogue with its stock, or new. */
function ayudaDeProducto(l: Linea): string | undefined {
  const stock = l.catalogo?.stock;
  return l.nuevo
    ? "Producto nuevo: se crea en tu catálogo con este precio y costo."
    : l.productId
      ? stock != null
        ? `Del catálogo. ${stock === 1 ? "Queda 1" : `Quedan ${formatAmountForInput(stock)}`} en inventario.`
        : "Del catálogo."
      : l.dicho
        ? `Dijiste «${l.dicho}». Elige cuál es, o créalo.`
        : undefined;
}

/**
 * B10b: one photo open whole, over a dark background, to check with one's own eyes what Sevenz
 * read. Several photos pass sideways. Closing (×, or the phone's back, which is this step's own
 * history position) returns to step 1 with nothing lost.
 */
export function FotoCompleta({
  fotos,
  urls,
  inicial,
  pagoLeido,
  onCerrar,
}: {
  fotos: FotoDeVenta[];
  urls: Record<string, string>;
  inicial: number;
  pagoLeido: string | null;
  onCerrar: () => void;
}) {
  const [i, setI] = useState(inicial);
  const tira = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tira.current;
    if (el) el.scrollLeft = inicial * el.clientWidth;
  }, [inicial]);
  const f = fotos[i] ?? fotos[0];
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-4 rounded-none border-0 bg-[#0a0a0a] p-4 text-[#f5f5f5] sm:max-w-none"
      >
        <DialogTitle className="sr-only">Foto completa</DialogTitle>
        <div className="flex items-center justify-between">
          <span className="text-sm">
            Foto {i + 1} de {fotos.length}
          </span>
          <button type="button" aria-label="Cerrar la foto" onClick={onCerrar} className="flex size-8 items-center justify-center rounded-md">
            <X className="size-6" />
          </button>
        </div>
        <div
          ref={tira}
          onScroll={(e) => {
            const el = e.currentTarget;
            const n = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
            if (n !== i && n >= 0 && n < fotos.length) setI(n);
          }}
          className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto"
        >
          {fotos.map((x) => (
            <div key={x.path} className="flex h-full w-full shrink-0 snap-center items-center justify-center">
              {urls[x.path] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={urls[x.path]} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
              ) : (
                <div className="h-full w-full rounded-lg bg-[#262626]" />
              )}
            </div>
          ))}
        </div>
        <span className="self-start rounded-md bg-[#f5f5f5] px-2.5 py-1 text-xs font-medium text-[#272727]">
          {f.kind === "pago" ? "Pago" : "Producto"}
        </span>
        {f.kind === "pago" && pagoLeido ? <p className="text-sm text-[#d4d4d4]">Pago leído: {pagoLeido}</p> : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * «Ganancia: 13.25$» with «55$»: this sale's unit cost is 55 − 13.25 = 41.75, so the computed
 * profit reads what the photo says (owner's decision of 2026-12-28, «Costo de esta venta»). Only
 * with the photo's own price in the book's currency, and a cost above zero.
 */
function costoDesdeGanancia(v: ProductoLeido["venta"], m: PriceCurrency, usdEur: UsdEurDecimals): number | null {
  if (!v || v.ganancia == null || v.precio == null || (v.moneda != null && v.moneda !== m)) return null;
  const cantidad = v.cantidad && v.cantidad > 0 ? v.cantidad : 1;
  const costo = roundMoney(v.precio - v.ganancia / cantidad, m, usdEur);
  return costo > 0 ? costo : null;
}

/** The photo's note; a written profit that could not set the cost goes there, not lost. */
function notaLeida(leido: ProductoLeido, m: PriceCurrency, usdEur: UsdEurDecimals): string | null {
  const v = leido.venta;
  if (!v) return null;
  const sinUsar = v.ganancia != null && costoDesdeGanancia(v, m, usdEur) == null ? `Ganancia escrita en la foto: ${v.ganancia}.` : null;
  return [v.nota, sinUsar].filter(Boolean).join(" ") || null;
}

/** «$50,00 el 5 de enero y $50,00 el 12 de enero.» */
function frasesDeCuotas(montos: number[], fechas: string[], fmt: (n: number) => string): string {
  const partes = montos.map((m, i) => `${fmt(m)} el ${fechaLarga(fechas[i])}`);
  return partes.length === 1 ? `${partes[0]}.` : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}.`;
}

function Campo({
  id,
  label,
  ayuda,
  error,
  children,
}: {
  id?: string;
  label: string;
  ayuda?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div id={id} className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : ayuda ? <p className="text-xs text-muted-foreground">{ayuda}</p> : null}
    </div>
  );
}

function CamposDeLinea({
  parte,
  etiqueta = "Producto",
  ayudaExtra,
  onQuitar,
  linea: l,
  cuenta: c,
  productos,
  moneda,
  monedas,
  onMoneda,
  tasa,
  fmt,
  errores,
  enTarjeta,
  onCambio,
  onElegir,
  onCrear,
}: {
  /** Step 1 draws the product; step 2 its figures (D84). */
  parte: "producto" | "cifras";
  etiqueta?: string;
  /** What the photo said about this line, in place of the usual help (D84, B10, B16). */
  ayudaExtra?: string;
  onQuitar?: () => void;
  linea: Linea;
  cuenta: { cantidad: number | null; precio: number | null; costo: number | null; comision: number; ganancia: number | null; pct: number | null };
  productos: ProductoParaVenta[];
  moneda: PriceCurrency;
  monedas: PriceCurrency[];
  onMoneda: (m: PriceCurrency) => void;
  tasa: number | null;
  fmt: (n: number) => string;
  errores: Record<string, string>;
  enTarjeta: boolean;
  onCambio: (cambio: Partial<Linea>) => void;
  onElegir: (p: ProductoParaVenta) => void;
  onCrear: (nombre: string) => void;
}) {
  const ayudaProducto = ayudaExtra ?? ayudaDeProducto(l);

  const bsHoy = (s: string) => {
    const n = num(s);
    return tasa && n != null && n > 0 ? formatBsHoy(n * tasa) : undefined;
  };
  const selectorDeMoneda =
    monedas.length > 1 ? (
      <Select value={moneda} onValueChange={(v) => onMoneda(v as PriceCurrency)}>
        <SelectTrigger className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {monedas.map((m) => (
            <SelectItem key={m} value={m}>
              {SIMBOLO[m]} {NOMBRE_MONEDA[m]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <span className="flex h-9 w-14 items-center justify-center rounded-md border text-sm">{SIMBOLO[moneda]}</span>
    );

  const precioCatalogo =
    l.catalogo?.precio != null && c.precio != null && Math.abs(c.precio - l.catalogo.precio) > 0.000001
      ? l.precioDeFoto
        ? `Leído de la foto. En tu catálogo cuesta ${fmt(l.catalogo.precio)}.`
        : `Solo en esta venta. En el catálogo: ${fmt(l.catalogo.precio)}.`
      : l.precioDeFoto
        ? "Leído de la foto."
        : undefined;
  const costoCatalogo = l.gananciaDeFoto != null
    ? // D84: the cost that makes the profit written on the photo, for this sale only.
      `Sale de la ganancia escrita en la foto (${fmt(l.gananciaDeFoto)}). Solo en esta venta${l.catalogo?.costo != null ? `; en tu catálogo cuesta ${fmt(l.catalogo.costo)}` : ""}.`
    : l.catalogo?.costo != null && c.costo != null && Math.abs(c.costo - l.catalogo.costo) > 0.000001
      ? `Solo en esta venta. En el catálogo: ${fmt(l.catalogo.costo)}.`
      : undefined;
  // D84, «Campo en el paso 2»: a supplier that differs from the catalogue's changes the product.
  const provTecleado = l.proveedor.trim();
  const provCatalogo = l.catalogo?.proveedor ?? null;
  const proveedorAyuda = !provTecleado
    ? provCatalogo
      ? undefined
      : "Si lo escribes, queda como proveedor del producto en tu catálogo."
    : [
        l.proveedorDeFoto ? "Leído de la foto." : null,
        l.nuevo || !l.productId
          ? "Queda como proveedor del producto nuevo."
          : provCatalogo && provCatalogo === provTecleado
            ? null
            : provCatalogo
              ? `Cambia el proveedor en tu catálogo: hoy es ${provCatalogo}.`
              : "Queda como proveedor del producto en tu catálogo.",
      ]
        .filter(Boolean)
        .join(" ") || undefined;

  const gananciaAyuda = (() => {
    if (c.ganancia == null) return c.precio != null ? "Escribe el costo para calcular la ganancia." : undefined;
    const base =
      (c.cantidad ?? 1) === 1
        ? `${fmt(c.precio!)} − ${fmt(c.costo!)}`
        : `${formatAmountForInput(c.cantidad ?? 0)} × (${fmt(c.precio!)} − ${fmt(c.costo!)})`;
    const conComision = c.comision > 0 ? `${base} − ${fmt(c.comision)}` : base;
    return `Se calcula sola: ${conComision} = ${fmt(c.ganancia)}${c.pct != null ? `, un ${c.pct} % sobre el costo` : ""}.`;
  })();

  if (parte === "producto") {
    return (
      <Campo id={`campo-linea-${l.key}`} label={etiqueta} error={errores[`linea-${l.key}`]} ayuda={ayudaProducto}>
        <Buscador
          valor={l.nombre}
          placeholder="Buscar producto"
          inicial={l.dicho ?? ""}
          opciones={productos}
          nombre={(p) => p.name}
          onElegir={onElegir}
          onCrear={onCrear}
          fondo={enTarjeta}
        />
        {onQuitar ? (
          <button type="button" className="self-start text-xs text-muted-foreground underline" onClick={onQuitar}>
            Quitar
          </button>
        ) : null}
      </Campo>
    );
  }

  return (
    <>
      <Campo id={`campo-cantidad-${l.key}`} label="Cantidad" error={errores[`cantidad-${l.key}`]}>
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Menos"
            onClick={() => onCambio({ cantidad: formatAmountForInput(Math.max(1, (c.cantidad ?? 1) - 1)) })}
            className="flex size-9 items-center justify-center rounded-md border bg-background"
          >
            <Minus className="size-4" />
          </button>
          <Input
            inputMode="decimal"
            value={l.cantidad}
            onChange={(e) => onCambio({ cantidad: e.target.value })}
            className="w-20 text-center"
          />
          <button
            type="button"
            aria-label="Más"
            onClick={() => onCambio({ cantidad: formatAmountForInput((c.cantidad ?? 0) + 1) })}
            className="flex size-9 items-center justify-center rounded-md border bg-background"
          >
            <Plus className="size-4" />
          </button>
        </div>
      </Campo>
      <Campo id={`campo-precio-${l.key}`} label="Precio unitario" error={errores[`precio-${l.key}`]} ayuda={(l.precioDeFoto ? [precioCatalogo, bsHoy(l.precio)] : [bsHoy(l.precio), precioCatalogo]).filter(Boolean).join(" ") || undefined}>
        <div className="flex gap-2">
          <Input inputMode="decimal" value={l.precio} placeholder="0,00" onChange={(e) => onCambio({ precio: e.target.value, precioPuesto: true, precioDeFoto: false })} className="flex-1 bg-background" />
          {selectorDeMoneda}
        </div>
      </Campo>
      <Campo label="Costo unitario" ayuda={[bsHoy(l.costo), costoCatalogo].filter(Boolean).join(" ") || undefined}>
        <div className="flex gap-2">
          <Input inputMode="decimal" value={l.costo} placeholder="0,00" onChange={(e) => onCambio({ costo: e.target.value, costoPuesto: true, gananciaDeFoto: null })} className="flex-1 bg-background" />
          {selectorDeMoneda}
        </div>
      </Campo>
      <Campo label="Proveedor (opcional)" ayuda={proveedorAyuda}>
        <Input
          value={l.proveedor}
          maxLength={80}
          placeholder="Nombre del proveedor"
          onChange={(e) => onCambio({ proveedor: e.target.value, proveedorPuesto: true, proveedorDeFoto: false })}
          className="bg-background"
        />
      </Campo>
      <Campo label="Comisiones e impuestos (opcional)" ayuda="Lo que se llevan Cashea, el banco o los impuestos en esta venta.">
        <div className="flex gap-2">
          <Input inputMode="decimal" value={l.comision} placeholder="0,00" onChange={(e) => onCambio({ comision: e.target.value })} className="flex-1 bg-background" />
          <span className="flex h-9 w-14 items-center justify-center rounded-md border bg-background text-sm">{SIMBOLO[moneda]}</span>
        </div>
      </Campo>
      <Campo label="Ganancia" ayuda={gananciaAyuda}>
        <div className={cn("flex h-9 items-center justify-between rounded-md px-3 text-sm tabular-nums", enTarjeta ? "bg-[#e3e3e3] dark:bg-background" : "bg-[#f5f5f5] dark:bg-muted")}>
          <span>{c.ganancia != null ? paraCampo(c.ganancia) : "—"}</span>
          <span className="text-muted-foreground">{SIMBOLO[moneda]}</span>
        </div>
      </Campo>
    </>
  );
}

/**
 * A field that opens a search list INLINE, under itself: no popover, so nothing escapes the sheet
 * or the window (DESIGN-SYSTEM.md, unbounded popovers). Filters the list it is given, in the
 * phone, with the forgiving search of every product finder.
 */
function Buscador<T extends { id: string }>({
  valor,
  placeholder,
  inicial,
  opciones,
  nombre,
  onElegir,
  onCrear,
  cargando,
  fondo,
}: {
  valor: string;
  placeholder: string;
  inicial: string;
  opciones: T[];
  nombre: (x: T) => string;
  onElegir: (x: T) => void;
  onCrear?: (nombre: string) => void;
  cargando?: boolean;
  fondo?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");
  const halladas = useMemo(() => (q.trim() ? forgivingSearch(q, opciones, nombre) : opciones).slice(0, 8), [q, opciones, nombre]);
  const exacta = halladas.some((x) => nombre(x).trim().toLowerCase() === q.trim().toLowerCase());

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => {
          setQ(valor || inicial);
          setAbierto(true);
        }}
        className={cn("flex h-9 w-full items-center justify-between rounded-md border px-3 text-left text-sm", fondo ? "bg-background" : "")}
      >
        <span className={cn("truncate", !valor && "text-muted-foreground")}>{valor || placeholder}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-md border bg-background p-1">
      <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" className="border-0 shadow-none focus-visible:ring-0" />
      {cargando ? (
        <div className="flex h-10 items-center justify-center">
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <ul className="flex max-h-60 flex-col overflow-y-auto">
          {halladas.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => {
                  onElegir(x);
                  setAbierto(false);
                }}
                className="w-full rounded px-2 py-2 text-left text-sm hover:bg-muted"
              >
                {nombre(x)}
              </button>
            </li>
          ))}
          {!halladas.length && !onCrear ? <li className="px-2 py-2 text-sm text-muted-foreground">No hay coincidencias.</li> : null}
          {onCrear && q.trim() && !exacta ? (
            <li>
              <button
                type="button"
                onClick={() => {
                  onCrear(q);
                  setAbierto(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm font-medium hover:bg-muted"
              >
                <Plus className="size-4" /> Crear «{q.trim()}»
              </button>
            </li>
          ) : null}
        </ul>
      )}
      <button type="button" onClick={() => setAbierto(false)} className="self-end px-2 py-1 text-xs text-muted-foreground underline">
        Cerrar
      </button>
    </div>
  );
}

function Revision({
  lineas,
  cuentas,
  fmt,
  total,
  gananciaVenta,
  como,
  abono,
  nota,
  nFotos,
  guardando,
  onRegistrar,
  onVolver,
}: {
  lineas: Linea[];
  cuentas: { cantidad: number | null; importe: number | null }[];
  fmt: (n: number) => string;
  total: number;
  gananciaVenta: number | null;
  como: string;
  abono: { abona: string; queda: string } | null;
  nota: boolean;
  nFotos: number;
  guardando: boolean;
  onRegistrar: () => void;
  onVolver: () => void;
}) {
  // D38: one line per product with stock, and a short stock is said and still saves.
  const inventario = lineas.flatMap((l, i) => {
    const stock = l.catalogo?.stock;
    const cantidad = cuentas[i].cantidad ?? 0;
    if (l.nuevo || stock == null) return [];
    const n = formatAmountForInput(cantidad);
    if (stock >= cantidad) {
      const quedan = stock - cantidad;
      return [`Se descuentan ${n} de ${l.nombre}. ${quedan === 1 ? "Queda 1" : `Quedan ${formatAmountForInput(quedan)}`}.`];
    }
    return [`Solo ${stock === 1 ? "queda 1" : `quedan ${formatAmountForInput(stock)}`} de ${l.nombre} y vendes ${n}. Se guarda igual y queda en 0.`];
  });
  // D84: who supplies each product, and whether saving changes the catalogue.
  const proveedores = [
    ...new Set(
      lineas
        .map((l) => {
          const p = l.proveedor.trim();
          if (!p) return null;
          const cambia = l.productId && !l.nuevo && p !== (l.catalogo?.proveedor ?? "");
          return cambia ? `${p} (cambia en tu catálogo)` : p;
        })
        .filter((x): x is string => Boolean(x)),
    ),
  ].join(", ");
  const notaYFotos = [nota ? "1 nota" : null, nFotos ? `${nFotos} ${nFotos === 1 ? "foto" : "fotos"}` : null].filter(Boolean).join(" · ");

  return (
    <div className="flex min-h-full shrink-0 flex-col gap-4 px-4 pt-4">
      <h2 className="text-lg font-semibold">Revisa la venta</h2>
      <div className="flex flex-col gap-2">
        {lineas.map((l, i) => (
          <div key={l.key} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {l.nombre} × {formatAmountForInput(cuentas[i].cantidad ?? 0)}
            </span>
            <span className="tabular-nums">{cuentas[i].importe != null ? fmt(cuentas[i].importe!) : "—"}</span>
          </div>
        ))}
      </div>
      <div className="h-px bg-[#e5e5e5] dark:bg-border" />
      <Fila rotulo="Total" valor={fmt(total)} fuerte />
      <Fila rotulo="Cómo paga" valor={como} />
      {abono ? (
        <>
          <Fila rotulo="Abona hoy" valor={abono.abona} />
          <Fila rotulo="Queda por pagar" valor={abono.queda} />
        </>
      ) : null}
      {gananciaVenta != null ? <Fila rotulo="Ganancia" valor={fmt(gananciaVenta)} /> : null}
      {proveedores ? <Fila rotulo="Proveedor" valor={proveedores} /> : null}
      {notaYFotos ? <Fila rotulo="Nota y fotos" valor={notaYFotos} /> : null}
      {inventario.length ? (
        <div className="flex flex-col gap-1 rounded-lg bg-[#f5f5f5] p-3 text-sm dark:bg-muted">
          <span className="font-medium">Inventario</span>
          {inventario.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      ) : null}
      <StickyActions>
        <Button type="button" className="h-10 w-full text-base" disabled={guardando} onClick={onRegistrar}>
          {guardando ? "Registrando…" : "Registrar venta"}
        </Button>
        <Button type="button" variant="outline" className="h-10 w-full text-base" disabled={guardando} onClick={onVolver}>
          Volver a editar
        </Button>
      </StickyActions>
    </div>
  );
}

function Fila({ rotulo, valor, fuerte }: { rotulo: string; valor: string; fuerte?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className={fuerte ? "font-medium" : "text-muted-foreground"}>{rotulo}</span>
      <span className={cn("text-right tabular-nums", fuerte && "text-base font-semibold")}>{valor}</span>
    </div>
  );
}
