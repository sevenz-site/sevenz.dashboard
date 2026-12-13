// WHERE A PAYMENT («Registrar abono») WAS OPENED FROM, so its back arrow returns there.
//
// CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ» (owner's rule of 2026-12-11). Until that day
// the payment flow knew two doors: the client's ficha (`?desde=cliente`) and the client search
// sheet (anything else). The long-press menu of the client lists (owner's request the same day)
// adds three more: Inicio, Clientes and Malas pagas. Each returns to its own list.
//
// An allow-list, never a path taken from the URL: a back link built from a query string is an
// open redirect if anyone ever uses it without looking.

export const PAYMENT_ORIGINS = ["cliente", "buscar", "inicio", "clientes", "malas_pagas"] as const;
export type PaymentOrigin = (typeof PAYMENT_ORIGINS)[number];

export function paymentOriginFrom(desde: string | undefined): PaymentOrigin {
  return (PAYMENT_ORIGINS as readonly string[]).includes(desde ?? "") ? (desde as PaymentOrigin) : "buscar";
}

// The suffix the flow carries between its own screens (step 1 ⇄ amount), so the arrow still
// knows its way after the first round trip. «buscar» is the default and carries nothing.
export function paymentOriginSuffix(desde: PaymentOrigin): string {
  return desde === "buscar" ? "" : `&desde=${desde}`;
}

export function paymentBack(
  desde: PaymentOrigin,
  client: { id: string; name: string },
): { href: string; label: string } {
  switch (desde) {
    case "cliente":
      return { href: `/clients/${client.id}`, label: `Volver a ${client.name}` };
    case "inicio":
      return { href: "/dashboard", label: "Volver a Inicio" };
    case "clientes":
      return { href: "/clients", label: "Volver a Clientes" };
    case "malas_pagas":
      return { href: "/malas-pagas", label: "Volver a Malas pagas" };
    default:
      // The search sheet itself (owner's request of 2026-10-23: «al seleccionar "atrás" debe
      // llevar a sheet para buscar cliente, no al perfil del cliente»).
      return { href: "/dashboard?nuevo=abono", label: "Buscar otro cliente" };
  }
}
