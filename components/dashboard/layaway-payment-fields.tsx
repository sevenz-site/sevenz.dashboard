"use client";

// THE PAYMENT SHEET WITH «APARTADO» CHOSEN (CT-186, stage 3) -- frames 1 (`2424:23648`, Venezuela,
// dollars and euros) and 24 (`2424:26894`, Colombia, pesos, «Plan separe»).
//
// ===========================================================================
// WHY A COMPONENT OF ITS OWN AND NOT A FOURTH BRANCH OF `PagoCampos`
//
// `PagoCampos` registers a payment whose chip is a consequence of the amount («paga todo o no
// paga todo»). In a layaway the chip is a real choice, not something the amount decides, and it
// carries its own fields (deadline, installments, retention). Folding that into `PagoCampos` would
// put a second model of money inside the file that already carries the sale's and the catalogue
// order's. So the sheet swaps components when the chip is touched, and touching «De contado» or
// «Fiado o crédito» here swaps back (`onTipo`).
//
// PER CURRENCY SINCE 4063d5c (2026-12-04). Until then «Apartado» covered the WHOLE sale, every
// currency at once; now each currency's card sets aside its own part, like the catalogue order of
// frame 14. This comment said «the whole sale» until 2026-12-06.
//
// ===========================================================================
// WHAT THE FRAMES DRAW THAT IS NOT HERE YET, said so it is not assumed
//
//   · The box «Activar notificaciones de sistema de apartado vía WhatsApp» and its states (1d,
//     1e, 1f, 1g): stage 7, it needs the T1 template and the Max plan.
// ===========================================================================

import { moneyDecimals, roundMoney, moneyTolerance, moneyUnit } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState } from "react";
import { Banknote, CalendarClock, Check, ChevronDown, Info, X } from "lucide-react";
import { IconoDeFiado } from "@/components/dashboard/iconos-de-movimiento";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AttachmentUploader } from "@/components/dashboard/attachment-uploader";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ColumnaDeTotalDelPie } from "@/components/dashboard/columna-de-total-del-pie";
import { AvisoDePromocion } from "@/components/dashboard/aviso-de-promocion";
import { layawayExcludedNote, totalPercentOff } from "@/lib/promotions/channels";
import { MetodoDePagoField } from "@/components/dashboard/metodo-de-pago-field";
import { ChipDePago } from "@/components/dashboard/chip-de-pago";
import { MovementDescriptionField } from "@/components/dashboard/movement-description-field";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { LayawayNoticesBox } from "@/components/dashboard/layaway-notices-box";
import { NOMBRE } from "@/components/dashboard/pago-campos";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { formatCalendarDate } from "@/lib/format";
import { addDays } from "@/lib/promotions/rules";
import type { LayawayWords } from "@/lib/layaways/naming";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { RETENTION_PRESETS, isRetentionPercent, percentLabel, retentionAmountOfPercent } from "@/lib/layaways/percent";
import type { PaymentMethod } from "@/lib/payments/methods";
import { FALTA_METODO, mostrarCampo } from "@/lib/payments/required-method";
import {
  formatAmountForInput,
  formatPriceAmount,
  parseMoneyInput,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";
import type { RetencionEntrada } from "@/app/(app)/ventas/actions";

// Capitalised labels: the sale sheet's own map, so the two sheets never name a currency apart.
const nombre = (c: PriceCurrency) => NOMBRE[c] ?? c;

// Same as the sale's amount field: thousands separators, four decimals at most (the column's own).
const COMO_SE_ESCRIBE = { miles: true, maxDecimales: 4 } as const;

/** What the sheet hands back. `retencion` is already the shape `crearApartado` takes. */
export type LayawayDraft = {
  plazoDias: number;
  cuotas: number;
  retencion: RetencionEntrada;
  abono: {
    currency: PriceCurrency;
    amount: number;
    entryCurrency: "VES" | null;
    entryAmount: number;
    paymentMethod: PaymentMethod | null;
    usarPrevista: boolean;
  } | null;
  photoPath: string | null;
  descripcion: string;
};

export type LayawayTotal = {
  currency: PriceCurrency;
  // What the layaway adds up to in this currency: the promotion only when it reaches «Ventas en
  // apartado» (migration 238), the same rule `crearApartado` applies when saving.
  amount: number;
  // Before any discount, struck on the card when it differs.
  listTotal: number;
  // Every discounted line's %, for the «−X%» chip beside the struck footer total.
  pcts?: number[];
  // A DISCOUNT THAT DID NOT REACH THE LAYAWAY (2026-12-27, owner: «Avisar en pantalla»). A $10
  // product at −50% read $5 de contado and a fiado and $10 here, with nothing on screen saying why:
  // the promotion «Navidad» did not tick «Ventas en apartado» (migration 238). `desde` is what it
  // would cost paid any other way, the figure the cart showed. Null when nothing was lost.
  sinPromo?: { pcts: number[]; nombres: string[]; desde: number } | null;
};

// ── THE DEADLINE OPTIONS ──────────────────────────────────────────────────
//
// THE FRAME DRAWS ONE VALUE («45 días · hasta el 15 de enero») AND NO LIST. These are ours, put to
// the owner in the stage-3 report: a layaway runs longer than a fiado (the fiado offers 7 to 45),
// so the list starts at 15 and reaches 90, with «Otro plazo…» for anything up to 365 -- the
// server's limit. 30 is the starting value for the same reason the fiado starts at 7: it is the
// common case, and the field shows it plainly with its date, so nothing is agreed unseen.
const PLAZOS = [15, 30, 45, 60, 90] as const;
const PLAZO_INICIAL = 30;
const OTRO = "otro";
// Same list as the fiado's «Cuotas» (owner's decision of 2026-11-20: up to 7).
const MAX_CUOTAS = 7;

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

// «45 días · hasta el 15 de enero», the frame's own wording. The year only when it is far enough
// that the month alone could be read as this year's.
function etiquetaDePlazo(today: string, dias: number): string {
  const [y, m, d] = addDays(today, dias).split("-").map(Number);
  const anio = dias > 300 ? ` de ${y}` : "";
  return `${dias} días · hasta el ${d} de ${MESES[m - 1]}${anio}`;
}

// What the retention select holds while open: nothing yet, «devolver todo», a preset or «otro».
type EleccionRetencion = "" | "ninguna" | `${number}` | typeof OTRO;

function eleccionInicial(r: RetencionEntrada | undefined): EleccionRetencion {
  if (!r) return "";
  if (r.tipo === "ninguna") return "ninguna";
  // A typed percentage reopens under «Otro porcentaje», where it was typed: the select has no
  // item for it.
  if (r.tipo === "porcentaje") {
    return (RETENTION_PRESETS as readonly number[]).includes(r.porcentaje) ? `${r.porcentaje}` : OTRO;
  }
  return OTRO;
}

export function LayawayPaymentFields({
  words,
  ownerId,
  totales,
  rates,
  prevista,
  today,
  inicial,
  onTipo,
  onGuardar,
  botonPegadoAbajo = false,
  etiquetaBoton,
  ocupado = false,
}: {
  // THE CATALOGUE ORDER'S PAY STEP (frame 14, 2026-12-04) is a full screen, not a sheet: its
  // button sticks to the bottom and hides with the keyboard, like `PagoCampos`'s there
  // (`botonPegadoAbajo`, owner's request of 2026-10-27).
  botonPegadoAbajo?: boolean;
  // The button's label; `words.verb` («Apartar» / «Separar») when absent.
  etiquetaBoton?: string;
  // The button saves the whole sale and it is being saved: disabled meanwhile (the sale's
  // «Registrar pago» without cards, 2026-12-11).
  ocupado?: boolean;
  words: LayawayWords;
  ownerId: string;
  totales: LayawayTotal[];
  rates: BolivarRates | null;
  prevista: { fecha: string; usd: number; eur: number } | null;
  // The business's day today (`businessToday`), for the deadline's date.
  today: string;
  inicial: LayawayDraft | null;
  // «De contado» or «Fiado o crédito» touched: the sheet goes back to `PagoCampos`.
  onTipo: (tipo: "contado" | "credito") => void;
  onGuardar: (draft: LayawayDraft) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const monedas = totales.map((t) => t.currency);
  const totalDe = (c: PriceCurrency) => totales.find((t) => t.currency === c)?.amount ?? 0;
  const tasaDe = (c: PriceCurrency): number | null =>
    rates && (c === "USD" || c === "EUR") ? (c === "EUR" ? rates.eur : rates.usd) : null;
  // Bolívares are offered only when at least one book converts from them (never in Colombia).
  const hayBolivares = monedas.some((c) => tasaDe(c) != null);

  // ── «ABONO INICIAL (OPCIONAL)» ──────────────────────────────────────────
  //
  // EMPTY BY DEFAULT, unlike the sale's amount, which opens with the whole total: a layaway is
  // by definition not paid today, and the frame says «Si no abona hoy, déjalo vacío».
  //
  // BOLÍVARES BY DEFAULT where there are any, the owner's rule for every payment field since
  // 2026-10-18 («la moneda por defecto en el monto a pagar debe ser Bolívares»). The frame draws
  // exactly that.
  const [entrega, setEntrega] = useState<"VES" | PriceCurrency>(() =>
    inicial?.abono
      ? inicial.abono.entryCurrency === "VES"
        ? "VES"
        : inicial.abono.currency
      : hayBolivares
        ? "VES"
        : monedas[0],
  );
  const [monto, setMonto] = useState(() =>
    inicial?.abono ? formatAmountForInput(inicial.abono.entryAmount, COMO_SE_ESCRIBE) : "",
  );
  // The cap follows the currency being typed: the business's two or three decimals in dollars and euros,
  // four in bolívares, two in pesos. A fourth decimal typed in dollars was rounded away on save.
  const { ref: refMonto, onChange: alTeclearMonto } = useGroupedAmount(monto, setMonto, moneyDecimals(entrega, usdEur));
  // «¿A qué moneda abona?» -- only asked when the money is bolívares and the layaway has two
  // books. Paid in dollars, it goes to the dollars: there is nothing to ask.
  const [destinoVes, setDestinoVes] = useState<PriceCurrency>(
    () => inicial?.abono?.currency ?? monedas.find((c) => tasaDe(c) != null) ?? monedas[0],
  );
  const destino: PriceCurrency = entrega === "VES" ? destinoVes : entrega;
  const [usarPrevista, setUsarPrevista] = useState(inicial?.abono?.usarPrevista ?? false);
  const tasaPrevista = prevista && (destino === "USD" || destino === "EUR") ? (destino === "EUR" ? prevista.eur : prevista.usd) : null;
  const tasaDeCobro = usarPrevista && tasaPrevista ? tasaPrevista : tasaDe(destino);

  // A grouped field: `parseMoneyInput`, never `parseAmount`, which reads a typed $12,345 (three
  // decimals, owner's decision of 2026-12-17) as twelve thousand.
  const entregado = parseMoneyInput(monto) ?? 0;
  const convertido = entrega === "VES" && tasaDeCobro ? entregado / tasaDeCobro : entregado;
  const totalDestino = totalDe(destino);
  // The cent that a conversion leaves: within one of the total, it IS the total (the sale's rule,
  // see `enElLibro` in `pago-campos.tsx`), or a whole payment would leave $0,01 to collect. One
  // unit of the book's currency since 2026-12-17: $0,001 for dollars and euros, 0,01 for pesos.
  const abonado =
    totalDestino > 0 && Math.abs(convertido - totalDestino) <= moneyUnit(destino, usdEur) ? totalDestino : roundMoney(convertido, destino, usdEur);
  const abonoDeMas = abonado - totalDestino > moneyTolerance(destino);
  const hayAbono = abonado > 0;

  // THE METHOD, asked whenever something was typed (the sale's rule of 2026-11-26) and required.
  const [metodo, setMetodo] = useState<PaymentMethod | null>(inicial?.abono?.paymentMethod ?? null);
  const [faltaMetodo, setFaltaMetodo] = useState(false);

  // ── «FECHA LÍMITE» ──────────────────────────────────────────────────────
  const plazoGuardado = inicial?.plazoDias ?? PLAZO_INICIAL;
  const [plazoSel, setPlazoSel] = useState<string>(
    (PLAZOS as readonly number[]).includes(plazoGuardado) ? String(plazoGuardado) : OTRO,
  );
  const [plazoOtro, setPlazoOtro] = useState(
    (PLAZOS as readonly number[]).includes(plazoGuardado) ? "" : String(plazoGuardado),
  );
  const plazoDias = plazoSel === OTRO ? Number(plazoOtro) : Number(plazoSel);
  const plazoValido = Number.isInteger(plazoDias) && plazoDias >= 1 && plazoDias <= 365;

  // ── «CUOTAS» ─────────────────────────────────────────────────────────────
  // Never more installments than days (the server refuses it: two on the same date would read
  // as a mistake). The list shrinks with a short deadline instead of offering what fails.
  const [cuotas, setCuotas] = useState(String(inicial?.cuotas ?? 1));
  const maxCuotas = plazoValido ? Math.min(MAX_CUOTAS, plazoDias) : MAX_CUOTAS;
  const cuotasEfectivas = Math.min(Number(cuotas) || 1, maxCuotas);

  // ── «SI EL CLIENTE CANCELA» ──────────────────────────────────────────────
  //
  // MANDATORY AND EMPTY BY DEFAULT (APARTADO-PLAN, 2026-12-03): what is kept of a customer's money
  // is agreed out loud, never by a default nobody read.
  //
  // THE PERCENTAGE IS OF THE TOTAL, decision B of 2026-12-03 (CT-187 validates it with users
  // before release). The frame still says «de lo abonado», which is the copy that decision
  // replaced, so the options say «del total».
  const [retencion, setRetencion] = useState<EleccionRetencion>(eleccionInicial(inicial?.retencion));
  const [faltaRetencion, setFaltaRetencion] = useState(false);
  // «OTRO PORCENTAJE»: ONE PERCENTAGE, TYPED, FOR EVERY CURRENCY OF THE LAYAWAY. Owner's request
  // of 2026-12-11: «al seleccionar "otro monto", se debe mostrar input para establecer porcentaje
  // customizado, no monto».
  //
  // IT DISPLACES HIS DECISION OF 2026-12-03, and both stay written: «App debe permitir agregar
  // moneda por separada, incluso en bolívares y hacer la conversión». That was an AMOUNT per
  // currency, typed in that currency or in bolívares. What goes with it: a retention fixed in
  // money («me quedo con $5, sea cual sea el total») and one typed in bolívares. A layaway
  // already saved that way keeps its amounts; `crearApartado` still accepts «montos», so
  // bringing the field back is a change to this form only.
  //
  // Whole, from 1 to 100 (`isRetentionPercent` says why). Digits only: «12,5» cannot be typed.
  const [otroPct, setOtroPct] = useState<string>(() => {
    const r = inicial?.retencion;
    return r?.tipo === "porcentaje" && !(RETENTION_PRESETS as readonly number[]).includes(r.porcentaje)
      ? String(r.porcentaje)
      : "";
  });
  const otroPctNumero = otroPct === "" ? null : Number(otroPct);
  const otroPctValido = isRetentionPercent(otroPctNumero);
  // The percentage in force: the preset, the typed one, or null while there is none.
  const porcentaje: number | null =
    retencion === "" || retencion === "ninguna" ? null : retencion === OTRO ? (otroPctValido ? otroPctNumero : null) : Number(retencion);
  // The amount kept in a currency's book, exact, with the same function `crearApartado` stores
  // it with (2026-12-10).
  const retenidoEn = (c: PriceCurrency): number | null => {
    if (retencion === "") return null;
    if (retencion === "ninguna") return 0;
    return porcentaje == null ? null : retentionAmountOfPercent(totalDe(c), porcentaje, c);
  };
  const [faltaOtro, setFaltaOtro] = useState(false);

  const [photoPath, setPhotoPath] = useState<string | null>(inicial?.photoPath ?? null);
  const [descripcion, setDescripcion] = useState(inicial?.descripcion ?? "");

  // «Retienes $6,00 (10 %)», the owner's own example of the rule «todo monto va con su porcentaje».
  // Joined per currency, never summed: dollars and euros are two books.
  const textoRetiene = (() => {
    if (retencion === "" || retencion === "ninguna") return null;
    const partes = monedas.flatMap((c) => {
      const v = retenidoEn(c);
      // The percentage is written as chosen or typed, never worked back from the amount
      // (`retentionPercentLabel`, the 10,2 % of 2026-12-10).
      return v == null ? [] : [`${formatExactAmount(v, c, usdEur)} (${porcentaje} %)`];
    });
    if (partes.length === 0) return null;
    return `Retienes ${partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0]}.`;
  })();

  function cambiarEntrega(siguiente: "VES" | PriceCurrency) {
    if (siguiente === entrega) return;
    // RE-EXPRESSED, as in the sale's sheet: leaving 17.724,60 labelled «Dólares» would be a scare
    // and a re-type of something the app knows how to convert.
    const actual = parseMoneyInput(monto);
    if (actual != null && actual > 0) {
      const desdeVes = entrega === "VES" ? actual : actual * (tasaDe(entrega) ?? 0);
      const hacia = siguiente === "VES" ? desdeVes : tasaDe(siguiente) ? desdeVes / (tasaDe(siguiente) as number) : null;
      // Written with the target currency's decimals: the business's two or three in dollars and euros.
      setMonto(hacia != null && desdeVes > 0 ? formatAmountForInput(hacia, { miles: true, maxDecimales: moneyDecimals(siguiente, usdEur) }) : "");
    }
    if (siguiente !== "VES") setDestinoVes(siguiente);
    setEntrega(siguiente);
  }

  function guardar() {
    // THE SCREEN GOES TO THE FIRST FIELD MISSING, top to bottom (owner's report of 2026-12-27:
    // with «Si el cliente cancela» empty, «Continuar» marked it in red below the fold and nothing
    // moved, so the button looked broken). Only «Método de pago» scrolled before; every required
    // field of this sheet does now, in the order the shopkeeper sees them.
    let primero: string | null = null;
    if (hayAbono && !metodo) {
      setFaltaMetodo(true);
      primero ??= "apartado-metodo";
    }
    if (retencion === "") {
      setFaltaRetencion(true);
      primero ??= "apartado-retencion";
    }
    if (retencion === OTRO && !otroPctValido) {
      setFaltaOtro(true);
      primero ??= "apartado-retencion-otro";
    }
    if (primero) mostrarCampo(primero);
    if (primero || !plazoValido || abonoDeMas) return;

    const retencionEntrada: RetencionEntrada =
      retencion === "ninguna"
        ? { tipo: "ninguna" }
        : // A preset or the typed one: both are «porcentaje», and stored as agreed.
          { tipo: "porcentaje", porcentaje: porcentaje as number };

    onGuardar({
      plazoDias,
      cuotas: cuotasEfectivas,
      retencion: retencionEntrada,
      abono: hayAbono
        ? {
            currency: destino,
            amount: abonado,
            entryCurrency: entrega === "VES" ? "VES" : null,
            entryAmount: entregado,
            paymentMethod: metodo,
            usarPrevista: usarPrevista && entrega === "VES" && prevista != null,
          }
        : null,
      photoPath,
      descripcion: descripcion.trim(),
    });
  }

  const dosMonedas = monedas.length > 1;

  // ONE BUTTON, written once whether or not it is stuck to the bottom (the lesson of
  // `PagoCampos`'s `Pie`: two copies of a button that writes money drift apart). The banknote is
  // `PagoCampos`'s, so the three chips end on the same button.
  const boton = (
    <Button type="button" className="h-10 w-full" disabled={abonoDeMas || !plazoValido || ocupado} onClick={guardar}>
      <Banknote className="size-6" aria-hidden="true" />
      {etiquetaBoton ?? words.verb}
    </Button>
  );

  // ── THE TOTAL AND WHAT IS PAID NOW, OVER THE BUTTON ─────────────────────────────────────────
  //
  // Owner's request of 2026-12-27, with a capture of the sale's «3/4 Registrar pago»: «Al
  // seleccionar apartado (...) la pantalla cambia a la versión anterior con el total arriba y el
  // botón Continuar con ancho completo, debe ser el mismo patrón que de contado y fiado o
  // crédito». And for the catalogue order's pay step, the same day: «eliminar el contenedor en la
  // parte superior de "Total en {Nombre de moneda}", label "Detalles de pago" y donde está el
  // botón "Continuar" debe verse el monto total y lo que abona».
  //
  // SO THE TOTAL CARDS AND THE «DETALLES DE PAGO» HEADING ARE GONE, on both screens. They were the
  // layout `PagoCampos` left on 2026-12-17 (frame `2711:27100`); this component kept it ten days
  // longer, so touching «Apartado» swapped the screen for an older one. The order's screen hid the
  // cards unless the layaway total differed from its own «Total a pagar» card (`mostrarTotales`,
  // removed): the footer now always says the layaway's total, discount struck, so that case is
  // still covered.
  //
  // «Paga ahora» is the abono, in the currency it goes to, with its % (rule «En el apartado, todo
  // monto va con su porcentaje»). Empty, it says 0, as a fiado with nothing paid does.
  const tasaDelPago = entrega === "VES" ? null : tasaDe(destino);
  const pie = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <ColumnaDeTotalDelPie
          className="min-w-fit"
          totales={totales.map((t) => {
            const tasa = tasaDe(t.currency);
            return {
              currency: t.currency,
              amount: t.amount,
              bolivares: tasa ? t.amount * tasa : null,
              antes: t.listTotal > t.amount + moneyTolerance(t.currency) ? formatPriceAmount(t.listTotal, t.currency, usdEur) : null,
              pct: t.listTotal > t.amount + moneyTolerance(t.currency) ? totalPercentOff(t.amount, t.listTotal, t.pcts ?? []) : null,
            };
          })}
        />
        <ColumnaDeTotalDelPie
          className="min-w-fit"
          etiqueta="Paga ahora"
          dineroQueEntra
          totales={[
            {
              currency: destino,
              amount: abonoDeMas ? 0 : abonado,
              // Typed in bolívares: those, as typed, without «hoy». Otherwise today's equivalence.
              // Over the total it is refused (the line under the field says so), so nothing here.
              bolivares: abonoDeMas ? null : entrega === "VES" ? entregado : tasaDelPago ? abonado * tasaDelPago : null,
              bsSinHoy: entrega === "VES",
              nota: hayAbono && !abonoDeMas ? `${percentLabel(abonado, totalDestino)} del total${dosMonedas ? ` en ${nombre(destino).toLowerCase()}` : ""}` : null,
            },
          ]}
        />
      </div>
      {boton}
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      {/* WHY THE TOTAL IS HIGHER THAN DE CONTADO OR A FIADO: one note per currency that lost a
          discount, worded as frames 28 and 29 word the de contado / a fiado case. */}
      {totales.map((t) => {
        if (!t.sinPromo) return null;
        const n = t.sinPromo.nombres;
        const lista = n.length > 1 ? `${n.slice(0, -1).join(", ")} y ${n.at(-1)}` : n[0];
        return (
          <AvisoDePromocion
            key={t.currency}
            titulo={layawayExcludedNote(t.sinPromo.pcts, words.lower).replace(/\.$/, "")}
            texto={`En el ${words.lower}, ${lista} ${n.length > 1 ? "van" : "va"} a su precio de siempre: el total${dosMonedas ? ` en ${nombre(t.currency).toLowerCase()}` : ""} pasa de ${formatPriceAmount(t.sinPromo.desde, t.currency, usdEur)} a ${formatPriceAmount(t.amount, t.currency, usdEur)}.`}
          />
        );
      })}

      {/* «¿CÓMO PAGA?», A CARD OF ITS OWN, as in `PagoCampos` (frame `2711:27100`). Until
          2026-12-27 it shared one card with the abono. «¿Cómo paga?» since 2026-12-17: the chips
          swap the two components on the same screen, so the question cannot change between them. */}
      <div className="flex flex-col gap-2 rounded-[10px] border p-4">
        <p className="text-base font-semibold">¿Cómo paga?</p>
        <div role="group" aria-label="¿Cómo paga?" className="flex flex-wrap gap-2">
          <ChipDePago texto="De contado" activo={false} onClick={() => onTipo("contado")}>
            <Check className="size-4 shrink-0 text-money-in" aria-hidden="true" />
          </ChipDePago>
          <ChipDePago texto="Fiado o crédito" activo={false} onClick={() => onTipo("credito")}>
            <IconoDeFiado className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          </ChipDePago>
          <ChipDePago texto={words.noun} activo onClick={() => {}}>
            <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
          </ChipDePago>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-[10px] border p-4">
        <div className="flex flex-col gap-1.5">
          {/* «Abono inicial», in the weight of the sale's «Monto» / «Abono» (owner's request of
              2026-12-27: «cambiar por "Abono inicial" y debe tener el mismo estilo de letra que
              "Monto"»). It said «(opcional)» until then; the line under the field still says it
              can be left empty. */}
          <Label htmlFor="apartado-abono" className="text-base leading-6 font-semibold">
            Abono inicial
          </Label>
          <div className="flex items-start gap-1">
            <div className="relative min-w-0 flex-1">
              <Input
                id="apartado-abono"
                ref={refMonto}
                className={monto ? "pr-9" : undefined}
                inputMode="decimal"
                value={monto}
                onChange={alTeclearMonto}
                placeholder="00"
              />
              {monto ? (
                <button
                  type="button"
                  aria-label="Borrar el abono"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setMonto("")}
                  className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {/* THE DESIGN SYSTEM'S DROPDOWN, the same build as the sale's amount (`pago-campos.tsx`):
                both fields ask «¿en qué moneda te lo entregan?». With a single option there is
                nothing to choose, but frame 24 still draws it («Pesos»), so it stays, inert. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" className="h-9 shrink-0 gap-2" aria-label="Moneda que te entrega">
                  <CurrencyFlagIcon currency={entrega} className="size-4 shrink-0" />
                  <span className="text-xs">{entrega === "VES" ? "Bolívares" : nombre(entrega)}</span>
                  <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {([...(hayBolivares ? (["VES"] as const) : []), ...monedas] as ("VES" | PriceCurrency)[]).map((opcion) => (
                  <DropdownMenuItem key={opcion} onSelect={() => cambiarEntrega(opcion)}>
                    <CurrencyFlagIcon currency={opcion} className="size-4 shrink-0" />
                    {opcion === "VES" ? "Bolívares" : nombre(opcion)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {/* Frame 1 with two books; frame 24, one book, drops the first sentence. */}
          <p className="text-xs text-muted-foreground">
            {dosMonedas ? "Un abono va a una sola moneda. Si no abona hoy, déjalo vacío." : "Si no abona hoy, déjalo vacío."}
          </p>
          {/* THE AMOUNT'S % WHEN IT IS TYPED IN ITS OWN CURRENCY (rule «En el apartado, todo monto va
              con su porcentaje»). In bolívares it goes with the equivalence, below. Not drawn in
              the frame, which predates the rule. */}
          {entrega !== "VES" && hayAbono && !abonoDeMas ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {percentLabel(abonado, totalDestino)} del total en {nombre(destino)}
            </p>
          ) : null}
        </div>

        {entrega === "VES" && monedas.filter((c) => tasaDe(c) != null).length > 1 ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">¿A qué moneda abona?</p>
            <div className="flex flex-wrap gap-2">
              {monedas
                .filter((c) => tasaDe(c) != null)
                .map((c) => (
                  <ChipDePago key={c} texto={nombre(c)} activo={destinoVes === c} onClick={() => setDestinoVes(c)}>
                    <CurrencyFlagIcon currency={c} className="size-4 shrink-0" />
                  </ChipDePago>
                ))}
            </div>
          </div>
        ) : null}

        {prevista && entrega === "VES" && tasaPrevista ? (
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={usarPrevista} onCheckedChange={(v) => setUsarPrevista(v === true)} />
            Aplicar tasa BCV prevista para el {formatCalendarDate(prevista.fecha)}
          </label>
        ) : null}

        {entrega === "VES" ? (
          <div className="flex items-end justify-between gap-2">
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-medium">Equivalencia</span>
              <span className="text-xl font-semibold tabular-nums text-money-in">{formatPriceAmount(abonado, destino, usdEur)}</span>
              {hayAbono && !abonoDeMas ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {percentLabel(abonado, totalDestino)} del total
                </span>
              ) : null}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-xs">
              {nombre(destino)}
              <CurrencyFlagIcon currency={destino} className="size-4" />
            </span>
          </div>
        ) : null}

        {abonoDeMas ? (
          <p className="text-xs text-destructive">
            El abono no puede pasar de {formatPriceAmount(totalDestino, destino, usdEur)}, el total en {nombre(destino).toLowerCase()}.
          </p>
        ) : null}
      </div>

      {entregado > 0 ? (
        <MetodoDePagoField
          id="apartado-metodo"
          bookCurrency={destino}
          value={metodo}
          onValueChange={(m) => {
            setMetodo(m);
            setFaltaMetodo(false);
          }}
          error={faltaMetodo && !metodo ? FALTA_METODO : null}
        />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="apartado-plazo">Fecha límite</Label>
        <Select
          value={plazoSel}
          onValueChange={(v) => {
            setPlazoSel(v);
            if (v === OTRO) setPlazoOtro("");
          }}
        >
          <SelectTrigger id="apartado-plazo" className="w-full">
            <SelectValue placeholder="Elige la fecha límite" />
          </SelectTrigger>
          <SelectContent>
            {PLAZOS.map((d) => (
              <SelectItem key={d} value={String(d)}>
                {etiquetaDePlazo(today, d)}
              </SelectItem>
            ))}
            <SelectItem value={OTRO}>Otro plazo…</SelectItem>
          </SelectContent>
        </Select>
        {plazoSel === OTRO ? (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="1"
              max="365"
              inputMode="numeric"
              placeholder="Días"
              value={plazoOtro}
              onChange={(e) => setPlazoOtro(e.target.value)}
              className="w-28"
              aria-label="Días de plazo"
            />
            <span className="text-sm text-muted-foreground">
              {plazoValido ? etiquetaDePlazo(today, plazoDias).replace(/^\d+ días · /, "") : "días"}
            </span>
          </div>
        ) : null}
        {plazoSel === OTRO && plazoOtro !== "" && !plazoValido ? (
          <p className="text-xs text-destructive">Escribe un plazo de 1 a 365 días.</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Si no completa el pago en esa fecha, el {words.lower} sale como «Vencido». La app no lo cancela sola.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="apartado-cuotas">Cuotas</Label>
        <Select value={String(cuotasEfectivas)} onValueChange={setCuotas}>
          <SelectTrigger id="apartado-cuotas" className="w-full">
            <SelectValue placeholder="Elige cuántas cuotas" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="1">Pago único</SelectItem>
            {Array.from({ length: Math.max(0, maxCuotas - 1) }, (_, i) => i + 2).map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n} cuotas
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {dosMonedas ? "Lo que falta se reparte en cuotas iguales, en cada moneda." : "Lo que falta se reparte en cuotas iguales."}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="apartado-retencion">Si el cliente cancela</Label>
        <Select
          value={retencion}
          onValueChange={(v) => {
            setRetencion(v as EleccionRetencion);
            setFaltaRetencion(false);
            setFaltaOtro(false);
          }}
        >
          <SelectTrigger id="apartado-retencion" className="w-full" aria-invalid={faltaRetencion ? true : undefined}>
            <SelectValue placeholder="Elige qué pasa si cancela" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ninguna">Devolver todo lo abonado</SelectItem>
            {RETENTION_PRESETS.map((p) => (
              <SelectItem key={p} value={String(p)}>
                Retener el {p} % del total
              </SelectItem>
            ))}
            <SelectItem value={OTRO}>Otro porcentaje</SelectItem>
          </SelectContent>
        </Select>
        {faltaRetencion ? <p className="text-xs text-destructive">Elige qué pasa si el cliente cancela.</p> : null}

        {retencion === OTRO ? (
          <div className="flex flex-col gap-1.5 pt-1">
            <Label htmlFor="apartado-retencion-otro">Porcentaje que retienes</Label>
            <div className="flex items-center gap-2">
              <Input
                id="apartado-retencion-otro"
                className="min-w-0 flex-1"
                inputMode="numeric"
                autoComplete="off"
                value={otroPct}
                // Digits only and three at most: «100» is the largest that can be agreed.
                onChange={(e) => {
                  setOtroPct(e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 3));
                  setFaltaOtro(false);
                }}
                placeholder="00"
                aria-invalid={(otroPct !== "" && !otroPctValido) || faltaOtro ? true : undefined}
                aria-describedby="apartado-retencion-otro-ayuda"
              />
              <span className="shrink-0 text-sm text-muted-foreground" aria-hidden="true">
                % del total
              </span>
            </div>
            {otroPct !== "" && !otroPctValido ? (
              <p id="apartado-retencion-otro-ayuda" className="text-xs text-destructive">
                No puede pasar de 100 %.
              </p>
            ) : faltaOtro ? (
              <p id="apartado-retencion-otro-ayuda" className="text-xs text-destructive">
                Escribe el porcentaje que retienes.
              </p>
            ) : (
              <p id="apartado-retencion-otro-ayuda" className="text-xs text-muted-foreground">
                Del 1 al 100, sin decimales.
              </p>
            )}
          </div>
        ) : null}

        {textoRetiene ? <p className="text-xs font-medium tabular-nums">{textoRetiene}</p> : null}
        {/* Frames 1, 14 and 16 write «Tu cliente lo ve en su enlace y en el mensaje de WhatsApp.»
            under this field. It is not drawn yet because it is not true yet: the customer's link
            shows no layaways until stage 6 (`get_shared_balance`), and no WhatsApp leaves until
            stage 7 (T1). The owner flagged it on 2026-12-04 («Frase que todavía no es verdad»).
            Stage 6 brings back «Tu cliente lo ve en su enlace.»; stage 7 adds «y en el mensaje de
            WhatsApp» only when the notices box is ticked, since without the Max plan, the switch
            or a phone number no message is sent and the half about WhatsApp would be false. */}
      </div>

      {/* The layaway notices: the frame's box (1g, 1f) or the notice that they are on (1d, 1e),
          under «Si el cliente cancela». Owner's decision of 2026-12-08. */}
      <LayawayNoticesBox words={words} />

      <div className="flex flex-col gap-2">
        <Label>Foto (opcional)</Label>
        <AttachmentUploader ownerId={ownerId} value={photoPath} onChange={setPhotoPath} />
      </div>

      <MovementDescriptionField id="apartado-nota" value={descripcion} onChange={setDescripcion} />

      <div className="flex items-start gap-2 rounded-lg bg-muted p-3">
        <Info className="mt-px size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="text-xs text-foreground/85">
          Los productos quedan guardados: salen del disponible del catálogo hasta que se entreguen o se cancele el{" "}
          {words.lower}.
        </p>
      </div>

      {botonPegadoAbajo ? <StickyActions>{pie}</StickyActions> : pie}
    </div>
  );
}

