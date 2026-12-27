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
export const SESSION_TABS = [SALE_ROUTE, "/dashboard", "/clients", "/productos", "/reportes"] as const;
