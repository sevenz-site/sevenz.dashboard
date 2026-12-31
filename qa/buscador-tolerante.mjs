// Pure-logic check for the forgiving product search (lib/search/forgiving.ts). No database,
// no network. The owner's request of 2026-12-17: the sale's product search had to forgive
// typos, spelling slips and word order. Each row says what a shopkeeper types and which
// product must (or must not) come first.
import { forgivingFilter, forgivingScore, forgivingSearch } from "../lib/search/forgiving.ts";

const CATALOGUE = [
  "Aceite de oliva 500 ml",
  "Aceite vegetal 1 L",
  "Arroz blanco 1 kg",
  "Azúcar 1 kg",
  "Café molido 250 g",
  "Detergente en polvo 1 kg",
  "Harina de maíz 1 kg",
  "Harina P.A.N. 1kg",
  "Huevo",
  "Jabón de baño",
  "Leche en polvo 400 g",
  "Lechuga",
  "Margarina 500 g",
  "Pasta larga 500 g",
  "Queso blanco 1 kg",
  "Refresco 2 L",
  "Sal fina 1 kg",
  "Salsa de tomate",
  "Galletas de soda",
  "Vinagre",
  "Cebolla",
  "Vans Hilary",
  "Abono orgánico",
];

// [typed, first result expected (or null for none), why]
const FIRST = [
  ["arroz", "Arroz blanco 1 kg", "the old exact rule still works"],
  ["azucar", "Azúcar 1 kg", "without the accent, as before"],
  ["arros", "Arroz blanco 1 kg", "z written as s"],
  ["vans jilary", "Vans Hilary", "a borrowed name's h said as j (MS-58, V15)"],
  ["asucar", "Azúcar 1 kg", "z written as s, no accent"],
  ["aseite", "Aceite de oliva 500 ml", "c written as s"],
  ["aciete", "Aceite de oliva 500 ml", "two letters swapped"],
  ["arina pan", "Harina P.A.N. 1kg", "silent h left out, P.A.N. without dots"],
  ["harina pan", "Harina P.A.N. 1kg", "the dots of P.A.N. are not needed"],
  ["aceite oliva", "Aceite de oliva 500 ml", "the little word «de» is skipped"],
  ["oliva aceite", "Aceite de oliva 500 ml", "words in any order"],
  ["huevos", "Huevo", "plural against singular"],
  ["javon", "Jabón de baño", "b written as v"],
  ["detergnte", "Detergente en polvo 1 kg", "a letter missing"],
  ["kafe", "Café molido 250 g", "c written as k"],
  ["galleta", "Galletas de soda", "singular against plural"],
  ["binagre", "Vinagre", "v written as b"],
  ["sebolla", "Cebolla", "ce written as se"],
  ["queso", "Queso blanco 1 kg", "exact"],
  ["keso", "Queso blanco 1 kg", "qu written as k"],
  ["leche", "Leche en polvo 400 g", "the exact match is above the typo neighbour"],
  ["molido", "Café molido 250 g", "a word in the middle of the name, as before"],
  ["xyzw", null, "nothing like it: no results, not a random list"],
];

// [typed, name that must NOT be listed, why]
const NEVER = [
  ["1 kg", "Refresco 2 L", "numbers are never fuzzed"],
  ["2 l", "Arroz blanco 1 kg", "a quantity is not a typo"],
  ["sal", "Pasta larga 500 g", "a 3-letter word is not fuzzed"],
  ["jabon", "Abono orgánico", "the j only stands for an h, it is not dropped (V15)"],
  ["aceite oliva", "Aceite vegetal 1 L", "every typed word must match"],
  ["pa", "Margarina 500 g", "two letters use only the old rule"],
];

let failed = 0;
const report = (pass, line) => {
  if (!pass) failed += 1;
  console.log(`${pass ? "PASS" : "FALLA"}  ${line}`);
};

for (const [typed, expected, why] of FIRST) {
  const got = forgivingSearch(typed, CATALOGUE, (n) => n)[0] ?? null;
  report(got === expected, `«${typed}» → ${got ?? "(nada)"}  · ${why}`);
}
for (const [typed, name, why] of NEVER) {
  const listed = forgivingScore(typed, name) > 0;
  report(!listed, `«${typed}» no trae «${name}»  · ${why}`);
}

// Everything the old search found is still found: substring of the folded name.
const fold = (t) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
let lost = 0;
for (const name of CATALOGUE) {
  const f = fold(name);
  for (let i = 0; i < f.length; i++) {
    for (let j = i + 1; j <= f.length; j++) {
      const q = f.slice(i, j);
      if (q.trim() === "") continue;
      if (forgivingScore(q, name) === 0) lost += 1;
    }
  }
}
report(lost === 0, `todo lo que encontraba la búsqueda anterior se sigue encontrando (${lost} perdidos)`);

// forgivingFilter keeps a list's own order (a price sort, a sales ranking) for what the old
// rule found, and puts typo-only matches after it.
const ordenados = ["Pasta larga 500 g", "Salsa de tomate", "Pasta de dientes", "Pastel"];
const filtrado = forgivingFilter("pasta", ordenados, (n) => n);
report(
  JSON.stringify(filtrado) === JSON.stringify(["Pasta larga 500 g", "Pasta de dientes", "Pastel"]),
  `«pasta» conserva el orden de la lista: ${filtrado.join(" | ")}`,
);
const conTypo = forgivingFilter("jamon", ["Jabón de baño", "Pan de jamón", "Jamón"], (n) => n);
report(
  JSON.stringify(conTypo) === JSON.stringify(["Pan de jamón", "Jamón", "Jabón de baño"]),
  `«jamon»: lo exacto en su orden y el parecido al final: ${conTypo.join(" | ")}`,
);
report(forgivingFilter("", ordenados, (n) => n) === ordenados, "sin texto devuelve la lista tal cual");

const total = FIRST.length + NEVER.length + 4;
console.log(`\n${total - failed}/${total} pasan`);
if (failed > 0) process.exitCode = 1;
