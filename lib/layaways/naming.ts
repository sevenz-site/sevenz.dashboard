// THE LAYAWAY'S NAME, BY COUNTRY (CT-186, owner's decision D2 of 2026-11-30): «Apartado» in
// Venezuela, «Plan separe» in Colombia; `layaway` in the database and in code. Every screen
// takes its words from here, so a Colombian business never reads «apartar» on one screen and
// «separar» on the next (frame 24 of `2424:23647`: «Plan separe», «Separar», «al separar»).

export type LayawayWords = {
  noun: string; // «Apartado» / «Plan separe»
  lower: string; // «apartado» / «plan separe»
  verb: string; // «Apartar» / «Separar»
  gerund: string; // «apartando» / «separando»
  // «Apartados» / «Planes separe»: the title of the list, the section of the profile and the card
  // of Inicio (stage 5). No Colombian frame draws the plural; this one is ours.
  plural: string;
};

export function layawayWords(country: string | null | undefined): LayawayWords {
  return country === "CO"
    ? { noun: "Plan separe", lower: "plan separe", verb: "Separar", gerund: "separando", plural: "Planes separe" }
    : { noun: "Apartado", lower: "apartado", verb: "Apartar", gerund: "apartando", plural: "Apartados" };
}

// THE TITLE OF A LAYAWAY'S DELIVERY in the history and in its detail, both views: «Apartado
// entregado» / «Plan separe entregado». Owner's decision of 2026-12-08 («Su propio título en el
// historial»): until then the delivery read «De contado», like any paid sale, and the client
// could not tell the shoes he set aside in October from a sale of today. A delivery that left
// part unpaid as a fiado (frame 9) is still a «Fiado» row: that row is a debt.
export function layawayDeliveredLabel(country: string | null | undefined): string {
  return `${layawayWords(country).noun} entregado`;
}
