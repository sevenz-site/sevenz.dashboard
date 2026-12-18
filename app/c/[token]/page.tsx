import { linkUsdEurDecimals } from "@/lib/money/owner-decimals";
import { withLogoVersion } from "@/lib/catalog/link-version";
import { CatalogOpenedEvent } from "@/components/public/public-event";
import type { Metadata } from "next";
import { cache } from "react";
import { CATALOG_PREVIEW_SIZE } from "@/lib/catalog/preview-image";
import { StockBadge } from "@/components/stock-badge";
import Image from "next/image";
import Link from "next/link";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ImageOff } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBolivarRates } from "@/lib/products/catalog";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { getPublicLogoUrl } from "@/lib/supabase/storage";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { SetupNotice } from "@/components/setup-notice";
import { PublicHeader } from "@/components/public/public-header";
import { CatalogBrandHeader, hasCatalogBranding } from "@/components/public/catalog-brand-header";
import { BackToBalance } from "@/components/public/back-to-balance";
import { CatalogSearchGrid } from "@/components/public/catalog-search-grid";
import { CatalogPromoFocusProvider, HiddenWhilePromoOpen } from "@/components/public/catalog-promo-focus";
import { ProductShareButton } from "@/components/dashboard/product-share-button";
import { previewPriceLine } from "@/lib/products/preview-price";
import { EmptyState } from "@/components/dashboard/empty-state";
import { CatalogContactButtons } from "@/components/public/catalog-contact-buttons";
import { catalogWhatsappHref, checkExtraLink } from "@/lib/catalog/extra-link";
import { PromotionBanner, PromotionSummary } from "@/components/public/promotion-banner";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { applyPromotion, promotionPercentFor, type SharedPromotion } from "@/lib/promotions/pricing";
import {
  formatPriceAmount,
  priceIn,
  type BolivarRates,
  type PriceCurrency,
  type PriceTier,
} from "@/lib/products/price";

// EL CATALOGO PUBLICO. Lo abre un cliente final, sin cuenta y sin sesion.
//
// `/c/<token>` por consistencia con `/s/<token>`, que es el saldo: una letra,
// la inicial de lo que se comparte, y un token de 16 bytes.
//
// ─────────────────────────────────────────────────────────────────────────
// SIN INDEXAR, AUNQUE ESTO SI ESTA HECHO PARA COMPARTIRSE
//
// `/s/[token]` no se indexa porque enseña el saldo de una persona. Este
// enseña precios de un negocio, que es otra cosa — pero el dueño compartio un
// enlace, no publico un sitio web. Que un buscador lo liste significaria que
// su catalogo se encuentra sin tener el enlace, que es precisamente lo que no
// pidio. El dia que alguien quiera eso, es una casilla, no un descuido.
//
// ─────────────────────────────────────────────────────────────────────────
// THE PREVIEW'S IMAGE IS THE BUSINESS'S LOGO, since 2026-11-25 (frame `2276:20283`)
//
// With a logo uploaded, `og:image` is `/c/<token>/vista-previa`: the logo plus
// «Powered by» and the Sevenz logo, drawn by that route (its header explains the size
// and why «Powered by» is inside the image). Without one, `/og.png`, as before. The
// title and the description stay the frame's: «Catálogo» and «Mira los productos y
// sus precios.».
//
// `twitter` IS DECLARED TOO, for the reason `[productId]/page.tsx` found on
// 2026-10-27: metadata inherits key by key, the root layout's `twitter` block carries
// `/og.png`, and WhatsApp reads both. Declaring only `openGraph` would have kept the
// Sevenz card on a catalogue with a logo.
//
// AN OLD LINK MAY KEEP ITS OLD CARD FOR A WHILE: WhatsApp caches a preview per URL,
// on its side. Nothing here can expire it; a freshly sent link is read again.
const DESCRIPCION = "Mira los productos y sus precios.";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  // A failure here must not take the page down: it falls back to the generic card.
  const shared = isSupabaseConfigured() ? await loadSharedCatalog(token) : null;
  const imagen = shared?.owner_logo_path
    ? {
        // The same tag as the shared link (lib/catalog/link-version.ts), for a chat app
        // that keeps images by address.
        url: withLogoVersion(`/c/${token}/vista-previa`, shared.owner_logo_path),
        ...CATALOG_PREVIEW_SIZE,
        alt: shared.business_name || "Catálogo",
      }
    : { url: "/og.png", width: 1200, height: 630, alt: "Sevenz" };
  return {
    title: "Catálogo — Sevenz",
    description: DESCRIPCION,
    robots: { index: false, follow: false },
    openGraph: {
      title: "Catálogo",
      description: DESCRIPCION,
      siteName: "Sevenz",
      locale: "es_VE",
      type: "website",
      images: [imagen],
    },
    twitter: {
      card: "summary_large_image",
      title: "Catálogo",
      description: DESCRIPCION,
      images: [imagen.url],
    },
  };
}

// ONE READ PER REQUEST, shared by `generateMetadata` and the page through React
// `cache()`: without it the whole catalogue (every product) would be fetched twice to
// render one page. Errors are masked, as for every unauthenticated read (CLAUDE.md):
// the detail goes to `console.error`, the caller only sees `null`.
// CT-184: the active promotion, its own read (migration 228's `get_shared_promotion`) so the
// catalogue's own function did not have to change. Null when none is on, when 228 has not run
// yet, or on any error: the catalogue then shows its prices as before, never a broken page.
const loadSharedPromotion = cache(async (token: string): Promise<SharedPromotion | null> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_shared_promotion", { p_token: token });
    if (error) {
      console.error("[catalogoPublico] promotion rpc:", error.message);
      return null;
    }
    return (data as SharedPromotion | null) ?? null;
  } catch (error) {
    console.error("[catalogoPublico] promotion threw:", error instanceof Error ? error.message : error);
    return null;
  }
});

const loadSharedCatalog = cache(async (token: string): Promise<SharedCatalog | null> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_shared_catalog", {
      p_token: token,
    });
    if (error) {
      console.error("[catalogoPublico] rpc:", error.message);
      return null;
    }
    return data as SharedCatalog | null;
  } catch (error) {
    console.error(
      "[catalogoPublico] threw:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
});

type SharedProduct = {
  id: string;
  name: string;
  unit: string | null;
  photo_path: string | null;
  // `description` ESTABA AQUI Y LA FUNCION NUNCA LA MANDO. Quitada el
  // 2026-10-16: este tipo se declara a mano, asi que un campo de mas no es un
  // campo de mas, es una afirmacion falsa sobre lo que llega -- y es
  // exactamente lo que escondio el bug de `price_tier` durante un dia. Si
  // alguna vez hace falta la descripcion en la tarjeta, primero se añade al
  // `json_build_object` de `get_shared_catalog`.
  price: number;
  // El escalon del NUMERO, que puede no ser el del enlace: un producto que
  // solo tiene precio de detal sale con el suyo incluso en un enlace de mayor,
  // y lo dice, en vez de desaparecer del catalogo sin explicacion.
  //
  // THE FIELD IS `tier`, AND IT WAS `price_tier` UNTIL 2026-10-16.
  //
  // Migration 111 rewrote `get_shared_catalog` and renamed it. This page kept
  // reading the old name, and TypeScript could not catch it because the RPC's
  // shape is hand-declared right here: the field stayed in the type and never
  // came back in the answer again. So the label below read `undefined` and
  // EVERY card said "precio al detal" -- including the ones showing a
  // WHOLESALE price, which is a bulk price presented as the unit price, on a
  // public page, to a client who has no way to report it. Exactly the failure
  // this area was flagged for in the plan: it can be wrong without anybody
  // finding out.
  //
  // It was caught by `qa:catalogo`, which had been failing since the day
  // before and was first read as a stale test -- the field name had changed,
  // so the suite looked out of date rather than right. It was right.
  tier: PriceTier;
  // Los precios que el tendero FIJO A MANO para este escalon, por moneda. Es
  // lo que hace que el candado signifique algo aqui: si esta pagina calculara
  // la equivalencia por su cuenta, el candado seria cierto en la ficha y falso
  // justo en la pantalla donde se fijo para que se viera.
  pinned: Partial<Record<PriceCurrency, number>>;
  // The tier's enabled currencies, base first (`product_catalog_currencies`).
  // Read since 2026-11-09 for the price in the «Compartir» message.
  currencies?: PriceCurrency[] | null;
  base_currency: PriceCurrency;
  // TRES ESTADOS Y EL TERCERO ES `null`. Migración 107: `> 0` es «Disponible:
  // NN», `0` es «No disponible», y `null` es «Disponible» sin cifra — porque
  // hoy casi ningún producto tiene inventario escrito y nadie lo mantiene
  // (`CT-59`). Aplanar el null a 0 convertiría «no se sabe» en «no hay».
  stock: number | null;
  // Migration 184. Optional: while the code reaches production before or
  // after the migration it is absent, and the product simply has no category.
  category_id?: string | null;
};

// The note about bolívares, shared by both headers (CT-170).
//
// Reworded by the owner on 2026-11-25; until then it read «Las equivalencias en
// bolívares se calculan con la tasa de hoy y pueden cambiar.». He wrote «se calculan»
// and, asked, chose the singular: the subject is «el valor».
//
// Still shown only when some price is CALCULATED with the rate (`hayCalculadas`
// below): with every bolívar price pinned by hand, the sentence would be false.
//
// THE SAME FOR A BUSINESS ON ITS OWN RATE (`rate_mode = 'CUSTOM'`), and that is a known
// inaccuracy chosen by the owner: there the bolívars come from his rate, not the BCV's.
// Offered on 2026-11-25 to drop «según el BCV» or hide the note in that case, he chose
// «Igual para todos».
const NOTA_DE_LA_TASA = "El valor en divisas se calcula a la tasa del día según el BCV.";

type SharedCatalog = {
  // Migration 184: the chips — only categories with a published product, the
  // owner's choice («Solo con productos publicados»). Absent before 184.
  categories?: { id: string; name: string }[];
  // EL UMBRAL DEL NEGOCIO --«avísame cuando queden N o menos»--, desde la
  // migración `164`. Es lo único que separa «quedan pocas» de «hay de sobra»
  // en esta cuadrícula, y viaja como un escalar porque es del NEGOCIO y no del
  // producto. La decisión de qué hacer con él no está aquí: la toma
  // `lib/products/availability.ts`, la misma que gradúa las ocho pantallas del
  // tendero, para que las dos caras no puedan discrepar.
  low_stock_threshold: number | null;
  business_name: string | null;
  owner_logo_path: string | null;
  // Migration 210 (CT-170): the owner's branding. Optional for the same reason as
  // `categories`: absent until 210 runs, and then the catalogue keeps its old header.
  // `catalog_address` arrives only when the owner chose to show it; the decision is
  // taken in SQL.
  brand_color?: string | null;
  catalog_cover_path?: string | null;
  catalog_welcome?: string | null;
  catalog_address?: string | null;
  // Migration 225 (2026-11-26): «Contactar vía WhatsApp» and the extra link. Optional for
  // the same reason as the branding: absent until 225 runs, and then nothing is drawn.
  catalog_show_whatsapp?: boolean | null;
  catalog_link_kind?: string | null;
  catalog_link_url?: string | null;
  // SE PINTA OTRA VEZ DESDE EL 2026-11-26, pero solo si el dueño lo elige (migración
  // 225, la casilla «Mostrar «Contactar vía WhatsApp» en mi catálogo», apagada de salida).
  // Lo de abajo es la historia de por qué se había quitado, y sigue siendo la razón de
  // que sea una casilla y no un botón para todos.
  //
  // YA NO SE PINTA. Hasta el 2026-10-15 esta pagina tenia un boton
  // «Escribenos por WhatsApp» que abria `wa.me/<numero del dueno>`; el dueno
  // lo quito, y de paso cierra `CT-11` — ese enlace llevaba el numero del
  // tendero en la URL de una pagina que ve cualquiera con el enlace.
  //
  // Se queda en el tipo porque la funcion lo sigue devolviendo, y quitarlo de
  // los dos sitios a la vez es trabajo para nada: quien abre este catalogo
  // llego por un mensaje del propio negocio, asi que para escribirle solo
  // tiene que volver a esa conversacion. El dia que haga falta otra vez, el
  // dato esta.
  owner_whatsapp: string | null;
  owner_country: string | null;
  // El escalon del ENLACE. Sin esto, un mayorista no sabe si lo que ve es su
  // precio o el del publico.
  products: SharedProduct[];
  rate_mode: string | null;
  current_bcv_usd: number | null;
  current_bcv_eur: number | null;
  custom_rate_usd: number | null;
  custom_rate_eur: number | null;
};

// UN ENLACE QUE NO EXISTE NO CAE EN EL 404 DE NEXT.
//
// `notFound()` pinta la pagina por defecto de Next: en ingles, sin mencionar
// Sevenz ni al negocio. Es CT-14, que sigue abierto para `/s/[token]`, y no
// hay razon para estrenar una superficie publica nueva con el mismo problema.
//
// Y no dice por que falla. «El enlace no existe» y «el enlace fue revocado»
// son la misma pantalla a proposito: quien pruebe tokens al azar no aprende
// nada de la diferencia.
function EnlaceInvalido() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <Image
        src="/fav-icon-primary.svg"
        alt="Sevenz"
        width={48}
        height={48}
        className="size-12"
      />
      <h1 className="text-xl font-semibold">Este enlace ya no sirve</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Puede que el negocio lo haya cambiado. Pídele el enlace nuevo por
        WhatsApp.
      </p>
    </main>
  );
}

export default async function CatalogoPublicoPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  // `?previa=1` lo pone el «Vista previa» del menú del catálogo. Es LO ÚNICO
  // que distingue lo que ve el tendero de lo que ve su cliente — decisión del
  // dueño el 2026-10-15: «en la vista previa lo único que cambia es el botón
  // de regresar».
  //
  // Un marcador en la URL y no una ruta aparte, a propósito: una segunda ruta
  // sería una segunda copia de esta pantalla, y una copia se queda atrás del
  // original sin que nadie se entere. Lo que el tendero revisa tiene que ser
  // la página de verdad, byte por byte, o la revisión no vale.
  searchParams: Promise<{ previa?: string }>;
}) {
  const { token } = await params;
  const { previa } = await searchParams;
  const esVistaPrevia = previa === "1";

  if (!isSupabaseConfigured()) return <SetupNotice />;
  // The business's two or three decimals; a failed read is two (`linkUsdEurDecimals`).
  const usdEur = await linkUsdEurDecimals(await createClient(), token);

  // ERRORES ENMASCARADOS, que es la regla de CLAUDE.md para todo lo que se
  // puede llamar sin sesion: el detalle real va a `console.error` y nunca a la
  // respuesta. Un mensaje de Postgres en pantalla cuenta la forma de la base
  // de datos a cualquiera que sepa leerlo.
  //
  // El `try` NO devuelve JSX, y eso no es estilo: `react-hooks/error-boundaries`
  // lo prohibe, porque construir el arbol dentro de un try hace que un error de
  // renderizado lo atrape este catch en vez de la frontera de error que le
  // corresponde. Asi que aqui solo se decide, y el JSX se devuelve despues.
  // Since 2026-11-25 the try lives in `loadSharedCatalog`, shared with the metadata.
  const shared = await loadSharedCatalog(token);
  const promo = shared ? await loadSharedPromotion(token) : null;

  // UN FALLO Y UN TOKEN INEXISTENTE DAN LA MISMA PANTALLA, a proposito: quien
  // pruebe tokens al azar no aprende nada de la diferencia. El detalle real ya
  // quedo en `console.error` y nunca viaja en la respuesta.
  if (!shared) return <EnlaceInvalido />;

  // EL UMBRAL DEL AVISO, ya resuelto para toda la cuadrícula. `?? 0` y no `?? 5`
  // a propósito: si la migración `164` todavía no corrió en este entorno la
  // clave llega indefinida, y un cero hace que NADA se ponga ámbar -- que es
  // exactamente lo que esta página hacía ayer. Un 5 inventado pondría en ámbar
  // productos de un negocio que nunca eligió ese número.
  const umbralDeStock = Number(shared.low_stock_threshold ?? 0);

  const logoUrl = shared.owner_logo_path
    ? getPublicLogoUrl(shared.owner_logo_path)
    : "/fav-icon-primary.svg";

  // LA EQUIVALENCIA EN BOLIVARES, solo para un negocio venezolano y solo si
  // hay tasa. `usdt: null` a proposito: aqui no se pide el precio del USDT a
  // CriptoYa — un cliente que mira un catalogo quiere el precio en lo que
  // paga, y esta pagina es publica, asi que cada carga seria una llamada a un
  // tercero disparada por cualquiera con el enlace.
  // NO USDT RATE HERE SINCE CT-171 (2026-11-12). From 2026-10-15 these public pages
  // asked CriptoYa for it so the customer could pay in USDT; the owner then removed USDT
  // from products entirely (migration 203), so `getBolivarRates` returns only the
  // dollar and the euro and no public page calls a third party any more.
  const tasaBase =
    shared.owner_country === "VE" &&
    shared.current_bcv_usd != null &&
    shared.current_bcv_eur != null
      ? shared.rate_mode === "CUSTOM" &&
        shared.custom_rate_usd &&
        shared.custom_rate_eur
        ? { usd: shared.custom_rate_usd, eur: shared.custom_rate_eur }
        : { usd: shared.current_bcv_usd, eur: shared.current_bcv_eur }
      : null;
  const rates: BolivarRates | null = tasaBase
    ? await getBolivarRates(tasaBase)
    : null;

  // LA CIFRA EN BOLIVARES DE CADA PRODUCTO, Y DE DONDE SALE.
  //
  // Se calcula aqui arriba y no dentro del bucle porque el pie de pagina
  // necesita saber si ALGUNA es calculada. Encontrado leyendo la pagina el
  // 2026-10-10: decia «las equivalencias se calculan con la tasa de hoy y
  // pueden cambiar» debajo de un precio que el tendero habia FIJADO en
  // Bs. 12.000 precisamente para que no cambiara. En una pagina publica sobre
  // dinero, esa frase de mas es una promesa falsa.
  const bolivares = new Map<string, { amount: number; pinned: boolean }>();
  if (rates) {
    for (const p of shared.products) {
      if (p.base_currency === "VES") continue;
      const row = priceIn(
        "VES",
        { amount: p.price, currency: p.base_currency },
        rates,
        usdEur, p.pinned,
      );
      if (row.amount != null) {
        bolivares.set(p.id, {
          amount: row.amount,
          pinned: row.origin === "manual",
        });
      }
    }
  }
  const hayCalculadas = [...bolivares.values()].some((b) => !b.pinned);

  // MIGRATION 225: the owner's WhatsApp button and extra link, in whichever header this
  // catalogue uses. Drawn in the owner's own preview too: that screen exists to show what
  // the customer sees (the same reason «Compartir» is drawn there).
  const contacto = (
    <CatalogContactButtons
      catalogToken={token}
      whatsappHref={shared.catalog_show_whatsapp ? catalogWhatsappHref(shared.owner_whatsapp) : null}
      linkKind={shared.catalog_link_kind}
      linkUrl={shared.catalog_link_url}
      tone={hasCatalogBranding(shared) ? "light" : "dark"}
    />
  );
  const hayContacto = Boolean(
    (shared.catalog_show_whatsapp && catalogWhatsappHref(shared.owner_whatsapp)) ||
      (shared.catalog_link_url && checkExtraLink(shared.catalog_link_kind, shared.catalog_link_url).ok),
  );

  return (
    // ON THE WEB THE CATALOGUE USES THE FULL WIDTH, since 2026-11-15: frame `2115:21823`
    // (CT-170) draws it so, with 48px at the sides and four products a row, and the owner
    // chose it over the 672px column it had («Sí, como el frame»). For every catalogue,
    // customised or not. The phone does not change.
    //
    // THE BRAND COLOUR IS NOT APPLIED, owner's decision of 2026-11-15 with frame `2163:955`:
    // «se registra el color de la marca pero de momento no se aplica en ningún lugar». The
    // header is white (CatalogBrandHeader) and every button and chip keeps its usual colour.
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col md:max-w-none">
      {/* THE OPEN PROMOTION HIDES THE HEADER (owner's request of 2026-12-11): the provider
          carries that state from the grid, which opens it, up to the header, which hides.
          Everything else is in `components/public/catalog-promo-focus.tsx`. */}
      <CatalogPromoFocusProvider>
      {/* The shopkeeper's own preview is not a visit. */}
      {esVistaPrevia ? null : <CatalogOpenedEvent token={token} />}
      {/* LA CABECERA DEL FRAME `1190:5748`.
          
          Oscura y centrada, con el logotipo del negocio arriba y la marca de
          agua de Sevenz detrás. No es decoración: esta página la abre alguien
          que recibió un enlace por WhatsApp de un número que no tiene
          agendado, y lo primero que necesita es reconocer de quién es. El
          logotipo del NEGOCIO manda —es a quien le compra— y el de Sevenz
          queda detrás, diciendo quién responde por la página.

          `overflow-hidden` en la banda y la marca de agua recortada por
          arriba, como el frame. Sin él la marca se desborda y empuja el ancho
          de la página, que es el fallo de maquetación más fácil de meter aquí
          y el más difícil de ver en el escritorio. */}
      {/* LA BANDA SALIO DE AQUI A `components/public/public-header.tsx` el
          2026-10-17, cuando el frame `1378:7916` la puso tambien encima de
          `/s/[token]`. Lo que se movio es el marcado tal cual; lo que decide
          esta pantalla sigue aqui, que son las dos condiciones de abajo.

          Copiarla habria sido mas rapido y es justo el fallo: son las dos
          unicas superficies que ve un desconocido, y la banda es lo que dice
          quien responde por ellas. Dos copias se separan sin que nadie lo
          note, porque nadie abre las dos pantallas en el mismo minuto. */}
      {/* CT-170: THE BRANDED HEADER WHEN THE OWNER CUSTOMISED HIS CATALOGUE, and the one
          below, unchanged, when he did not. The reasons are in
          `components/public/catalog-brand-header.tsx`; both take the same back link, the
          same `BackToBalance` and the same note about bolívares. */}
      <HiddenWhilePromoOpen>
      {hasCatalogBranding(shared) ? (
        <CatalogBrandHeader
          logoUrl={logoUrl}
          logoIsRemote={Boolean(shared.owner_logo_path)}
          title={shared.business_name || "Catálogo"}
          coverUrl={shared.catalog_cover_path ? getPublicLogoUrl(shared.catalog_cover_path) : null}
          welcome={shared.catalog_welcome}
          address={shared.catalog_address}
          back={esVistaPrevia ? { href: "/productos", label: "Volver al catálogo" } : undefined}
          backSlot={<BackToBalance />}
          actions={hayContacto ? contacto : undefined}
        />
      ) : (
      <PublicHeader
        logoUrl={logoUrl}
        logoIsRemote={Boolean(shared.owner_logo_path)}
        title={shared.business_name || "Catálogo"}
        /* SOLO EN LA VISTA PREVIA. Un cliente que abre este enlace desde un
           mensaje no tiene a dónde volver — no venía de ninguna parte— y un
           botón que lo saque de la página sería una salida que nadie pidió.

           El tendero sí: llegó desde su catálogo y quiere volver. Va a
           `/productos` con un `Link` y no con `history.back()`: la previa se
           abre en una pestaña NUEVA, así que no hay historial al que volver y
           el botón no haría nada.

           Si alguien copiara esta URL con el `?previa=1` y la compartiera, su
           cliente vería el botón y al tocarlo acabaría en la pantalla de
           entrar. Feo, no peligroso: `/productos` exige sesión. */
        back={
          esVistaPrevia
            ? { href: "/productos", label: "Volver al catálogo" }
            : undefined
        }
        /* SIEMPRE MONTADA, y ella decide si se pinta: lee de
           `sessionStorage` el camino de vuelta que dejó la franja de
           `/s/[token]`, y devuelve `null` si no hay ninguno. Esa decisión no
           puede tomarse aquí porque esto es servidor y ese almacén solo
           existe en el navegador. */
        backSlot={<BackToBalance />}
        /* EL AVISO DE LA TASA, Y SOLO DONDE HAY TASA.

           Un negocio colombiano cobra en pesos y no tiene equivalencia que
           advertir, así que la frase sobraría y además mentiría.

           LA CONDICIÓN ES `hayCalculadas` Y NO `rates`, y la diferencia
           importa: con TODOS los precios fijados a mano por el tendero nada
           se calcula con la tasa, y entonces la frase es falsa. Esa precisión
           venía del aviso que esto sustituye, al pie de la página, y casi se
           pierde al subirlo: la primera versión miraba solo si el negocio es
           venezolano, y el aviso salía arriba Y abajo a la vez. */
        // LAYOUT A HERE TOO, owner's answer of 2026-12-11: «aplica este layout también para
        // el catálogo sin personalizar». So the note above no longer rides in the band: it
        // is drawn at the end of the product list, with the same `hayCalculadas` condition.
        compact
      >
        {/* Migration 225, frame `2291:25099`: under the note, in the band's own
            `children` slot, the same place the balance page puts its WhatsApp button. */}
        {hayContacto ? contacto : null}
      </PublicHeader>
      )}
      </HiddenWhilePromoOpen>

      {/* 4px on top: the header's own 12 / 16 below it make the frame's 16. The promotion
          is no longer here: since layout A (2026-12-11) it is a strip inside
          `CatalogSearchGrid`, which owns the filter its «Ver» opens. */}
      <div className="flex flex-col gap-6 px-4 pt-1 pb-6 md:px-12 md:pt-2">
        {shared.products.length === 0 ? (
          <EmptyState
            title="Todavía no hay productos publicados"
            subtitle="Escríbele al negocio y pregúntale qué tiene."
          />
        ) : (
          /* EL BUSCADOR RECIBE LAS TARJETAS YA PINTADAS, y la rejilla vive
             ahora dentro de él. Añadido el 2026-10-17 a petición del dueño.
             El porqué de pasarlas hechas en vez de mover estas ~110 líneas a
             un componente de cliente está en `catalog-search-grid.tsx`. */
          <CatalogSearchGrid
            analyticsToken={esVistaPrevia ? null : token}
            categorias={shared.categories ?? []}
            promo={
              promo
                ? {
                    name: promo.name,
                    summary: <PromotionSummary promo={promo} country={shared.owner_country ?? null} />,
                    banner: <PromotionBanner promo={promo} country={shared.owner_country ?? null} />,
                    hasImage: Boolean(promo.banner_path),
                  }
                : null
            }
            items={shared.products.map((p) => {
              // CT-184: the tier this card shows, at the promotion's % if it has one.
              const pct = promotionPercentFor(promo, p.id, p.tier);
              const precioPromo = applyPromotion(p.price, pct, p.base_currency, usdEur);
              return {
                id: p.id,
                name: p.name,
                categoryId: p.category_id ?? null,
                // The promotion's «Ver» lists exactly the cards that show its discount.
                inPromo: pct != null,
                card: (
                  <li key={p.id} className="relative flex">
                    {/* ── «COMPARTIR», TAMBIÉN AQUÍ — encargo del dueño el
                        2026-10-27: *«Las cards de los productos en el catálogo
                        del cliente deben tener botón "Compartir", también»*.

                        HERMANO DEL ENLACE, NO HIJO. La tarjeta entera es un
                        `<a>`, y un `<button>` dentro de un `<a>` es HTML
                        inválido: React lo canta como error de hidratación y el
                        toque abre el producto EN VEZ de compartir. Es el mismo
                        fallo que el catálogo del dueño tuvo el 2026-10-26 con
                        un botón dentro de otro botón, y por eso el `<li>` lleva
                        `relative`: para que el disco se ancle a la tarjeta sin
                        meterse dentro del enlace.

                        `sinServidor`: esta página NO tiene sesión. El token ya
                        viene en su propia URL, así que no hay nada que pedirle
                        al servidor -- y la acción que lo acuña es del dueño.

                        SE DIBUJA TAMBIÉN EN LA VISTA PREVIA a propósito: esa
                        pantalla existe para que el tendero vea lo que ve su
                        cliente, y esconderle justo el botón nuevo la haría
                        mentir sobre lo único que le pidió. */}
                    <ProductShareButton
                      productId={p.id}
                      productName={p.name}
                      // THE PREVIEW'S OWN LINE, from the one tier this list
                      // carries -- the one the product page opens on, which is
                      // the one the preview quotes. What this list lacks is the
                      // wholesale minimum, so a wholesale-only product reads
                      // «al mayor» here and «al mayor (desde N)» in the preview.
                      priceLine={previewPriceLine({
                        retail:
                          p.tier === "retail"
                            ? { price: p.price, pinned: p.pinned, base_currency: p.base_currency, currencies: p.currencies ?? null }
                            : null,
                        wholesale:
                          p.tier === "wholesale"
                            ? { price: p.price, pinned: p.pinned, base_currency: p.base_currency, currencies: p.currencies ?? null }
                            : null,
                        wholesale_min_quantity: null,
                        base_currency: p.base_currency,
                        rates: tasaBase,
                      }, usdEur)}
                      initialToken={token}
                      sinServidor
                    />
                    {/* LA TARJETA ENTERA ES EL ENLACE al detalle, desde el
                    entregable B (2026-10-14). Un `Link` y no un `onClick`: así
                    el cliente puede abrirlo en otra pestaña, copiarlo para
                    mandárselo a alguien, y el navegador le enseña a dónde va
                    antes de tocar — tres cosas que un div con manejador no
                    hace, en una página donde quien mira no conoce a Sevenz y
                    no tiene por qué fiarse. */}
                    <Link
                      /* EL MARCADOR VIAJA CON EL ENLACE, desde el
                         2026-10-17 (`CT-95`). Sin esto el tendero abría un
                         producto desde su propia vista previa y la pantalla
                         siguiente ya no sabía que era una previa: le ofrecía
                         «Agregar» y le quitaba la flecha de volver, dejándolo
                         sin salida. */
                      href={
                        esVistaPrevia
                          ? `/c/${token}/${p.id}?previa=1`
                          : `/c/${token}/${p.id}`
                      }
                      className="flex w-full flex-col overflow-hidden rounded-xl border bg-background transition-colors hover:bg-accent/40"
                    >
                      <div className="relative aspect-square w-full bg-muted">
                        {pct ? <PromoChip percent={pct} className="absolute top-2 left-2 z-10" /> : null}
                        {p.photo_path ? (
                          <ProductThumbnail
                            path={p.photo_path}
                            alt=""
                            fill
                            fit="card"
                            sizes="(min-width: 640px) 33vw, 50vw"
                          />
                        ) : (
                          <div className="flex h-full flex-col items-center justify-center gap-1 text-muted-foreground">
                            <ImageOff className="size-6" aria-hidden="true" />
                            <span className="text-[11px]">Sin foto</span>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col gap-0.5 p-3">
                        {/* LA MISMA TIPOGRAFÍA QUE LA TARJETA DEL ASISTENTE DE
                            VENTA (frame `1389:8364`). El nombre en 16px
                            semibold; el PRECIO en 14/20 desde el 2026-10-19,
                            ver su comentario más abajo.

                            POR QUÉ IMPORTA QUE SEAN LA MISMA: eran 14px y pesos
                            distintos, y el dueño lo vio poniendo las dos
                            pantallas una al lado de otra el 2026-10-18. Es el
                            mismo producto enseñado al tendero y a su cliente;
                            que se lean distinto hace dudar de si son el mismo
                            catálogo. Así que cualquier cambio aquí entra
                            también en `nueva-venta.tsx`, y al revés. */}
                        <span className="line-clamp-2 text-base font-semibold">
                          {p.name}
                        </span>
                        {/* LA BANDERA, Y SE VAN LA EQUIVALENCIA Y EL ESCALÓN.
                            Petición del dueño el mismo día: «falta agregar la
                            bandera de la moneda al lado del precio, oculta la
                            equivalencia en bs y el texto que dice si el precio
                            es al mayor o al detal, todo eso se ve en el
                            detalle».

                            LA BANDERA HACE EL TRABAJO QUE HACÍAN LAS DOS
                            LÍNEAS, y por eso el cambio no pierde nada: en una
                            cuadrícula de dólares y euros lo único que los
                            separaba era el símbolo, un carácter al principio
                            del número. La equivalencia y el escalón siguen
                            enteros en la ficha, que es donde el cliente
                            decide. */}
                        {/* EL PRECIO EN 14/20 (`text-sm`), DECISIÓN DEL DUEÑO
                            EL 2026-10-19: *«tanto título de producto como
                            precio tienen la misma jerarquía»*. La tenían — los
                            dos en `text-base font-semibold`.

                            Revierte a medias su decisión del 2026-10-18, que
                            subió el precio a 16 semibold para igualarlo al
                            nombre. Lo que esa decisión perseguía era la
                            IGUALDAD ENTRE LAS DOS PANTALLAS y eso se mantiene;
                            lo que se corrige es la jerarquía DENTRO de la
                            tarjeta. El peso no se toca: con 14 frente a 16 ya
                            se lee, y quitar el `font-semibold` sería decidir
                            algo que no se pidió.

                            EL COLOR ES `text-muted-foreground`, decisión del
                            dueño el 2026-10-19, en la misma petición que bajó
                            el tamaño. Entre las dos, el precio deja de
                            competir con el nombre por dos vías —tamaño y
                            color— y el nombre se queda solo como primer nivel.

                            MEDIDO: 4,73:1 sobre el fondo de la tarjeta, con el
                            piso de 4,5 que fija `DESIGN-SYSTEM.md`. Pasa, y es
                            el margen MÁS AJUSTADO de toda la tabla de
                            `qa:contraste` (+0,23). Si algún día se oscurece el
                            fondo de la tarjeta, este es el primer texto que
                            cae por debajo del piso — y no se verá, porque un
                            gris sobre gris no parece un error. */}
                        {/* CT-184: in a promotion the price is the discounted one, in the
                            primary text so it reads as the price, with the old one struck
                            after it (frame 10 of `2300:21627`). */}
                        <PromoPrice before={pct ? formatPriceAmount(p.price, p.base_currency, usdEur) : null}>
                          <span
                            className={`flex items-center gap-1 text-sm font-semibold tabular-nums ${pct ? "text-foreground" : "text-muted-foreground"}`}
                          >
                            <CurrencyFlagIcon currency={p.base_currency} className="size-4 shrink-0" />
                            {formatPriceAmount(precioPromo, p.base_currency, usdEur)}
                          </span>
                        </PromoPrice>

                        {/* LA ETIQUETA ES AHORA `StockBadge`, compartida con
                            la ficha de este mismo producto y con las ocho
                            pantallas del tendero. Antes eran clases escritas
                            aquí a mano, fuera de la paleta del sistema --el
                            mismo error que `chip-de-estado.tsx` documenta--.

                            `audience="customer"` ES LA DECISIÓN DEL 2026-10-15
                            llevada dentro del componente: sin cifra, salvo
                            cuando quedan pocas. */}
                        <StockBadge
                          quantity={p.stock}
                          threshold={umbralDeStock}
                          audience="customer"
                          className="mt-2"
                        />
                      </div>
                    </Link>
                  </li>
                ),
              };
            })}
          />
        )}

        {/* THE NOTE ABOUT THE RATE, AT THE END OF THE LIST since 2026-12-11: the owner's
            answer with layout A, «Al final de la lista», knowing that a customer who does not
            scroll down will not read it. It lived in the header from 2026-10-15 (below). */}
        {hayCalculadas && shared.products.length > 0 ? (
          <p className="text-center text-xs leading-[17px] text-muted-foreground">{NOTA_DE_LA_TASA}</p>
        ) : null}

        {/* EL AVISO DE LA TASA SUBIÓ A LA CABECERA con el frame `1190:5748`
          (2026-10-15), y ahí sigue.

          AQUÍ HABÍA UNA SEGUNDA FRASE Y SE FUE EL 2026-10-18: decía «los
          precios marcados "precio en Bs." los fijó el negocio y no se mueven
          solos», y esa etiqueta dejó de existir en la tarjeta el mismo día —
          el dueño pidió quitar de la cuadrícula la equivalencia y el escalón,
          que ahora solo se ven en la ficha. Un pie que explica una marca que
          la página no enseña es exactamente lo que su propio comentario
          desaconsejaba: texto que no describe lo que se está viendo.

          La explicación no se pierde: la ficha del producto sigue
          distinguiendo «precio en Bs.» de «equivale a», que es donde el
          cliente mira antes de pagar. */}

        {/* EL MISMO PIE ANTIFRAUDE QUE LLEVAN LAS PLANTILLAS DE WHATSAPP, y por
          la misma razon: este enlace llega por un mensaje sobre un negocio,
          desde un numero que el destinatario no tiene agendado. Esa secuencia
          es, en Venezuela, la estafa mas corriente que existe. Decision del
          dueño el 2026-10-08 para las plantillas; aplicarlo aqui es
          coherencia, no una regla nueva — si los mensajes lo llevan y la
          pagina a la que llevan no, el aviso enseña a desconfiar del mensaje
          en vez de del impostor. */}
        {/* LA VERSIÓN LARGA, del frame 1192:4185 (2026-10-14).

          La corta —«Sevenz no pide códigos ni pagos. Aquí solo ves precios»—
          nació cuando esta página solo enseñaba precios, y esa segunda frase
          deja de ser cierta en cuanto el cliente puede armar un pedido.

          Lo que añade la nueva no es longitud por longitud: nombra LAS
          LLAMADAS, que es el canal por el que llega el impostor cuando el
          mensaje no le funcionó, y dice adónde va el dinero de verdad. Un
          cliente que acaba de mandar un pedido por WhatsApp es exactamente
          quien espera una llamada «del negocio» a continuación. */}
        <p className="text-center text-xs text-muted-foreground">
          Sevenz no pide códigos ni pagos vía WhatsApp ni a través de llamadas.
          Pagos y abonos deben hacerse directamente con el dueño del comercio.
        </p>
      </div>
      </CatalogPromoFocusProvider>
    </main>
  );
}
