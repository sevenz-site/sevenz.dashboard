// THE DISCOUNT THE CUSTOMER ORDERED WITH AND THE LAYAWAY DID NOT KEEP.
//
// Owner's decision of 2026-12-27, relayed by the Release session: María orders socks at $5,00 in
// the catalogue (50 % off); the shopkeeper registers the order as a layaway and the promotion has
// «Registro apartado» off, so the line goes at $10,00 with no promotion (`registrarApartado`).
// Without a word, her link said «1 × $10,00» and nothing about the $5 she ordered at. She now sees,
// under the product: «Lo pediste a $5,00 con −50%. La promoción no aplica al apartado.»
//
// ONLY A LAYAWAY THAT COMES FROM A CATALOGUE ORDER. Owner's answer of 2026-12-27 for a direct sale
// with «Ventas en apartado» off: «No, sin nota». There the customer never saw a discounted price
// in writing, and the promotion's channels decide that no discount was given.
//
// THE FIGURES ARE THE ORDER'S, SEALED WHEN IT WAS SENT (`catalog_order_items.unit_price` and
// `promo_percent`), never today's promotion (CLAUDE.md, «UNA CIFRA DEL PASADO NO SE CALCULA CON
// DATOS DE HOY»). So layaways made before this change show the note too: it reads a record, it
// does not reconstruct one.
//
// One decision for both faces: the owner's detail and the customer's link pass the same two
// shapes here, so they cannot disagree in front of the customer.

export type OrderedLine = {
  unitPrice: number;
  promoPercent: number | null;
  currency: string;
};

export type PromoNotApplied = { orderedPrice: number; percent: number };

export function promoNotApplied(
  line: { promoPercent: number | null; currency: string },
  ordered: OrderedLine | null | undefined,
): PromoNotApplied | null {
  // The layaway kept a discount (the promotion reached the layaway): it is drawn as one already.
  if (line.promoPercent) return null;
  if (!ordered || !ordered.promoPercent || !(ordered.promoPercent > 0)) return null;
  // Same item, so the same currency; checked anyway, since a price in another currency would
  // read as a figure nobody gave.
  if (ordered.currency !== line.currency) return null;
  if (!(ordered.unitPrice > 0)) return null;
  return { orderedPrice: ordered.unitPrice, percent: ordered.promoPercent };
}
