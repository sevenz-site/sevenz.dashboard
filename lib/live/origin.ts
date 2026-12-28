// THE TAG OF THE BROWSER THAT WROTE A CHANGE (migration 294).
//
// A random string the browser keeps in the `sz_origin` cookie. The server's Supabase client
// forwards it as the `x-sz-origin` header, the database trigger copies it into the «changed»
// broadcast, and the tab that just saved recognises its own change and does not render the page
// a second time. It identifies nothing but «this browser»: it is not a session, carries no account
// and is regenerated if it goes missing. Owner's request of 2026-12-27 («de inmediato sin
// sacrificar velocidad del sistema»): the echo would be one extra server render per save.
export const ORIGIN_COOKIE = "sz_origin";
export const ORIGIN_HEADER = "x-sz-origin";

// Same shape the trigger accepts (`^[a-z0-9]{8,40}$`). Anything else is dropped, so a forged
// cookie cannot put arbitrary text into a header or a broadcast.
export function cleanOrigin(value: string | undefined | null): string | null {
  return value && /^[a-z0-9]{8,40}$/.test(value) ? value : null;
}
