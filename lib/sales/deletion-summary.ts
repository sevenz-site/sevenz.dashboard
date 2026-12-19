import type { SupabaseClient } from "@supabase/supabase-js";

// WHAT «ELIMINAR VENTA» TAKES WITH IT, in the words of its confirmation.
//
// ONE FUNCTION FOR THE TWO SCREENS that delete a sale: the cash sale's detail and, since
// 2026-12-19, the detail of a fiado born in a sale. Written twice, the cash screen already said
// «Fiado de» of something that had been paid with saldo a favor, and never asked about the abonos.
//
// `format` comes from the caller because the money format depends on the business and the book.
export type SaleDeletionSummary = {
  // «Cobro de contado de $10,56», «Fiado de $21,84»: one line per thing that goes.
  items: string[];
  // HOW MANY ABONOS POINT AT ITS FIADOS. Above zero the dialog asks whether they go too
  // (owner's decision of 2026-10-23, see `deleteMovement`). Counted by code: one abono split over
  // the two fiados of a sale in two currencies is one abono to the shopkeeper.
  payments: number;
};

export async function saleDeletionSummary(
  supabase: SupabaseClient,
  { saleId, clientId }: { saleId: string; clientId: string },
  format: (amount: number, currency: string | null) => string,
): Promise<SaleDeletionSummary> {
  const [{ data: collected }, { data: charges }] = await Promise.all([
    supabase.from("sale_payments").select("amount, currency").eq("sale_id", saleId),
    supabase
      .from("movements")
      .select("id, amount, currency, paid_with_credit")
      .eq("sale_id", saleId)
      .eq("type", "charge")
      .is("deleted_at", null),
  ]);

  const byCurrency = new Map<string | null, number>();
  for (const p of collected ?? []) {
    const key = (p.currency as string | null) ?? null;
    byCurrency.set(key, (byCurrency.get(key) ?? 0) + Number(p.amount));
  }

  let payments = 0;
  const chargeIds = (charges ?? []).map((c) => c.id as string);
  if (chargeIds.length > 0) {
    const { data: directed } = await supabase
      .from("movements")
      .select("id, transaction_code")
      .in("applies_to_movement_id", chargeIds)
      .eq("client_id", clientId)
      .eq("type", "payment")
      .is("deleted_at", null);
    payments = new Set((directed ?? []).map((d) => (d.transaction_code as string | null) ?? (d.id as string))).size;
  }

  return {
    items: [
      ...[...byCurrency].map(([c, total]) => `Cobro de contado de ${format(total, c)}`),
      ...(charges ?? []).map((c) => {
        const figure = format(Number(c.amount), (c.currency as string | null) ?? null);
        return c.paid_with_credit ? `Pagado con saldo a favor: ${figure}` : `Fiado de ${figure}`;
      }),
    ],
    payments,
  };
}
