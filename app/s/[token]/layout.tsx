import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { linkUsdEurDecimals } from "@/lib/money/owner-decimals";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

// THE CLIENT READS THE SAME FIGURES AS THE SHOPKEEPER: with the two or three decimals the business
// chose in Mi negocio (owner's request of 2026-12-18). In the layout so that the balance, a
// transaction, a layaway and the profile cannot disagree among themselves.
export default async function SaldoLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ token: string }>;
}) {
  if (!isSupabaseConfigured()) return children;
  const { token } = await params;
  const usdEur = await linkUsdEurDecimals(await createClient(), token);
  return <MoneyDecimalsProvider value={usdEur}>{children}</MoneyDecimalsProvider>;
}
