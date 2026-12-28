// THE SCREENS THE APP LOADS AT OPEN AND KEEPS FOR THE SESSION.
//
// Owner's request of 2026-12-27: «el resto del app es lenta (…) los elementos dinámicos como montos,
// usuarios y sus datos deben cargarse al abrir el app y mantenerse durante la sesión sin reiniciarse
// al salir de la página respectiva». Measured in DEV that day at 375 px with 300 ms of added latency:
// each tab took 1.6 to 5.6 s with the skeleton, on every visit; prefetched and kept, 37 to 143 ms.
//
// THE ORDER IS THE ORDER THEY ARE ASKED FOR. The sale first (it was already loaded at open, rule
// «LA BÚSQUEDA DE PRODUCTOS SE HACE EN EL TELÉFONO»), then the bottom bar's tabs, and Reportes LAST:
// its server render took 4 to 10 s in that measurement, and asked first it held the line while the
// light tabs waited behind it.
export const SALE_ROUTE = "/ventas/nueva";
//
// REPORTES IS NO LONGER ONE OF THEM, since 2026-12-28 (v0.23.1). That day «Mj» (277 clients) saw
// «Por cobrar $0,00» in production: Inicio, Clientes, the sale and Reportes were asked for at
// open and again after every save, each reading every client's balance at the same moment, and
// the database cut them at its 8-second limit. The owner chose, with that case in front of him:
// after a sale only Inicio and Clientes load by themselves, one after the other, and Reportes
// loads when it is opened, as in v0.22.0. Its first visit shows the loading screen again.
export const SESSION_TABS = [SALE_ROUTE, "/dashboard", "/clients", "/productos"] as const;

// THE TABS LOADED AGAIN BY THEMSELVES AFTER A SAVE DROPS THEM: Inicio and Clientes only (owner,
// 2026-12-28, «Only Inicio and Clientes»). Catálogo is loaded at open and when the app comes
// back to the screen, not after every save.
export const REFILL_TABS = ["/dashboard", "/clients"] as const;
