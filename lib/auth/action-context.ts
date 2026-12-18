import "server-only";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { can, getSessionContext, type SessionContext } from "@/lib/auth/session-context";
import { permissionLabel, type PermissionKey } from "@/lib/permissions/catalog";
import { needsNewPassword } from "@/lib/security/reset-gate";
import { trackServer } from "@/lib/mixpanel-server";
import type { EventName, EventProps } from "@/lib/analytics/events";

// THE DOOR OF EVERY SAVING ACTION (PL-52 phase 2, decision D32).
//
// An action asks here for the permission it needs and gets back, in one step, the client to
// write with and WHOSE business it writes for. `ctx.ownerId` goes in every owner_id,
// `ctx.userId` only in authorship; `user.id` in an action is the bug this replaces.
//
// `null` as the key means «only the owner», for what has no checkbox at all (hiding a client
// for good, deleting the account). It is written out at each call so that a missing key reads
// as a decision and not as an oversight.
//
// The database checks the same thing again (migration 277 and the ones after it). This one
// exists to answer in words: Postgres says «row violates policy», and the cashier needs to
// know that the box exists and who ticks it.

export type ActionContext = {
  ok: true;
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User;
  ctx: SessionContext;
};

export const SESSION_EXPIRED = "Sesión expirada, vuelve a entrar.";

export function notAllowed(key: PermissionKey | null): string {
  return key
    ? `No tienes el permiso «${permissionLabel(key)}». Pídeselo al dueño del negocio.`
    : "Solo el dueño del negocio puede hacer esto.";
}

export async function actionContext(
  key: PermissionKey | null,
): Promise<ActionContext | { ok: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: SESSION_EXPIRED };
  const [ctx, locked] = await Promise.all([getSessionContext(), needsNewPassword()]);
  // After «No fui yo» nothing is saved until the password changes.
  if (!ctx || locked) return { ok: false, error: SESSION_EXPIRED };
  if (key === null ? !ctx.isOwner : !can(ctx, key)) return { ok: false, error: notAllowed(key) };
  return { ok: true, supabase, user, ctx };
}

// An event raised by whoever is signed in: filed under the business, and marked when an
// employee did it. Same shape as lib/security/account.ts, which has no context to read from.
// The email goes only for the owner, or an employee's would overwrite it on the profile.
export function trackAs<E extends EventName>(
  a: { ctx: SessionContext; user: { email?: string } },
  event: E,
  props: EventProps[E],
): void {
  trackServer(
    event,
    a.ctx.ownerId,
    a.ctx.isOwner ? props : ({ ...props, actor: "employee", member_user_id: a.ctx.userId } as EventProps[E]),
    a.ctx.isOwner ? a.user.email : undefined,
  );
}
