import "server-only";

import { cache } from "react";
import { createServiceClient } from "@/lib/supabase/service";
import { trackServer } from "@/lib/mixpanel-server";
import type { EventName, EventProps } from "@/lib/analytics/events";

// WHOSE ACCOUNT, AND WHICH BUSINESS (migration 276, D8 of PL-52). The security module works on
// the person who signs in, an owner or an employee. Two things around it belong to a
// business and not to a person: the row in `whatsapp_sends` and the profile in Mixpanel. This
// answers «which business» for an account id, once per request.

export type SecurityAccount = { businessOwnerId: string; isMember: boolean };

export const securityAccount = cache(async (accountId: string): Promise<SecurityAccount> => {
  // Not found, or the database did not answer: treated as an owner, which is what every
  // account was before 276. Nothing here may stop a sign-in.
  const asOwner: SecurityAccount = { businessOwnerId: accountId, isMember: false };
  try {
    const { data, error } = await createServiceClient().rpc("security_account", { p_id: accountId });
    if (error) {
      console.error("[cuenta] security_account:", error.message);
      return asOwner;
    }
    const row = (Array.isArray(data) ? data[0] : data) as { business_owner_id?: string; is_owner?: boolean } | null;
    if (!row?.business_owner_id || row.is_owner) return asOwner;
    return { businessOwnerId: row.business_owner_id, isMember: true };
  } catch (e) {
    console.error("[cuenta] security_account:", e instanceof Error ? e.message : e);
    return asOwner;
  }
});

/**
 * An account-security event, filed under the BUSINESS (every Mixpanel profile here is an
 * owner's) and marked when an employee did it. Without this an employee's sign-in would open
 * a profile of its own, and Sevenz would count a shop that does not exist.
 *
 * The email goes only for an owner: `trackServer` writes it on the profile, and an employee's
 * would overwrite the shopkeeper's.
 *
 * BUSINESS QUESTION for `actor` (plan of PL-52, section 3.8): how much of the work of a shop
 * with a team is done by its employees, and do they protect their accounts.
 */
export async function trackAccount<E extends EventName>(
  event: E,
  accountId: string,
  props: EventProps[E],
  email?: string | null,
): Promise<void> {
  const a = await securityAccount(accountId);
  trackServer(
    event,
    a.businessOwnerId,
    // Every event may carry these two, so they are not repeated in each entry of EventProps.
    a.isMember ? ({ ...props, actor: "employee", member_user_id: accountId } as EventProps[E]) : props,
    a.isMember ? null : email,
  );
}
