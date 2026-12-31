// What was paid today in bolívares («me pagó 5.000 bs», «me dio Bs 2000», «abonó 300 bolívares»)
// is not the sale's currency. Shared by the reading of the words (`understand.ts`) and by the
// currency the card takes from them (`conMonedaEscrita` in `card.ts`), so the two cannot disagree.
// Found in DEV on 2026-12-31: «le fié unas vans a Ender en 70, me pagó 5.000 bs» read the whole sale
// in bolívares («Precio $0,07, rebaja −100 %»). Owner's go-ahead: «Sí, arréglalo».

/** A bolívar mark anywhere in the words. */
export const MARCA_BS = /\bbs\b|\bbs\.|\bbs\d|\bbss\b|bol[ií]var|\bbolos?\b|\bves\b/i;

const CIFRA = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const VERBO = String.raw`\b(?:me\s+)?(?:di[oó]|pag[oó]|abon[oó]|adelant[oó]|dej[oó]|entreg[oó])\s+(?:(?:de|como)\s+)?(?:inicial\s+)?`;
const ABONO_EN_BS = String.raw`${VERBO}(?:bs\.?\s*(${CIFRA})|(${CIFRA})\s*(?:bs\b\.?|bol[ií]vares|bolos))`;

/** The text without the clauses of what was paid in bolívares. */
export function sinElAbonoEnBs(texto: string): string {
  return texto.replace(new RegExp(ABONO_EN_BS, "gi"), " ");
}

/** The first figure paid in bolívares, as typed («5.000» → 5000, «5000,50» → 5000.5); null if none. */
export function abonoEnBs(texto: string): number | null {
  const m = new RegExp(ABONO_EN_BS, "i").exec(texto);
  if (!m) return null;
  const n = Number((m[1] ?? m[2]).replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}
