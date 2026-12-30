import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import type { PriceCurrency } from "@/lib/products/price";
import type { ProductPrefill } from "@/components/dashboard/producto-flujo";
import { cuentas, sinNombrar } from "@/lib/sales-chat/card";
import { leerBorrador, librosYTasas } from "@/lib/sales-chat/card-server";
import { firmarRutas } from "@/lib/sales-chat/assistant";

// V6 «CREAR PRODUCTO» (frame `2874:42986`, built 2026-12-29): what the product's form opens with,
// read from the card of the sale. The frame's note: «abre el formulario del producto ya cargado
// desde la foto, igual que "Crear con AI" (nombre, descripción y foto; precio y costo si la foto
// los trae)». Here also what the chat said: price, cost and supplier.
//
// THE DRAFT IS READ THROUGH THE OWNER'S OWN SESSION (`my_sales_chat_draft` returns only his unused
// drafts), so an id typed in the address gets nothing. A line already named (the product was
// created and the phone's back button reached the form again) gets nothing either: the page goes
// back to the chat instead of offering to create it twice.
//
// THE PHOTO is the card's product photo when the sale has one product: with several, nothing says
// which photo is which, and a wrong photo on a product is worse than none. It is signed here for
// a few minutes; the form copies it into the product's own bucket, as «Crear con AI» does, because
// the chat's photos are deleted by the nightly cleanup once nothing points to them.

export type FormularioDesdeLaVenta = {
  prefill: Omit<ProductPrefill, "photoPath">;
  currency: PriceCurrency;
  photoUrl: string | null;
  // The line's units: the chat's quick sheet starts «¿Cuántas unidades compra?» with them.
  cantidad: number;
  /** V9: the line was brought from a colleague (its sale does not discount the inventory). */
  deOtroLado: boolean;
};

export async function formularioDesdeLaVenta(
  supabase: SupabaseClient,
  ownerId: string,
  draftId: string,
  linea: number,
): Promise<FormularioDesdeLaVenta | null> {
  if (!/^[0-9a-f-]{36}$/i.test(draftId) || !Number.isInteger(linea) || linea < 0 || linea > 60) return null;
  const b = await leerBorrador(supabase, draftId);
  const t = b?.tarjeta;
  const l = t?.lineas[linea];
  if (!t || !l || !sinNombrar(l) || !l.dicho?.trim()) return null;

  const [usdEur, libros] = await Promise.all([ownerUsdEurDecimals(supabase, ownerId), librosYTasas(supabase, ownerId)]);
  const costo = cuentas(t, usdEur, libros.rates).lineas[linea]?.costo ?? null;
  const foto = t.lineas.length === 1 ? t.fotos.find((f) => f.kind === "producto") : undefined;
  const firmadas = foto ? await firmarRutas(ownerId, [foto.path]) : {};

  return {
    prefill: {
      name: l.dicho.trim().slice(0, 120),
      stock: null,
      price: l.precio,
      cost: costo,
      costCurrency: costo != null ? t.moneda : null,
      supplier: l.proveedor?.trim() || null,
      description: l.descripcion?.trim() || null,
    },
    currency: t.moneda,
    photoUrl: foto ? (firmadas[foto.path] ?? null) : null,
    cantidad: l.cantidad > 0 ? l.cantidad : 1,
    deOtroLado: Boolean(l.deOtroLado),
  };
}
