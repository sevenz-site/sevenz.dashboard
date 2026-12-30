import { formatPriceAmount } from "@/lib/products/price";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { dayInZone } from "@/lib/format";

// WHAT HE OWES A SUPPLIER, as every screen and the assistant say it (MS-58, V9 and V16). One place,
// so Proveedores' badge, the supplier's «Le debes» and the chat's answer cannot say different
// figures (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un componente»).

export type DeudaConProveedor = {
  id: string;
  saleId: string;
  supplierKey: string;
  supplierName: string;
  productName: string | null;
  currency: "USD" | "EUR" | "COP";
  amount: number;
  paidAt: string | null;
  /** When the sale was made: what «Venta de hoy» / «Venta del 27 dic 2026» says. */
  saleAt: string;
  /** «Ver venta», with the way back to the supplier. */
  href: string;
};

export type TotalDeDeuda = { currency: DeudaConProveedor["currency"]; amount: number };

const ORDEN: DeudaConProveedor["currency"][] = ["USD", "EUR", "COP"];

/**
 * What is still owed, per book. Dollars and euros are two books and are NEVER summed (the rule of
 * the whole app): «$80,00 y €20,00».
 */
export function totalesPendientes(deudas: DeudaConProveedor[]): TotalDeDeuda[] {
  const por = new Map<DeudaConProveedor["currency"], number>();
  for (const d of deudas) if (!d.paidAt) por.set(d.currency, (por.get(d.currency) ?? 0) + d.amount);
  return ORDEN.filter((c) => (por.get(c) ?? 0) > 0).map((c) => ({ currency: c, amount: Math.round(por.get(c)! * 10000) / 10000 }));
}

export function textoDeDeuda(totales: TotalDeDeuda[], usdEur: UsdEurDecimals): string {
  const partes = totales.map((t) => formatPriceAmount(t.amount, t.currency, usdEur));
  return partes.length <= 1 ? (partes[0] ?? "") : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

/** «30 dic 2026», the frames' short date, in the business's zone. */
export function fechaCorta(iso: string, zona: string): string {
  const [y, m, d] = dayInZone(iso, zona).split("-").map(Number);
  const mes = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][m - 1];
  return `${d} ${mes} ${y}`;
}

const esDeHoy = (d: DeudaConProveedor, zona: string, ahora: Date) => dayInZone(ahora.toISOString(), zona) === dayInZone(d.saleAt, zona);

/** «Venta de hoy, 30 dic 2026» or «Venta del 27 dic 2026» (frame V9 · Leonardo). */
export function deQueVenta(d: DeudaConProveedor, zona: string, ahora: Date = new Date()): string {
  return esDeHoy(d, zona, ahora) ? `Venta de hoy, ${fechaCorta(d.saleAt, zona)}` : `Venta del ${fechaCorta(d.saleAt, zona)}`;
}

/** «la venta de hoy» or «la venta del 27 dic 2026», inside a sentence (the «Marcar pagado» sheet). */
export function laVenta(d: DeudaConProveedor, zona: string, ahora: Date = new Date()): string {
  return esDeHoy(d, zona, ahora) ? "la venta de hoy" : `la venta del ${fechaCorta(d.saleAt, zona)}`;
}
