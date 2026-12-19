import Image from "next/image";
import { PublicEventLink } from "@/components/public/public-event";

// THE FOOT OF THE CLIENT'S BALANCE LINK: «¡Conoce Sevenz!», frame `2753:22822`.
//
// Owner's request of 2026-12-18. It replaces the dashed card that asked «¿Quieres tener las
// cuentas claras con tus clientes?» and sent people straight to /signup. That same request removed
// for good the «¡Ayúdanos a mejorar!» banner, which asked the client what they would like to do
// in Sevenz. Its answers stay in `client_feedback`.
//
// BUSINESS QUESTION: does the client's link bring us new owners? It is the cheapest growth channel
// there is. Almost no taps for the number of `Balance Link Opened`: the banner does not convince
// and its copy changes before its place does. Many taps and few sign-ups: the website is what
// loses them. Filed under the OWNER of the link, and a floor, not a count: the client's browser
// sends it. It is a new event and not `Client Signup Link Tapped` because the destination changed
// from the sign-up form to the website, so the two figures cannot be read as one series.
//
// A NEW TAB, so the client does not lose the balance they came to read.
//
// THE WHOLE CARD IS THE LINK, owner's request of 2026-12-18 («todo el banner debe ser clickeable
// y redirigir a la web de sevenz»). It is one anchor, not a card with a link inside: one tap sends
// one event, and a screen reader finds one link.
export function KnowSevenzBanner({ token }: { token: string }) {
  return (
    <PublicEventLink
      href="https://sevenz.site"
      target="_blank"
      rel="noopener"
      token={token}
      code="client_site_tapped"
      className="group flex items-start gap-1 rounded-xl bg-brand-primary px-3.5 py-3 focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:outline-none"
    >
      {/* The icon brings its own #272727 square, the same as `--brand-primary`, so it melts into
          the card. On any other background the square would show. */}
      <Image src="/fav-icon-primary.svg" alt="" width={40} height={40} className="shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <span className="text-base leading-6 font-semibold text-brand-secondary">¡Conoce Sevenz!</span>
        {/* 85% of `--brand-secondary` over this surface is the frame's #BFBFBF. */}
        <span className="text-[11px] leading-[15px] text-brand-secondary/85">
          ¡Lleva las cuentas claras de tu negocio sin tanto rollo!
        </span>
        <span className="py-1.5 text-sm leading-5 text-brand underline-offset-4 group-hover:underline">
          Sevenz.site
        </span>
      </span>
    </PublicEventLink>
  );
}
