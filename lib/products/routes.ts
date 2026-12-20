// ═══════════════════════════════════════════════════════════════════════
// ¿ESTA RUTA ES LA FICHA DE UN PRODUCTO?
//
// `/productos/<uuid>` — la ficha del lado del dueño, frame `1730:14329`,
// encargo del 2026-10-27.
//
// VIVE AQUÍ PORQUE LA PREGUNTAN CUATRO ARCHIVOS, y los cuatro tienen que
// contestar lo mismo o la pantalla sale mal de una forma que no se parece a su
// causa:
//
//   · `app-header.tsx`      — si no, salen DOS cabeceras y la marca se repite.
//   · `mobile-nav.tsx`      — si no, la barra de abajo se dibuja ENCIMA de
//                             «Eliminar» y el botón no se puede pulsar.
//   · `app-main.tsx` (×2)   — el aire de abajo y los 40px de la fila de
//                             botones.
//
// Las tres primeras son las listas que `CLAUDE.md` nombra: «una pantalla con
// barra pegada abajo hay que apuntarla en tres sitios». Repetir el patrón en
// cada archivo es cómo se desincronizan: la cuarta vez que se añadió una
// cabecera que no tocaba, fue porque cada lista se mantiene a mano.
//
// LA FORMA DEL UUID Y NO `[^/]+`, y es la trampa que el comentario de
// `app-header.tsx` ya avisaba: `/^\/productos\/[^/]+$/` casaría también con
// `/productos/ordenes` --que es una LISTA y sí lleva cabecera en pantalla
// ancha-- y con `/productos/nuevo`. Un id es siempre un uuid; esos dos no.
const FICHA_DE_PRODUCTO =
  /^\/productos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isProductDetailRoute(pathname: string): boolean {
  return FICHA_DE_PRODUCTO.test(pathname);
}

// THE «PERSONALIZAR CATÁLOGO» SCREEN (CT-170, frames `2115:21868` and `2115:21966`),
// since 2026-11-15. A full screen with its own back row and its buttons pinned at the
// bottom, so it goes in the same three lists as the product form: no bottom bar on top
// of «Guardar cambios», and no extra air under it. The app header is already hidden for
// it by `startsWith("/productos")` in `app-header.tsx`.
export const CATALOG_BRANDING_ROUTE = "/productos/personalizar";

export function isCatalogBrandingRoute(pathname: string): boolean {
  return pathname === CATALOG_BRANDING_ROUTE;
}

// THE PROMOTIONS SCREENS (CT-184, frames `2300:21627`): the list, the four-step wizard and a
// promotion's detail. Full screens with their own back row and buttons pinned at the bottom,
// so they join the same lists as «Personalizar catálogo», for the same reasons.
export const PROMOTIONS_ROUTE = "/productos/promociones";

export function isPromotionsRoute(pathname: string): boolean {
  return pathname === PROMOTIONS_ROUTE || pathname.startsWith(`${PROMOTIONS_ROUTE}/`);
}

// «CREAR CON AI» (2026-12-13): the photo upload and the list of what was read. It is a step of
// creating a product, entered from «Crear producto», so it hides the bottom bar and the floating
// «Registrar» like the product form does: the floating button would sit on the list's buttons.
export const CREATE_WITH_AI_ROUTE = "/productos/crear-con-ai";
// THE FLOW'S ONE NAME, for its title and every door to it. Owner's request of 2026-12-19: it was
// «Crear desde factura» on one door and «Crear con AI» on the other and on the screen. The older
// comments and the route keep «Crear con AI»: same flow.
export const CREATE_WITH_AI_LABEL = "Crear desde foto (AI)";

// «Editar producto» opened from a card of that list: it saves and goes back to the list, not to the
// Catálogo (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»).
const EDIT_ORIGIN_AI = "ai";
export const editFromAiHref = (productId: string) => `/productos/${productId}/editar?desde=${EDIT_ORIGIN_AI}`;
export const isEditFromAi = (desde: unknown): boolean => desde === EDIT_ORIGIN_AI;

// «IMPORTAR EXCEL» (2026-12-18): the third way to create products, from the same sheet. Its list
// ends in a pinned «Crear N productos», so `app-main.tsx` also names it among the screens with a
// button bar.
export const IMPORT_SHEET_ROUTE = "/productos/importar-excel";

// Both are full screens with their own back row: no app header, no bottom bar, no floating button.
export function isProductIntakeRoute(pathname: string): boolean {
  return pathname === CREATE_WITH_AI_ROUTE || pathname === IMPORT_SHEET_ROUTE;
}
