import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// What Kapso posts to /api/whatsapp/chat, reduced to what the chat reads (MS-58).
//
// THE SIGNATURE IS WHAT STANDS BETWEEN THE INTERNET AND AN OWNER'S CHAT. The route has no
// session by definition (Kapso is calling, not a browser), and the payload names the phone that
// wrote. The answer never comes back in the HTTP response (it goes to the owner's own WhatsApp),
// but a forged post could still spend his 7 questions, create drafts and make Sevenz message
// him. So: an HMAC-SHA256 of the exact bytes received, hex, no prefix, with the webhook's own
// secret (Kapso's docs, read 2026-12-28).

export function validSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type Inbound = {
  /** WhatsApp's id for the message: the deduplication key (migration 300). */
  wamid: string;
  /** Digits with country code, no «+», the way `owners.whatsapp` stores it. */
  from: string;
  /** The number it was written TO. The reply leaves from the same one. */
  phoneNumberId: string;
  /** Typed text, or the title of a tapped button. Empty for anything else. */
  text: string;
  /** The id of a tapped reply button (ours, so we know what it means), or of a template's quick reply. */
  buttonId: string | null;
  /** Audio, an image, a sticker, a location: answered with «solo leo texto». */
  unsupported: boolean;
};

type Raw = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function one(payload: Raw): Inbound | null {
  const m = (payload.message ?? null) as Raw | null;
  const conv = (payload.conversation ?? {}) as Raw;
  if (!m) return null;
  const kapso = (m.kapso ?? {}) as Raw;
  // Our own replies come back as `whatsapp.message.sent` and similar; only inbound is read.
  if (kapso.direction && kapso.direction !== "inbound") return null;

  const wamid = str(m.id);
  // A payload can now carry a business-scoped id and no phone (Kapso's BSUID note). The chat
  // recognises owners by phone only, so such a message is dropped, not guessed.
  const from = str(m.from || conv.phone_number).replace(/\D/g, "");
  const phoneNumberId = str(payload.phone_number_id || conv.phone_number_id);
  if (!wamid || !from || !phoneNumberId) return null;

  const type = str(m.type);
  if (type === "text") {
    const text = str((m.text as Raw | undefined)?.body);
    return { wamid, from, phoneNumberId, text, buttonId: null, unsupported: false };
  }
  if (type === "interactive") {
    const i = (m.interactive ?? {}) as Raw;
    const b = (i.button_reply ?? i.list_reply ?? null) as Raw | null;
    if (b) return { wamid, from, phoneNumberId, text: str(b.title), buttonId: str(b.id) || null, unsupported: false };
  }
  // A template's quick-reply button («Detener recordatorio» on the morning greeting) arrives
  // in Meta's shape: type `button`, with the payload Sevenz set and the title shown.
  if (type === "button") {
    const b = (m.button ?? {}) as Raw;
    return { wamid, from, phoneNumberId, text: str(b.text), buttonId: str(b.payload) || str(b.text) || null, unsupported: false };
  }
  return { wamid, from, phoneNumberId, text: "", buttonId: null, unsupported: true };
}

/** Kapso sends one payload, or a batch envelope when buffering is on. Both are read. */
export function parseInbound(body: unknown): Inbound[] {
  if (!body || typeof body !== "object") return [];
  const b = body as Raw;
  const list = b.batch === true && Array.isArray(b.data) ? (b.data as Raw[]) : [b];
  return list.map(one).filter((x): x is Inbound => x !== null);
}
