import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isOpenCode } from "@/lib/whatsapp/client-notice-marker";

// THE BUTTON OF AN AUTOMATIC WHATSAPP TO A CLIENT LANDS HERE (MS-56, migration 258).
//
// The button's `{{1}}` is `<token>/w/<marker>` (lib/whatsapp/client-notice-marker.ts). This
// records that the client opened his balance from THAT message, so the owner's bell can turn
// «Le avisamos a Pedro» into «✓ Pedro abrió su saldo desde el aviso», and then sends him to
// `/s/<token>`: the page the button always opened, unchanged.
//
// PUBLIC AND UNAUTHENTICATED (CLAUDE.md, «Mask raw errors»): whatever happens, the answer is
// the same redirect. A wrong marker, a database error or a bot all end on the client's
// balance, and the detail goes to the server log only.
//
// THE SERVICE KEY, through `whatsapp_send_mark_opened` only: that function demands the marker
// AND the client's own token, so a marker pasted onto another link credits nothing.

// Link previews and scanners fetch URLs with nobody looking. Counting them would tell the
// owner his client opened a message he has not even read. Same family `vista-previa` exists
// to keep out of `link_opens` (2026-11-27).
//
// WhatsApp only at the START of the string: its preview fetcher sends «WhatsApp/2.x», while a
// browser opened from a chat sends «Mozilla/5.0 ...» and may carry the word later on. Matching
// it anywhere would throw away exactly the opens this route exists to count.
const BOT_AGENT =
  /bot|crawl|spider|preview|facebookexternalhit|facebookcatalog|meta-externalagent|telegram|slack|discord|skype|curl|wget|python|headless|^whatsapp/i;

// Loose on purpose: today every token is 32 hex characters, but the database checks the pair
// anyway, and a shape that drifted from the real tokens would silently lose every open.
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{8,128}$/;

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; code: string }> }) {
  const { token, code } = await params;
  const balance = new URL(`/s/${encodeURIComponent(token)}`, request.url);

  const agent = request.headers.get("user-agent") ?? "";
  if (TOKEN_SHAPE.test(token) && isOpenCode(code) && !BOT_AGENT.test(agent)) {
    try {
      const { error } = await createServiceClient().rpc("whatsapp_send_mark_opened", {
        p_token: token,
        p_code: code,
      });
      if (error) console.error("[apertura de aviso] whatsapp_send_mark_opened:", error.message);
    } catch (e) {
      console.error("[apertura de aviso]", e instanceof Error ? e.message : e);
    }
  }

  // 307 keeps it a GET and is never cached as permanent: a 308 would let a browser skip this
  // route on the next tap and lose the open.
  return NextResponse.redirect(balance, 307);
}
