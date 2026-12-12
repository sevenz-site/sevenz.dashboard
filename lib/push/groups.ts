// THE THREE PUSH SWITCHES (owner's decision of 2026-12-11, «Tres grupos»; frame 3 of the
// Figma section 2636:42150). Shared by the sender, the server actions and the Mi negocio
// screen, so the three can never disagree about which column a group lives in.

export type PushGroup = "summaries" | "orders" | "stock";

export const PUSH_GROUPS: readonly PushGroup[] = ["summaries", "orders", "stock"];

export const PUSH_GROUP_COLUMN: Record<PushGroup, "push_summaries" | "push_orders" | "push_stock"> = {
  summaries: "push_summaries",
  orders: "push_orders",
  stock: "push_stock",
};

// Copy from frame 3, word for word.
export const PUSH_GROUP_COPY: Record<PushGroup, { title: string; description: string }> = {
  summaries: {
    title: "Resumen y cierres",
    description: "Cada mañana, lo que tienes por cobrar. Al final del día, de la semana y del mes, cómo te fue.",
  },
  orders: {
    title: "Pedidos y avisos que no llegaron",
    description: "Al momento: un pedido nuevo de tu catálogo, o un WhatsApp que no le llegó a un cliente.",
  },
  stock: {
    title: "Productos agotados y libreta",
    description: "Una vez al día, los productos que se agotaron. Y cuando tu libreta termina de procesarse.",
  },
};

export function isPushGroup(value: unknown): value is PushGroup {
  return value === "summaries" || value === "orders" || value === "stock";
}
