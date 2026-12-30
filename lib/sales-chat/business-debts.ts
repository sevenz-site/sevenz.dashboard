import type { UsdEurDecimals } from "@/lib/money/decimals";
import { formatPriceAmount } from "@/lib/products/price";
import { forgivingSearch } from "@/lib/search/forgiving";
import { dayInZone } from "@/lib/format";
import { fechaCorta, textoDeDeuda, totalesPendientes, type DeudaConProveedor } from "@/lib/suppliers/debt";

// V16 (frame `2874:43442`, D86): «¿cuánto le debo a Leonardo?». What HE owes his suppliers, from the
// debts he said at a sale («Le debo $40,00», V9). The same figures Proveedores shows, from the same
// functions (`lib/suppliers/debt.ts`), so the chat and the screen cannot disagree.

const MAX_FILAS = 8;

type Proveedor = { key: string; name: string; deudas: DeudaConProveedor[] };

function porProveedor(deudas: DeudaConProveedor[]): Proveedor[] {
  const por = new Map<string, Proveedor>();
  for (const d of deudas) {
    if (d.paidAt) continue;
    const p = por.get(d.supplierKey) ?? { key: d.supplierKey, name: d.supplierName, deudas: [] };
    p.deudas.push(d);
    por.set(d.supplierKey, p);
  }
  return [...por.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** The supplier a question names, among those he owes; `null` when none is named. */
export function proveedoresNombrados(deudas: DeudaConProveedor[], nombre: string | null): Proveedor[] | null {
  if (!nombre?.trim()) return null;
  return forgivingSearch(nombre.trim(), porProveedor(deudas), (p) => p.name);
}

/** «hoy» or «27 dic», as the frame lists them. */
function cuando(d: DeudaConProveedor, zona: string, ahora: Date): string {
  if (dayInZone(ahora.toISOString(), zona) === dayInZone(d.saleAt, zona)) return "hoy";
  return fechaCorta(d.saleAt, zona).replace(/ \d{4}$/, "");
}

export function supplierDebtAnswer(deudas: DeudaConProveedor[], nombre: string | null, usdEur: UsdEurDecimals, zona: string, ahora: Date): string {
  const todos = porProveedor(deudas);
  const nombrados = proveedoresNombrados(deudas, nombre);
  if (nombrados) {
    if (!nombrados.length) return `No le debes nada a «${nombre!.trim()}». Lo que le debes a un proveedor sale cuando guardas una venta con «Le debo».`;
    if (nombrados.length > 1) {
      const filas = nombrados.slice(0, MAX_FILAS).map((p) => `• ${p.name}: ${textoDeDeuda(totalesPendientes(p.deudas), usdEur)}.`);
      return `Le debes a ${nombrados.length} proveedores con «${nombre!.trim()}» en el nombre:\n${filas.join("\n")}`;
    }
    const p = nombrados[0];
    const ventas = new Set(p.deudas.map((d) => d.saleId)).size;
    const filas = p.deudas
      .slice(0, MAX_FILAS)
      .map((d) => `• ${d.productName ?? "Producto"}, ${cuando(d, zona, ahora)}: ${formatPriceAmount(d.amount, d.currency, usdEur)}.`);
    const mas = p.deudas.length > MAX_FILAS ? `\nY ${p.deudas.length - MAX_FILAS} más, en Proveedores.` : "";
    return `Le debes ${textoDeDeuda(totalesPendientes(p.deudas), usdEur)} a ${p.name}, de ${ventas === 1 ? "1 venta" : `${ventas} ventas`}:\n${filas.join("\n")}${mas}`;
  }
  if (!todos.length) return "No le debes nada a ningún proveedor. Lo que le debes a un proveedor sale cuando guardas una venta con «Le debo».";
  const filas = todos.slice(0, MAX_FILAS).map((p) => `• ${p.name}: ${textoDeDeuda(totalesPendientes(p.deudas), usdEur)}.`);
  const mas = todos.length > MAX_FILAS ? `\nY ${todos.length - MAX_FILAS} más, en Proveedores.` : "";
  return `Le debes a ${todos.length === 1 ? "1 proveedor" : `${todos.length} proveedores`}:\n${filas.join("\n")}${mas}`;
}
