import { MoneyDecimalsProvider } from "@/components/money-decimals";
// THE CUSTOMER'S LAYAWAY DETAIL (CT-186, stage 6) -- frame 26 (`2424:26064`) and its web 26w
// (`2429:32661`) of section `2424:23647`, read with the desktop bridge on 2026-12-08. The frame's
// note: «El detalle repite el del dueño (frame 3) sin botones». So the blocks are the owner's own
// (`components/layaways/layaway-blocks.tsx`) and there is no action anywhere on this page.
//
// NOTHING IS READ BY THE ID IN THE URL ALONE: the layaway is looked up inside what
// `get_shared_layaways` already returned for this token, so an id from another client's layaway
// is simply not there and the page 404s. Same rule as `t/[movementId]`.
//
// ===========================================================================
// WHAT IS HERE AND NOT IN THE FRAME, said so it is not taken for the frame
//
//   · «Si cancelas» says «El negocio se queda con $6,00 (10 %)», not «el 10 % de lo abonado»
//     (decision B of 2026-12-03, the base is the total).
//   · «Abonado» and «Falta para retirar» carry their percentage, and each payment its «% del total»
//     (owner's rule of 2026-12-03).
//   · Each payment opens its own screen (`abonos/[paymentId]`), the owner's without actions.
//     Owner's decision of 2026-12-08, «Hacer la pantalla», asked because frame 26 draws the chevron
//     and no frame draws where it goes.
//   · Only frame 26's state («En curso») is drawn. Paid, overdue, partly delivered, delivered and
//     cancelled reuse the owner's blocks in the customer's voice: a notice on top for paid, overdue
//     and cancelled, and «Qué pasó con lo abonado» instead of «Pagos» once cancelled. The owner's
//     «Entregas» section is not here: its rows open sales the customer's link has no page for.
// ===========================================================================

import type { UsdEurDecimals } from "@/lib/money/decimals";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Info } from "lucide-react";
import { ZonaDelNegocioProvider } from "@/components/fecha";
import { DatosDelComprador, FilaDelComprador, SeparadorDeTarjeta } from "@/components/dashboard/datos-del-comprador";
import { SetupNotice } from "@/components/setup-notice";
import { Button } from "@/components/ui/button";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { IconoVolver, ScreenTitle } from "@/components/dashboard/screen-chrome";
import {
  FilaMovimiento,
  ORDEN_DE_MONEDAS,
  ProductosDeLaMoneda,
  QuePasoConLoAbonado,
  SeccionDeMovimientos,
  TablaDeCuotas,
  TarjetaDePagos,
} from "@/components/layaways/layaway-blocks";
import { alDiaDelPago, formatBs } from "@/lib/exchange-rate/format";
import { dayInZone, zonaDelNegocio } from "@/lib/format";
import { LAYAWAY_STATUS_LABEL, LAYAWAY_STATUS_TONE } from "@/lib/layaways/book";
import { layawayWords } from "@/lib/layaways/naming";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { percentLabel } from "@/lib/layaways/percent";
import { joinWithY, retentionPhraseForClient } from "@/lib/layaways/retention-phrase";
import { parseSharedLayaways, sinEntregarDelApartado, totalDelApartado, type SharedLayaway } from "@/lib/layaways/shared";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata = { title: "Detalle del apartado — Sevenz" };

const MESES_LARGOS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

export default async function ApartadoDelCliente({
  params,
}: {
  params: Promise<{ token: string; layawayId: string }>;
}) {
  const { token, layawayId } = await params;
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const supabase = await createClient();

  // The business's name and country, from the balance the token already authorises. One movement
  // is enough: the rest of its payload is not used here.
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
  const today = dayInZone(new Date().toISOString(), zona);
  const { data, error } = await supabase.rpc("get_shared_layaways", { p_token: token });
  if (error) {
    // Logged, never shown: this page needs no account (CLAUDE.md, «Mask raw errors»).
    console.error("[sharedLayaway] read failed:", error.message);
    notFound();
  }
  const l = (parseSharedLayaways(data, today) ?? []).find((x) => x.id === layawayId);
  if (!l) notFound();
  const { usdEur } = l;

  const words = layawayWords(country);
  const dia = (iso: string) => dayLabel(dayInZone(iso, zona), true);
  const s = l.status;
  const abierto = s !== "delivered" && s !== "cancelled";
  const monedas = ORDEN_DE_MONEDAS.filter((c) => l.lines.some((x) => x.currency === c));
  const totalDe = (c: PriceCurrency) => totalDelApartado(l, c);
  const sinEntregarDe = (c: PriceCurrency) => sinEntregarDelApartado(l, c);
  const aviso = avisoDelCliente(l, words.lower, dia, usdEur);

  return (
    <ZonaDelNegocioProvider country={country}>
    <MoneyDecimalsProvider value={usdEur}>
      {/* 592 = frame 26w's 560px column plus this page's 16px on each side, so the content is
          560 wide on the web and the phone keeps its 16px margins. */}
      <div className="mx-auto flex min-h-dvh w-full max-w-[592px] flex-col px-4 pb-8">
        {/* Frame 26's header: the back arrow alone. The owner's ⋮ has nothing to offer here. */}
        <div className="sticky top-0 z-20 -mx-4 flex items-center bg-background px-4 py-3">
          <Button variant="ghost" size="icon" asChild className="-ml-2">
            <Link href={`/s/${token}`} aria-label="Volver a mi saldo">
              <IconoVolver className="text-primary" />
            </Link>
          </Button>
        </div>

        <div className="flex flex-col gap-6 pt-2">
          <div className="flex flex-col gap-1">
            <ScreenTitle>Detalle del {words.lower}</ScreenTitle>
            {l.code ? <p className="text-xs text-muted-foreground">Código: {l.code}</p> : null}
          </div>

          {/* QUIÉN APARTÓ. Encargo del dueño el 2026-12-12: «Pantallas de apartado también
              deben llevar datos del comprador, igual las del cliente pero solo con el nombre
              del cliente». SOLO EL NOMBRE en esta cara, por lo mismo que en la ficha de una
              transacción: este enlace no pide contraseña y la cédula no viaja en el payload
              desde la migración `043`. El porqué entero está en `datos-del-comprador.tsx`.

              NO HACE FALTA MIGRACIÓN: `client_name` ya venía en `get_shared_balance`, que esta
              pantalla ya llamaba para el nombre del negocio y el país.

              UN APARTADO NUNCA ES DE MOSTRADOR -- `crear_apartado` rechaza al cliente de
              mostrador (`and not is_walk_in`) y `layaways.client_id` es obligatorio -- así que
              aquí no hay el caso sin comprador que sí tiene la ficha de una venta. */}
          {aviso ? (
            <div
              className={`flex items-start gap-2 rounded-lg p-3 ${
                aviso.tono === "verde"
                  ? "border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-400"
                  : aviso.tono === "ambar"
                    ? "border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400"
                    : "bg-muted text-foreground"
              }`}
            >
              {aviso.tono === "verde" ? <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : null}
              <p className="flex-1 text-sm">{aviso.texto}</p>
            </div>
          ) : null}

          {/* QUIÉN APARTÓ. Encargo del dueño el 2026-12-12: «Pantallas de apartado también
              deben llevar datos del comprador, igual las del cliente pero solo con el nombre
              del cliente». SOLO EL NOMBRE en esta cara, por lo mismo que en la ficha de una
              transacción: este enlace no pide contraseña y la cédula no viaja en el payload
              desde la migración `043`. El porqué entero está en `datos-del-comprador.tsx`.

              NO HACE FALTA MIGRACIÓN: `client_name` ya venía en `get_shared_balance`, que esta
              pantalla ya llamaba para el nombre del negocio y el país.

              UN APARTADO NUNCA ES DE MOSTRADOR -- `crear_apartado` rechaza al cliente de
              mostrador (`and not is_walk_in`) y `layaways.client_id` es obligatorio -- así que
              aquí no hay el caso sin comprador que sí tiene la ficha de una venta. */}
          {/* THE LAYAWAY'S ROWS INSIDE THE BUYER'S CARD, as on the owner's detail (frame
              `2424:23921`, which the customer's detail repeats without buttons: frame 26 of
              `2424:23647`). This face keeps ITS OWN rows, unchanged: «Negocio» and «Si cancelas»
              in its voice, and no «Tipo», which it never had. The card is drawn even if the name
              did not arrive, with «—», so the rows do not vanish with it. */}
          <DatosDelComprador nombre={cliente || "—"}>
            <SeparadorDeTarjeta />
            {negocio ? <FilaDelComprador nombre="Negocio">{negocio}</FilaDelComprador> : null}
            <FilaDelComprador nombre="Fecha">{dia(l.createdAt)}</FilaDelComprador>
            <FilaDelComprador nombre="Estado">
              <ChipConTono tono={LAYAWAY_STATUS_TONE[s]}>{LAYAWAY_STATUS_LABEL[s]}</ChipConTono>
            </FilaDelComprador>
            <SeparadorDeTarjeta />
            <FilaDelComprador nombre="Fecha límite">{dayLabel(l.deadline, true)}</FilaDelComprador>
            {abierto ? (
              <FilaDelComprador nombre="Si cancelas">
                {retentionPhraseForClient(l.retentions, totalDe, sinEntregarDe, usdEur)}
              </FilaDelComprador>
            ) : null}
          </DatosDelComprador>

          {monedas.map((c) => (
            <ProductosDeLaMoneda usdEur={usdEur} key={c} currency={c} lines={l.lines.filter((x) => x.currency === c)} country={country} />
          ))}

          {s === "cancelled" ? (
            <QuePasoConLoAbonado usdEur={usdEur}
              cancellations={l.cancellations}
              retentions={l.retentions}
              totalDe={totalDe}
              sinEntregarDe={sinEntregarDe}
              voz="cliente"
            />
          ) : (
            <section className="flex flex-col gap-3">
              <h2 className="text-base font-semibold">Pagos</h2>
              {l.book
                .filter((b) => monedas.includes(b.currency as PriceCurrency))
                .sort(
                  (a, b) =>
                    ORDEN_DE_MONEDAS.indexOf(a.currency as PriceCurrency) - ORDEN_DE_MONEDAS.indexOf(b.currency as PriceCurrency),
                )
                .map((b) => (
                  <TarjetaDePagos usdEur={usdEur} key={b.currency} fila={b} />
                ))}
            </section>
          )}

          {l.payments.length > 0 ? (
            <SeccionDeMovimientos titulo="Abonos">
              {l.payments.map((p) => {
                const pct = percentLabel(p.amount, totalDe(p.currency));
                return (
                  <FilaMovimiento
                    key={p.id}
                    href={`/s/${token}/a/${l.id}/abonos/${p.id}`}
                    fecha={dia(p.createdAt)}
                    chip={p.isInitial ? (country === "CO" ? "Al separar" : "Al apartar") : null}
                    arriba={
                      <span className="text-sm font-semibold tabular-nums text-money-in">
                        +{formatPriceAmount(p.amount, p.currency, usdEur)}
                      </span>
                    }
                    abajo={
                      p.entryCurrency === "VES" && p.entryAmount != null
                        ? `${alDiaDelPago(formatBs(p.entryAmount))} · ${pct}`
                        : `${pct} del total`
                    }
                  />
                );
              })}
            </SeccionDeMovimientos>
          ) : null}

          {/* «Próximas cuotas», as on the owner's detail: gone once paid, delivered or cancelled. */}
          {abierto && s !== "paid_to_deliver" && l.installmentRows.length > 0 ? (
            <TablaDeCuotas usdEur={usdEur} filas={l.installmentRows} />
          ) : null}
        </div>
      </div>
    </MoneyDecimalsProvider>
    </ZonaDelNegocioProvider>
  );
}

// The owner's notices (frames 4, 18 and 21) in the customer's voice. Not drawn for the customer.
function avisoDelCliente(
  l: SharedLayaway,
  lower: string,
  dia: (iso: string) => string, usdEur: UsdEurDecimals,
): { tono: "verde" | "ambar" | "gris"; texto: string } | null {
  if (l.status === "paid_to_deliver") {
    return { tono: "verde", texto: "Terminaste de pagar. Tus productos están listos: pasa por el negocio a retirarlos." };
  }
  if (l.status === "overdue") {
    const [, m, d] = l.deadline.split("-").map(Number);
    return {
      tono: "ambar",
      texto: `La fecha límite fue el ${d} de ${MESES_LARGOS[m - 1]}. Habla con el negocio para ponerte al día con tu ${lower}.`,
    };
  }
  if (l.status !== "cancelled") return null;
  const quien = l.cancelledBy === "business" ? "el negocio no pudo entregarlo" : "lo cancelaste tú";
  const cuando = l.cancelledAt ? ` el ${dia(l.cancelledAt)}` : "";
  const de = (campo: "refunded" | "retained" | "toFiados" | "toCredit") =>
    joinWithY(
      ORDEN_DE_MONEDAS.flatMap((c) => {
        const x = l.cancellations.find((k) => k.currency === c);
        return x && x[campo] > 0.00005 ? [formatExactAmount(x[campo], c, usdEur)] : [];
      }),
    );
  const partes: string[] = [];
  if (de("refunded")) partes.push(`te devolvieron ${de("refunded")}`);
  if (de("retained")) partes.push(`el negocio se quedó con ${de("retained")}, según lo acordado`);
  if (de("toFiados")) partes.push(`${de("toFiados")} se abonó a tus fiados`);
  if (de("toCredit")) partes.push(`${de("toCredit")} quedó a tu favor`);
  if (partes.length === 0) return { tono: "gris", texto: `Cancelado${cuando}: ${quien}.` };
  const frase = joinWithY(partes);
  return { tono: "gris", texto: `Cancelado${cuando}: ${quien}. ${frase.charAt(0).toUpperCase()}${frase.slice(1)}.` };
}
