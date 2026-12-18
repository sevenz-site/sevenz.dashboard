"use server";

import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { validatePasswordComplexity } from "@/lib/password";
import { issueSession } from "@/lib/security/second-factor";
import { findOpenInvite } from "@/lib/team/entry";

// «Crear contraseña y entrar» (frame 8). An unauthenticated door: whoever holds
// the link can call it, so errors never carry Supabase's own text
// (CLAUDE.md, "Mask raw errors on unauthenticated endpoints").

export type EntryState = { error: string | null; expired: boolean };

export async function acceptInvite(_prev: EntryState, formData: FormData): Promise<EntryState> {
  const token = String(formData.get("t") ?? "");
  const password = String(formData.get("new_password") ?? "");
  const confirm = String(formData.get("confirm_password") ?? "");

  const invite = await findOpenInvite(token);
  if (!invite) return { error: null, expired: true };

  const weak = validatePasswordComplexity(password);
  if (weak) return { error: weak, expired: false };
  if (password !== confirm) return { error: "Las contraseñas no coinciden.", expired: false };

  const service = createServiceClient();
  let userId = invite.userId;
  if (userId) {
    // The account exists: Supabase's invitation created it, or the person was
    // in this team before. The password is theirs now, and the address is the
    // one the owner wrote (it may have been changed in «Editar persona»).
    const { error } = await service.auth.admin.updateUserById(userId, {
      password,
      email: invite.email,
      email_confirm: true,
    });
    if (error) {
      console.error("acceptInvite: updateUserById", error.message);
      return { error: "No pudimos crear tu contraseña. Inténtalo de nuevo.", expired: false };
    }
  } else {
    // The invitation email never left (or never created the account). The
    // invite key is what makes handle_new_user link this account to the team
    // instead of opening a business of its own (migration 262).
    const { data, error } = await service.auth.admin.createUser({
      email: invite.email,
      password,
      email_confirm: true,
      user_metadata: { sevenz_invite_key: invite.inviteKey, first_name: invite.firstName },
    });
    if (error || !data.user) {
      console.error("acceptInvite: createUser", error?.message);
      return { error: "No pudimos crear tu contraseña. Inténtalo de nuevo.", expired: false };
    }
    userId = data.user.id;
  }

  // Active from now. `user_id is null or = userId` keeps a row linked to
  // someone else from being taken over.
  const { data: activated, error: actError } = await service
    .from("business_members")
    .update({ user_id: userId, status: "active", activated_at: new Date().toISOString(), invite_expires_at: null })
    .eq("id", invite.memberId)
    .eq("status", "invited")
    .or(`user_id.is.null,user_id.eq.${userId}`)
    .select("id");
  if (actError || !activated?.length) {
    console.error("acceptInvite: activate", actError?.message ?? "no row");
    return { error: "No pudimos crear tu contraseña. Inténtalo de nuevo.", expired: false };
  }
  await service.from("business_member_invite_links").delete().eq("member_id", invite.memberId);
  // Someone who was on the team before may have left with «No fui yo» pending (192). The
  // password just chosen is the new one it was waiting for.
  const { error: clearError } = await service.rpc("clear_must_reset_password", { p_owner_id: userId });
  if (clearError) console.error("acceptInvite: clear_must_reset_password", clearError.message);

  // Straight in, without typing the password again (frame 8).
  const session = await issueSession(invite.email);
  if (!session) redirect("/login");
  redirect("/equipo/perfil?bienvenida=1");
}
