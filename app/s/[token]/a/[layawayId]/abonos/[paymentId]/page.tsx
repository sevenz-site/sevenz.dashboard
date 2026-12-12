// ONE PAYMENT OF A LAYAWAY, ON THE CUSTOMER'S LINK (CT-186, stage 6). Owner's decision of
// 2026-12-08, «Hacer la pantalla»: frame 26 draws a chevron on each payment row and no frame draws
// where it goes, so it opens this, the copy of the owner's `apartados/[id]/abonos/[paymentId]`
// without actions. The card is the same component (`layaway-payment-card.tsx`).
//
// NOT IN ANY FRAME, like the owner's: it needs its Figma frame before the release goes out.
//
// NOTHING IS READ BY AN ID FROM THE URL ALONE: the payment is looked up inside the layaway that
// `get_shared_layaways` returned for this token. Another client's payment id 404s, like a wrong
// layaway id on the detail.
//
// THE PHOTO IS SIGNED WITH THE SERVICE KEY, and that is safe for the reason written in
// `t/[movementId]/page.tsx`: the path signed comes from the function that already checked the
// token, never from the URL. The `attachments` bucket is private and this page has no session, so
// the anon key cannot sign it. The owner chose on 2026-10-19 that the customer sees the photo of
// his abonos; this follows it (migration 242).

import Link from "next/link";
import { notFound } from "next/navigation";
import { ZonaDelNegocioProvider } from "@/components/fecha";
import { DatosDelComprador } from "@/components/dashboard/datos-del-comprador";
import { SetupNotice } from "@/components/setup-notice";
import { Button } from "@/components/ui/button";
import { IconoVolver, ScreenTitle } from "@/components/dashboard/screen-chrome";
import { LayawayPaymentCard } from "@/components/layaways/layaway-payment-card";
import { dayInZone, zonaDelNegocio } from "@/lib/format";
import { layawayWords } from "@/lib/layaways/naming";
import { parseSharedLayaways, totalDelApartado } from "@/lib/layaways/shared";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata = { title: "Abono del apartado — Sevenz" };

export default async function AbonoDelApartadoDelCliente({
  params,
}: {
  params: Promise<{ token: string; layawayId: string; paymentId: string }>;
}) {
  const { token, layawayId, paymentId } = await params;
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const supabase = await createClient();

  const { data: balance } = await supabase.rpc("get_shared_balance", { p_token: token, p_limit: 1 });
  if (!balance) notFound();
  const {
    business_name: negocio,
    owner_country: country,
    client_name: cliente,
  } = balance as {
    business_name: string | null;
    owner_country: "CO" | "VE" | null;
    client_name: string | null;
  };

  const zona = zonaDelNegocio(country);
  const { data, error } = await supabase.rpc("get_shared_layaways", { p_token: token });
  if (error) {
    // Logged, never shown: this page needs no account (CLAUDE.md, «Mask raw errors»).
    console.error("[sharedLayawayPayment] read failed:", error.message);
    notFound();
  }
  const l = (parseSharedLayaways(data, dayInZone(new Date().toISOString(), zona)) ?? []).find((x) => x.id === layawayId);
  const pago = l?.payments.find((p) => p.id === paymentId);
  if (!l || !pago) notFound();

  let photoUrl: string | null = null;
  if (pago.photoPath) {
    const { data: firmada } = await createServiceClient()
      .storage.from("attachments")
      .createSignedUrl(pago.photoPath, 60 * 60);
    photoUrl = firmada?.signedUrl ?? null;
  }

  const words = layawayWords(country);

  return (
    <ZonaDelNegocioProvider country={country}>
      {/* 592 = the owner screen's 560px column plus 16px on each side, like the detail. */}
      <div className="mx-auto flex min-h-dvh w-full max-w-[592px] flex-col px-4 pb-8">
        <div className="sticky top-0 z-20 -mx-4 flex items-center bg-background px-4 py-3">
          <Button variant="ghost" size="icon" asChild className="-ml-2">
            <Link href={`/s/${token}/a/${l.id}`} aria-label={`Volver al ${words.lower}`}>
              <IconoVolver className="text-primary" />
            </Link>
          </Button>
        </div>
        <div className="flex flex-col gap-6 pt-2">
          <div className="flex flex-col gap-1">
            <ScreenTitle>Abono del {words.lower}</ScreenTitle>
            {/* The owner's screen names the client here; the customer reads who keeps it. */}
            {negocio ? <p className="text-xs text-muted-foreground">{negocio}</p> : null}
          </div>

          {/* QUIÉN APARTÓ, igual que en la ficha del apartado. Encargo del dueño el
              2026-12-12, y aquí el nombre no choca con nada: el subtítulo de esta pantalla
              es el del NEGOCIO, no el del cliente -- el cliente lee quién le guarda la
              mercancía. El porqué de que solo viaje el nombre está en
              `datos-del-comprador.tsx`. */}
          {cliente ? <DatosDelComprador nombre={cliente} /> : null}
          <LayawayPaymentCard
            createdAt={pago.createdAt}
            zona={zona}
            country={country}
            isInitial={pago.isInitial}
            currency={pago.currency}
            amount={pago.amount}
            entryCurrency={pago.entryCurrency}
            entryAmount={pago.entryAmount}
            paymentMethod={pago.paymentMethod}
            description={pago.description}
            total={totalDelApartado(l, pago.currency)}
            photoUrl={photoUrl}
          />
        </div>
      </div>
    </ZonaDelNegocioProvider>
  );
}
