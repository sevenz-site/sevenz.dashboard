// WHERE THE ASSISTANT WAS OPENED FROM, carried as `?volver=` so its back arrow returns there
// (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»). The same design as `lib/transaction-origin.ts`:
// a fixed table, never a free path.
//
// THE DOORS, counted on 2026-12-28 (MS-58): the floating button on Inicio (D54, D57), the field
// in Reportes (A1, D44), and the «Registrar venta» / «Abrir el asistente» buttons of WhatsApp.
// A WhatsApp button opens the phone straight on this screen with nothing behind it: that door
// falls back to Inicio. That fallback is a product decision still to confirm with the owner
// (the rule says a door from outside the app is asked, not assumed).

export type AssistantOrigin = "inicio" | "reportes";

export function assistantOriginFrom(volver: string | undefined): AssistantOrigin | null {
  return volver === "inicio" || volver === "reportes" ? volver : null;
}

export function assistantBack(origin: AssistantOrigin | null): { href: string; label: string } {
  if (origin === "reportes") return { href: "/reportes", label: "Volver a Reportes" };
  return { href: "/dashboard", label: "Volver a Inicio" };
}
