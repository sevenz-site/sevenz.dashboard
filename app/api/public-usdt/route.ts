import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { cachedUsdtPrice } from "@/lib/exchange-rate/usdt-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// THE USDT PRICE FOR THE LOGIN SCREEN'S CALCULATOR, for someone with no session and no
// link (2026-12-09, `components/public/login-rate-calculator.tsx`). The owner chose to
// show USDT there too: «Sí, con límite».
//
// THE LIMIT IS THE EDGE CACHE, NOT A PER-PHONE COUNTER, and that is a deliberate change
// from what `/api/share-usdt` does:
//   · The answer is the same for everyone, so Vercel can serve it from its edge for 60
//     seconds (`s-maxage` below). However many phones ask, this function runs about once
//     a minute per region, and CriptoYa sees at most what it sees today.
//   · A per-phone counter would have to write a row on EVERY call to count it, which is
//     the database load a limiter exists to prevent. `/api/share-usdt` can afford one
//     because it already reads the database to check the token.
//   · And there is no good key for «a phone» here: in Venezuela many phones reach us
//     through one carrier address, so a per-address limit would cut off a whole
//     carrier's users when it tripped.
//
// THE AGE IT REPORTS can be up to a minute younger than the truth, while the edge serves
// a copy. The calculator already says how old the price is; a minute more is inside
// what «hace X min» means, and the owner's own route keeps the same 60-second cache.
//
// Errors never reach the body (CLAUDE.md, «Mask raw errors on unauthenticated
// endpoints»): the answer is `{ usdt: null }`, the same as «no price right now», and the
// tab simply does not show. A failure is not cached, so the next call tries again.
//
// Exempted from the login redirect in `lib/supabase/middleware.ts`; without that, every
// call answers 307 to /login and the tab never appears, with nothing saying why.

const none = () => NextResponse.json({ usdt: null }, { headers: { "Cache-Control": "no-store" } });

export async function GET() {
  try {
    const { usdt } = await cachedUsdtPrice(async () => {
      const { data: oficial } = await createServiceClient().rpc("get_current_bcv_rate").maybeSingle();
      return (oficial as { usd?: number } | null)?.usd;
    });
    if (!usdt) return none();
    return NextResponse.json(
      { usdt },
      { headers: { "Cache-Control": "public, max-age=0, s-maxage=60" } },
    );
  } catch (e) {
    console.error("[public-usdt] threw:", e instanceof Error ? e.message : e);
    return none();
  }
}
