// MI NEGOCIO IS A MENU THAT OPENS SCREENS since 2026-12-28.
//
// Owner's request that day: «hay tarjetas con títulos dentro, otras con títulos fuera, otros que
// son inputs sueltos, etc. debe ser todo consistente para que deje de ser confuso el buscar
// opciones dentro de esa sección», and his choice among the shapes put to him, «Menú que abre
// pantallas». Figma: file Sevenz.site, page Foundations, section «Mi negocio · propuesta: un menú
// que abre pantallas (2026-12-28)», frames MP-01 to MP-07 and MP-01w.
//
// One constant per screen, so a door into one of them (a dialog, a link in Personalizar catálogo)
// names it instead of retyping the path. The paths are Spanish because a URL is user-facing.
export const MI_NEGOCIO_ROUTE = "/profile";
export const BUSINESS_DATA_ROUTE = "/profile/datos";
export const PAYMENT_METHODS_ROUTE = "/profile/metodos-de-pago";
export const CURRENCY_SETTINGS_ROUTE = "/profile/tasa-y-decimales";
export const NOTIFICATION_SETTINGS_ROUTE = "/profile/notificaciones";
export const BARCODE_SETTINGS_ROUTE = "/profile/codigos-de-barras";
export const ACCOUNT_SECURITY_ROUTE = "/profile/seguridad";

// The two screens that end in a pinned «Guardar cambios» (`StickyActions`): AppMain must not add
// its own bottom padding to the bar's 40px. Every other Mi negocio screen saves on its own.
export function isMiNegocioFormRoute(pathname: string): boolean {
  return pathname === BUSINESS_DATA_ROUTE || pathname === CURRENCY_SETTINGS_ROUTE;
}

// The menu and the screens it opens draw no bottom bar (MobileNavBar hides it on every
// `/profile` path). The team screens under /profile/equipo are left out on purpose: the
// 2026-12-28 request touched only Mi negocio itself, «no las opciones que se muestran al
// seleccionar alguna de las opciones de mi negocio, esas se quedan como están».
export function isMiNegocioMenuScreen(pathname: string): boolean {
  return (
    pathname === MI_NEGOCIO_ROUTE ||
    pathname === BUSINESS_DATA_ROUTE ||
    pathname === PAYMENT_METHODS_ROUTE ||
    pathname === CURRENCY_SETTINGS_ROUTE ||
    pathname === NOTIFICATION_SETTINGS_ROUTE ||
    pathname === BARCODE_SETTINGS_ROUTE ||
    pathname === ACCOUNT_SECURITY_ROUTE
  );
}

// Every screen Mi negocio opens, the team screens included, draws its back-arrow row at EVERY
// width, and the app bar hides itself there at every width too: one bar, never two. Owner's
// request of 2026-12-28, after the menu shipped to dev: «Pon la flecha de volver también en
// pantalla ancha». Until then the arrow was phone-only, so on a wide screen the only way back
// was the sidebar. Same shape as /transacciones, which made this choice on 2026-10-19.
// The menu itself (/profile) is not included: on a wide screen it is a sidebar destination.
export function isMiNegocioSubScreen(pathname: string): boolean {
  return pathname.startsWith(`${MI_NEGOCIO_ROUTE}/`);
}
