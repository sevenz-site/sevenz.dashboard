import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Los comprobantes de /admin viajan DENTRO del envio del formulario, y el
    // tope por defecto de una accion de servidor es 1 MB. Las imagenes se
    // reducen en el navegador antes de salir —unos 200 KB— asi que esto es
    // para los PDF, que no se pueden reducir. El bucket los limita a 5 MB;
    // este margen deja sitio al resto del formulario.
    //
    // Es un techo, no un valor por defecto: nada empieza a enviar mas datos
    // por subirlo. Y no toca las fotos del tendero, que suben directas a
    // Storage desde el navegador y no pasan por aqui.
    serverActions: { bodySizeLimit: "6mb" },
    // EACH SCREEN IS KEPT FOR THE SESSION (30 minutes), not re-rendered on every visit. Owner's
    // request of 2026-12-27: «los elementos dinámicos como montos, usuarios y sus datos deben
    // cargarse al abrir el app y mantenerse durante la sesión sin reiniciarse al salir de la
    // página respectiva». Next's default for a dynamic page is 0 s, so every tap on Clientes or
    // Reportes waited for the server again: 1.6 to 5.6 s, measured that day in DEV at 375 px with
    // 300 ms of latency. What keeps a kept screen TRUE is not this number but
    // components/dashboard/live-sync.tsx (migration 294): a save on any device marks the screens,
    // and a marked one is brought up to date behind its kept copy. The 30 minutes are the ceiling
    // if every signal fails.
    //
    // ONLY `static`, the life of what `router.prefetch(…, { kind: "full" })` brings: the session's tabs
    // (lib/live/tabs.ts), asked for by SaleCatalogPrefetch. `dynamic` stays at Next's 0 s on purpose.
    // It was 1800 too until Release measured, on 2026-12-27, that it is global: it also kept the
    // client's balance link for 30 minutes, and /s, /c, /admin and /equipo have no LiveSync. María
    // paid $20, went back from a transaction to her balance and still read $50. Every page that is
    // not one of the prefetched tabs is fetched again on each visit, as before this change.
    staleTimes: { static: 1800 },
  },
  // SECURITY HEADERS ON EVERY RESPONSE -- finding 3 of the offensive audit of
  // 2026-11-02, fixed at the owner's request. Production sent only HSTS
  // (Vercel adds that one), so any site could load app.sevenz.site inside an
  // invisible frame and trick a logged-in shopkeeper into pressing «Eliminar»
  // or «Registrar» (clickjacking).
  //
  // DELIBERATELY NOT A FULL Content-Security-Policy: only `frame-ancestors`.
  // A script/style policy has to list Supabase, Mixpanel and Next's inline
  // bootstrap, and a wrong one blanks the app for everyone with no error a
  // shopkeeper can read. Framing is what was exploitable; the rest is a
  // separate piece of work. `X-Frame-Options` repeats it for old browsers.
  //
  // Nothing frames the app on purpose: checked in this repo and in Web/.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      // EVERYTHING EXCEPT /login AND /signup STAYS OUT OF SEARCH ENGINES (SEO
      // pass of 2026-11-15). The public site is sevenz.site; the rest of this
      // host is a private app and the client links (/s, /c), which also carry
      // a noindex of their own because they show a real person's balance.
      //
      // /login and /signup stay indexable by the owner's decision of
      // 2026-11-15 («Dejar registro y entrada»), so someone who already knows
      // Sevenz and searches for how to sign in or sign up lands on the form.
      // It was first written as a noindex on the whole host; what that
      // displaced: those two pages compete with sevenz.site for «sevenz», and
      // the landing explains the product where the form does not. Each one
      // now has its own title and description (their `layout.tsx`) instead of
      // the app's tagline.
      //
      // `$` makes the exclusion exact: /login/codigo (second factor) and any
      // other subpath still get the noindex.
      //
      // A header and not a robots.txt `Disallow`: a blocked URL is never
      // fetched, so Google never reads the noindex and can still list it
      // bare, from links. Crawl stays allowed so the noindex is seen.
      // It applies to dev.sevenz.site and every Vercel preview too, which run
      // this same config. Link previews (WhatsApp, Facebook) ignore it.
      //
      // THE ICON FILES ARE LEFT OUT TOO (owner's go-ahead of 2026-11-15, «Sí,
      // en dev»). Google shows a favicon next to the /signup and /login
      // results, and it was never verified whether a noindex on the icon file
      // itself stops it from using that file. Rather than find out in the
      // results page, the icons carry no noindex. `icon-[^/]*\.png` and not
      // the exact name, because the app icon is renamed on every redesign
      // (`-v2` today, see app/layout.tsx) and a new name must not fall back
      // under the rule unnoticed.
      // THE BARCODE READER'S WASM (CT-182), ~950 KB served from our own origin instead of
      // jsDelivr (risk review of 2026-11-23). `public/` files are served with max-age=0,
      // which would revalidate it on every scanner opening over a weak signal. Its name
      // carries the zxing-wasm version, so a new version is a new URL and it can be cached
      // forever. `qa:zxing-wasm` fails if the file and the installed package drift apart.
      {
        source: "/wasm/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source:
          "/((?!login$|signup$|favicon\\.ico$|icon-[^/]*\\.png$|apple-touch-icon\\.png$).*)",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
};

export default nextConfig;
