import { dayLabel } from "@/lib/promotions/rules";

// A PRODUCT CREATED WHILE A CAMPAIGN IS ON (CT-184). Owner's request of 2026-11-28: «al agregar
// un producto nuevo durante una campaña de descuento activa, el producto hereda automáticamente
// el descuento, pero podría haber el caso que no debería ser así». Frames 32 to 37 of section
// 2337:21041, approved that day («aprobados»), and his answers to the edges put to him:
//
//   · A campaign with «Todos los productos»: the new product would inherit it, so the checkbox
//     comes ticked. Unticked, the product is added to that group's exclusions.
//   · A campaign with chosen groups only: the product would inherit nothing, so the checkbox
//     comes unticked («Casilla desmarcada»). Ticked, the product joins a group: the only one,
//     or the one picked when there are several (frame 34b, our proposal, approved).
//   · A SCHEDULED campaign counts too («También la casilla»): the product would enter it the
//     day it starts. One checkbox per campaign.
//   · A different wholesale % is named («Los dos %»).
//
// The quick sheet (Nueva venta, the scanner) and «Crear producto» draw the same block from
// these functions. The server applies the choice in `createProduct`, together with the product.

export type NewProductPromoGroup = {
  groupId: string;
  percent: number;
  wholesalePercent: number | null; // null = the retail %
  names: string[]; // a few products of a chosen group, for the radio's text
  count: number;
};

export type NewProductPromo = {
  id: string;
  name: string;
  // Set when the campaign has not started yet: «(desde el 15 dic)».
  startsOn: string | null;
  // The «Todos los productos» group, when there is one.
  all: NewProductPromoGroup | null;
  // The chosen groups (only read when there is no «all» group).
  chosen: NewProductPromoGroup[];
  // Whether it reaches the owner's direct sale (migration 232), for the quick sheet's total.
  saleApplies: boolean;
};

export type NewProductPromoChoice = { promotionId: string; apply: boolean; groupId: string | null };

/** What each campaign does by default: inherit «Todos», stay out of chosen groups. */
export function defaultChoices(promos: readonly NewProductPromo[]): NewProductPromoChoice[] {
  return promos.map((p) => ({
    promotionId: p.id,
    apply: p.all != null,
    groupId: p.all ? p.all.groupId : (p.chosen[0]?.groupId ?? null),
  }));
}

function pcts(g: NewProductPromoGroup, withWholesale: boolean): string {
  const w = g.wholesalePercent;
  if (!withWholesale || w == null || w === g.percent) return `${g.percent}% de descuento`;
  if (w === 0) return `${g.percent}% al detal, sin rebaja al mayor,`;
  return `${g.percent}% al detal y ${w}% al mayor`;
}

/** The group a choice lands in, or null when it applies nothing. */
export function groupOf(p: NewProductPromo, c: NewProductPromoChoice | undefined): NewProductPromoGroup | null {
  if (!c?.apply) return null;
  return p.all ?? p.chosen.find((g) => g.groupId === c.groupId) ?? p.chosen[0] ?? null;
}

/** The checkbox's label (frames 32 to 35): «Aplicar 30% de descuento de la campaña Black Friday». */
export function promoCheckboxLabel(p: NewProductPromo, withWholesale: boolean): string {
  const since = p.startsOn ? ` (desde el ${dayLabel(p.startsOn)})` : "";
  const g = p.all ?? (p.chosen.length === 1 ? p.chosen[0] : null);
  if (!g) return `Aplicar descuento de la campaña ${p.name}${since}`;
  return `Aplicar ${pcts(g, withWholesale)} de la campaña ${p.name}${since}`;
}

/** The help line under it. */
export function promoCheckboxHelp(p: NewProductPromo): string {
  if (p.all) return p.startsOn ? "Empieza después: el producto entraría en ella ese día." : "Desmárcala si este producto no entra en la promoción.";
  if (p.chosen.length === 1) return `Márcala para sumarlo al grupo del ${p.chosen[0].percent}%.`;
  return "Elige con qué porcentaje entra.";
}

/** A chosen group's radio (frame 34b): «30% · Aceite vegetal 1 L, Harina de maíz 1 kg y 1 más». */
export function groupRadioLabel(g: NewProductPromoGroup, withWholesale: boolean): string {
  const shown = g.names.slice(0, 2);
  const more = g.count - shown.length;
  const list = shown.length === 0 ? "" : more > 0 ? `${shown.join(", ")} y ${more} más` : shown.length === 2 ? `${shown[0]} y ${shown[1]}` : shown[0];
  const w = g.wholesalePercent;
  const head = withWholesale && w != null && w !== g.percent ? `${g.percent}% al detal y ${w}% al mayor` : `${g.percent}%`;
  return list ? `${head} · ${list}` : head;
}

/** The «Promoción» row of «Crear producto» 4/4 (frame 36). One line per campaign. */
export function verifyLine(p: NewProductPromo, c: NewProductPromoChoice | undefined, withWholesale: boolean): string {
  const g = groupOf(p, c);
  if (!g) return `No entra en ${p.name}`;
  const w = g.wholesalePercent;
  const head = withWholesale && w != null && w !== g.percent ? `${g.percent}% al detal y ${w}% al mayor` : `${g.percent}%`;
  return `${head} de ${p.name}`;
}
