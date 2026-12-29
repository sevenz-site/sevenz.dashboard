import type { UsdEurDecimals } from "@/lib/money/decimals";
import { moneyTolerance } from "@/lib/money/decimals";
import { combinedBalanceUsd } from "@/lib/exchange-rate/convert";
import { formatBs } from "@/lib/exchange-rate/format";
import type { OwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { estadoDeCliente } from "@/lib/estado-del-plazo";
import { foldForSearch } from "@/lib/search/fold";
import { CLIENT_STATUS_LABEL, type ClientSummary } from "@/lib/types";
import { countOf, ledgersOf, money, type Ledger } from "@/lib/whatsapp/business-weekly-text";

// WHAT IS OWED, ANSWERED FROM THE SAME ROWS AS THE SCREENS (MS-58, D78, part 1 of 3).
//
// Owner's decision of 2026-12-28: the assistant answers about the whole business, in three parts,
// starting with what is owed. Every answer here is pure: it takes the `client_summary` rows the
// caller read and writes the sentence. Inside Sevenz those rows come from the owner's session,
// the query Inicio and Clientes run; over WhatsApp from `sales_chat_business_rows` (migration
// 306), the same view. So a figure here is the figure on the screen by construction:
//
//   · «Por cobrar»: Inicio's card. Every client with a positive balance, hidden «mala paga»
//     included (flagging hides a row, never the debt), each book on its own.
//   · A client's debt: the «Por cobrar» card of their page, `client_summary`.
//   · Who owes most: Clientes sorted by amount, largest first. Same combined figure that sort
//     uses (dollars and euros at today's rate), «mala paga» out as on that list.
//   · Overdue: the «Plazo vencido» and «Crítico» chips, judged by `estadoDeCliente`, the function
//     that draws them.
//   · The rate: Inicio's strip, the owner's CUSTOM rate when they set one.
//
// THE MODEL NEVER WRITES ANY OF THIS. It only says which question it is and, for one client,
// the name to look for. The name is searched among the session owner's own clients only, so a
// question about another business's client simply finds nobody.

export type BusinessRows = {
  country: string | null;
  clients: ClientSummary[];
  walkInId: string | null;
  rate: OwnerRateContext | null;
};

/** How many rows a list answer shows before «y N más». */
const SHOWN = 5;

const BOOK_FIELD: Record<Ledger, "balance" | "balance_usd" | "balance_eur"> = {
  COP: "balance",
  USD: "balance_usd",
  EUR: "balance_eur",
};

function balanceIn(row: ClientSummary, l: Ledger): number {
  const v = Number(row[BOOK_FIELD[l]] ?? 0);
  // Half a cent is not a debt (same threshold as the status chips).
  return Math.abs(v) <= moneyTolerance(l) ? 0 : v;
}

function realClients(b: BusinessRows): ClientSummary[] {
  return b.clients.filter((r) => r.client_id !== b.walkInId);
}

/** «$20,00 y €5,00», each book with debt; «nada» when no book has any. */
function owedText(row: ClientSummary, b: BusinessRows, usdEur: UsdEurDecimals): string {
  const parts = ledgersOf(b.country)
    .filter((l) => balanceIn(row, l) > 0)
    .map((l) => money(balanceIn(row, l), l, usdEur));
  return parts.join(" y ");
}

/** The one number Clientes sorts and judges by: both books at today's rate, or the peso book. */
function judgement(row: ClientSummary, b: BusinessRows): number {
  if (b.country !== "VE") return balanceIn(row, "COP");
  if (!b.rate) return balanceIn(row, "USD");
  return combinedBalanceUsd(balanceIn(row, "USD"), balanceIn(row, "EUR"), b.rate.effectiveRate);
}

// ── 1. «¿Cuánto me deben?» ───────────────────────────────────────────────────────────────────

export function totalOwedAnswer(b: BusinessRows, usdEur: UsdEurDecimals): string {
  const lines: string[] = [];
  for (const l of ledgersOf(b.country)) {
    // Every row, as Inicio's card sums them (the Mostrador included: it never owes).
    const owing = b.clients.filter((r) => balanceIn(r, l) > 0);
    if (!owing.length) continue;
    const total = owing.reduce((s, r) => s + balanceIn(r, l), 0);
    lines.push(`• ${money(total, l, usdEur)} entre ${countOf(owing.length, "cliente", "clientes")}.`);
  }
  if (!lines.length) return "Hoy nadie te debe nada.";
  return `Por cobrar hoy:\n${lines.join("\n")}`;
}

// ── 2. «¿Cuánto me debe Pedro?» ─────────────────────────────────────────────────────────────

function oneClientLine(row: ClientSummary, b: BusinessRows, usdEur: UsdEurDecimals): string {
  const owed = owedText(row, b, usdEur);
  // A balance in the client's favour is written without a minus and says so (CLAUDE.md, «Un
  // saldo A FAVOR no se escribe con un menos»).
  const inFavour = ledgersOf(b.country)
    .filter((l) => balanceIn(row, l) < 0)
    .map((l) => money(Math.abs(balanceIn(row, l)), l, usdEur));
  const parts: string[] = [];
  if (owed) parts.push(`te debe ${owed}`);
  if (inFavour.length) parts.push(`tiene ${inFavour.join(" y ")} a favor`);
  return `${row.name} ${parts.length ? parts.join(" y ") : "no te debe nada"}`;
}

/** The business's clients (never the walk-in) whose name holds `name`, accents ignored. */
export function clientsNamed(b: BusinessRows, name: string): ClientSummary[] {
  const q = foldForSearch(name.trim());
  if (!q) return [];
  return realClients(b)
    .filter((r) => foldForSearch(r.name).includes(q))
    .sort((a, c) => a.name.localeCompare(c.name, "es", { sensitivity: "base" }));
}

export function clientDebtAnswer(b: BusinessRows, name: string, usdEur: UsdEurDecimals): string {
  const q = foldForSearch(name.trim());
  if (!q) return "¿De qué cliente? Escríbeme su nombre, por ejemplo: «¿Cuánto me debe Pedro?».";
  const found = clientsNamed(b, name);
  if (!found.length) return `No tienes ningún cliente que se llame «${name.trim()}».`;
  if (found.length === 1) return `${oneClientLine(found[0], b, usdEur)}.`;
  const shown = found.slice(0, SHOWN).map((r) => `• ${oneClientLine(r, b, usdEur)}.`);
  const more = found.length > SHOWN ? `\n• Y ${countOf(found.length - SHOWN, "cliente más", "clientes más")}. Escribe el nombre completo.` : "";
  return `Tienes ${found.length} clientes con «${name.trim()}» en el nombre:\n${shown.join("\n")}${more}`;
}

// ── The three lists: «¿Quién me debe más?», «¿Quién tiene el plazo vencido?», «¿Quién lleva más de
// 30 días sin pagar?» ─────────────────────────────────────────────────────────────────────────
//
// ONE DECISION, TWO DRAWINGS (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un
// componente»): the chat's answer shows the first five and the sheet behind its «Ver lista
// completa» shows them all, both from the same function here, so they cannot disagree.

export type ClienteDeLista = { clientId: string; nombre: string; debe: string; detalle: string | null };
export type ListaDelAsistente = { tipo: "debe_mas" } | { tipo: "vencidos" } | { tipo: "sin_pagar"; dias: number };

function diasTexto(n: number): string {
  return n === 1 ? "1 día sin pagar" : `${n} días sin pagar`;
}

export function clientesDeLaLista(b: BusinessRows, lista: ListaDelAsistente, usdEur: UsdEurDecimals): ClienteDeLista[] {
  if (lista.tipo === "debe_mas") {
    return realClients(b)
      .filter((r) => !r.is_flagged && judgement(r, b) > 0)
      .sort((a, c) => judgement(c, b) - judgement(a, b))
      .map((r) => ({ clientId: r.client_id, nombre: r.name, debe: owedText(r, b, usdEur), detalle: null }));
  }
  if (lista.tipo === "vencidos") {
    return realClients(b)
      .filter((r) => !r.is_flagged)
      .map((r) => ({
        row: r,
        estado: estadoDeCliente({
          fila: r,
          saldos: { cop: balanceIn(r, "COP"), usd: balanceIn(r, "USD"), eur: balanceIn(r, "EUR") },
          saldoCombinado: judgement(r, b),
          dosLibros: b.country === "VE",
        }),
      }))
      .filter((x) => x.estado.status === "plazo_vencido" || x.estado.status === "critico")
      .sort((a, c) => c.row.days_since_payment - a.row.days_since_payment)
      .map((x) => ({ clientId: x.row.client_id, nombre: x.row.name, debe: owedText(x.row, b, usdEur), detalle: CLIENT_STATUS_LABEL[x.estado.status] }));
  }
  // «Sin pagar» is every client who owes in some book, whatever their term or status, malas pagas
  // included (owner, 2026-12-29: «sin importar el estado/plazo»). The days are Clientes' own
  // figure, `days_since_payment`: since the last abono, or since the client was added if they never
  // paid one, the «(45d)» next to each name there. KNOWN EDGE, told to the owner: a client who paid
  // everything 60 days ago and took a new fiado yesterday counts 60 days.
  return realClients(b)
    .filter((r) => owedText(r, b, usdEur) !== "" && r.days_since_payment > lista.dias)
    .sort((a, c) => c.days_since_payment - a.days_since_payment)
    .map((r) => ({ clientId: r.client_id, nombre: r.name, debe: owedText(r, b, usdEur), detalle: diasTexto(r.days_since_payment) }));
}

/** «Y 33 clientes más.», when the list is longer than the answer shows. The sheet has them all. */
function masDeLaLista(total: number): string {
  return total > SHOWN ? `\n• Y ${countOf(total - SHOWN, "cliente más", "clientes más")}.` : "";
}

export function topDebtorsAnswer(b: BusinessRows, usdEur: UsdEurDecimals): string {
  const owing = clientesDeLaLista(b, { tipo: "debe_mas" }, usdEur);
  if (!owing.length) return "Hoy nadie te debe nada.";
  const shown = owing.slice(0, SHOWN).map((r, i) => `${i + 1}. ${r.nombre}: ${r.debe}.`);
  const title = owing.length === 1 ? "Solo te debe un cliente:" : `Los que más te deben, de ${owing.length} clientes con deuda:`;
  return `${title}\n${shown.join("\n")}`;
}

export function overdueAnswer(b: BusinessRows, usdEur: UsdEurDecimals): string {
  const judged = clientesDeLaLista(b, { tipo: "vencidos" }, usdEur);
  if (!judged.length) return "Ningún cliente tiene el plazo vencido.";
  const shown = judged.slice(0, SHOWN).map((x) => `• ${x.nombre}: ${x.debe} (${x.detalle}).`);
  return `Con el plazo vencido: ${countOf(judged.length, "cliente", "clientes")}.\n${shown.join("\n")}${masDeLaLista(judged.length)}`;
}

export function unpaidDaysAnswer(b: BusinessRows, dias: number, usdEur: UsdEurDecimals): string {
  const sinPagar = clientesDeLaLista(b, { tipo: "sin_pagar", dias }, usdEur);
  if (!sinPagar.length) return `Ningún cliente que te deba lleva más de ${dias} días sin pagar.`;
  const shown = sinPagar.slice(0, SHOWN).map((x) => `• ${x.nombre}: ${x.debe} (${x.detalle}).`);
  return `Con más de ${dias} días sin pagar: ${countOf(sinPagar.length, "cliente", "clientes")}.\n${shown.join("\n")}${masDeLaLista(sinPagar.length)}`;
}

// ── 5. «¿A cuánto está el dólar?» ────────────────────────────────────────────────────────────

export function rateAnswer(b: BusinessRows): string {
  if (b.country !== "VE") return "Tu negocio lleva sus cuentas en pesos, así que no usa tasa de cambio.";
  if (!b.rate) return "No pude leer la tasa de hoy. Inténtalo en un momento.";
  const r = b.rate.effectiveRate;
  const whose = b.rate.rateMode === "CUSTOM" ? "Tu tasa personalizada" : "La tasa del BCV";
  return `${whose}:\n• $1 = ${formatBs(r.usd)}.\n• €1 = ${formatBs(r.eur)}.`;
}

// ── 7. «¿Cuánto cobré esta semana?» ──────────────────────────────────────────────────────────

/** The four rows of a close in Reportes (`reportes-cierre-del-mes.tsx`), with their labels. */
export type PeriodBreakdown = {
  ventas: Partial<Record<Ledger, number>>;
  abonos: Partial<Record<Ledger, number>>;
  fiados: Partial<Record<Ledger, number>>;
  devoluciones: Partial<Record<Ledger, number>>;
};

const BREAKDOWN_ROWS: { key: keyof PeriodBreakdown; label: string }[] = [
  { key: "ventas", label: "De contado" },
  { key: "abonos", label: "Abonos" },
  { key: "fiados", label: "Fiados" },
  { key: "devoluciones", label: "Devoluciones" },
];

/**
 * The close's own breakdown for the period: what came in at the sale, what was paid of debts,
 * what was lent and what came back. «Cobré» has two readings (only abonos, or everything that
 * came in), so all four rows go, as the close shows them, instead of picking one.
 */
export function breakdownAnswer(titulo: string, d: PeriodBreakdown, country: string | null, usdEur: UsdEurDecimals): string {
  const lines: string[] = [];
  for (const row of BREAKDOWN_ROWS) {
    const parts = ledgersOf(country)
      .filter((l) => Math.abs(Number(d[row.key][l] ?? 0)) > moneyTolerance(l))
      .map((l) => money(Number(d[row.key][l]), l, usdEur));
    if (parts.length) lines.push(`• ${row.label}: ${parts.join(" y ")}.`);
  }
  if (!lines.length) return `${titulo}\n• No hubo ventas, abonos, fiados ni devoluciones.`;
  return `${titulo}\n${lines.join("\n")}`;
}
