// V18, the words of «anula la última venta» and «la venta de Ender fue en 60»: which message asks
// to cancel or correct a saved sale, and which sale it names. Pure, so `qa:chat-tarjeta` runs it;
// the reading of the sales and the card live in `anular.ts`.
const fold = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** «anula la última venta», «borra la venta de Ender», «cancela esa venta». */
export function pideAnular(texto: string): boolean {
  const t = fold(texto);
  return /\b(anula|anular|anulala|anulame|anule|borra|borrala|borrar|elimina|eliminala|eliminar|cancela|cancelala)\b/.test(t) && /\bventas?\b/.test(t);
}

/** «la venta de Ender fue en 60, no en 70»: a change to a SAVED sale (no card open). */
export function pideCorregirGuardada(texto: string): boolean {
  if (pideAnular(texto) || /[?¿]/.test(texto)) return false;
  const t = fold(texto);
  // A figure («fue en 60») or «no era / no fue» is what makes it a correction and not a remark.
  return (
    /\b(la|esa|mi|ultima)\s+venta\b/.test(t) &&
    /\b(fue|fueron|era|eran|corrige|corregir|cambia|cambiale|equivoque)\b/.test(t) &&
    (/\d/.test(t) || /\bno\s+(era|eran|fue|fueron)\b/.test(t))
  );
}

/** The words that name nothing: the verbs and the glue of «anula la última venta de Ender». */
const VACIAS = new Set(
  "anula anular anulala anulame anule borra borrala borrar elimina eliminala eliminar cancela cancelala venta ventas ultima ultimo esa ese esta este las los del por favor que equivoque equivoco fue fueron era eran corrige corregir cambia cambiale hoy ayer una unas uno unos con sin para mas menos dolares bolivares euros pesos".split(" "),
);

export type VentaReciente = {
  id: string;
  createdAt: string;
  clientId: string;
  cliente: string | null;
  lineas: { name: string }[];
  /** «$14,00», what the list's button says beside the client and the time. */
  total?: string | null;
};

export type Eleccion = { tipo: "una"; venta: VentaReciente } | { tipo: "varias"; ventas: VentaReciente[] } | { tipo: "ninguna"; dicho: string | null };

/**
 * Which sale he means, from the words (pure, newest first). A client, a product, «hoy» or «ayer»
 * narrows the list; «la última» takes the newest of what is left; more than one left is asked
 * (owner, «Pregunta si hay varias»). A name that fits nothing is said back, never swapped for the
 * newest. `dia` says whether a sale's time is today or yesterday in the business's own zone.
 */
export function elegirVentas(texto: string, recientes: VentaReciente[], dia?: (iso: string) => "hoy" | "ayer" | null): Eleccion {
  if (!recientes.length) return { tipo: "ninguna", dicho: null };
  const t = fold(texto);
  const palabras = new Set(t.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !VACIAS.has(w)));
  const nombra = (nombre: string) => fold(nombre).split(/[^a-z0-9]+/).some((w) => w.length >= 3 && palabras.has(w));
  const porCliente = recientes.filter((v) => v.cliente && nombra(v.cliente));
  // The products that share the MOST words with the message: «las vans hilary» is the Hilary,
  // not every pair of Vans.
  const cuantas = (nombre: string) => new Set(fold(nombre).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && palabras.has(w))).size;
  const puntos = new Map(recientes.map((v) => [v.id, Math.max(0, ...v.lineas.map((l) => cuantas(l.name)))]));
  const mejor = Math.max(0, ...puntos.values());
  const porProducto = mejor > 0 ? recientes.filter((v) => puntos.get(v.id) === mejor) : [];
  let quedan = porCliente.length ? porCliente : recientes;
  // «la venta de Ender de las vans»: both narrow. A product word that fits none of his is left aside.
  const ambos = quedan.filter((v) => porProducto.includes(v));
  if (porProducto.length && ambos.length) quedan = ambos;
  const cuando = /\bhoy\b/.test(t) ? "hoy" : /\bayer\b/.test(t) ? "ayer" : null;
  if (cuando && dia) {
    quedan = quedan.filter((v) => dia(v.createdAt) === cuando);
    if (!quedan.length) return { tipo: "ninguna", dicho: cuando };
  }
  const nombrado = /\bventa\s+(?:de|a|del|para)\s+(?:la\s+|el\s+|las\s+|los\s+|unas?\s+|unos?\s+)?([a-z]+)/.exec(t)?.[1] ?? null;
  const filtro = porCliente.length > 0 || porProducto.length > 0 || (!!cuando && !!dia);
  if (!porCliente.length && !porProducto.length && nombrado && !VACIAS.has(nombrado) && nombrado.length >= 3) return { tipo: "ninguna", dicho: nombrado };
  if (/\bultim[oa]\b/.test(t) || quedan.length === 1 || !filtro) return { tipo: "una", venta: quedan[0] };
  return { tipo: "varias", ventas: quedan.slice(0, 3) };
}

