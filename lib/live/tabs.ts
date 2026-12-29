// WHAT THE APP LOADS BY ITSELF, AND WHAT IT KEEPS.
//
// THE SALE IS THE ONLY SCREEN LOADED AT OPEN, since 2026-12-28 (v0.23.1). That day «Mj» (277
// clients) saw «Por cobrar $0,00» in production: v0.23.0 asked for the sale, Inicio, Clientes,
// Catálogo and Reportes in the background at open and again after every save, each reading every
// client's balance at once, and the database cut them at its 8-second limit. The owner's decision,
// with that case and its cost in front of him: «el único que carga el flujo completo al abrir el app
// es el flujo de "Ventas"». His rule of 2026-12-22 for the sale («debes cargar el flujo completo al
// abrir la aplicación y mantenerlo hasta cerrarla») stands.
//
// This displaces his rule of 2026-12-27 for the other tabs («deben cargarse al abrir el app y
// mantenerse durante la sesión»), and he decided it knowing so. Its reason was speed: measured that
// day in DEV at 375 px with 300 ms added, each tab took 1.6 to 5.6 s with the loading screen.
// That is now the price of each tab's FIRST visit in a session.
export const SALE_ROUTE = "/ventas/nueva";

// THE TABS KEPT AFTER THEIR FIRST VISIT: loaded when opened, kept for the session from then on
// (asked again once, in the background, when the shopkeeper leaves them; the copy a visit leaves
// lives 0 s), and kept up to date by LiveSync. Owner, 2026-12-28: Catálogo «Same as Clientes».
// After a save drops them they are NOT loaded again by themselves: the next visit loads them, with
// its loading screen (owner, the same day, «Loads when she opens it»).
export const KEPT_AFTER_VISIT = ["/dashboard", "/clients", "/productos", "/reportes"] as const;
