"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { DEFAULT_USD_EUR_DECIMALS, type UsdEurDecimals } from "@/lib/money/decimals";

// THE BUSINESS'S DECIMALS FOR DOLLARS AND EUROS, for every client component (owner's decision of
// 2026-12-18, see lib/money/decimals.ts). Provided by the app layout and by each page a customer
// opens (/s/[token], /c/[token]), so both faces write the same figure.
//
// NEST A SECOND PROVIDER around something already made -- a past sale, a layaway, an order -- with
// the decimals it was made with. The inner one wins, and no component in between has to know.
//
// `madeWith` IS FOR WHAT IS WORKED OUT AGAIN FROM A PAST SALE, today only the value of a return. A
// sale made at three by a business now at two is WRITTEN at two when no line needs the third
// (`recordDecimals`), but the database works its returns out at three. With one number for both,
// its payments read «$1,450» next to a line of «$1,45» (seen on 2026-12-18).
type Decimals = { value: UsdEurDecimals; madeWith: UsdEurDecimals };
const UsdEurDecimalsContext = createContext<Decimals>({ value: DEFAULT_USD_EUR_DECIMALS, madeWith: DEFAULT_USD_EUR_DECIMALS });

export function MoneyDecimalsProvider({ value, madeWith = value, children }: { value: UsdEurDecimals; madeWith?: UsdEurDecimals; children: ReactNode }) {
  const decimals = useMemo(() => ({ value, madeWith }), [value, madeWith]);
  return <UsdEurDecimalsContext.Provider value={decimals}>{children}</UsdEurDecimalsContext.Provider>;
}

export function useUsdEurDecimals(): UsdEurDecimals {
  return useContext(UsdEurDecimalsContext).value;
}

export function useDecimalsMadeWith(): UsdEurDecimals {
  return useContext(UsdEurDecimalsContext).madeWith;
}
