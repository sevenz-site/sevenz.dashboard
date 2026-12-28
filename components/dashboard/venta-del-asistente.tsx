"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Camera, ChevronDown, Loader2, Minus, Plus, X } from "lucide-react";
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
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useZonaDelNegocio } from "@/components/fecha";
import { useSaleCatalog, loadSaleCatalog } from "@/lib/products/sale-catalog";
import { formatAmountForInput, formatPriceAmount, marginFromPrice, parseMoneyInput, type PriceCurrency } from "@/lib/products/price";
import { formatBs, formatBsHoy } from "@/lib/exchange-rate/format";
import { forgivingSearch } from "@/lib/search/forgiving";
import { methodLabel, methodsForBook, type PaymentMethod } from "@/lib/payments/methods";
import { FALTA_METODO, mostrarCampo } from "@/lib/payments/required-method";
import { PLAZO_PAGO_OPTIONS } from "@/lib/types";
import { addDaysYmd, autoCuotaYmds, splitCuotas, ymdInZone } from "@/lib/cuotas-dates";
import { roundMoney } from "@/lib/money/decimals";
import { fileToResizedBlob } from "@/lib/image";
import { uploadFile, discardUploads } from "@/lib/storage/upload";
import { productosVendidos } from "@/lib/sales-chat/text";
import { preciosParaElAsistente, resolverMostrador, type ProductoParaVenta } from "@/app/(app)/ventas/actions";
import { createProduct } from "@/app/(app)/productos/actions";
import {
  borradorDelFormulario,
  clientesDelFormulario,
  leerFotosDelFormularioAccion,
  registrarVentaDelAsistente,
  type ClienteDelFormulario,
} from "@/app/(app)/asistente/actions";
import type { CamposDelBorrador, FotoDeVenta, Turno } from "@/lib/sales-chat/assistant";
import type { PagoLeido } from "@/lib/sales-chat/photos";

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
// WHAT IS NOT IN THE FRAMES AND IS HERE, said so it is not taken for the design:
//   · B5 draws each product card with price, cost, commissions and profit only. The product and
//     its quantity are in the card too, and a «Quitar» to remove it; without them a second
//     product could not be chosen.
//   · One currency for the whole sale. The frame's currency selectors on price and cost change
//     it for every line: a sale in two currencies goes through «Registrar».

type Paso = "form" | "review";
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
  catalogo: { precio: number | null; costo: number | null; stock: number | null } | null;
  // Typed by the shopkeeper or said in the chat: the catalogue no longer overwrites it.
  precioPuesto: boolean;
  costoPuesto: boolean;
};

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
  ...parcial,
});

const MAX_FOTOS = 5;
const PLAZOS = PLAZO_PAGO_OPTIONS.filter((o) => o.days != null);
const NOMBRE_MONEDA: Record<string, string> = { USD: "Dólares", EUR: "Euros", COP: "Pesos", VES: "Bolívares" };
const SIMBOLO: Record<string, string> = { USD: "$", EUR: "€", COP: "$", VES: "Bs." };

// The method the chat wrote, in the shopkeeper's words, to a stored method. Only an exact
// family of words: anything else leaves the field empty and required (2026-11-26).
const METODO_DICHO: [RegExp, PaymentMethod][] = [
  [/pago\s*m[oó]vil|pagomovil/i, "mobile_payment"],
  [/efectivo|cash/i, "cash"],
  [/punto|tarjeta|d[eé]bito/i, "card"],
  [/biopago/i, "biopago"],
  [/transferencia/i, "bank_transfer"],
  [/binance|usdt/i, "binance_usdt"],
  [/zelle/i, "zelle"],
  [/paypal/i, "paypal"],
  [/zinli/i, "zinli"],
  [/cashea/i, "cashea"],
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
  // Escape all come through here. The phone's back steps back (review → form → chat), and from
  // the form to the chat it asks too: owner's decision of 2026-12-28, «Que pregunte». A draft the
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
          <SheetContent side="bottom" showCloseButton={false} className="max-h-[calc(100dvh-40px)] gap-0 overflow-y-auto rounded-t-2xl p-0">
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
    if (campos.nota) setNota(campos.nota.slice(0, 500));
    if (campos.fotos?.length) setFotos(campos.fotos.slice(0, MAX_FOTOS));
    const leido = campos.pagoLeido ?? null;
    setPagoLeido(leido);
    const dicho = metodoDicho(campos.metodo, m) ?? (leido?.moneda === "VES" ? metodoDicho("pago móvil", m) : null);
    if (dicho) setMetodo(dicho);
    if (leido && campos.pago === "fiado") prellenarAbono(leido, m);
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
            catalogo: { precio: cat.unitPrice, costo: cat.unitCost, stock: cat.stock },
            precio: l.precioPuesto ? l.precio : cat.unitPrice != null ? paraCampo(cat.unitPrice) : l.precio,
            costo: l.costoPuesto ? l.costo : cat.unitCost != null ? paraCampo(cat.unitCost) : "",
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
    if (!pagoLeido || pago !== "contado" || total <= 0) return null;
    if (pagoLeido.moneda === "VES" && tasa) {
      const totalBs = total * tasa;
      return Math.abs(pagoLeido.monto - totalBs) > Math.max(1, totalBs * 0.005) ? { captura: formatBs(pagoLeido.monto), venta: formatBsHoy(totalBs) } : null;
    }
    if (pagoLeido.moneda === moneda) {
      return Math.abs(pagoLeido.monto - total) > 0.005 ? { captura: fmt(pagoLeido.monto), venta: fmt(total) } : null;
    }
    return null;
  })();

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
      if (!metodo && r.pagoLeido.moneda === "VES") {
        const pm = metodoDicho("pago móvil", moneda);
        if (pm) setMetodo(pm);
      }
      if (pago === "fiado" && !abono) prellenarAbono(r.pagoLeido, moneda);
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

  // ── Checks before the review ────────────────────────────────────────────────────────────────
  function revisar() {
    const e: Record<string, string> = {};
    lineas.forEach((l) => {
      if (!l.productId && !l.nuevo) e[`linea-${l.key}`] = l.dicho ? `Elige cuál es «${l.dicho}».` : "Elige el producto.";
      if (!((num(l.cantidad) ?? 0) > 0)) e[`cantidad-${l.key}`] = "Escribe la cantidad.";
      if (!((num(l.precio) ?? 0) > 0)) e[`precio-${l.key}`] = "Escribe el precio.";
    });
    if (pago === "contado" && !metodo) e.metodo = FALTA_METODO;
    if (pago === "fiado") {
      if (!clienteId) e.cliente = "Elige el cliente.";
      if (abonoTecleado != null && abonoTecleado > 0 && !metodo) e.metodo = FALTA_METODO;
      if (abonoTecleado != null && abonoTecleado > 0 && monedaAbono === "VES" && !tasa) e.abono = "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.";
      if (abonoEnLibro > total) e.abono = "El abono es más que la venta.";
      if (total > 0 && queda <= 0) e.abono = "Si paga todo hoy, es de contado.";
    }
    setErrores(e);
    // The first missing field from the top, as the shopkeeper sees them (CLAUDE.md, «UN CAMPO
    // OBLIGATORIO QUE FALTA, LA PANTALLA VA HASTA ÉL»).
    const orden = [
      ...lineas.flatMap((l) => [`linea-${l.key}`, `cantidad-${l.key}`, `precio-${l.key}`]),
      "cliente",
      "abono",
      "metodo",
    ];
    const primero = orden.find((k) => e[k]);
    if (primero) {
      mostrarCampo(`campo-${primero}`);
      return;
    }
    onPaso("review");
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
          supplier: null,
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
        pago === "contado"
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

  function resumen(): string {
    const productos = productosVendidos(lineas.map((l) => ({ nombre: l.nombre, cantidad: num(l.cantidad) ?? 1 })));
    const como = pago === "contado" ? `de contado${metodo ? ` · ${methodLabel(metodo, moneda)}` : ""}` : `a fiado de ${cliente?.name ?? ""}`;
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
            ? `De contado${metodo ? ` · ${methodLabel(metodo, moneda)}` : ""}`
            : `Fiado · ${cliente?.name ?? ""}`
        }
        abono={pago === "fiado" && abonoEnLibro > 0 ? { abona: fmt(abonoEnLibro), queda: fmt(queda) } : null}
        nota={nota.trim().length > 0}
        nFotos={fotos.length}
        guardando={guardando}
        onRegistrar={registrar}
        onVolver={() => onPaso("form")}
      />
    );
  }

  const varias = lineas.length > 1;
  const plazoDias = Number(plazo);
  const hoy = ymdInZone(new Date(), zona);
  const nCuotas = Number(cuotas);

  return (
    <div className="flex flex-col gap-4 px-4 pt-4 pb-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Registrar venta</h2>
        <button type="button" aria-label="Cerrar" onClick={onCerrar} className="flex size-8 items-center justify-center rounded-md hover:bg-muted">
          <X className="size-5" />
        </button>
      </div>

      {lineas.map((l, i) => {
        const c = cuentas[i];
        const campos = (
          <CamposDeLinea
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
        if (!varias) return <div key={l.key} className="flex flex-col gap-4">{campos}</div>;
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

      <button
        type="button"
        onClick={() => setLineas((ls) => [...ls, nuevaLinea()])}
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

      {pago === "contado" || (abonoTecleado != null && abonoTecleado > 0) ? (
        <Campo
          id="campo-metodo"
          label={pago === "contado" ? "Método de pago" : "Método de pago del abono"}
          error={errores.metodo}
          ayuda={
            pagoLeido
              ? `Leído de la captura: ${pagoLeido.moneda === "VES" ? formatBs(pagoLeido.monto) : formatPriceAmount(pagoLeido.monto, pagoLeido.moneda as PriceCurrency, usdEur)}${pagoLeido.referencia ? `, ref. ${pagoLeido.referencia}` : ""}. Revísalo antes de registrar.`
              : undefined
          }
        >
          <Select value={metodo} onValueChange={(v) => {
            setMetodo(v as PaymentMethod);
            setErrores((e) => ({ ...e, metodo: "" }));
          }}>
            <SelectTrigger className="w-full">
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
        </Campo>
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

      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">Total</span>
        <span className="text-lg font-semibold tabular-nums">{fmt(total)}</span>
      </div>

      <Button type="button" className="h-10 w-full text-base" disabled={subiendo} onClick={revisar}>
        Revisar venta
      </Button>
    </div>
  );
}

const TILE =
  "flex size-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed text-muted-foreground disabled:opacity-50";

function fechaLarga(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d, 12)));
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
  const stock = l.catalogo?.stock;
  const ayudaProducto = l.nuevo
    ? "Producto nuevo: se crea en tu catálogo con este precio y costo."
    : l.productId
      ? stock != null
        ? `Del catálogo. ${stock === 1 ? "Queda 1" : `Quedan ${formatAmountForInput(stock)}`} en inventario.`
        : "Del catálogo."
      : l.dicho
        ? `Dijiste «${l.dicho}». Elige cuál es, o créalo.`
        : undefined;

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
      ? `Solo en esta venta. En el catálogo: ${fmt(l.catalogo.precio)}.`
      : undefined;
  const costoCatalogo =
    l.catalogo?.costo != null && c.costo != null && Math.abs(c.costo - l.catalogo.costo) > 0.000001
      ? `Solo en esta venta. En el catálogo: ${fmt(l.catalogo.costo)}.`
      : undefined;

  const gananciaAyuda = (() => {
    if (c.ganancia == null) return c.precio != null ? "Escribe el costo para calcular la ganancia." : undefined;
    const base =
      (c.cantidad ?? 1) === 1
        ? `${fmt(c.precio!)} − ${fmt(c.costo!)}`
        : `${formatAmountForInput(c.cantidad ?? 0)} × (${fmt(c.precio!)} − ${fmt(c.costo!)})`;
    const conComision = c.comision > 0 ? `${base} − ${fmt(c.comision)}` : base;
    return `Se calcula sola: ${conComision} = ${fmt(c.ganancia)}${c.pct != null ? `, un ${c.pct} % sobre el costo` : ""}.`;
  })();

  return (
    <>
      <Campo id={`campo-linea-${l.key}`} label="Producto" error={errores[`linea-${l.key}`]} ayuda={ayudaProducto}>
        <Buscador
          valor={l.nombre}
          placeholder="Elige el producto"
          inicial={l.dicho ?? ""}
          opciones={productos}
          nombre={(p) => p.name}
          onElegir={onElegir}
          onCrear={onCrear}
          fondo={enTarjeta}
        />
      </Campo>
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
      <Campo id={`campo-precio-${l.key}`} label="Precio unitario" error={errores[`precio-${l.key}`]} ayuda={[bsHoy(l.precio), precioCatalogo].filter(Boolean).join(" ") || undefined}>
        <div className="flex gap-2">
          <Input inputMode="decimal" value={l.precio} placeholder="0,00" onChange={(e) => onCambio({ precio: e.target.value, precioPuesto: true })} className="flex-1 bg-background" />
          {selectorDeMoneda}
        </div>
      </Campo>
      <Campo label="Costo unitario" ayuda={[bsHoy(l.costo), costoCatalogo].filter(Boolean).join(" ") || undefined}>
        <div className="flex gap-2">
          <Input inputMode="decimal" value={l.costo} placeholder="0,00" onChange={(e) => onCambio({ costo: e.target.value, costoPuesto: true })} className="flex-1 bg-background" />
          {selectorDeMoneda}
        </div>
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
  const notaYFotos = [nota ? "1 nota" : null, nFotos ? `${nFotos} ${nFotos === 1 ? "foto" : "fotos"}` : null].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-4 px-4 pt-4 pb-6">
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
      {notaYFotos ? <Fila rotulo="Nota y fotos" valor={notaYFotos} /> : null}
      {inventario.length ? (
        <div className="flex flex-col gap-1 rounded-lg bg-[#f5f5f5] p-3 text-sm dark:bg-muted">
          <span className="font-medium">Inventario</span>
          {inventario.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      ) : null}
      <Button type="button" className="h-10 w-full text-base" disabled={guardando} onClick={onRegistrar}>
        {guardando ? "Registrando…" : "Registrar venta"}
      </Button>
      <Button type="button" variant="outline" className="h-10 w-full text-base" disabled={guardando} onClick={onVolver}>
        Volver a editar
      </Button>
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
