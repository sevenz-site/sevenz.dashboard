// A client's email: optional, typed by the shopkeeper or by the customer in the cart.
//
// Owner's request of 2026-12-11: «Formulario "Quién hace el pedido" y agregar nuevo cliente
// agregar input "Correo", en ambos como opcional». Asked the same day where it shows up
// afterwards, he chose «En la ficha y en Editar»: the client's ficha lists it under the
// address and «Editar cliente» can change it.
//
// ONE FUNCTION FOR EVERY DOOR. The cart, «Nuevo cliente», the client step of a sale, the
// client step of an order and «Editar cliente» all go through `normalizeClientEmail`, so a
// value one of them accepts is never refused by another. The database repeats the same
// check (migration 263), and this regex is deliberately no stricter than that one: if this
// side accepted something the check refused, the save would fail with a constraint name.
//
// WHY SO LOOSE. It only has to catch a slip — a missing «@», a space, a comma typed for a
// dot. Proving an address exists would need a confirmation email, and nothing is sent to it
// yet. Refusing a real but unusual address would lose a sale over a field that is optional.

export const CLIENT_EMAIL_MAX = 254;

const SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type ClientEmailResult = { ok: true; email: string | null } | { ok: false; error: string };

export function normalizeClientEmail(raw: unknown): ClientEmailResult {
  const email = String(raw ?? "").trim().toLowerCase();
  // Empty is not an error: the field is optional everywhere.
  if (email === "") return { ok: true, email: null };
  if (email.length > CLIENT_EMAIL_MAX || !SHAPE.test(email)) {
    return { ok: false, error: "Revisa el correo: debe verse como nombre@correo.com." };
  }
  return { ok: true, email };
}
