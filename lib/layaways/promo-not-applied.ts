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
  // The order item and how many units she ordered (migration 298). Null when the payload predates
  // it; then every line of the item keeps the note, as before.
  itemId: string | null;
  quantity: number | null;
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

// ONLY ON THE UNITS SHE ORDERED. Owner's decision of 2026-12-27: María orders 2 socks at $5,00, the
// shopkeeper raises them to 3, and `registrarVenta` splits the line into the 2 ordered and the 1
// added, both with the same order item. With the note on both, the added sock said «Lo pediste a
// $5,00», which she never did. His answer: «Solo en lo pedido».
//
// Returns the ids of the lines that may carry the note: one per order item. The halves are written
// in one transaction, so their order says nothing; what does is that the ordered half always holds
// exactly the ordered quantity (`registrarVenta`: `Math.min(linea.quantity, sellada.quantity)` on
// a raise). If none matches -- the shopkeeper lowered the quantity, so there is a single line --
// the first line of the item keeps it. Two halves with the same quantity (2 ordered, raised to 4)
// are the same row on screen, so either one is right.
export function linesWithOrderedNote<
  T extends { id: string; quantity: number; ordered?: OrderedLine | null },
>(lines: T[]): Set<string> {
  const holders = new Set<string>();
  const byItem = new Map<string, T[]>();
  for (const l of lines) {
    const item = l.ordered?.itemId;
    if (!item) {
      if (l.ordered) holders.add(l.id);
      continue;
    }
    byItem.set(item, [...(byItem.get(item) ?? []), l]);
  }
  for (const group of byItem.values()) {
    const exact = group.find((l) => l.ordered?.quantity != null && l.quantity === l.ordered.quantity);
    holders.add((exact ?? group[0]).id);
  }
  return holders;
}

// THE ORDERED UNITS FIRST. Owner's decision of 2026-12-27 («Lo pedido arriba»): the halves of a
// split line came out in random order (same transaction, random ids), so the sock María never
// ordered could sit above the two she did, with the note below them. Within each ordered item the
// line holding the note goes first and the added units right after; every other line keeps its
// place. Display only: the stored order and everything else that lists the lines are untouched.
export function orderedUnitsFirst<
  T extends { id: string; quantity: number; ordered?: OrderedLine | null },
>(lines: T[]): T[] {
  const holders = linesWithOrderedNote(lines);
  const out: T[] = [];
  const done = new Set<string>();
  for (const l of lines) {
    const item = l.ordered?.itemId;
    if (!item) {
      out.push(l);
      continue;
    }
    if (done.has(item)) continue;
    done.add(item);
    const group = lines.filter((x) => x.ordered?.itemId === item);
    out.push(...group.filter((x) => holders.has(x.id)), ...group.filter((x) => !holders.has(x.id)));
  }
  return out;
}
