import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { closeIfResetPending } from "@/lib/security/reset-gate";

// WHO IS THIS SESSION, FOR THE BUSINESS (PL-52, employees and permissions;
// plan in ../docs/EMPLEADOS-PLAN.md, section 3.4).
//
// Until PL-52 the signed-in user WAS the owner: `user.id` went straight into
// `.eq("owner_id", ...)` in about 38 files. With employees that stops being
// true. Luis, the cashier, is a user of his own whose business is Marta's, so
// every place that means "the business" must ask for `ownerId`, and every
// place that means "the person" (who wrote a row, their own security, their
// devices) keeps `userId`. Mixing the two is the bug this type exists to
// make visible: they are separate fields, never one id used for both.
//
// For an owner nothing changes: ownerId === userId and isOwner is true.
//
// One RPC per request (migration 262's my_session_context), shared by the
// layout and the page through React's cache(), like getCurrentUser. Outside a
// render (server actions, route handlers) cache() does not memoize and each
// call asks again, which is what the actions did before with getUser().
//
// IF THE FUNCTION IS NOT THERE YET (code reached an environment before 262):
// the context falls back to "the user is the owner", which is exactly the
// behaviour before PL-52. It is safe for an employee too: their own id owns
// no rows, so every policy answers nothing. The policies are the lock; this
// is the sign.

export type SessionContext = {
  // The person signed in. Use for authorship and their own security.
  userId: string;
  // The business this session acts for. Use for every owner_id.
  ownerId: string;
  isOwner: boolean;
  // Already expanded with what each permission needs (262 stores them so).
  // Empty for an owner, who needs none: ask through can(), never directly.
  permissions: readonly string[];
  // The employee's name, for "Registrado por"; null for the owner.
  memberName: string | null;
};

type ContextRow = {
  owner_id: string;
  is_owner: boolean;
  permissions: string[] | null;
  first_name: string | null;
  last_name: string | null;
};

// null: no session, or a session that belongs to no business right now (an
// employee removed, suspended by the plan, or still only invited). Callers
// treat it exactly like no session.
export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await getRequestClient();
  const { data, error } = await supabase.rpc("my_session_context");
  if (error) {
    console.error("getSessionContext: my_session_context failed, falling back to owner", error.message);
    return { userId: user.id, ownerId: user.id, isOwner: true, permissions: [], memberName: null };
  }
  const row = (Array.isArray(data) ? data[0] : data) as ContextRow | undefined;
  if (!row) return null;
  const memberName = row.is_owner
    ? null
    : [row.first_name, row.last_name].filter(Boolean).join(" ") || null;
  return {
    userId: user.id,
    ownerId: row.owner_id,
    isOwner: row.is_owner,
    permissions: row.permissions ?? [],
    memberName,
  };
});

// The single question every gate asks. The owner can do everything,
// including what has no permission key at all.
export function can(ctx: SessionContext, key: string): boolean {
  return ctx.isOwner || ctx.permissions.includes(key);
}

// THE DOOR OF EVERY SCREEN THAT READS THE BUSINESS (decision D32 of
// 2026-12-11: screens move to ctx.ownerId in phase 0, actions in phase 2).
//
// Phase 0 lets ONLY THE OWNER through. Why, measured against the worst case:
// a screen that reads with ctx.ownerId before its permission exists would
// show Marta's costs to Luis the cashier the moment he typed its address,
// whatever the menu hides. So the screen is ready for the business id and
// still closed to every employee. Phase 2 replaces this, screen by screen,
// with the screen's own permission; phase 1 replaces the employee's answer
// with the screens the owner approved (frames 9c and 10 of PL-52).
//
// No session, or a session that belongs to no business: same as today, the
// sign-in screen.
//
// PHASE 1 (2026-12-17): an employee is no longer sent to a 404. An active one
// goes to their own «Mi perfil» (frame 12), the only screen they have until
// phase 2 opens the others; one removed or without a place in the plan goes
// to frame 10 or 9c. Still nobody but the owner gets past this door.
export async function requirePageContext(): Promise<SessionContext> {
  const [ctx] = await Promise.all([getSessionContext(), closeIfResetPending()]);
  if (!ctx || !ctx.isOwner) {
    const user = await getCurrentUser();
    if (!user) redirect("/login");
    const { getMyMembership, memberHome } = await import("@/lib/team/membership");
    const m = await getMyMembership();
    if (m) redirect(memberHome(m));
    if (!ctx) redirect("/login");
    notFound();
  }
  return ctx;
}
