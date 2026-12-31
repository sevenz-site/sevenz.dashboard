// V17 (frame `2874:43474`): THE DAY THE OWNER SAID FOR THE REST, as a calendar date.
//
// Owner's decision of 2026-12-30: «pregunta la fecha del día, sino especifica día propone a los 30
// días». So a day said in words («el viernes», «el 15») is turned into a date here and the card ASKS
// it («¿Hasta el viernes 1 de enero?»); a day this cannot read is asked whole («¿Qué fecha es…?»),
// never guessed. Only plain calendar arithmetic on YYYY-MM-DD strings, in the business's own day
// (`businessToday`), so no time zone can move a date by one. No imports, so `qa/` can load it.

const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** The longest term a fiado or a layaway takes, the same 365 days the forms allow. */
export const MAX_DIAS = 365;

function partes(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split("-").map(Number);
  return [y, m, d];
}

function ymd(y: number, m: number, d: number): string {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.toISOString().slice(0, 10);
}

/** Whole days from `desde` to `hasta`, both YYYY-MM-DD. */
export function diasEntre(desde: string, hasta: string): number {
  const [a, b, c] = partes(desde);
  const [x, y, z] = partes(hasta);
  return Math.round((Date.UTC(x, y - 1, z) - Date.UTC(a, b - 1, c)) / 86_400_000);
}

function sumarDias(desde: string, n: number): string {
  const [y, m, d] = partes(desde);
  return ymd(y, m, d + n);
}

/** A real day of that month (no 31 de febrero). */
function existe(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && ymd(y, m, d) === `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const llano = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!.,;]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The date of «el viernes», «mañana», «el 15», «15 de enero», «15/1», «fin de mes», from `hoy`.
 * Always a day AFTER today and at most a year away; anything else is null, and the card asks.
 * A weekday is the next one: on a Friday, «el viernes» is next week's.
 */
export function fechaDelDia(dicho: string, hoy: string): string | null {
  const t = llano(dicho);
  if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(hoy)) return null;
  const [y, m, d] = partes(hoy);
  const valida = (f: string | null) => (f && diasEntre(hoy, f) >= 1 && diasEntre(hoy, f) <= MAX_DIAS ? f : null);

  if (/\bpasado manana\b/.test(t)) return valida(sumarDias(hoy, 2));
  if (/\bmanana\b/.test(t)) return valida(sumarDias(hoy, 1));
  // «la semana que viene», «la próxima semana»: no day in it. Asked.
  if (/\bsemana\b/.test(t) && !DIAS.some((x) => t.includes(x))) return null;

  const dia = DIAS.findIndex((x) => new RegExp(`\\b${x}\\b`).test(t));
  if (dia >= 0) {
    const hoyEs = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const faltan = ((dia - hoyEs + 7) % 7) || 7;
    return valida(sumarDias(hoy, faltan));
  }

  if (/\b(fin|final|ultimo)( dia)? de(l)? mes\b/.test(t)) {
    const ultimo = ymd(y, m + 1, 0);
    return valida(ultimo === hoy ? ymd(y, m + 2, 0) : ultimo);
  }

  // «15 de enero», «15 de enero de 2027», «15 ene».
  const conMes = /\b(\d{1,2}) (?:de )?([a-z]{3,10})(?: (?:de |del )?(\d{4}))?\b/.exec(t);
  if (conMes) {
    const mes = MESES.findIndex((x) => x === conMes[2] || x.startsWith(conMes[2]) && conMes[2].length >= 3);
    if (mes >= 0) {
      const dd = Number(conMes[1]);
      let yy = conMes[3] ? Number(conMes[3]) : y;
      if (!existe(yy, mes + 1, dd)) return null;
      if (!conMes[3] && diasEntre(hoy, ymd(yy, mes + 1, dd)) < 1) yy += 1;
      return existe(yy, mes + 1, dd) ? valida(ymd(yy, mes + 1, dd)) : null;
    }
  }

  // «15/1», «15-01», «15/1/2027».
  const barra = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/.exec(t);
  if (barra) {
    const dd = Number(barra[1]);
    const mm = Number(barra[2]);
    let yy = barra[3] ? Number(barra[3].length === 2 ? `20${barra[3]}` : barra[3]) : y;
    if (!existe(yy, mm, dd)) return null;
    if (!barra[3] && diasEntre(hoy, ymd(yy, mm, dd)) < 1) yy += 1;
    return existe(yy, mm, dd) ? valida(ymd(yy, mm, dd)) : null;
  }

  // «el 15», «el día 15», or a bare «15»: this month if it is still ahead, otherwise next month's.
  const suelto = /^(?:el )?(?:dia )?(\d{1,2})$/.exec(t) ?? /\bel (?:dia )?(\d{1,2})\b/.exec(t);
  if (suelto) {
    const dd = Number(suelto[1]);
    if (dd > d && existe(y, m, dd)) return valida(ymd(y, m, dd));
    const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
    return existe(ny, nm, dd) ? valida(ymd(ny, nm, dd)) : null;
  }
  return null;
}

/** «viernes 1 de enero», with the year only when it is not this one's. */
export function fechaLarga(fecha: string, hoy?: string | null): string {
  const [y, m, d] = partes(fecha);
  const dia = DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()].replace("miercoles", "miércoles").replace("sabado", "sábado");
  const anio = hoy && partes(hoy)[0] !== y ? ` de ${y}` : "";
  return `${dia} ${d} de ${MESES[m - 1]}${anio}`;
}

/** «1 ene», for a button that has to stay short. */
export function fechaCorta(fecha: string): string {
  const [, m, d] = partes(fecha);
  return `${d} ${MESES_CORTOS[m - 1]}`;
}
