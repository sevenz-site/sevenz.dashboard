// The one sentence of a required «Método de pago» left empty (owner's request of 2026-11-26), and
// the scroll that takes the shopkeeper to it: the field can be far above the button he tapped.
export const FALTA_METODO = "Selecciona el método de pago.";

export function mostrarCampoDeMetodo(id: string) {
  mostrarCampo(id);
}

// Any required field left empty, not only the method: the layaway's «Si el cliente cancela» sits
// below the fold too (owner's report of 2026-12-27). Centred, so the sticky footer never covers it.
export function mostrarCampo(id: string) {
  if (typeof document === "undefined") return;
  document.getElementById(id)?.scrollIntoView({ block: "center", behavior: "smooth" });
}
