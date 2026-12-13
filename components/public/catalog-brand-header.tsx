import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

// THE CATALOGUE'S HEADER WITH THE OWNER'S BRAND (CT-170, phase 1), frames `2115:21736`
// (phone, cover and a light colour), `2115:21772` (phone, no cover, a dark colour and the
// address) and `2115:21823` (web, 1280). Approved by the owner on 2026-11-12.
//
// Top to bottom: the cover, when there is one (125px tall on a phone, 280px on the web,
// cropped to fill: it is a banner, not a product); then a band in the brand colour with
// the logo in a white circle, the business name, the welcome message, the address and the
// note about bolívares. Without a cover the band starts the page, with 28px above the logo.
//
// REVISED BY THE OWNER ON 2026-11-15, frame `2163:955`, and this displaces the coloured
// band of the 2026-11-12 frames: *«se registra el color de la marca pero de momento no se
// aplica en ningún lugar, el background del header será blanco»*. So the band is WHITE with
// the app's primary text (#272727) whatever colour the owner picked; the colour is stored
// (`owners.brand_color`) and nothing reads it here. The selected category chip went back to
// its usual #272727 the same day. If the colour is ever applied again, the contrast rules
// are still in `lib/catalog/brand-color.ts`.
//
// NO COVER, A GREY ONE: owner's decision the same day, «Portada gris por defecto». A
// customised catalogue always opens with the cover's 125 / 280 px, so every white header has
// the same shape.
//
// ONLY WHEN THE OWNER CUSTOMISED SOMETHING, colour included: *«Cualquier cambio, color
// incluido»* (2026-11-15). A catalogue nobody customised keeps `PublicHeader`, the dark
// header it had before CT-170, watermark included -- *«Se queda oscura»*, the same day. The
// page makes that choice (`hasCatalogBranding`).
//
// COMPACT SINCE 2026-12-11, layout A of section `2613:26053` («Catálogo del cliente ·
// Propuestas de layout»), the owner's choice: *«Opción A, aplícala también en web»*. The
// centred layout above put the first product at 841px on a 375px phone with everything
// customised, so a customer opening the link saw no product at all (an iPhone shows about
// 635px without scrolling). Now: a lower cover (104 / 180px), the logo beside the name and
// the address, the welcome under them, and the contact buttons in one row (at the right on
// the web). Products start at about 450px. What moved out of here, by his answers the same
// day: the note about the rate goes to the end of the product list («Al final de la
// lista»), and the promotion banner became a strip in `CatalogSearchGrid`.
//
// The cover stays grey when there is none, as decided on 2026-11-15, only lower.
export function CatalogBrandHeader({
  logoUrl,
  logoIsRemote,
  title,
  coverUrl,
  welcome,
  address,
  actions,
  back,
  backSlot,
}: {
  logoUrl: string;
  logoIsRemote: boolean;
  title: string;
  coverUrl?: string | null;
  welcome?: string | null;
  address?: string | null;
  // Migration 225: «Contactar vía WhatsApp» and the extra link (`CatalogContactButtons`),
  // under the address and above the note, as frames `2291:25036` and `2291:25137` draw them.
  actions?: ReactNode;
  back?: { href: string; label: string };
  // `BackToBalance`, which draws itself only when the client came from his balance link.
  backSlot?: ReactNode;
}) {
  return (
    <header className="relative isolate w-full overflow-hidden">
      {back ? (
        <Link
          href={back.href}
          aria-label={back.label}
          // On a dark disc: it can sit on a cover photo of any colour, or on the band.
          className="absolute top-4 left-4 z-10 flex size-10 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition-colors hover:bg-black/55"
        >
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Link>
      ) : (
        backSlot
      )}

      <div className="relative h-[104px] w-full bg-muted md:h-[180px]">
        {coverUrl ? (
          // `unoptimized`: a Supabase public URL of an image already resized on the owner's
          // device, served like the logo.
          <Image src={coverUrl} alt="" fill unoptimized priority sizes="100vw" className="object-cover" />
        ) : null}
      </div>

      {/* Frame «A · Cabecera compacta»: white, padding 16 / 16 / 12, 12 between rows, text
          #272727, left-aligned. On the web the buttons move to the right of the block. */}
      <div className="flex flex-col gap-3 bg-white px-4 pt-4 pb-3 text-[#272727] md:flex-row md:items-center md:gap-6 md:px-12 md:py-6">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex items-center gap-3 md:gap-4">
            <div className="relative size-14 shrink-0 overflow-hidden rounded-full border-3 border-white bg-[#F5F5F5] md:size-[72px]">
              <Image
                src={logoUrl}
                alt=""
                width={72}
                height={72}
                unoptimized={logoIsRemote}
                className="size-full object-cover"
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              {/* Not clamped: the frame cuts the name at two lines, but a business name cut
                  short is the one line of this page that must read whole. */}
              <h1 className="text-xl leading-[26px] font-bold break-words md:text-[28px] md:leading-9">{title}</h1>
              {address ? (
                // `⌖` as the frame writes it (nodes `2115:21744` and `2115:21781`).
                <p className="text-[13px] leading-[19px] font-medium break-words">⌖&nbsp;&nbsp;{address}</p>
              ) : null}
            </div>
          </div>
          {welcome ? (
            <p className="text-sm leading-5 break-words md:max-w-[640px] md:text-[15px] md:leading-[22px]">{welcome}</p>
          ) : null}
        </div>
        {actions ? <div className="w-full md:w-auto md:shrink-0">{actions}</div> : null}
      </div>
    </header>
  );
}

// Whether the owner customised anything that the header shows. Shared by the catalogue
// page and the owner's «Ver cómo queda» preview, so the two decide alike.
export function hasCatalogBranding(b: {
  brand_color?: string | null;
  catalog_cover_path?: string | null;
  catalog_welcome?: string | null;
  catalog_address?: string | null;
}): boolean {
  return Boolean(b.brand_color || b.catalog_cover_path || b.catalog_welcome || b.catalog_address);
}
