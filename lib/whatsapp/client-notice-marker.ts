import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

// THE PER-SEND MARKER OF A CLIENT NOTICE (MS-56, migration 258).
//
// Owner's decision of 2026-12-11, «por mensaje a través de la variable del botón»: every
// automatic WhatsApp to a client carries a marker in its button, so the bell can say «Pedro
// abrió su saldo desde el aviso» about THAT message, not about the link in general.
//
// HOW IT TRAVELS. The six client templates have a dynamic URL button,
// `https://app.sevenz.site/s/{{1}}`, and `{{1}}` used to be the bare share token. It is now
// `<token>/w/<marker>`, and `app/s/[token]/w/[code]/route.ts` records the open and sends the
// client on to `/s/<token>`, the page he always landed on. No template changes: the
// approved URL already ends in the variable.
//
// A PATH, NOT A QUERY STRING: a `?` inside a URL variable is the kind of character a
// provider may encode, and `%3F` would turn the client's link into a 404. A slash between
// two plain segments is the safest shape there is. Still to be proven with a real send in
// dev before it ships, because if Meta refused it EVERY client message would fail.
//
// NEVER COSTS THE MESSAGE. If stamping the row fails, the caller sends the bare token, as
// before: the client gets his notice and the bell simply has no row for it.

export type BodyParam = { nombre: string; texto: string };

// 12 base64url characters, 72 random bits. Unique per send (index in 258).
export function newOpenCode(): string {
  return randomBytes(9).toString("base64url");
}

export function isOpenCode(value: string): boolean {
  return /^[A-Za-z0-9_-]{12}$/.test(value);
}

// The value of the button's `{{1}}`.
export function buttonSuffix(token: string, code: string | null): string {
  return code ? `${token}/w/${code}` : token;
}

// Stamps the reserved row with its marker and with the parameters about to be sent. Returns
// the marker to put in the button, or null when it could not be stored (then the button
// goes without one).
export async function stampClientNotice(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  sendId: string | undefined,
  body: BodyParam[],
): Promise<string | null> {
  if (!sendId) return null;
  const code = newOpenCode();
  const params = Object.fromEntries(body.map((p) => [p.nombre, p.texto]));
  const { error } = await supabase.rpc("whatsapp_send_note", {
    p_id: sendId,
    p_open_code: code,
    p_body_params: params,
  });
  if (error) {
    // Before migration 258 the function does not exist: the message still goes out.
    console.error("[aviso al cliente] whatsapp_send_note:", error.message);
    return null;
  }
  return code;
}
