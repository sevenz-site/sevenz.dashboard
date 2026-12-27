import type { SupabaseClient } from "@supabase/supabase-js";
import type { OfficialRate } from "@/lib/products/pack";

// THE BCV'S RATE OF A GIVEN DAY, from our own history: the last one in force on that day, which on a
// weekend is Friday's or the next one published. Built for the costs of an invoice (2026-12-27): an
// invoice of three weeks ago converted at today's rate would give a cost he never paid (CLAUDE.md,
// «Una cifra del pasado no se calcula con datos de hoy»).
//
// NULL WHEN WE DO NOT KNOW, never a guess: a day before our history, or a gap of more than ten days.
// With no date on the invoice, the latest rate, and its own date goes with it to be shown.
const MAX_GAP_DAYS = 10;

export async function officialRateOn(supabase: SupabaseClient, day: string | null): Promise<OfficialRate | null> {
  let query = supabase
    .from("bcv_exchange_rate_fetches")
    .select("usd, eur, rate_date")
    .eq("needs_review", false)
    .not("rate_date", "is", null);
  if (day) query = query.lte("rate_date", day);
  const { data, error } = await query
    .order("rate_date", { ascending: false })
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[officialRateOn]", error.message);
    return null;
  }
  const usd = Number(data?.usd);
  const eur = Number(data?.eur);
  if (!data || !(usd > 0) || !(eur > 0)) return null;
  if (day && (Date.parse(day) - Date.parse(data.rate_date)) / 86_400_000 > MAX_GAP_DAYS) return null;
  return { date: data.rate_date, usd, eur };
}
