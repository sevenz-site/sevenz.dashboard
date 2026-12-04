// THE LAYAWAY'S NAME, BY COUNTRY (CT-186, owner's decision D2 of 2026-11-30): «Apartado» in
// Venezuela, «Plan separe» in Colombia; `layaway` in the database and in code. Every screen
// takes its words from here, so a Colombian business never reads «apartar» on one screen and
// «separar» on the next (frame 24 of `2424:23647`: «Plan separe», «Separar», «al separar»).

export type LayawayWords = {
  noun: string; // «Apartado» / «Plan separe»
  lower: string; // «apartado» / «plan separe»
  verb: string; // «Apartar» / «Separar»
  gerund: string; // «apartando» / «separando»
};

export function layawayWords(country: string | null | undefined): LayawayWords {
  return country === "CO"
    ? { noun: "Plan separe", lower: "plan separe", verb: "Separar", gerund: "separando" }
    : { noun: "Apartado", lower: "apartado", verb: "Apartar", gerund: "apartando" };
}
