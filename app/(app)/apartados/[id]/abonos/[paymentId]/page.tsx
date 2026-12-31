import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { roundMoney, tidyMoney, recordDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { formatDocumentId } from "@/lib/format";
import { telefonoLegible } from "@/lib/phone";
import { zonaDelNegocio } from "@/lib/format";
import { LayawayPaymentCard } from "@/components/layaways/layaway-payment-card";
import { layawayWords } from "@/lib/layaways/naming";
import type { PriceCurrency } from "@/lib/products/price";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Abono del apartado — Sevenz" };

// ONE PAYMENT OF A LAYAWAY (CT-186, stage 4; owner's decision of 2026-12-04, «Abono abre su
// comprobante»): the chevron of an abono row in the detail opens this.
//
// WHAT IT SHOWS: the date, the amount with its % of the currency's total (CLAUDE.md, «En el
// apartado, todo monto va con su porcentaje»), the bolívares exactly as typed when it was paid in
// bolívares (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»), the method, the photo and
// the description. «Compartir» is not here until stage 6 gives the customer a link to land on.
//
// THE CARD AND THE PHOTO live in `components/layaways/layaway-payment-card.tsx` since 2026-12-08,
// shared with the customer's copy of this screen (stage 6). Moved unchanged.
//
// NOT IN ANY FRAME: this screen was built without a design and is listed for a Figma frame before
// the release goes out.
//
// OWNERSHIP IS EXPLICIT: the layaway is read with `.eq("owner_id", ctx.ownerId)` and the payment only
// inside a layaway that passed it. A payment of someone else's layaway, or of one in the trash,
// answers the same 404.
export default async function AbonoDelApartadoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; paymentId: string }>;
  searchParams: Promise<{ desde?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { id, paymentId } = await params;
  // Where the layaway was opened from travels on, so its own arrow still knows the way back after
  // this one (CLAUDE.md, «Las puertas de una pantalla SE CUENTAN»). Only the two known values.
  const { desde: desdeDicho } = await searchParams;
  const desde = desdeDicho === "lista" || desdeDicho === "asistente" ? desdeDicho : null;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(paymentId)) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  const { data: apartado } = await supabase
    .from("layaways")
    // `document_id`, `document_type` y `whatsapp` son para «Datos del comprador» (encargo del
    // dueño, 2026-12-12). En SU cara van las tres filas, como en la ficha de una transacción.
    .select("id, status, usd_eur_decimals, clients(name, document_id, document_type, whatsapp), owners(country)")
    .eq("id", id)
    .eq("owner_id", ctx.ownerId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!apartado) notFound();

  const [{ data: pago }, { data: lineas }] = await Promise.all([
    supabase
      .from("layaway_payments")
      .select("id, currency, amount, entry_currency, entry_amount, payment_method, photo_path, description, is_initial, created_at")
      .eq("id", paymentId)
      .eq("layaway_id", apartado.id)
      .maybeSingle(),
    supabase.from("layaway_lines").select("quantity, unit_price, currency, released_at").eq("layaway_id", apartado.id),
  ]);
  if (!pago) notFound();

  const country = (apartado.owners as unknown as { country: string | null } | null)?.country ?? null;
  const datosDelCliente = apartado.clients as unknown as {
    name: string;
    document_id: string | null;
    document_type: string | null;
    whatsapp: string | null;
  } | null;
  const words = layawayWords(country);
  const zona = zonaDelNegocio(country);
  const currency = pago.currency as PriceCurrency;
  const amount = Number(pago.amount);

  // The % base is the currency's total, as on the detail: the lines still set aside, or all of
  // them once the layaway was cancelled and every line was released.
  const cancelado = apartado.status === "cancelled";
  // With the decimals the layaway was made with, the same as `layawayBook`.
  const usdEur = recordDecimals(
    apartado.usd_eur_decimals,
    await ownerUsdEurDecimals(supabase, ctx.ownerId),
    (lineas ?? []).map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unit_price) })),
  );
  const total = tidyMoney(
    (lineas ?? [])
      .filter((l) => l.currency === currency && (cancelado || !l.released_at))
      .reduce((s, l) => s + roundMoney(Number(l.quantity) * Number(l.unit_price), currency, usdEur), 0),
    currency,
  );

  let photoUrl: string | null = null;
  if (pago.photo_path) {
    const { data: firmada } = await supabase.storage.from("attachments").createSignedUrl(pago.photo_path, 60 * 60);
    photoUrl = firmada?.signedUrl ?? null;
  }

  return (
    <MoneyDecimalsProvider value={usdEur}>
    <div className="flex flex-1 flex-col">
      <ScreenBackRow href={`/apartados/${apartado.id}${desde ? `?desde=${desde}` : ""}`} label={`Volver al ${words.lower}`} soloEnTelefono={false} />
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6 pt-2 pb-8">
        <div className="flex flex-col gap-1">
          <ScreenTitle>Abono del {words.lower}</ScreenTitle>
          {/* EL NOMBRE PEQUEÑO QUE IBA AQUÍ SE FUE A LA TARJETA. Lo dibujaba suelto bajo el
              título, y ahora «Datos del comprador» lo dice con su cédula y su teléfono, así
              que escribirlo dos veces era lo mismo que el dueño mandó quitar el 2026-12-12 en
              la hoja del producto. En la pantalla del CLIENTE ese subtítulo se queda: allí no
              es el comprador, es el NEGOCIO. */}
        </div>

        {/* QUIÉN PAGÓ VA DENTRO DE ESTA TARJETA, encima de las filas y separado por una
            línea: es la forma del frame base del dueño (`2424:23921`), que él mandó usar
            también aquí el 2026-12-12 («utiliza esa referencia también para el detalle de
            abonos»). En SU cara, las tres filas. */}
        <LayawayPaymentCard
          createdAt={pago.created_at}
          zona={zona}
          country={country}
          isInitial={pago.is_initial === true}
          currency={currency}
          amount={amount}
          entryCurrency={pago.entry_currency}
          entryAmount={pago.entry_amount == null ? null : Number(pago.entry_amount)}
          paymentMethod={pago.payment_method}
          description={pago.description}
          total={total}
          photoUrl={photoUrl}
          comprador={
            datosDelCliente
              ? {
                  nombre: datosDelCliente.name,
                  documento: formatDocumentId(datosDelCliente.document_id, datosDelCliente.document_type),
                  telefono: datosDelCliente.whatsapp ? telefonoLegible(datosDelCliente.whatsapp) : "—",
                }
              : undefined
          }
        />
      </div>
    </div>
    </MoneyDecimalsProvider>
  );
}

