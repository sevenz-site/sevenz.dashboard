import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

// THE DARK BAND THAT OPENS BOTH PUBLIC PAGES.
//
// It was written for `/c/[token]` and lived inside that file until 2026-10-17,
// when the owner's frame `1378:7916` put the same band on top of `/s/[token]`
// as well -- so that a client who jumps from their balance to the catalogue
// and back is plainly looking at two screens of the SAME shop.
//
// EXTRACTED RATHER THAN COPIED, and that is not tidiness. These two pages are
// the only surfaces a stranger ever sees, and the band is what says who
// answers for them. Two copies drift: one gets the new logo treatment, the
// other keeps the old one, and nobody notices because no single person opens
// both in the same minute. The copy is the bug, not the duplication.
//
// `overflow-hidden` on the band and the watermark cropped at the top, as the
// frame draws it. Without it the watermark overflows and pushes the page's
// width -- the easiest layout fault to introduce here and the hardest to see
// on a desktop preview.
export function PublicHeader({
  logoUrl,
  logoIsRemote,
  title,
  subtitle,
  back,
  backSlot,
  actions,
  children,
  compact = false,
}: {
  logoUrl: string;
  // Supabase-hosted logos skip Next's optimizer; the bundled fallback does not.
  logoIsRemote: boolean;
  title: string;
  subtitle?: ReactNode;
  // A back arrow is only drawn when there is somewhere to go. A client who
  // opened this from a WhatsApp message came from nowhere, and an arrow that
  // leaves the page is an exit nobody asked for.
  back?: { href: string; label: string };
  // THE SAME CORNER, FOR A BACK CONTROL THAT IS NOT A PLAIN LINK -- today
  // `BackToBalance`, which goes through the browser's history instead of an
  // href so that no token has to travel in the URL. It positions itself, so
  // the header only has to make room for it.
  //
  // `back` WINS WHEN BOTH ARRIVE, and that is deliberate rather than
  // arbitrary: `back` is the shopkeeper's own preview, and two arrows stacked
  // in one corner is a bug in any case.
  backSlot?: ReactNode;
  // Top-right slot: today the "..." menu on the balance page, nothing on the
  // catalogue.
  actions?: ReactNode;
  // Anything that belongs inside the dark band, below the title. The balance
  // page puts its WhatsApp button here, which is what the frame draws.
  children?: ReactNode;
  // THE CATALOGUE'S LAYOUT A, owner's answer of 2026-12-11: *«aplica este layout también para
  // el catálogo sin personalizar»*. The logo beside the name, left-aligned, the buttons in a
  // row under them (at the right on the web), and no subtitle: the catalogue moved its note
  // about the rate to the end of the product list. The band, its colour and the watermark
  // stay. ONLY THE CATALOGUE passes it: the balance page (`/s/[token]`) keeps the centred
  // band, nobody asked to change it.
  //
  // 64px on top on a phone because the back arrow (`back` / `BackToBalance`, absolute at
  // top-4 left-4) would otherwise sit on the logo, which is now on the left too. The band
  // cannot know on the server whether `BackToBalance` will draw, so the room is always kept.
  compact?: boolean;
}) {
  if (compact) {
    return (
      <header className="relative isolate overflow-hidden bg-brand-primary px-4 pt-16 pb-4 md:px-12 md:pt-16 md:pb-6">
        {back ? (
          <Link
            href={back.href}
            aria-label={back.label}
            className="absolute top-4 left-4 z-10 flex size-10 items-center justify-center rounded-full text-white outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <ArrowLeft className="size-5" aria-hidden="true" />
          </Link>
        ) : (
          (backSlot ?? null)
        )}
        {actions ? <div className="absolute top-4 right-4 z-10">{actions}</div> : null}
        <Image
          src="/logo-secundary.svg"
          alt=""
          aria-hidden="true"
          width={520}
          height={160}
          priority={false}
          className="pointer-events-none absolute -top-6 left-1/2 -z-10 w-[130%] max-w-none -translate-x-1/2 opacity-[0.06] select-none md:w-[60%]"
        />
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 flex-1 items-center gap-3 md:gap-4">
            <Image
              src={logoUrl}
              alt=""
              width={72}
              height={72}
              unoptimized={logoIsRemote}
              className="size-14 shrink-0 rounded-full border-2 border-white/10 object-cover md:size-[72px]"
            />
            <h1 className="min-w-0 text-xl leading-[26px] font-semibold break-words text-white md:text-[28px] md:leading-9">
              {title}
            </h1>
          </div>
          {children ? <div className="w-full md:w-auto md:shrink-0">{children}</div> : null}
        </div>
      </header>
    );
  }
  return (
    <header className="relative isolate overflow-hidden bg-brand-primary px-6 pt-10 pb-8 text-center">
      {back ? (
        <Link
          href={back.href}
          aria-label={back.label}
          className="absolute top-4 left-4 z-10 flex size-10 items-center justify-center rounded-full text-white outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Link>
      ) : (
        (backSlot ?? null)
      )}

      {actions ? <div className="absolute top-4 right-4 z-10">{actions}</div> : null}

      <Image
        src="/logo-secundary.svg"
        alt=""
        aria-hidden="true"
        width={520}
        height={160}
        priority={false}
        className="pointer-events-none absolute -top-6 left-1/2 -z-10 w-[130%] max-w-none -translate-x-1/2 opacity-[0.06] select-none"
      />
      <Image
        src={logoUrl}
        alt=""
        width={96}
        height={96}
        unoptimized={logoIsRemote}
        className="mx-auto size-24 rounded-full border-2 border-white/10 object-cover"
      />
      <h1 className="pt-4 text-2xl font-semibold text-white">{title}</h1>
      {subtitle ? (
        <p className="mx-auto max-w-sm pt-2 text-sm leading-relaxed text-brand-muted">{subtitle}</p>
      ) : null}
      {children ? <div className="pt-6">{children}</div> : null}
    </header>
  );
}
