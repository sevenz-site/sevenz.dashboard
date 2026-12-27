// WHERE TO LAND AFTER SIGNING IN, when the owner came from a WhatsApp button.
//
// A template's button opens a section of Reportes (owner's decision of 2026-11-06). With no
// session the proxy sends him to /login, and sign-in always ended at /dashboard: he tapped
// «Ver mis cobros» and landed somewhere else, with nothing saying why.
//
// A SHORT COOKIE AND NOT `?next=`. Sign-in has two ends, the password and the second-factor
// code, and a query parameter would have to survive both forms. A cookie is written once by
// the proxy and read by whichever ends it.
//
// A CLOSED LIST, ON PURPOSE. A «where to go next» value that accepts any address is the
// classic open redirect: a link to Sevenz that lands on a copy of its login. This one accepts
// the internal screens below and nothing else, whatever the cookie says.
//
// It was only /reportes until 2026-12-27, when the owner tapped a stock notice on his phone and
// ended on Inicio instead of the product. The rest are the screens a push opens (lib/push/): a
// new kind of push that opens another screen adds it here, and `qa:push-abre` fails if it does not.

export const RETURN_COOKIE = "sz_return";
export const RETURN_MAX_AGE = 600;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RETURN_PATHS = [
  /^\/reportes(\?[^\\\s]*)?$/,
  new RegExp(`^/productos/${UUID}$`, "i"),
  new RegExp(`^/productos/ordenes(/${UUID})?$`, "i"),
  /^\/notificaciones$/,
];

export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length > 300) return null;
  return RETURN_PATHS.some((allowed) => allowed.test(value)) ? value : null;
}
