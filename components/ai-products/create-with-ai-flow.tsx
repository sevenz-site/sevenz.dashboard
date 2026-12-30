"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, ChevronRight, CircleAlert, Loader2, Pencil, RotateCw, Sparkles, TriangleAlert, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { StickyActions } from "@/components/dashboard/sticky-actions";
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
import { finishFlow } from "@/lib/navigation/finished-flows";
import { MAX_AI_PHOTOS, useCreateWithAi, type AiJob, type AiJobStatus, type LineOutcome } from "@/components/ai-products/create-with-ai-provider";
import { addStockFromReading, catalogueForReadings, pricingForReadings } from "@/app/(app)/productos/crear-con-ai/actions";
import { CostChangeNote } from "@/components/ai-products/cost-change-note";
import { costChange, purchaseDay, type PricedProduct } from "@/lib/products/cost-change";
import type { BolivarRates } from "@/lib/products/price";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { CREATE_WITH_AI_LABEL, editFromAiHref } from "@/lib/products/routes";
import { formatBs, formatDisplayCurrency, formatPlainAmount } from "@/lib/exchange-rate/format";
import { formatCalendarDate, formatCurrency, formatDate, zonaDelNegocio } from "@/lib/format";
import { currentMatch, type AiReading, type CatalogProduct, type ReadCurrency, type ReadLine } from "@/lib/products/ai-reading";
import { packOptions, plural, rateLooksOff, registrationOf, type CostCurrencyOption, type PackChoice, type Registration } from "@/lib/products/pack";
import { costToKeep, currencyQuestion } from "@/lib/products/pack-cost";
import { PILL, PackQuestion } from "@/components/ai-products/pack-question";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { roundMoney, widenDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { cn } from "@/lib/utils";

// «CREAR CON AI» — owner's request of 2026-12-13: upload a photo of an invoice, a delivery
// note, a till ticket or the product, and show the upload and the result «siguiendo el mismo
// patrón que el subir la foto de libreta». So this screen copies `ImportFlow`'s shape on
// purpose: the steps, the tray of photos with their state, «Ver resultados», the dashed box
// with «Tomar foto» under it on a phone, and then a list of cards the owner opens one by one
// («ve los productos listados y puede seleccionar uno por uno para terminar de agregar la
// información faltante», his answer that day).
//
// NOTHING IS SAVED FROM THIS SCREEN BUT «SUMAR». A new product is always finished and saved
// in «Crear producto», because the invoice brings the cost and never the selling price, and a
// product cannot exist without one.

const STATE: Record<AiJobStatus, "uploading" | "processing" | "done" | "error"> = {
  queued: "uploading",
  processing: "processing",
  done: "done",
  error: "error",
};

const STATUS_LABEL: Record<AiJobStatus, string> = {
  queued: "En cola...",
  processing: "Leyendo con IA...",
  done: "Listo",
  error: "Error",
};

const KIND_LABEL: Record<AiReading["tipo"], string> = {
  factura: "Factura",
  nota_entrega: "Nota de entrega",
  ticket: "Ticket de caja",
  producto: "Foto de producto",
  otro: "Foto",
};

const STEPS = [
  "Toma o elige la foto de una factura, nota de entrega o ticket, o la foto del producto con su etiqueta.",
  "La IA lee los productos, las cantidades y los costos que se ven. Lo que no se lee queda vacío.",
  "Si algo vino en bulto, dinos si lo registras por bulto o por unidad.",
  "Abre cada producto para terminar de crearlo, o súmalo al inventario si ya lo tienes.",
];

// The amount as WRITTEN on the receipt, in its currency. Bolívares without «hoy»: this is a
// figure someone wrote, not one calculated with today's rate (CLAUDE.md, «"hoy" se escribe
// de una sola forma»).
// THE THIRD DECIMAL IS KEPT WHERE THE RECEIPT HAS ONE (`widenDecimals`), whatever the business chose.
export function money(amount: number, currency: ReadCurrency | null, usdEur: UsdEurDecimals): string {
  if (currency === "USD" || currency === "EUR") return formatDisplayCurrency(amount, currency, widenDecimals(usdEur, [amount]));
  // «Bs.» never ends a line with its figure on the next one: these sit inside sentences at 375 px.
  if (currency === "VES") return formatBs(amount).replace(" ", "\u00a0");
  if (currency === "COP") return formatCurrency(amount);
  return formatPlainAmount(amount);
}

// Units read off a receipt: «20», «2,5». Never «20,00 und», which reads as money.
const quantityFormat = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 3 });
export const qty = (v: number) => quantityFormat.format(v);

function jobLines(job: AiJob): ReadLine[] {
  return job.response?.reading.productos ?? [];
}

function singleProduct(job: AiJob): ReadLine | null {
  const lines = jobLines(job);
  return job.response?.reading.tipo === "producto" && lines.length === 1 ? lines[0] : null;
}

const photoKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

export function CreateWithAiFlow() {
  const router = useRouter();
  const { jobs, isProcessing, outcomes, showResults, setShowResults, backHref, packs, setPack, costCurrency, setCostCurrency, start, removeJob, clearJobs, setOutcome, setPending } = useCreateWithAi();
  const [adding, startAdding] = useTransition();
  const [addingLine, setAddingLine] = useState<string | null>(null);
  const usdEur = useUsdEurDecimals();
  const [askFinish, setAskFinish] = useState(false);

  // THE CATALOGUE IS ASKED FOR ON EVERY ENTRY AND AFTER EVERY CHANGE, from here and not from the
  // page. The phone's back restores the page with the catalogue of before, so a product saved whose
  // answer was lost still said «Crear este producto» (reproduced 2026-12-19 with one photo).
  // NOT `router.refresh()`: with no connection Next answers it by loading the page again, and the
  // photos and all that was read live in memory. Measured that day: the list came back empty.
  const [catalogue, setCatalogue] = useState<CatalogProduct[] | null>(null);
  const readCount = jobs.filter((j) => j.status === "done").length;
  const doneCount = Object.keys(outcomes).length;
  useEffect(() => {
    if (readCount === 0) return;
    let current = true;
    catalogueForReadings()
      .then((products) => {
        if (current && products) setCatalogue(products);
      })
      .catch((e) => console.error("[CreateWithAiFlow] catalogue:", e));
    return () => {
      current = false;
    };
  }, [readCount, doneCount]);

  const doneJobs = jobs.filter((j) => j.status === "done");
  const errorJobs = jobs.filter((j) => j.status === "error");
  const lineCount = doneJobs.reduce((n, j) => n + jobLines(j).length, 0);

  function onFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setShowResults(false);
    start(Array.from(list));
  }

  // The name a line will be saved with: the loose unit's, when he chose to split the pack.
  const nameOf = (l: ReadLine) => registrationOf(l, packs[l.id] ?? null)?.name ?? l.nombre;

  // The lines of this list already turned into products, so the same article read twice is not
  // offered as new (`currentMatch`).
  const created = doneJobs.flatMap((j) =>
    jobLines(j).flatMap((l) => {
      const o = outcomes[l.id];
      return o?.status === "created" && o.productId && nameOf(l) ? [{ name: nameOf(l)!, productId: o.productId }] : [];
    }),
  );

  // THE SAME PHOTO READ AGAIN is the same product, whatever it is called this time: the AI describes
  // an article with no label in its own words, and they change on every reading (the same shoe came
  // back as «Sandalias tipo Crocs azul marino…» and as «Zuecos Crocs azul…»). Measured 2026-12-19.
  // Only a photo of ONE product: an invoice, or a photo with several, says nothing about which.
  const createdFor = (job: AiJob) => {
    const line = singleProduct(job);
    if (!line?.nombre) return created;
    const same = doneJobs.flatMap((j) => {
      const l = j.id !== job.id && photoKey(j.file) === photoKey(job.file) ? singleProduct(j) : null;
      const o = l ? outcomes[l.id] : undefined;
      return o?.status === "created" && o.productId ? [{ name: line.nombre!, productId: o.productId }] : [];
    });
    return [...same, ...created];
  };

  // A LINE ALREADY DONE OPENS ITS PRODUCT, NOT A NEW ONE. Owner's report of 2026-12-19: «ese botón
  // no debería existir porque ya lo creé, en caso tal debería poder abrir el producto creado y
  // editarlo». Until then the card still opened «Crear producto» and saving duplicated it.
  function openLine(jobId: string, lineId: string) {
    const done = outcomes[lineId];
    if (done) {
      if (done.productId) router.push(editFromAiHref(done.productId));
      return;
    }
    // THE TWO QUESTIONS COME FIRST (owner, 2026-12-27). The form would open with 1 bulto where he
    // expects 10 units, or with a cost in a currency he did not choose, and both look right.
    const job = jobs.find((j) => j.id === jobId);
    const line = job && jobLines(job).find((l) => l.id === lineId);
    if (!job?.response || !line) return;
    const currency = currencyQuestion(job.response, costCurrency[jobId]);
    if (currency.ask && !currency.option) {
      askCurrency(jobId);
      return;
    }
    if (!registrationOf(line, packs[lineId] ?? null)) {
      toast.error(packs[lineId] ? "Escribe cuántas unidades trae." : `Dinos primero cómo registras «${line.nombre ?? "este producto"}».`);
      return;
    }
    setPending({ jobId, lineId });
    router.push("/productos/nuevo?desde=ai");
  }

  // WHAT ADDING WILL DO TO THE COST AND THE PRICE, said before the tap (owner, 2026-12-27). Asked again
  // after every change: a line added moves the cost the next one starts from.
  const matchedIds = [
    ...new Set(doneJobs.flatMap((j) => jobLines(j).flatMap((l) => lineMatch(l, packs[l.id] ?? null, j.response!.matches, catalogue, createdFor(j))?.id ?? []))),
  ].sort().join(",");
  const [pricing, setPricing] = useState<Pricing | null>(null);
  useEffect(() => {
    if (!matchedIds) return;
    let current = true;
    pricingForReadings(matchedIds.split(","))
      .catch((e) => {
        console.error("[CreateWithAiFlow] pricing:", e);
        return null;
      })
      .then((p) => {
        if (current) setPricing(p ? { ...p, asked: matchedIds } : { products: {}, rates: null, asked: matchedIds, failed: true });
      });
    return () => {
      current = false;
    };
  }, [matchedIds, doneCount]);

  function addToStock(job: AiJob, line: ReadLine, match: CatalogProduct) {
    const entry = registrationOf(line, packs[line.id] ?? null);
    if (entry?.quantity == null || entry.quantity <= 0) return;
    const r = job.response!;
    // The cost needs its currency: without it the stock would go in and the cost stay behind.
    const { ask, option } = currencyQuestion(r, costCurrency[job.id]);
    if (ask && !option && entry.cost != null) {
      askCurrency(job.id);
      return;
    }
    const cost = costToKeep(line, entry, option, usdEur);
    setAddingLine(line.id);
    startAdding(async () => {
      const res = await addStockFromReading({
        productId: match.id,
        quantity: entry.quantity!,
        source: r.reading.tipo === "producto" ? "photo" : "invoice",
        receiptKey: r.receiptKey,
        supplierName: r.reading.proveedor.nombre,
        documentNumber: r.reading.comprobante.numero,
        documentDate: r.reading.comprobante.fecha,
        currency: r.reading.comprobante.moneda,
        // The record of what the invoice said: its own currency, per unit added.
        unitCost: entry.cost == null ? null : Math.round(entry.cost * 10_000) / 10_000,
        rawText: line.texto_crudo,
        keptCost: cost,
        keptCurrency: cost == null ? null : option!.currency,
        invoiceId: r.invoiceId,
      });
      setAddingLine(null);
      if ("error" in res) {
        if (avisarCuentaPausada(res.error)) return;
        toast.error(res.error);
        return;
      }
      setOutcome(line.id, { status: "added", productId: match.id, stock: res.stock, productName: match.name, change: res.change });
      toast.success(`${match.name}: ahora tienes ${qty(res.stock)} en inventario.`);
    });
  }

  // «FINALIZAR» (owner's request of 2026-12-30): «cuando ya se suben los productos y las cards
  // quedan en verde no muestra botón Finalizar, el usuario debe ir atrás para poder salirse del
  // flujo». Asked when it shows and where it goes, he chose «Siempre, y pregunta si falta algo»:
  // pinned from the moment the list opens, because a line he never means to create (the bag on the
  // invoice) would otherwise leave him with no way out but back. With a line still undone it asks
  // first; with none it leaves at once.
  //
  // IT ENDS AT THE CATÁLOGO, whichever door he came in by: that is where what he just created is.
  // The photos and what was read are cleared, so the next invoice starts on an empty screen instead
  // of this list; and the flow's entries are closed, so the phone's back from the Catálogo does not
  // reopen it (CLAUDE.md, «Un registro terminado NUNCA se reabre con "<"»).
  const pendingCount = doneJobs.reduce((n, j) => n + jobLines(j).filter((l) => !outcomes[l.id]).length, 0);
  function finish() {
    setAskFinish(false);
    finishFlow("ai_import", "/productos");
    clearJobs();
    router.push("/productos");
  }

  // ── THE LIST OF WHAT WAS READ ─────────────────────────────────────────
  if (showResults) {
    return (
      <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
        <ScreenBackRow onClick={() => setShowResults(false)} label="Volver a las fotos" soloEnTelefono={false} />
        <ScreenTitle>Productos leídos</ScreenTitle>
        {doneJobs.map((job) => (
          <ReceiptBlock
            key={job.id}
            job={job}
            catalogue={catalogue}
            created={createdFor(job)}
            outcomes={outcomes}
            busyLine={adding ? addingLine : null}
            packs={packs}
            onPack={setPack}
            currency={currencyQuestion(job.response!, costCurrency[job.id])}
            onCurrency={(c) => setCostCurrency(job.id, c)}
            pricing={pricing}
            onOpen={(lineId) => openLine(job.id, lineId)}
            onAdd={(line, match) => addToStock(job, line, match)}
          />
        ))}
        {lineCount === 0 ? (
          <p className="text-sm text-muted-foreground">No se leyó ningún producto en estas fotos. Prueba con otra foto, más cerca y con buena luz.</p>
        ) : null}

        <StickyActions>
          <Button
            type="button"
            className="h-10 w-full text-base font-semibold"
            disabled={adding}
            onClick={() => (pendingCount > 0 ? setAskFinish(true) : finish())}
          >
            Finalizar
          </Button>
        </StickyActions>

        <AlertDialog open={askFinish} onOpenChange={setAskFinish}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {pendingCount === 1 ? "Te falta 1 producto por crear" : `Te faltan ${pendingCount} productos por crear`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {pendingCount === 1
                  ? "No lo creaste ni lo sumaste a tu inventario. Si terminas, sale de esta lista."
                  : "No los creaste ni los sumaste a tu inventario. Si terminas, salen de esta lista."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Seguir aquí</AlertDialogCancel>
              <AlertDialogAction onClick={finish}>Terminar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  }

  // ── THE UPLOAD ────────────────────────────────────────────────────────
  return (
    <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      <ScreenBackRow href={backHref} label={backHref === "/productos" ? "Volver al catálogo" : "Volver a Crear producto"} soloEnTelefono={false} />
      <ScreenTitle>{CREATE_WITH_AI_LABEL}</ScreenTitle>
      <ol className="-mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground marker:font-medium marker:text-foreground">
        {STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>

      {/* The tray right under the steps, as in «Subir libreta»: while the model reads, it is
          the only thing moving, and it must not hide under the fold. */}
      {jobs.length > 0 ? (
        <div className="flex flex-col gap-3">
          <AttachmentGroup className="flex-wrap py-0">
            {jobs.map((job) => (
              <Attachment key={job.id} state={STATE[job.status]} orientation="vertical">
                <AttachmentMedia variant="image">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={job.previewUrl} alt={job.fileName} />
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle>{job.fileName}</AttachmentTitle>
                  <AttachmentDescription>
                    {job.status === "error" ? job.error : STATUS_LABEL[job.status]}
                    {job.status === "done" ? ` · ${jobLines(job).length} ${jobLines(job).length === 1 ? "producto" : "productos"}` : ""}
                  </AttachmentDescription>
                </AttachmentContent>
                <AttachmentActions>
                  <AttachmentAction aria-label={`Quitar ${job.fileName}`} onClick={() => removeJob(job.id)} disabled={job.status === "processing"}>
                    <X />
                  </AttachmentAction>
                </AttachmentActions>
              </Attachment>
            ))}
          </AttachmentGroup>

          {errorJobs.length > 0 ? (
            <p className="flex items-center gap-1.5 text-sm text-destructive">
              <TriangleAlert className="size-4" />
              {errorJobs.length} foto{errorJobs.length > 1 ? "s" : ""} no se pudo leer. Puedes quitarla{errorJobs.length > 1 ? "s" : ""} o intentar de nuevo con otra.
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setShowResults(true)} disabled={doneJobs.length === 0 || isProcessing}>
              {isProcessing ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Procesando...
                </>
              ) : (
                `Ver resultados (${lineCount} ${lineCount === 1 ? "producto" : "productos"})`
              )}
            </Button>
            {!isProcessing ? (
              <Button variant="ghost" onClick={clearJobs}>
                <RotateCw className="size-4" />
                Empezar de nuevo
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          {/* TWO INPUTS, as in «Subir libreta»: `capture` sends a phone straight to the camera
              and removes the library from the picker, so one input cannot offer both. */}
          <label
            htmlFor="ai-photos"
            className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground hover:bg-accent/50"
          >
            <Upload className="size-6" />
            {`Toca para elegir fotos de la factura o del producto (hasta ${MAX_AI_PHOTOS})`}
          </label>
          <input
            id="ai-photos"
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button asChild variant="outline" className="sm:hidden">
            <label htmlFor="ai-photos-camera" className="cursor-pointer">
              <Camera className="size-4" />
              Tomar foto
            </label>
          </Button>
          <input
            id="ai-photos-camera"
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />
          {isProcessing ? (
            <p className="text-sm text-muted-foreground">
              Se están leyendo las fotos con IA. Puedes seguir usando el resto de la app mientras tanto; el progreso sigue aquí.
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function ReceiptBlock({
  job,
  catalogue,
  created,
  outcomes,
  busyLine,
  packs,
  onPack,
  currency,
  onCurrency,
  pricing,
  onOpen,
  onAdd,
}: {
  job: AiJob;
  catalogue: CatalogProduct[] | null;
  created: { name: string; productId: string }[];
  outcomes: Record<string, LineOutcome>;
  busyLine: string | null;
  packs: Record<string, PackChoice>;
  onPack: (lineId: string, choice: PackChoice) => void;
  currency: { options: CostCurrencyOption[]; option: CostCurrencyOption | null; ask: boolean };
  onCurrency: (c: ReadCurrency) => void;
  pricing: Pricing | null;
  onOpen: (lineId: string) => void;
  onAdd: (line: ReadLine, match: CatalogProduct) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const r = job.response!;
  const { reading } = r;
  const isProduct = reading.tipo === "producto";
  const details = [
    reading.proveedor.nombre,
    reading.proveedor.rif,
    reading.comprobante.numero ? `N° ${reading.comprobante.numero}` : null,
    reading.comprobante.fecha ? formatCalendarDate(reading.comprobante.fecha) : null,
  ].filter(Boolean);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={job.previewUrl} alt="" className="size-12 shrink-0 rounded-md border object-cover" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold">{KIND_LABEL[reading.tipo]}</span>
          {details.length > 0 ? <span className="text-sm text-muted-foreground">{details.join(" · ")}</span> : null}
          {reading.comprobante.total != null ? (
            <span className="text-sm text-muted-foreground">Total: {money(reading.comprobante.total, reading.comprobante.moneda, usdEur)}</span>
          ) : null}
        </div>
      </div>

      {r.alreadyAddedAt ? (
        <p className="flex items-start gap-1.5 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          Ya sumaste inventario de esta factura el {formatDate(r.alreadyAddedAt, zonaDelNegocio(r.country))}. Si vuelves a sumar, se contará dos veces.
        </p>
      ) : null}
      {/* CT-197: every invoice read is kept, so he is told where, and told when its photo is not. */}
      {r.invoice === "saved" ? (
        <p className="text-sm text-muted-foreground">Guardamos esta factura, con su foto, en «Proveedores».</p>
      ) : r.invoice === "failed" ? (
        <p className="flex items-start gap-1.5 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          No pudimos guardar la foto de esta factura. Súbela otra vez para tenerla en «Proveedores».
        </p>
      ) : null}
      {reading.observaciones.map((o) => (
        <p key={o} className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {o}
        </p>
      ))}
      {isProduct && reading.textos_visibles.length > 0 ? (
        <p className="text-sm text-muted-foreground">Textos leídos: {reading.textos_visibles.join(" · ")}</p>
      ) : null}

      {currency.ask ? (
        <CostCurrencyQuestion
          id={`moneda-${job.id}`}
          printed={reading.comprobante.moneda}
          options={currency.options}
          option={currency.option}
          officialDate={r.officialRate?.date ?? null}
          warn={rateLooksOff(reading.comprobante.tasa, r.officialRate) ? r.officialRate!.usd : null}
          onChoose={onCurrency}
        />
      ) : null}

      {reading.productos.map((line) => (
        <LineCard
          key={line.id}
          line={line}
          currency={reading.comprobante.moneda}
          costOption={currency.option}
          choice={packs[line.id] ?? null}
          onPack={(c) => onPack(line.id, c)}
          pricing={pricing}
          documentDate={reading.comprobante.fecha}
          match={lineMatch(line, packs[line.id] ?? null, r.matches, catalogue, created)}
          outcome={outcomes[line.id] ?? null}
          inCatalogue={isInCatalogue(outcomes[line.id], catalogue)}
          repeatedReceipt={r.alreadyAddedAt != null}
          busy={busyLine === line.id}
          disabled={busyLine != null}
          onOpen={() => onOpen(line.id)}
          onAdd={(m) => onAdd(line, m)}
        />
      ))}
    </section>
  );
}

type Pricing = { products: Record<string, PricedProduct>; rates: BolivarRates | null; asked: string; failed?: boolean };

function askCurrency(jobId: string) {
  toast.error("Elige primero en qué moneda guardas los costos de esta factura.");
  document.getElementById(`moneda-${jobId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
}

// The product he already has, looked up by the name this line will be saved with: a pack split into
// units is another product than the pack. Until he answers there is no name yet, so no match.
function lineMatch(
  line: ReadLine,
  choice: PackChoice | null,
  matches: Record<string, CatalogProduct>,
  catalogue: CatalogProduct[] | null,
  created: { name: string; productId: string }[],
): CatalogProduct | null {
  const entry = registrationOf(line, choice);
  if (!entry) return null;
  const loose = packOptions(line).length > 0 && choice?.as !== "pack" && line.nombre_unidad != null;
  return currentMatch({ nombre: entry.name }, matches[loose ? `${line.id}:unit` : line.id] ?? null, catalogue, created);
}

const CURRENCY_NAME: Record<ReadCurrency, string> = { USD: "Dólares", EUR: "Euros", VES: "Bolívares", COP: "Pesos" };
const CURRENCY_SIGN: Record<ReadCurrency, string> = { USD: "$", EUR: "€", VES: "Bs.", COP: "COP" };

// «¿EN QUÉ MONEDA?», ONCE PER INVOICE. Owner's answer of 2026-12-27: «preguntar cuál es la moneda
// por cada factura». The rate used is always written under the choice: a cost converted in silence
// is a margin he cannot check.
function CostCurrencyQuestion({
  id,
  printed,
  options,
  option,
  officialDate,
  warn,
  onChoose,
}: {
  id: string;
  printed: ReadCurrency | null;
  options: CostCurrencyOption[];
  option: CostCurrencyOption | null;
  officialDate: string | null;
  warn: number | null;
  onChoose: (c: ReadCurrency) => void;
}) {
  const labelId = useId();
  const foreign = option && (option.currency === "VES" ? printed : option.currency);
  return (
    <div id={id} className="flex flex-col gap-2 rounded-lg border p-3">
      <p id={labelId} className="text-sm font-medium">
        {printed ? "¿En qué moneda guardas los costos de esta factura?" : "No se ve la moneda. ¿En cuál están los costos de esta factura?"}
      </p>
      <RadioGroup aria-labelledby={labelId} value={option?.currency ?? ""} onValueChange={(v) => onChoose(v as ReadCurrency)} className="flex flex-row flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.currency} className={PILL}>
            <RadioGroupItem value={o.currency} />
            <CurrencyFlagIcon currency={o.currency} className="size-4 shrink-0" />
            <span className="whitespace-nowrap">{CURRENCY_NAME[o.currency]}</span>
          </label>
        ))}
      </RadioGroup>
      {option?.rate != null && foreign ? (
        <p className="text-sm text-muted-foreground">
          1 {CURRENCY_SIGN[foreign]} = {formatBs(option.rate)},{" "}
          {option.source === "invoice" ? "el cambio de esta factura" : officialDate ? `tasa BCV del ${formatCalendarDate(officialDate)}` : "tasa BCV"}.
        </p>
      ) : option?.source === "printed" ? (
        <p className="text-sm text-muted-foreground">Como están en la factura.</p>
      ) : null}
      {option?.source === "invoice" && warn != null ? (
        <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          La tasa BCV de ese día era {formatBs(warn)}. Revisa que el total y la REF se leyeron bien.
        </p>
      ) : null}
    </div>
  );
}

// Whether the product of a finished line can still be opened. One sent to the trash cannot: its
// edit screen does not exist. With the catalogue unread, it is assumed to be there.
function isInCatalogue(outcome: LineOutcome | undefined, catalogue: CatalogProduct[] | null): boolean {
  if (!outcome?.productId) return false;
  return catalogue === null || catalogue.some((p) => p.id === outcome.productId);
}

// WHAT WILL ENTER, WRITTEN BEFORE IT DOES: the quantity and the cost of one, in the currency he
// chose, with the invoice's own figure under it. It is the only place where a wrong «20 por bulto»
// shows before it becomes stock.
function EntrySummary({
  line,
  entry,
  choice,
  currency,
  costOption,
}: {
  line: ReadLine;
  entry: Registration;
  choice: PackChoice | null;
  currency: ReadCurrency | null;
  costOption: CostCurrencyOption | null;
}) {
  const usdEur = useUsdEurDecimals();
  const what = choice?.as === "unit" ? "unidad" : choice?.as === "kilo" ? "kilo" : (line.presentacion ?? "unidad");
  const kept = costToKeep(line, entry, costOption, usdEur);
  const inInvoice = entry.cost != null ? money(roundMoney(entry.cost, currency, usdEur), currency, usdEur) : null;
  const converted = costOption != null && costOption.factor !== 1;
  return (
    <p className="text-sm">
      {entry.quantity != null ? (
        <strong className="font-semibold">
          {entry.quantity === 1 ? "Entra" : "Entran"} {qty(entry.quantity)} {plural(what, entry.quantity)}
        </strong>
      ) : (
        "Cantidad sin leer"
      )}
      {kept != null && costOption ? (
        <>
          {" a "}
          <strong className="font-semibold">{money(kept, costOption.currency, usdEur)}</strong> cada {what}
          {converted && inInvoice ? <span className="text-muted-foreground"> ({inInvoice} en la factura)</span> : null}
        </>
      ) : inInvoice ? (
        <>
          {" a "}
          {inInvoice} cada {what}
        </>
      ) : null}
      .
    </p>
  );
}

const CHIP = {
  created: { text: "Creado", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" },
  added: { text: "Sumado", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" },
  review: { text: "Revisar", cls: "border-amber-400/60 text-amber-700 dark:text-amber-400" },
  exists: { text: "¿Ya lo tienes?", cls: "border-amber-400/60 text-amber-700 dark:text-amber-400" },
  ready: { text: "Por crear", cls: "border-border text-muted-foreground" },
} as const;

const BACKGROUND = {
  created: "border-emerald-500/30 bg-emerald-50/60 dark:border-emerald-500/20 dark:bg-emerald-500/5",
  added: "border-emerald-500/30 bg-emerald-50/60 dark:border-emerald-500/20 dark:bg-emerald-500/5",
  review: "border-amber-300 bg-amber-50 dark:border-amber-500/20 dark:bg-amber-500/10",
  exists: "border-amber-300 bg-amber-50 dark:border-amber-500/20 dark:bg-amber-500/10",
  ready: "",
} as const;

function LineCard({
  line,
  currency,
  costOption,
  choice,
  onPack,
  pricing,
  documentDate,
  match,
  outcome,
  inCatalogue,
  repeatedReceipt,
  busy,
  disabled,
  onOpen,
  onAdd,
}: {
  line: ReadLine;
  currency: ReadCurrency | null;
  costOption: CostCurrencyOption | null;
  choice: PackChoice | null;
  onPack: (c: PackChoice) => void;
  pricing: Pricing | null;
  documentDate: string | null;
  match: CatalogProduct | null;
  outcome: LineOutcome | null;
  inCatalogue: boolean;
  repeatedReceipt: boolean;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
  onAdd: (m: CatalogProduct) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const state = outcome ? outcome.status : match ? "exists" : line.requiere_revision ? "review" : "ready";
  const chip = CHIP[state];
  // The header says what the INVOICE says; what will enter the catalogue goes under the question.
  const packed = packOptions(line).length > 0;
  const printed = registrationOf(line, { as: "pack", perPack: null })!;
  const detail = [
    line.cantidad != null ? `${qty(line.cantidad)} ${packed ? plural(line.presentacion!, line.cantidad) : "und"}` : "Cantidad sin leer",
    printed.cost != null ? `${money(line.costo_unitario ?? roundMoney(printed.cost, currency, usdEur), currency, usdEur)} c/u` : "Costo sin leer",
  ].join(" · ");
  const entry = registrationOf(line, choice);
  const canAdd = entry?.quantity != null && entry.quantity > 0;
  const canOpen = outcome === null || inCatalogue;
  const cost = costToKeep(line, entry, costOption, usdEur);
  const priced = match ? pricing?.products[match.id] : undefined;
  // Not until it is known what will change: «Sumar» also moves the price his customers see.
  const working = match != null && cost != null && !priced && !pricing?.failed;
  const change = priced && cost != null
    ? costChange(priced, { amount: cost, currency: costOption!.currency }, purchaseDay(documentDate, new Date().toISOString()), pricing!.rates, usdEur)
    : null;

  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border p-3", BACKGROUND[state])}>
      {/* The whole header opens «Crear producto», or the product itself once it exists, as the libreta's client card opens its
          detail: a 44 px target is hit on a phone, a 16 px arrow is not. */}
      <button type="button" onClick={onOpen} disabled={disabled || !canOpen} className="-m-1 flex items-center gap-3 rounded-md p-1 text-left">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-background/70 text-base font-semibold text-muted-foreground">
          {line.nombre?.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn("line-clamp-2 font-semibold", !line.nombre && "text-muted-foreground")}>{line.nombre ?? "Sin nombre"}</span>
          <span className="text-sm text-muted-foreground">{detail}</span>
        </span>
        <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium", chip.cls)}>{chip.text}</span>
        {canOpen ? <ChevronRight className="size-5 shrink-0 text-muted-foreground" /> : null}
      </button>

      {line.texto_crudo && line.texto_crudo !== line.nombre ? (
        <p className="text-xs text-muted-foreground">Se leyó: «{line.texto_crudo}»</p>
      ) : null}
      {line.observaciones.map((o) => (
        <p key={o} className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {o}
        </p>
      ))}

      {packed && !outcome ? <PackQuestion line={line} choice={choice} onChoose={onPack} /> : null}
      {entry && !outcome && (packed || (costOption && costOption.factor !== 1)) ? (
        <EntrySummary line={line} entry={entry} choice={choice} currency={currency} costOption={costOption} />
      ) : null}

      {!entry && !outcome ? null : outcome?.status === "added" ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">
            Sumado a «{outcome.productName}». Ahora tienes {qty(outcome.stock)} en inventario.
          </p>
          {outcome.change ? <CostChangeNote change={outcome.change} done /> : null}
        </div>
      ) : outcome?.status === "created" ? (
        <p className="text-sm text-muted-foreground">
          {inCatalogue || !outcome.productId ? "Producto creado en tu catálogo." : "Lo creaste, y ya no está en tu catálogo."}
        </p>
      ) : match ? (
        <div className="flex flex-col gap-2 border-t border-amber-300/60 pt-2 dark:border-amber-500/20">
          <p className="text-sm">
            Ya tienes <strong>«{match.name}»</strong>
            {match.stock_opening != null ? ` con ${qty(match.stock_opening)} en inventario.` : ", sin cantidad en inventario."}
            {canAdd && (match.stock_opening == null || packed) ? ` Si sumas, quedará en ${qty((match.stock_opening ?? 0) + entry!.quantity!)}.` : ""}
          </p>
          {canAdd && change ? <CostChangeNote change={change} /> : null}
          {canAdd ? (
            <Button type="button" className="w-full" disabled={disabled || working} onClick={() => onAdd(match)}>
              {busy || working ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {repeatedReceipt ? `Sumar ${qty(entry!.quantity!)} de todos modos` : `Sumar ${qty(entry!.quantity!)} al inventario`}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">No se leyó la cantidad, así que no se puede sumar desde aquí.</p>
          )}
          <Button type="button" variant="outline" className="w-full" disabled={disabled} onClick={onOpen}>
            Es otro producto: crearlo
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" className="w-full" disabled={disabled} onClick={onOpen}>
          Crear este producto
        </Button>
      )}

      {outcome && inCatalogue ? (
        <Button type="button" variant="outline" size="sm" className="w-full bg-background" disabled={disabled} onClick={onOpen}>
          <Pencil className="size-4" />
          Editar producto
        </Button>
      ) : null}
    </div>
  );
}
