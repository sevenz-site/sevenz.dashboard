import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { CarteraBackButton } from "@/components/dashboard/cartera-back-button";
import { MI_NEGOCIO_ICONS, MiNegocioMenu, type MiNegocioGroup } from "@/components/dashboard/mi-negocio-menu";
import { getRequestClient } from "@/lib/supabase/current-user";
import { deletionDateText } from "@/lib/account-deletion-read";
import { requirePageContext } from "@/lib/auth/session-context";
import { listTeam } from "@/lib/team/server";
import { teamPlan } from "@/lib/team/plan";
import { CATALOG_BRANDING_ROUTE } from "@/lib/products/routes";
import { asUsdEurDecimals } from "@/lib/money/decimals";
import { aceptaAvisosWhatsapp } from "@/lib/whatsapp-opt-in";
import { layawayWords } from "@/lib/layaways/naming";
import { layawayNoticesEffectiveOn } from "@/lib/layaways/notices-setting";
import { leerAvisosDeApartado } from "@/app/(app)/apartados/actions";
import {
  ACCOUNT_SECURITY_ROUTE,
  BARCODE_SETTINGS_ROUTE,
  BUSINESS_DATA_ROUTE,
  CURRENCY_SETTINGS_ROUTE,
  NOTIFICATION_SETTINGS_ROUTE,
  PAYMENT_METHODS_ROUTE,
} from "@/lib/mi-negocio/routes";
import {
  currencySettingsLine,
  notificationsSummary,
  paymentMethodsLine,
  teamSummaryLine,
} from "@/lib/mi-negocio/summaries";
import type { Owner } from "@/lib/types";

// «Mi negocio», the menu (frames MP-01 and MP-01w, 2026-12-28). Each row opens its own screen;
// what each screen used to be on this one long page is listed in lib/mi-negocio/routes.ts.
// Back goes to Inicio, as it did before the menu.
export default async function ProfilePage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();

  const [{ data: owner }, { count: methodCount }, deletionAt, team, plan, layaway] = await Promise.all([
    supabase.from("owners").select("*").eq("id", ctx.ownerId).single(),
    supabase
      .from("owner_payment_methods")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ctx.ownerId),
    // PL-48 step 1.3: an open deletion request shows on the «Seguridad de la cuenta» row too.
    supabase.rpc("my_account_deletion"),
    listTeam(ctx.ownerId),
    teamPlan(ctx.ownerId),
    // Null before migration 244 or on a read error: the line then speaks of WhatsApp only.
    leerAvisosDeApartado().catch(() => null),
  ]);
  if (!owner) return null;
  const o = owner as Owner;

  const pendingUntil = deletionDateText(deletionAt, o.country);
  const live = team.filter((m) => m.status === "invited" || m.status === "active").length;
  const chip = plan.kind === "trial" ? "Prueba gratis" : `Plan ${plan.name}`;

  const groups: MiNegocioGroup[] = [
    {
      label: "Tu negocio",
      rows: [
        { href: BUSINESS_DATA_ROUTE, icon: MI_NEGOCIO_ICONS.datos, title: "Datos del negocio", line: o.business_name || "Nombre, logo y dirección" },
        // `?desde=negocio` makes that screen's back arrow return here (it already did).
        {
          href: `${CATALOG_BRANDING_ROUTE}?desde=negocio`,
          icon: MI_NEGOCIO_ICONS.catalogo,
          title: "Personalizar catálogo",
          line: "Color, portada y mensaje de bienvenida",
        },
        { href: PAYMENT_METHODS_ROUTE, icon: MI_NEGOCIO_ICONS.metodos, title: "Métodos de pago", line: paymentMethodsLine(methodCount ?? 0) },
        // Venezuela only, as the two sections it gathers always were: a Colombian business works
        // in pesos, with no BCV rate and no dollar decimals to choose.
        ...(o.country === "VE"
          ? [
              {
                href: CURRENCY_SETTINGS_ROUTE,
                icon: MI_NEGOCIO_ICONS.tasa,
                title: "Tasa y decimales",
                line: currencySettingsLine(asUsdEurDecimals(o.usd_eur_decimals)),
              },
            ]
          : []),
      ],
    },
    {
      label: "Ajustes",
      rows: [
        {
          href: NOTIFICATION_SETTINGS_ROUTE,
          icon: MI_NEGOCIO_ICONS.notificaciones,
          title: "Notificaciones",
          line: notificationsSummary({
            whatsapp: aceptaAvisosWhatsapp(o),
            layaway: layaway ? layawayNoticesEffectiveOn(layaway) : false,
            layawayWord: layawayWords(o.country).lower,
          }),
        },
        {
          href: BARCODE_SETTINGS_ROUTE,
          icon: MI_NEGOCIO_ICONS.codigos,
          title: "Códigos de barras",
          line: o.barcodes_enabled === true ? "Activado" : "Desactivado",
        },
      ],
    },
    {
      label: "Tu cuenta",
      rows: [
        { href: "/profile/equipo", icon: MI_NEGOCIO_ICONS.equipo, title: "Equipo y permisos", line: teamSummaryLine({ live, cap: plan.cap, chip }) },
        {
          href: ACCOUNT_SECURITY_ROUTE,
          icon: MI_NEGOCIO_ICONS.seguridad,
          title: "Seguridad de la cuenta",
          line: pendingUntil ? `Tu cuenta se eliminará el ${pendingUntil}` : "Contraseña, WhatsApp y verificación en dos pasos",
          alert: Boolean(pendingUntil),
        },
      ],
    },
  ];

  // `pb-4` adds to main's 16px: frame MP-01 leaves 32px under the last row.
  return (
    <div className="flex flex-1 flex-col gap-6 pb-4">
      {/* The guarded arrow to Inicio it always had, with router.replace as before. */}
      <ScreenBackRow>
        <CarteraBackButton />
      </ScreenBackRow>
      <ScreenTitle>Mi negocio</ScreenTitle>
      <MiNegocioMenu groups={groups} />
    </div>
  );
}
