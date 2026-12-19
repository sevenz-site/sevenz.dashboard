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

// When the database is the one that says no (its functions answer `sin_permiso`): the box was
// unticked between the question above and the write.
export const NOT_ALLOWED_BY_DB = "No tienes permiso para hacer esto. Pídeselo al dueño del negocio.";

// Whether a message is one of the above. The «… Rejected» events ask which RULE of the app stops
// something, and a box the owner left unticked is not one, so those answers are not counted.
export function isPermissionDenial(error: string | null | undefined): boolean {
  return !!error && (/^No tienes (el )?permiso/.test(error) || error === notAllowed(null));
}

// Besides one key or the owner alone, two more doors:
//
// · A LIST means «any of these»: a sale may be de contado or a fiado, and which one it is comes
//   out of the arithmetic further down, where the action asks again for the exact one.
// · "member" means «whoever works here», for what shows nothing of the business (today's rate,
//   the currencies it sells in). Written out so it reads as a decision too.
export async function actionContext(
  key: PermissionKey | readonly PermissionKey[] | "member" | null,
): Promise<ActionContext | { ok: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: SESSION_EXPIRED };
  const [ctx, locked] = await Promise.all([getSessionContext(), needsNewPassword()]);
  // After «No fui yo» nothing is saved until the password changes.
  if (!ctx || locked) return { ok: false, error: SESSION_EXPIRED };
  if (key === "member") return { ok: true, supabase, user, ctx };
  if (key === null) return ctx.isOwner ? { ok: true, supabase, user, ctx } : { ok: false, error: notAllowed(null) };
  const keys = typeof key === "string" ? [key] : key;
  if (!keys.some((k) => can(ctx, k))) return { ok: false, error: notAllowed(keys[0]) };
  return { ok: true, supabase, user, ctx };
}

// An event raised by whoever is signed in: filed under the business, and marked when an
// employee did it. Same shape as lib/security/account.ts, which has no context to read from.
// The email goes only for the owner, or an employee's would overwrite it on the profile.
export function trackAs<E extends EventName>(
  a: { ctx: SessionContext; user: { email?: string } },
  event: E,
  props: EventProps[E],
  // Figures of the business's own profile (the size of its catalogue), whoever triggered them.
  profile?: Parameters<typeof trackServer>[4],
): void {
  trackServer(
    event,
    a.ctx.ownerId,
    a.ctx.isOwner ? props : ({ ...props, actor: "employee", member_user_id: a.ctx.userId } as EventProps[E]),
    a.ctx.isOwner ? a.user.email : undefined,
    profile,
  );
}
