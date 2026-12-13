import Image from "next/image";
import { AuthBackLink } from "@/components/auth-back-link";
import { LoginRateCalculator } from "@/components/public/login-rate-calculator";
import { createServiceClient } from "@/lib/supabase/service";
import { isFreshFetch } from "@/lib/exchange-rate/ensure-fresh";
import { rateStatusFor, todayInCaracas } from "@/lib/exchange-rate/rate-status";
import { LoginForm } from "./login-form";
import { SessionResume } from "@/components/session-resume";

// THE LOGIN SCREEN, as frame A1 draws it since 2026-12-09 (section «Propuesta ·
// Calculadora sin cuenta en la pantalla de entrada», option A, adjusted by the owner in
// Figma that day): a notebook background, the logo and the headline above, then «Tasa del
// día» with a calculator anyone can use, then the login card.
//
// It is what a phone shows right after installing Sevenz from the Play Store (the app
// starts at /dashboard, which sends a visitor with no session here), and what every owner
// sees when the session closes after 72 h. So the order is the frame's: the calculator is
// one tap, and signing in needs no tap more than before.
//
// THE WEB IS THE SAME COLUMN, 384 wide: the owner's decision that day («Igual que el
// teléfono»), since frame A3 only redrew the card.
//
// THE BACK ARROW STAYS, though the frame does not draw it: asked, the owner chose to keep
// «Volver a sevenz.site» (2026-12-09).

// Read on every request: the rate changes daily, and a build-time copy would show the
// day of the deploy forever.
export const dynamic = "force-dynamic";

// THE RATE, READ AND NEVER REFRESHED, like the client's balance link: a page anyone can
// load must not be able to make us call the BCV's providers. The owners' screens refresh
// it on load all day, so it is normally minutes old; when it is not, the calculator's own
// stamp says when it was last checked (`rate-status.ts`) instead of claiming it is today's.
//
// Service client because `get_current_bcv_rate()` is not granted to anon. Read-only.
//
// NOTHING HERE MAY BREAK THE LOGIN. No rate, an error or a throw all mean the same: the
// card is not drawn and the page is exactly the login it was before. A shopkeeper who
// cannot sign in because a rate lookup failed is the worst way this could go.
async function readRate() {
  try {
    const { data, error } = await createServiceClient().rpc("get_current_bcv_rate").maybeSingle();
    if (error) {
      console.error("[login] rate failed:", error.message);
      return null;
    }
    const row = data as { usd: number; eur: number; rate_date: string | null; fetched_at: string | null } | null;
    if (!row || !(Number(row.usd) > 0) || !(Number(row.eur) > 0)) return null;
    return {
      rate: { usd: Number(row.usd), eur: Number(row.eur) },
      rateDate: row.rate_date ?? null,
      rateFetchedAt: row.fetched_at ?? null,
      rateStatus: rateStatusFor(row.rate_date ?? null, todayInCaracas(), isFreshFetch(row.fetched_at ?? null)),
    };
  } catch (e) {
    console.error("[login] rate threw:", e instanceof Error ? e.message : e);
    return null;
  }
}

// The ruled page behind the top of the screen, frame A1's «Lines Background»: a grey
// line every 21px and the two pink margin lines 16px in from the column's edges, fading
// to white by 284px (35% of the frame's 812, where its gradient turns solid). Purely
// decorative, so hidden from screen readers and from taps. The pink is the frame's own
// `#ffcac9`, not a token: it is a notebook's margin, used nowhere else.
function NotebookBackground() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 h-[284px] bg-[repeating-linear-gradient(to_bottom,var(--border)_0_1px,transparent_1px_21px)] [mask-image:linear-gradient(to_bottom,black,transparent)]"
    >
      {/* On a phone, 16px in from each side; from 416px up, the edges of the 384 column. */}
      <div className="mx-4 h-full max-w-sm border-x-2 border-[#ffcac9] min-[416px]:mx-auto" />
    </div>
  );
}

export default async function LoginPage() {
  const calculadora = await readRate();

  return (
    <div className="relative flex flex-1 flex-col">
      <NotebookBackground />
      {/* Out to the marketing site, not history.back(): most owners arrive
          from a WhatsApp link, where there is no history to go back to. */}
      <div className="relative">
        <AuthBackLink href="https://sevenz.site" label="Volver a sevenz.site" external />
      </div>
      <div className="relative flex flex-1 flex-col items-center justify-center px-4 pt-2 pb-8">
        <div className="flex w-full max-w-sm flex-col items-center gap-6">
          <Image src="/logo-primary.svg" alt="Sevenz" width={133} height={48} priority />
          <div className="flex w-full flex-col gap-4">
            <div className="text-center">
              {/* The headline since 2026-11-03 (owner's decision, the web v3 one), now
                  centred above the card with the line under it, as frame A1 has it. */}
              <h1 className="text-2xl leading-8 font-semibold text-foreground">
                Lo que vendes y lo que te deben en una sola app.
              </h1>
              {/* «sin tanta vaina!» kept on one line: the frame breaks after «negocio»,
                  and left to wrap freely the line ended in a lone «vaina!» at 375. */}
              <p className="text-sm leading-5 text-muted-foreground">
                ¡Lleva las cuentas claras de tu negocio{" "}
                <span className="whitespace-nowrap">sin tanta vaina!</span>
              </p>
            </div>
            {calculadora ? <LoginRateCalculator {...calculadora} /> : null}
            <LoginForm />
            {/* Opening the installed app on Android can land here with the session alive:
                this asks the server and moves on if so. Why, in the component. */}
            <SessionResume />
          </div>
        </div>
      </div>
    </div>
  );
}
