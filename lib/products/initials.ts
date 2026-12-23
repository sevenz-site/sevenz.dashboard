// THE TWO LETTERS THAT STAND IN FOR A PRODUCT'S PHOTO. Owner's decision of 2026-12-22: «productos
// sin foto muestra las dos primeras iniciales del nombre donde va la foto, ejemplo "Harina maíz"
// "HM"», and its scope, the same day: «En las dos [catálogo y venta], también en las vistas del
// cliente en su perfil donde ve su saldo pendiente y en el catálogo y detalle del producto».
//
// ONE FUNCTION FOR BOTH FACES of the app, so the shopkeeper and his customer see the same two
// letters for the same product (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE
// en un componente»). The drawing is `components/product-initials.tsx`.
//
// The rule, and the edges it has to survive:
// - The first letter or digit of each of the first two words: «Harina maíz PAN» → «HM».
// - A word with no letter or digit in it is skipped, so «Café (molido)» is «CM» and
//   «— Arroz» is «AR» rather than «—A».
// - One usable word gives its first two characters: «Arroz» → «AR». The owner's example only
//   covers two words; two letters keep every square the same width.
// - Nothing usable at all (a name of only symbols) gives «?», never an empty square: an empty
//   square reads as a photo that failed to load, which is what this replaced.
const ALNUM = /[\p{L}\p{N}]/u;

export function productInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => [...w].filter((c) => ALNUM.test(c)).join(""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length >= 2 ? [...words[0]][0] + [...words[1]][0] : [...words[0]].slice(0, 2).join("");
  return letters.toLocaleUpperCase("es");
}
