// Which list a client's screen was opened from, carried as `?from=` so the
// back arrow returns there instead of always to Inicio.
//
// LAS CLAVES NO SE RENOMBRAN AUNQUE LA PANTALLA SÍ. `cartera` viaja en la URL
// como `?from=cartera` y llega a Mixpanel como `source`, así que cambiarla
// partiría en dos la serie histórica de "¿desde dónde abren la ficha de un
// cliente?" y dejaría sin destino cualquier enlace que alguien tenga abierto.
// Solo cambia la etiqueta, que es lo único que se lee.
//
// A query parameter rather than router history or a stored "last list": the
// page is a server component, so it can read this while rendering and emit the
// correct href in the HTML — no flash of the wrong destination, and the link
// still works on a hard refresh or a shared URL. `history.back()` would have
// been fewer characters and wrong: it walks the browser's stack, so it also
// undoes an in-page navigation and breaks entirely on a link opened directly.
export const CLIENT_ORIGINS = {
  cartera: { href: "/dashboard", label: "Volver a Inicio" },
  clientes: { href: "/clients", label: "Volver a Clientes" },
  malas_pagas: { href: "/malas-pagas", label: "Volver a Malas pagas" },
  papelera: { href: "/papelera", label: "Volver a Papelera" },
  // Vuelve a Reportes SIN el filtro de cliente que estuviera puesto: estas
  // entradas son constantes y no saben a quién se estaba mirando. Es una
  // pérdida pequeña y consciente — quien abre la ficha de Petra desde su
  // reporte normalmente ha terminado con Petra — y arreglarla significa que
  // esta tabla deje de ser constante.
  reportes: { href: "/reportes", label: "Volver a Reportes" },
  // A client the assistant names, from its answer or its «Ver lista completa» (MS-58, 2026-12-29).
  asistente: { href: "/asistente", label: "Volver al asistente" },
} as const;

export type ClientOrigin = keyof typeof CLIENT_ORIGINS;

// `from` arrives from the URL, so it is whatever anyone chose to type. Anything
// unrecognised falls through to the caller's default rather than producing a
// link to nowhere.
export function clientOriginFrom(from: string | undefined) {
  if (!from) return null;
  return from in CLIENT_ORIGINS ? CLIENT_ORIGINS[from as ClientOrigin] : null;
}

export function clientHref(clientId: string, from: ClientOrigin) {
  return `/clients/${clientId}?from=${from}`;
}
