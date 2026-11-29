import { dayLabel } from "@/lib/promotions/rules";

// A PRODUCT CREATED WHILE A CAMPAIGN IS ON (CT-184). Owner's request of 2026-11-28: «al agregar
// un producto nuevo durante una campaña de descuento activa, el producto hereda automáticamente
// el descuento, pero podría haber el caso que no debería ser así». Frames 32 to 37 of section
// 2337:21041, approved that day («aprobados»), and his answers to the edges put to him:
//
//   · A campaign with «Todos los productos»: the new product would inherit it, so the checkbox
//     comes ticked. Unticked, the product is added to that group's exclusions. If the campaign
//     also has chosen groups, ticked lists them all with «Todos» first and picked by default
//     (frames 44 to 49, approved 2026-11-29): the product may go to a specific group instead.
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
  // ONLY WHEN EDITING an existing product (frames 38 to 43, approved by the owner on
  // 2026-11-29): what the product is in this campaign TODAY. `own` is the chosen group that
  // includes it, which wins over «Todos» (`promotion_percent`, migration 228); `soleIn` is that
  // group's id when the product is its only one (frame 40b).
  current?: { apply: boolean; groupId: string | null; own: NewProductPromoGroup | null; soleIn: string | null };
};

export type NewProductPromoChoice = { promotionId: string; apply: boolean; groupId: string | null };

/**
 * What the checkbox starts with. Creating, the defaults above; editing, what the product is
 * today -- never the creation defaults, or opening an excluded product and saving untouched
 * would put it back in the campaign without anybody deciding it.
 */
export function initialChoices(promos: readonly NewProductPromo[]): NewProductPromoChoice[] {
  return promos.map((p) => (p.current ? { promotionId: p.id, apply: p.current.apply, groupId: p.current.groupId } : defaultChoices([p])[0]));
}

/**
 * Only what the owner changed, when editing. Untouched campaigns are not sent, so a save never
 * rewrites a campaign the owner did not touch (and never races an edit of the promotion made
 * meanwhile in another tab).
 */
export function changedChoices(promos: readonly NewProductPromo[], choices: readonly NewProductPromoChoice[]): NewProductPromoChoice[] {
  return choices.filter((c) => {
    const cur = promos.find((p) => p.id === c.promotionId)?.current;
    if (!cur) return false;
    if (c.apply !== cur.apply) return true;
    // Moving between groups counts too, «Todos» included (frames 44 to 49, 2026-11-29).
    return c.apply && c.groupId !== cur.groupId;
  });
}

/**
 * The groups the owner can pick from when ticking a campaign: «Todos» first, then the chosen
 * ones. More than one means a choice (frames 34b and, with «Todos», 44 to 49 -- owner's request
 * of 2026-11-29: «debería mostrar todos los grupos de descuento pertenecientes a esa campaña y
 * que el dueño decida si agregarlo al descuento de todos o a un grupo de descuento específico»,
 * when creating as well, «También al crear»).
 */
export function groupOptions(p: NewProductPromo): NewProductPromoGroup[] {
  return [...(p.all ? [p.all] : []), ...p.chosen];
}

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
  const options = groupOptions(p);
  return options.find((g) => g.groupId === c.groupId) ?? p.current?.own ?? options[0] ?? null;
}

// The group whose % the checkbox names: the only option there is, or none when there is a
// choice to make (then the label is generic and the radios carry the %).
function labelGroup(p: NewProductPromo): NewProductPromoGroup | null {
  const options = groupOptions(p);
  return options.length === 1 ? options[0] : null;
}

/** The checkbox's label (frames 32 to 35, 38 to 43 and 44 to 49): «Aplicar 30% de descuento de la campaña Black Friday». */
export function promoCheckboxLabel(p: NewProductPromo, withWholesale: boolean): string {
  const since = p.startsOn ? ` (desde el ${dayLabel(p.startsOn)})` : "";
  const g = labelGroup(p);
  if (!g) return `Aplicar descuento de la campaña ${p.name}${since}`;
  return `Aplicar ${pcts(g, withWholesale)} de la campaña ${p.name}${since}`;
}

/**
 * The help line under it. Editing (frames 38 to 40b and 46 to 49), it follows the box's state;
 * the texts of 39, 40 and 40b were proposed by us and approved with the frames on 2026-11-29.
 */
export function promoCheckboxHelp(p: NewProductPromo, c?: NewProductPromoChoice): string {
  const several = groupOptions(p).length > 1;
  if (p.current && c) {
    // Frames 40b and 47: leaving the group it is the only product of -- unticked or moved to
    // another group. The owner chose on 2026-11-29 to let the group go empty («Dejar el grupo
    // vacío»); this says so before saving.
    const sole = p.current.soleIn ? (p.chosen.find((g) => g.groupId === p.current?.soleIn) ?? p.current.own) : null;
    if (sole && (!c.apply || c.groupId !== sole.groupId)) {
      return `Es el único producto del grupo del ${sole.percent}%. Si lo sacas, el grupo queda vacío y no rebaja nada hasta que le agregues productos desde la promoción.`;
    }
    if (several) return "Elige con qué porcentaje entra.";
    if (p.all) return c.apply ? "Desmárcala si este producto no entra en la promoción." : "Está fuera de la promoción. Márcala para que entre.";
    const g = labelGroup(p);
    if (g) return c.apply ? `Desmárcala para sacarlo del grupo del ${g.percent}%.` : `Márcala para sumarlo al grupo del ${g.percent}%.`;
    return "Elige con qué porcentaje entra.";
  }
  if (several) return "Elige con qué porcentaje entra.";
  if (p.all) return p.startsOn ? "Empieza después: el producto entraría en ella ese día." : "Desmárcala si este producto no entra en la promoción.";
  if (p.chosen.length === 1) return `Márcala para sumarlo al grupo del ${p.chosen[0].percent}%.`;
  return "Elige con qué porcentaje entra.";
}

/**
 * A group's radio (frames 34b and 44): «30% · Aceite vegetal 1 L, Harina de maíz 1 kg y 1 más»,
 * and «20% · Todos los productos» for the «Todos» group (`isAll`).
 */
export function groupRadioLabel(g: NewProductPromoGroup, withWholesale: boolean, isAll = false): string {
  const shown = g.names.slice(0, 2);
  const more = g.count - shown.length;
  const list = isAll
    ? "Todos los productos"
    : shown.length === 0
      ? ""
      : more > 0
        ? `${shown.join(", ")} y ${more} más`
        : shown.length === 2
          ? `${shown[0]} y ${shown[1]}`
          : shown[0];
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
