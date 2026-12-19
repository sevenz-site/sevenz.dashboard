import "server-only";
import { createServiceClient } from "@/lib/supabase/service";

// THE EMPLOYEE'S FIRST ENTRY (frames 8 and 8b of PL-52).
//
// The link carries a 32-byte random token; the server looks it up in
// business_member_invite_links, which no browser can read (migration 275).
// A link is good while its row exists, the person is still «invited» and the
// 48 hours (D7) have not run out. Using it deletes the row, so it works once.

export type OpenInvite = {
  memberId: string;
  ownerId: string;
  userId: string | null;
  inviteKey: string;
  email: string;
  firstName: string;
  lastName: string;
  businessName: string;
};

export async function findOpenInvite(token: string): Promise<OpenInvite | null> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return null;
  const service = createServiceClient();
  const { data: link } = await service
    .from("business_member_invite_links")
    .select("member_id")
    .eq("token", token)
    .maybeSingle();
  if (!link) return null;
  const { data: m } = await service
    .from("business_members")
    .select("id, owner_id, user_id, invite_key, email, first_name, last_name, status, invite_expires_at")
    .eq("id", link.member_id)
    .maybeSingle();
  if (!m || m.status !== "invited" || !m.invite_expires_at) return null;
  if (new Date(m.invite_expires_at as string).getTime() <= Date.now()) return null;
  const { data: owner } = await service
    .rpc("team_business_facts", { p_owner: m.owner_id })
    .maybeSingle<{ business_name: string | null }>();
  return {
    memberId: m.id as string,
    ownerId: m.owner_id as string,
    userId: (m.user_id as string | null) ?? null,
    inviteKey: m.invite_key as string,
    email: m.email as string,
    firstName: m.first_name as string,
    lastName: m.last_name as string,
    businessName: (owner?.business_name as string | null) ?? "tu negocio",
  };
}
