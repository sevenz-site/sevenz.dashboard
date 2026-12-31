// FORGIVING PRODUCT SEARCH: typos, Spanish spelling slips, word order, plurals.
//
// The owner's request of 2026-12-17, for step 1 of the sale: «el buscador … está muy
// cerrado, usuarios escriben productos y no aparecen porque se debe escribir muy exacto, y
// cuando tienen clientes esperando hace muy lento el proceso, revisar para que sea más
// sugestivo el resultado incluyendo errores ortográficos».
//
// Until then the sale searched with `ilike '%text%'` on the accent-folded name: the typed
// text had to appear, letter for letter and in order, inside the name. So «arros» missed
// «Arroz», «aceite oliva» missed «Aceite de oliva», «harina pan» missed «Harina P.A.N.» and
// «huevos» missed «Huevo».
//
// WHAT MATCHES, strongest first (the score decides the order on screen):
//   1. The old rule, untouched: the folded query inside the folded name. Everything the
//      sale found before this file still matches, and on top. Never remove this rule
//      (CLAUDE.md, «NUNCA SE ELIMINA UNA FUNCIÓN QUE YA EXISTE»).
//   2. Word by word, in any order, every typed word must match a word of the name:
//      a. its start, letter for letter («ace» → «Aceite»);
//      b. its start by SOUND, the slips a Spanish speaker makes: z/s/c, v/b, ll/y, a silent
//         h, qu/k, ge/je («asucar» → «Azúcar», «arina» → «Harina», «javon» → «Jabón»), and a
//         plural against a singular («huevos» → «Huevo»);
//      c. a TYPO: one wrong, missing, extra or swapped letter from 5 letters on, two from 8,
//         never in the first letter («aciete» → «Aceite», «detergnte» → «Detergente»).
//   Little words («de», «la», «con»…) are skipped, so «aceite oliva» = «aceite de oliva».
//
// WHAT DOES NOT, on purpose:
//   - Numbers are never fuzzed. «1 kg» must not find «2 kg»: a wrong quantity sold is money.
//   - Words under 5 letters are never fuzzed, or «sal» would find «sol» and «mani» would
//     find «Mantequilla».
//   - A query under 3 letters uses only the old rule, so one letter does not light up
//     half the catalogue.
// The cost, said out loud: a typo match can bring a neighbour («leche» also lists
// «Lechuga»). It is listed BELOW every closer match, never above, so the product the
// shopkeeper meant is still first.

import { foldForSearch } from "@/lib/search/fold";

const LITTLE_WORDS = new Set(["de", "del", "la", "las", "el", "los", "con", "sin", "y", "e", "en", "para", "al", "a", "o"]);

/** Folded, without punctuation: «Harina P.A.N. 1kg» → «harina pan 1kg». */
export function searchWords(text: string): string[] {
  return foldForSearch(text)
    // Dots and apostrophes join letters (P.A.N., D'Gari); any other mark separates words.
    .replace(/[.'’´`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** How a word sounds in Spanish: the letters people swap when they write fast. */
export function soundOf(word: string): string {
  let w = word;
  w = w.replace(/ch/g, "\u0001");
  w = w.replace(/qu(?=[ei])/g, "k").replace(/gu(?=[ei])/g, "g");
  w = w.replace(/g(?=[ei])/g, "j");
  w = w.replace(/c(?=[ei])/g, "s").replace(/z/g, "s");
  w = w.replace(/[cq]/g, "k");
  w = w.replace(/v/g, "b");
  w = w.replace(/ll/g, "y");
  w = w.replace(/h/g, "");
  w = w.replace(/\u0001/g, "ch");
  return w.replace(/(.)\1+/g, "$1");
}

/** Without a plural ending, so «huevos»/«huevo» and «arroces»/«arroz» meet. */
function singular(sound: string): string {
  return sound.length > 4 ? sound.replace(/e?s$/, "") : sound;
}

const isNumber = (w: string) => /\d/.test(w);

/** Damerau-Levenshtein (optimal string alignment): wrong, missing, extra or swapped letter. */
function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** 3 = start of the word, 2 = start by sound, 1 = start with a typo, 0 = no match. */
function wordScore(typed: string, nameWord: string): number {
  if (nameWord.startsWith(typed)) return 3;
  if (isNumber(typed)) return 0;
  const t = soundOf(typed);
  const n = soundOf(nameWord);
  if (t.length > 0 && (n.startsWith(t) || n.startsWith(singular(t)))) return 2;
  // 2c. A name said aloud in Spanish: the «H» of a borrowed name sounds like a «J», so «jilary» is
  // «Hilary» (MS-58, V15, frame 2874:43403: «perdonando la ortografía ("jilary" = "Hilary")»). Only
  // a typed «j» against a name's «h», and with the «h» put back before the sound is taken: dropping
  // a leading «j» on both sides would let «jabón» bring «Abono».
  if (typed.startsWith("j") && nameWord.startsWith("h")) {
    const comoH = soundOf(`h${typed.slice(1)}`);
    if (comoH.length > 1 && (n.startsWith(comoH) || n.startsWith(singular(comoH)))) return 2;
  }
  // Typos only from 5 letters, and never in the first letter: measured on 2026-12-17, four
  // letters with one slip let «mani» bring «Mantequilla», «Harina de maíz» and «Toallas
  // sanitarias». People rarely miss the first letter; when they do it is a sound (h, v/b,
  // c/s), which rule 2b already covers.
  if (typed.length < 5 || t[0] !== n[0]) return 0;
  const allowed = typed.length >= 8 ? 2 : 1;
  // Against the start of the name's word at the typed length, and one letter either side
  // (a letter missing or doubled moves the cut).
  for (const len of [t.length, t.length - 1, t.length + 1]) {
    if (len > 0 && len <= n.length && distance(t, n.slice(0, len)) <= allowed) return 1;
  }
  return 0;
}

/** How well `name` answers `query`; 0 means it does not. Higher is closer. */
export function forgivingScore(query: string, name: string): number {
  const q = foldForSearch(query.trim());
  if (q === "") return 1;
  const folded = foldForSearch(name);
  // 1. The old rule, on top.
  if (folded.includes(q)) return 1000 + (folded.startsWith(q) ? 100 : 0);
  if (q.length < 3) return 0;

  // 2. Word by word.
  const typedAll = searchWords(query);
  const typed = typedAll.filter((w) => !LITTLE_WORDS.has(w));
  const words = typed.length > 0 ? typed : typedAll;
  const nameWords = searchWords(name);
  if (words.length === 0 || nameWords.length === 0) return 0;
  let total = 0;
  for (const w of words) {
    let best = 0;
    for (const n of nameWords) best = Math.max(best, wordScore(w, n));
    if (best === 0) return 0;
    total += best;
  }
  // Scaled so a name that matches every word by its start beats one that needed typos,
  // and a name whose FIRST word matches beats one that matches further in.
  const firstBonus = wordScore(words[0], nameWords[0]) > 0 ? 1 : 0;
  return (total / words.length) * 100 + firstBonus * 10;
}

/** True when `name` matches by the old rule: the folded query inside the folded name. */
export function isLiteralMatch(score: number): boolean {
  return score >= 1000;
}

/**
 * For a list that already has its own order (a sort the shopkeeper chose, a ranking by
 * sales): what the old rule found stays exactly where it was, in the same order, and what
 * only the forgiving rules found comes after it, closest first. So a screen that sorted by
 * price still reads sorted by price for everything it used to show.
 */
export function forgivingFilter<T>(query: string, items: T[], nameOf: (item: T) => string): T[] {
  if (query.trim() === "") return items;
  const literal: T[] = [];
  const rest: { item: T; index: number; score: number }[] = [];
  items.forEach((item, index) => {
    const score = forgivingScore(query, nameOf(item));
    if (isLiteralMatch(score)) literal.push(item);
    else if (score > 0) rest.push({ item, index, score });
  });
  rest.sort((a, b) => b.score - a.score || a.index - b.index);
  return [...literal, ...rest.map((r) => r.item)];
}

/** The items that answer `query`, closest first; ties keep the order they came in. */
export function forgivingSearch<T>(query: string, items: T[], nameOf: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, score: forgivingScore(query, nameOf(item)) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((r) => r.item);
}
