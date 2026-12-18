import { linkUsdEurDecimals } from "@/lib/money/owner-decimals";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getBolivarRates } from "@/lib/products/catalog";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { getProductPreviewImageUrl } from "@/lib/supabase/storage";
import { ProductDetail } from "@/components/public/product-detail";
import type { BolivarRates, PriceCurrency } from "@/lib/products/price";
import { bloqueDesdeRpc, type BloqueCrudo } from "@/lib/products/public-pricing";
import { previewPriceLine } from "@/lib/products/preview-price";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { IconoVolver } from "@/components/dashboard/screen-chrome";
import { DescriptionText } from "@/components/description-text";
import { plainDescription } from "@/lib/products/description";
import { ProductGallery } from "@/components/product-gallery";
import { photosInOrder } from "@/lib/products/photos";
import { PromoChip } from "@/components/public/promo-price";
import { customerEndDay, promotionPercentFor, type SharedPromotion } from "@/lib/promotions/pricing";
import { dayLabel } from "@/lib/promotions/rules";

// EL DETALLE DE UN PRODUCTO EN EL CATÁLOGO PÚBLICO. Entregable B del frame
// 1192:4185, pantalla `1190:5833`.
//
// ===========================================================================
// UNA RUTA PROPIA Y NO UNA HOJA DENTRO DE LA LISTA
//
// Tres razones, y la tercera es la que decide:
//
//   1. El botón «atrás» del teléfono funciona solo. En una hoja hay que
//      interceptarlo, y si no se intercepta bien, atrás saca al cliente del
//      catálogo entero en vez de devolverlo a la lista.
//   2. El enlace de un producto se puede mandar por WhatsApp tal cual.
//   3. El carrito (entregable C) necesita volver aquí desde otra pantalla, y
//      una hoja no tiene a dónde volver.
//
// ===========================================================================
// CON `generateMetadata` DESDE EL 2026-10-27, Y ESO DESHACE LO QUE DECÍA AQUÍ
//
// Lo que había escrito, y queda porque es la razón que haría falta para
// revertirlo: *«SIN `generateMetadata` A PROPÓSITO. La página de la lista sí
// la tiene. Aquí no, y no es un olvido: el nombre y la foto de un producto en
// la vista previa de un enlace de WhatsApp le dirían a cualquiera que lo
// reenvíe qué vende ese negocio y a cómo. El enlace circula precisamente para
// eso, pero quien lo reenvía debería estar eligiendo hacerlo, no descubrirlo
// porque la miniatura ya lo contaba»*.
//
// LO QUE CAMBIÓ ES LA PREMISA, NO EL RIESGO. Ese día el enlace de un producto
// solo circulaba de rebote. El 2026-10-27 el dueño encargó un botón
// «Compartir» en el detalle y en cada tarjeta, con su frame de la vista previa
// (`1732:14757`): ahora el tendero ELIGE mandarlo, que es exactamente lo que
// el párrafo de arriba pedía.
//
// Y LA OTRA MITAD DEL MIEDO VIEJO, EL PRECIO, SE QUITÓ EL 2026-10-30. El frame
// no dibujaba ninguno y por eso la vista previa decía «qué vende» y no «a
// cómo». A partir de comentarios de usuarios el dueño pidió que lo lleve, y el
// frame ahora dibuja una fila con las banderas y el importe en dólares y en
// euros. Lo que cuesta, y por qué es el mismo precio que ya ve cualquiera que
// abra el enlace, está en `lib/products/preview-price.ts`.
//
// `robots: noindex` SE QUEDA. Compartir por WhatsApp y salir en Google son dos
// cosas distintas, y los rastreadores de los chats no miran esa etiqueta.
//
// LA IMAGEN la genera `opengraph-image.tsx`, al lado de este fichero.

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string; productId: string }>;
}): Promise<Metadata> {
  const { token, productId } = await params;

  // UN FALLO AQUÍ NO TUMBA LA PÁGINA: se devuelven los metadatos genéricos y
  // el producto se abre igual. Una vista previa pobre es un inconveniente; una
  // página que no carga por su `<head>` es un enlace roto.
  const generico: Metadata = {
    title: "Producto — Sevenz",
    robots: { index: false, follow: false },
  };
  if (!isSupabaseConfigured()) return generico;

  try {
    const supabase = await createClient();
    const { data } = await supabase.rpc("get_shared_product", {
      p_token: token,
      p_product_id: productId,
    });
    const d = data as {
      name?: string;
      description?: string | null;
      photo_path?: string | null;
      base_currency?: PriceCurrency;
      wholesale_min_quantity?: number | null;
      retail?: BloqueCrudo | null;
      wholesale?: BloqueCrudo | null;
      owner_country?: string | null;
      rate_mode?: string | null;
      current_bcv_usd?: number | null;
      current_bcv_eur?: number | null;
      custom_rate_usd?: number | null;
      custom_rate_eur?: number | null;
    } | null;
    if (!d?.name) return generico;

    // ── LA IMAGEN ES LA FOTO, SERVIDA POR SUPABASE ───────────────────
    //
    // Y no una imagen generada, que es lo que había y lo que falló: pesaba
    // 1,6 MB y WhatsApp la descartaba. El porqué entero está en
    // `getProductPreviewImageUrl`.
    //
    // SIN FOTO, LA TARJETA DE LA MARCA. Un producto sin foto es el caso
    // corriente, y un enlace cuya vista previa es un hueco parece un enlace
    // roto. `/og.png` es la misma que enseñan el catálogo y el saldo.
    const imagen = d.photo_path
      ? getProductPreviewImageUrl(d.photo_path)
      : "/og.png";

    // EL TEXTO DEL FRAME, repartido donde el chat lo pinta: el nombre arriba,
    // la descripción debajo, y la línea de Sevenz como nombre del sitio.
    //
    // EL PRECIO VA PRIMERO, en la misma línea que la descripción: el chat solo
    // pinta título, descripción y sitio, así que la fila del frame entre el
    // nombre y la descripción no tiene otro sitio donde caer. Va antes para que
    // lo recorte la descripción larga y no al revés.
    //
    // LAS MISMAS TASAS QUE LA PÁGINA, y por el mismo camino: la del tendero si
    // la fijó, la del BCV si no, y ninguna fuera de Venezuela. Sin la de USDT,
    // que la página trae de un tercero y un rastreador no debe disparar.
    const tasas =
      d.owner_country === "VE" && d.current_bcv_usd != null && d.current_bcv_eur != null
        ? d.rate_mode === "CUSTOM" && d.custom_rate_usd && d.custom_rate_eur
          ? { usd: d.custom_rate_usd, eur: d.custom_rate_eur }
          : { usd: d.current_bcv_usd, eur: d.current_bcv_eur }
        : null;
    const usdEur = await linkUsdEurDecimals(supabase, token);
    const precio = previewPriceLine({
      retail: d.retail ?? null,
      wholesale: d.wholesale ?? null,
      wholesale_min_quantity: d.wholesale_min_quantity ?? null,
      base_currency: d.base_currency ?? "USD",
      rates: tasas,
    }, usdEur);
    //
    // `?? null` Y NO `?? undefined`, y la diferencia se vio en una captura:
    // `undefined` deja que Next herede la descripción del layout raíz, así
    // que un producto SIN descripción salía en WhatsApp anunciando *«¡Lleva
    // las cuentas claras de tu negocio sin tanta vaina!»* debajo de su
    // nombre -- la frase de la marca presentada como si describiera el
    // bafle. `null` dice «esta página no tiene descripción» y no hereda nada.
    // WITHOUT ITS MARKERS since CT-171: a chat preview cannot draw bold or bullets, and
    // «**Casco**» with its asterisks reads as a typo. Frame `2119:21935`.
    const descripcionPropia = plainDescription(d.description);
    // Precio en su propia línea y la descripción debajo. Si el chat colapsa el
    // salto, se lee igual: el precio es lo primero en los dos casos.
    const descripcion =
      precio && descripcionPropia
        ? `${precio}
${descripcionPropia}`
        : (precio ?? descripcionPropia);

    return {
      title: `${d.name} — Sevenz`,
      description: descripcion,
      robots: { index: false, follow: false },
      openGraph: {
        title: d.name,
        // `undefined` AQUI y `null` arriba, y no es incoherencia: dentro de
        // `openGraph` el tipo no admite `null`, y no hace falta -- este bloque
        // REEMPLAZA entero al del layout, asi que lo que no se declara no se
        // emite. Arriba si hace falta, porque `description` a secas sí hereda.
        description: descripcion ?? undefined,
        siteName: "Sevenz.site ¡Cuentas claras sin tanta vaina!",
        locale: "es_VE",
        type: "website",
        images: [{ url: imagen, width: 1200, height: 630, alt: d.name }],
      },
      // ── `twitter` TAMBIÉN, Y NO ES REDUNDANTE ──────────────────────
      //
      // `app/layout.tsx` declara un bloque `twitter` global con el título de
      // la marca y `/og.png`. Los metadatos se heredan POR CLAVE: definir
      // solo `openGraph` deja intacto el `twitter` del layout, y WhatsApp
      // --que lee los dos-- enseñaba el logo de Sevenz sobre un producto con
      // foto. Reportado por el dueño el 2026-10-27 con la captura.
      twitter: {
        card: "summary_large_image",
        title: d.name,
        description: descripcion ?? undefined,
        images: [imagen],
      },
    };
  } catch (error) {
    console.error(
      "[productoPublico] metadata:",
      error instanceof Error ? error.message : error,
    );
    return generico;
  }
}

type SharedProductDetail = {
  business_name: string | null;
  owner_country: string | null;
  // `tier` ESTABA AQUI Y LA FUNCION NUNCA LA MANDO, igual que `description` en
  // la tarjeta. Quitada el 2026-10-16 sin reemplazo porque nadie la usaba: lo
  // que se arreglo ese dia es la hermana, que si la leia. La razon larga esta
  // en `app/c/[token]/page.tsx`; aqui basta con no volver a declarar un campo
  // que no llega, porque este tipo se escribe a mano y nada lo contrasta.
  id: string;
  name: string;
  unit: string | null;
  description: string | null;
  photo_path: string | null;
  // The product's default currency. Since migration 114 each tier carries its
  // own inside its block, and THAT is the one that prices it.
  base_currency: PriceCurrency;
  stock: number | null;
  // El umbral del negocio, desde la migración `164`. Ver la nota larga en
  // `app/c/[token]/page.tsx`: lo que decide con él es `StockBadge`, el mismo
  // componente que pinta la tarjeta de la que se llega aquí.
  low_stock_threshold: number | null;
  wholesale_min_quantity: number | null;
  retail: BloqueCrudo | null;
  wholesale: BloqueCrudo | null;
  rate_mode: string | null;
  current_bcv_usd: number | null;
  current_bcv_eur: number | null;
  custom_rate_usd: number | null;
  custom_rate_eur: number | null;
};

// LA MISMA PANTALLA PARA «NO EXISTE» Y PARA «NO ESTÁ PUBLICADO», igual que en
// la lista: quien pruebe identificadores al azar no aprende nada de la
// diferencia.
function NoDisponible({ token }: { token: string }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <Image src="/fav-icon-primary.svg" alt="Sevenz" width={48} height={48} className="size-12" />
      <h1 className="text-xl font-semibold">Este producto ya no está</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Puede que el negocio lo haya quitado del catálogo.
      </p>
      <Link href={`/c/${token}`} className="text-sm font-medium underline underline-offset-4">
        Ver el catálogo
      </Link>
    </main>
  );
}

export default async function ProductoPublicoPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; productId: string }>;
  // `?previa=1` LO TRAE LA TARJETA del catálogo cuando el tendero está
  // mirando su propia vista previa. Añadido el 2026-10-17 al cerrar `CT-95`.
  //
  // Se lee en el SERVIDOR y no en el navegador a propósito: de ello depende
  // que «Agregar» exista o no, y resolverlo en el cliente pintaría el botón
  // un instante antes de quitarlo — un parpadeo sobre un control que el
  // tendero no debe poder tocar.
  searchParams: Promise<{ previa?: string }>;
}) {
  const { token, productId } = await params;
  const { previa } = await searchParams;
  const esVistaPrevia = previa === "1";
  const volverAlCatalogo = esVistaPrevia ? `/c/${token}?previa=1` : `/c/${token}`;

  if (!isSupabaseConfigured()) return <NoDisponible token={token} />;

  const supabase = await createClient();

  // ERRORES ENMASCARADOS, la regla de CLAUDE.md para todo lo que se puede
  // llamar sin sesión. Y el `try` no devuelve JSX, por lo mismo que la lista:
  // construir el árbol dentro de un try hace que un error de renderizado lo
  // atrape este catch en vez de la frontera de error que le toca.
  const detalle = await (async (): Promise<SharedProductDetail | null> => {
    try {
      const { data, error } = await supabase.rpc("get_shared_product", {
        p_token: token,
        p_product_id: productId,
      });
      if (error) {
        console.error("[productoPublico] rpc:", error.message);
        return null;
      }
      return data as SharedProductDetail | null;
    } catch (error) {
      console.error("[productoPublico] threw:", error instanceof Error ? error.message : error);
      return null;
    }
  })();

  if (!detalle) return <NoDisponible token={token} />;

  // PHOTOS 2 TO 5 (CT-171, migration 204), through their own door, which only answers
  // for a product `get_shared_product` would show. A failure -- including the function
  // not existing yet, if this code ever ran before its migration -- leaves the cover
  // alone, exactly what the page showed before: errors masked, CLAUDE.md's rule for
  // anything callable without a session.
  const fotosExtra = await (async (): Promise<string[]> => {
    try {
      const { data, error } = await supabase.rpc("get_shared_product_photos", {
        p_token: token,
        p_product_id: productId,
      });
      if (error) {
        console.error("[productoPublico] fotos:", error.message);
        return [];
      }
      return Array.isArray(data) ? (data as string[]) : [];
    } catch (error) {
      console.error("[productoPublico] fotos threw:", error instanceof Error ? error.message : error);
      return [];
    }
  })();

  // Las mismas tasas que la lista, y por el mismo camino: la del tendero si la
  // fijó, la del BCV si no, y ninguna fuera de Venezuela.
  // NO USDT RATE HERE SINCE CT-171 (2026-11-12). From 2026-10-15 these public pages
  // asked CriptoYa for it so the customer could pay in USDT; the owner then removed USDT
  // from products entirely (migration 203), so `getBolivarRates` returns only the
  // dollar and the euro and no public page calls a third party any more.
  const tasaBase =
    detalle.owner_country === "VE" &&
    detalle.current_bcv_usd != null &&
    detalle.current_bcv_eur != null
      ? detalle.rate_mode === "CUSTOM" && detalle.custom_rate_usd && detalle.custom_rate_eur
        ? { usd: detalle.custom_rate_usd, eur: detalle.custom_rate_eur }
        : { usd: detalle.current_bcv_usd, eur: detalle.current_bcv_eur }
      : null;
  const rates: BolivarRates | null = tasaBase ? await getBolivarRates(tasaBase) : null;

  // CT-184: the active promotion (migration 228). Masked like every read here: a failure
  // shows the prices as before, never a broken page.
  const promo = await (async (): Promise<SharedPromotion | null> => {
    try {
      const { data, error } = await supabase.rpc("get_shared_promotion", { p_token: token });
      if (error) {
        console.error("[productoPublico] promotion:", error.message);
        return null;
      }
      return (data as SharedPromotion | null) ?? null;
    } catch (error) {
      console.error("[productoPublico] promotion threw:", error instanceof Error ? error.message : error);
      return null;
    }
  })();
  const promoPercent = {
    retail: promotionPercentFor(promo, detalle.id, "retail"),
    wholesale: promotionPercentFor(promo, detalle.id, "wholesale"),
  };
  const promoChip = promoPercent.retail ?? promoPercent.wholesale;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
      {/* LA FOTO A SANGRE Y EL CHEVRON ENCIMA, como el frame. El botón vuelve
          a la lista con un Link y no con `history.back()`: si alguien abrió
          este enlace directo —que es para lo que existe la ruta— no hay
          historial al que volver, y el botón no haría nada. */}
      {/* SINCE CT-171 A GALLERY (frames `2119:21828` and `2119:21879`): swiped on a
          phone, with arrows from 768 px, the owner's choice for web. Same component as
          the shopkeeper's product page. */}
      <ProductGallery
        paths={photosInOrder(detalle.photo_path, fotosExtra)}
        alt={detalle.name}
        sizes="(min-width: 640px) 640px, 100vw"
        emptyIconClassName="size-8"
        className="aspect-square w-full"
      >
        <Link
          href={volverAlCatalogo}
          aria-label="Volver al catálogo"
          className="absolute top-4 left-4 flex size-10 items-center justify-center rounded-full bg-background/90 shadow-sm backdrop-blur transition-colors hover:bg-background"
        >
          <IconoVolver className="text-primary" />
        </Link>
      </ProductGallery>

      {/* `pb-0`: la fila de abajo de `ProductDetail` trae sus propios 40px
          desde el 2026-10-25. Los 20 de `py-5` encima dejarían el botón a 60
          del filo, no a 40 — el mismo descuadre que la hoja del tendero.
          Petición del dueño, y él mismo pidió ajustarlo «también en el
          carrito». */}
      <div className="flex flex-col gap-4 px-4 pt-5 pb-0">
        <div className="flex flex-col gap-1">
          <ScreenTitle>{detalle.name}</ScreenTitle>
          {detalle.unit ? (
            <p className="text-xs text-muted-foreground">{detalle.unit}</p>
          ) : null}
          {/* CT-184, frame 12 of `2300:21627`: the chip and until when the price holds. */}
          {promo && promoChip ? (
            <p className="flex flex-wrap items-center gap-2 pt-1 text-sm text-muted-foreground">
              <PromoChip percent={promoChip} />
              Precio de {promo.name} hasta el {dayLabel(customerEndDay(promo))}.
            </p>
          ) : null}
        </div>

        {detalle.description ? (
          <div className="flex flex-col gap-1">
            <p className="text-xs text-muted-foreground">Descripción del producto</p>
            <DescriptionText text={detalle.description} />
          </div>
        ) : null}

        <ProductDetail
          token={token}
          productId={detalle.id}
          // EACH TIER ARRIVES WITH ITS OWN BASE AND ITS OWN LIST (114), so
          // the screen no longer takes a product-level base at all.
          // `bloqueDesdeRpc` holds the fallback for the window where this code
          // is deployed and 114 has not run yet.
          producto={{
            retail: bloqueDesdeRpc(detalle.retail, detalle.base_currency),
            wholesale: bloqueDesdeRpc(detalle.wholesale, detalle.base_currency),
            wholesale_min_quantity: detalle.wholesale_min_quantity,
          }}
          rates={rates}
          promoPercent={promoPercent}
          stock={detalle.stock}
          // `?? 0` y no `?? 5`: sin la `164` corrida, nada se pone ámbar, que
          // es como se comportaba ayer. Mismo criterio que el catálogo.
          umbralDeStock={Number(detalle.low_stock_threshold ?? 0)}
          /* EN LA VISTA PREVIA EL TENDERO SOLO MIRA. Decisión del dueño el
             2026-10-17: «el dueño solo puede ver la pantalla del listado de
             productos y detalle de producto, el resto del flujo no». */
          isPreview={esVistaPrevia}
          volverAlCatalogo={volverAlCatalogo}
        />

        {/* EL MISMO PIE QUE LA LISTA. Un cliente que llega aquí desde un
            mensaje puede no haber pasado por el catálogo nunca. */}
        <p className="pt-2 text-center text-xs leading-relaxed text-muted-foreground">
          Sevenz no pide códigos ni pagos vía WhatsApp ni a través de llamadas. Pagos y abonos
          deben hacerse directamente con el dueño del comercio.
        </p>
      </div>
    </main>
  );
}
