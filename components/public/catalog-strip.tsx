"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { CLAVE_VOLVER_AL_SALDO } from "@/components/public/back-to-balance";
import { applyPromotion } from "@/lib/promotions/pricing";
import { ProductInitials } from "@/components/product-initials";

export type CatalogStripProduct = {
  id: string;
  name: string;
  photo_path: string | null;
  price: number;
  base_currency: PriceCurrency;
  tier: "retail" | "wholesale";
  // CT-184: the active promotion's % for this product and tier, added on the server by
  // `withPromoPercent`. Absent or null: no promotion, the list price as before.
  promo_percent?: number | null;
};

// WHAT THE CLIENT SEES OF THE SHOP'S CATALOGUE WITHOUT LEAVING THEIR BALANCE.
//
// Frame `1378:7916`, owner's commission of 2026-10-17. A row of 120px cards
// that scrolls sideways, above the movement history.
//
// A CARD OPENS ITS PRODUCT, AND "VER TODO" THE CATALOGUE. Owner's decision of
// 2026-11-05: *«Al seleccionar producto desde el perfil del cliente, este debe
// abrir directo el detalle del producto, al seleccionar "Ver todo" abre el
// catálogo»*, and the same day *«Ajustalo también en el comprobante del pedido»*.
// So both screens that mount this strip behave the same.
//
// THAT DISPLACES HIS DECISION OF 2026-10-17, and both stay written. Then every
// card went to the index: the frame's connector pointed there from the cards and
// from "Ver todo", and his words were «al seleccionar cualquier producto o el
// botón "Ver todo" se debe abrir el catálogo». The reason was that a client who
// meant to browse would land on a single item with no way back into the rest.
// That risk is covered now: the product's back arrow goes to the index, and the
// index offers the way back to the balance.
//
// ON THE CLIENT'S BALANCE, EVERY CARD GOES TO THE CATALOGUE AGAIN (`cardsOpen="catalog"`).
// Owner's request of 2026-12-11: *«Al seleccionar un producto desde el perfil del cliente, o
// botón "Ver todo" debe redirigir al catálogo, no al producto»*. That is his decision of
// 2026-10-17 back, displacing the one of 2026-11-05 above -- the third time this moves, and all
// three stay written. He named the client's profile only, so the order receipt («Otros
// productos») keeps opening the product, as he asked for it on 2026-11-05; whether the receipt
// follows is his call and was put to him.
//
// IT IS A CLIENT COMPONENT ONLY FOR THE TAP, not for the data. Everything
// rendered here arrives already resolved from the server; the one thing the
// server cannot do is notice a tap (see `/api/share-catalog`).
export function CatalogStrip({
  shareToken,
  catalogToken,
  products,
  titulo = "Productos",
  wideGutters = false,
  cardsOpen = "product",
}: {
  // Where a card's tap lands: its product (the default, the order receipt) or the catalogue's
  // index (the client's balance, since 2026-12-11). «Ver todo» always opens the index.
  cardsOpen?: "product" | "catalog";
  // The CLIENT's token, the one in the address bar. It is what the event
  // route uses to find out which business to file the event under; it is
  // never used to build the catalogue link.
  //
  // OPTIONAL SINCE 2026-10-17, when the owner asked for this same carousel on
  // the order receipt under the title «Otros productos». There the
  // reader is ALREADY inside the catalogue, so there is no «opened the
  // catalogue from the share link» to record -- and sending that event from
  // there would inflate the one number it exists to answer. No token, no
  // event; the cards still work.
  shareToken?: string;
  catalogToken: string;
  products: CatalogStripProduct[];
  // El rótulo, porque las dos pantallas que lo usan dicen cosas distintas:
  // «Productos» en el saldo del cliente y «Otros productos» en el
  // comprobante. Por defecto el primero, que es el que ya existía.
  titulo?: string;
  // ── 40px A LOS LADOS EN VEZ DE 16 ─────────────────────────────────
  //
  // Encargo del dueño el 2026-10-26 para el recibo del pedido:
  // *«incrementa sus paddings horizontales a 40px»*. Solo ahí: la franja del
  // saldo y la del catálogo se quedan como están, porque él pidió esta.
  //
  // NO ONE USES IT SINCE 2026-11-17: the owner asked the receipt's strip to align left with
  // the rest of the screen («debe alinearse a la izquierda»). Kept, with its arithmetic below,
  // in case a screen with wide gutters needs it again.
  //
  // LA CUENTA, porque los números no son arbitrarios: quien monta esto ya le
  // da 16px (el `px-4` de su `main`), así que la sección añade 24 para
  // llegar a 40. Y el carrusel pasa de `-mx-4 px-4` a `-mx-10 px-10` para
  // seguir sangrando hasta el BORDE de la pantalla --si se quedara en
  // `-mx-4`, el raíl se cortaría a 24px del filo y se vería como un recorte,
  // no como una franja--.
  //
  // CLASES ENTERAS Y NO CALCULADAS: Tailwind lee el código buscando cadenas
  // literales, así que una clase armada con una variable no existe en el CSS
  // final. Es el fallo que no da error: el estilo simplemente no aparece.
  wideGutters?: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  if (products.length === 0) return null;

  // LA URL VA LIMPIA, sin marcador ni token. El camino de vuelta al saldo se
  // guarda en `sessionStorage` justo abajo, al tocar: así el catálogo que el
  // cliente reenvíe no lleva nada suyo dentro. El porqué entero, y las dos
  // alternativas que se descartaron, están en `back-to-balance.tsx`.
  const href = `/c/${catalogToken}`;

  // THE TAP IS RECORDED BY THE SERVER, AND THE NAVIGATION DOES NOT WAIT FOR
  // IT. `keepalive` is what makes that safe: the request survives the page
  // unloading underneath it, so the count holds up without putting a hop in
  // front of a client on a phone. Same trade, and the same reasoning, as the
  // WhatsApp button next to it -- see `/api/share-contact`.
  //
  // IT FAILS SILENTLY ON PURPOSE. An analytics call that can break a link is
  // worse than a missing number, so every outcome here is swallowed.
  const registrar = (target: "catalog" | "product") => {
    // SIN TOKEN NO HAY NADA QUE HACER: no se viene del saldo, así que ni hay
    // camino de vuelta que guardar ni evento que contar.
    if (!shareToken) return;

    // EL CAMINO DE VUELTA, antes que nada. Es lo único de esta función que el
    // cliente va a notar si falla, así que va primero y en su propio `try`:
    // un fallo del aviso a Mixpanel no puede llevarse por delante la flecha.
    try {
      sessionStorage.setItem(CLAVE_VOLVER_AL_SALDO, shareToken);
    } catch {
      // Almacén bloqueado. Sin flecha, que es degradación limpia — ver
      // `back-to-balance.tsx`.
    }

    try {
      void fetch("/api/share-catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: shareToken, target }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Nothing. See above.
    }
  };

  return (
    <section className={`flex flex-col gap-2 ${wideGutters ? "px-6" : ""}`}>
      <div className="flex items-center justify-between">
        {/* `mt-1 text-xl font-semibold`, que es el ÚNICO estilo de título que
            `DESIGN-SYSTEM.md` admite — «un solo estilo, en todas partes; no
            existe una variante de rótulo pequeño». Nació incumpliéndolo el
            2026-10-17 y lo corrigió el dueño el mismo día, mirando la
            pantalla: «Pendiente», «Productos» e «Historial» se leían como
            tres jerarquías distintas en una columna donde son lo mismo. */}
        <h2 className="mt-1 text-xl font-semibold">{titulo}</h2>
        <Link
          href={href}
          onClick={() => registrar("catalog")}
          className="flex items-center gap-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded-sm"
        >
          Ver todo
          <ChevronRight className="size-4" aria-hidden="true" />
        </Link>
      </div>

      {/* THE NEGATIVE MARGINS PUT THE SCROLL ON THE PAGE'S EDGE, not inside
          its 16px inset. Without them the last card stops short of the edge
          and the strip stops reading as "there is more over there" -- which
          is the only thing telling a client to swipe. `px-4` puts the inset
          back on the cards themselves so the first one still lines up with
          the headings above it.

          `scrollbar-none` is not available here, so the bar is left alone: on
          a phone it is an overlay that fades, which is where this is read. */}
      <div
        className={`flex gap-3 overflow-x-auto pb-1 ${
          wideGutters ? "-mx-10 px-10" : "-mx-4 px-4"
        }`}
      >
        {products.map((p) => {
          const foto = p.photo_path || null;
          return (
            <Link
              key={p.id}
              href={cardsOpen === "catalog" ? href : `${href}/${p.id}`}
              // `target` says where the tap WENT (see `/api/share-catalog`), so a card that
              // lands on the index is counted as "catalog".
              onClick={() => registrar(cardsOpen)}
              aria-label={cardsOpen === "catalog" ? `${p.name} — ver el catálogo` : `${p.name} — ver el producto`}
              className="relative flex size-30 shrink-0 flex-col justify-end gap-1 overflow-hidden rounded-lg bg-muted p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {foto ? (
                <>
                  <ProductThumbnail
                    path={foto}
                    alt=""
                    fill
                    fit="card"
                    sizes="120px"
                    className="absolute inset-0"
                  />
                  {/* The gradient is what makes the name readable over a
                      photo nobody vetted: a pale bag of rice and white text
                      is an invisible label. Transparent until a quarter of
                      the way down, solid brand black by 65%, as the frame
                      specifies. */}
                  <div className="absolute inset-0 bg-gradient-to-b from-transparent from-25% to-brand-primary to-65%" />
                </>
              ) : (
                /* `pb-12` Y NO UN CENTRADO A SECAS. Centrado en la tarjeta
                   entera, el icono queda justo donde empieza el texto, y una
                   tarjeta de tres líneas —nombre, precio y «al mayor»— se le
                   monta encima. Se vio en dev el 2026-10-17 con un producto
                   publicado solo al mayor; con dos líneas no pasaba, que es
                   por lo que casi se escapa. El relleno inferior deja el
                   icono centrado en la parte de arriba, que es donde iría la
                   foto si la hubiera. */
                <div className="absolute inset-0 bg-brand-primary/90 pb-12">
                  <ProductInitials name={p.name} className="text-2xl text-brand-muted" />
                </div>
              )}

              <p className="relative truncate text-sm text-brand-secondary">{p.name}</p>
              <div className="relative flex items-center gap-1">
                <CurrencyFlagIcon currency={p.base_currency} className="size-4 shrink-0" />
                <span className="truncate text-xs text-brand-secondary">
                  {formatPriceAmount(applyPromotion(p.price, p.promo_percent, p.base_currency, usdEur), p.base_currency, usdEur)}
                </span>
                {/* CT-184: the list price struck through, as on the catalogue card. Not drawn in
                    any frame -- the strip has no promotion frame -- so it copies the card. */}
                {p.promo_percent ? (
                  <span className="truncate text-[10px] text-brand-muted line-through">
                    {formatPriceAmount(p.price, p.base_currency, usdEur)}
                  </span>
                ) : null}
              </div>
              {/* ONLY WHEN IT IS THE WHOLESALE PRICE, and the frame does not
                  draw it because its mock products are all retail. A product
                  published only at wholesale shows its wholesale figure here,
                  and a bare number would read as the price of one unit. The
                  catalogue card already says "precio al mayor" underneath for
                  this exact reason; leaving it out of the strip is the only
                  version of this screen that can mislead about money. */}
              {p.tier === "wholesale" ? (
                <span className="relative text-[10px] leading-none text-brand-muted">al mayor</span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

