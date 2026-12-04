import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { ImageOff } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { alDiaDelPago, formatBs } from "@/lib/exchange-rate/format";
import { formatDateTime, zonaDelNegocio } from "@/lib/format";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import { methodLabel } from "@/lib/payments/methods";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";

export const metadata = { title: "Abono del apartado — Sevenz" };

// ONE PAYMENT OF A LAYAWAY (CT-186, stage 4; owner's decision of 2026-12-04, «Abono abre su
// comprobante»): the chevron of an abono row in the detail opens this.
//
// WHAT IT SHOWS: the date, the amount with its % of the currency's total (CLAUDE.md, «En el
// apartado, todo monto va con su porcentaje»), the bolívares exactly as typed when it was paid in
// bolívares (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»), the method, the photo and
// the description. «Compartir» is not here until stage 6 gives the customer a link to land on.
//
// NOT IN ANY FRAME: this screen was built without a design and is listed for a Figma frame before
// the release goes out.
//
// OWNERSHIP IS EXPLICIT: the layaway is read with `.eq("owner_id", user.id)` and the payment only
// inside a layaway that passed it. A payment of someone else's layaway, or of one in the trash,
// answers the same 404.
export default async function AbonoDelApartadoPage({
  params,
}: {
  params: Promise<{ id: string; paymentId: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { id, paymentId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(paymentId)) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: apartado } = await supabase
    .from("layaways")
    .select("id, status, clients(name), owners(country)")
    .eq("id", id)
    .eq("owner_id", user.id)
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
  const cliente = (apartado.clients as unknown as { name: string } | null)?.name ?? "Cliente";
  const words = layawayWords(country);
  const zona = zonaDelNegocio(country);
  const currency = pago.currency as PriceCurrency;
  const amount = Number(pago.amount);

  // The % base is the currency's total, as on the detail: the lines still set aside, or all of
  // them once the layaway was cancelled and every line was released.
  const cancelado = apartado.status === "cancelled";
  const total =
    Math.round(
      (lineas ?? [])
        .filter((l) => l.currency === currency && (cancelado || !l.released_at))
        .reduce((s, l) => s + Math.round(Number(l.quantity) * Number(l.unit_price) * 100) / 100, 0) * 100,
    ) / 100;

  let photoUrl: string | null = null;
  if (pago.photo_path) {
    const { data: firmada } = await supabase.storage.from("attachments").createSignedUrl(pago.photo_path, 60 * 60);
    photoUrl = firmada?.signedUrl ?? null;
  }

  const metodo = methodLabel(pago.payment_method, currency);
  const tecleadoEnBs = pago.entry_currency === "VES" && pago.entry_amount != null;

  return (
    <div className="flex flex-1 flex-col">
      <ScreenBackRow href={`/apartados/${apartado.id}`} label={`Volver al ${words.lower}`} soloEnTelefono={false} />
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6 pt-2 pb-8">
        <div className="flex flex-col gap-1">
          <ScreenTitle>Abono del {words.lower}</ScreenTitle>
          <p className="text-xs text-muted-foreground">{cliente}</p>
        </div>

        <div className="flex flex-col gap-3 rounded-[14px] border p-4">
          <Fila rotulo="Fecha">{formatDateTime(pago.created_at, zona)}</Fila>
          {pago.is_initial ? (
            <Fila rotulo="Tipo">
              <ChipConTono tono="azul">{country === "CO" ? "Al separar" : "Al apartar"}</ChipConTono>
            </Fila>
          ) : null}
          <Fila rotulo="Abonó">
            <span className="flex flex-col items-end">
              <span className="font-semibold tabular-nums">
                {tecleadoEnBs ? formatBs(Number(pago.entry_amount)) : formatPriceAmount(amount, currency)}
              </span>
              {tecleadoEnBs ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {alDiaDelPago(formatPriceAmount(amount, currency))}
                </span>
              ) : null}
            </span>
          </Fila>
          <Fila rotulo="Del total">{total > 0 ? `${percentLabel(amount, total)} de ${formatPriceAmount(total, currency)}` : "—"}</Fila>
          <Fila rotulo="Método de pago">{metodo ?? "Sin registrar"}</Fila>
          {pago.description ? <Fila rotulo="Descripción">{pago.description}</Fila> : null}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">Foto</span>
          {photoUrl ? (
            <a href={photoUrl} target="_blank" rel="noopener noreferrer">
              <Image
                src={photoUrl}
                alt="Foto del abono"
                width={640}
                height={360}
                unoptimized
                className="h-[137px] w-full rounded-xl border object-cover"
              />
            </a>
          ) : (
            <div className="flex h-24 w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed bg-muted/40 text-muted-foreground">
              <ImageOff className="size-5" aria-hidden />
              <span className="text-xs">Sin foto adjunta</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Fila({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-xs leading-5 text-muted-foreground">{rotulo}</span>
      <span className="text-right text-sm break-words">{children}</span>
    </div>
  );
}
