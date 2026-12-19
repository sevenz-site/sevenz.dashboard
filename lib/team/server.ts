import "server-only";
import { randomBytes } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";
import { siteUrl } from "@/lib/site-url";
import { expandPermissions, type PermissionKey } from "@/lib/permissions/catalog";

// THE TEAM, ON THE SERVER (PL-52 phase 1; plan ../docs/EMPLEADOS-PLAN.md).
//
// Every write here goes through the service client: business_members has no
// write policy on purpose (262), so a browser can never insert itself into a
// team. That makes the ownership check in each caller the ONLY check, and it
// is explicit: every function takes the owner id from the session context and
// filters by it (CLAUDE.md, "Explicit ownership checks in server actions").

export const INVITE_HOURS = 48; // D7

export type MemberStatus = "invited" | "active" | "suspended" | "removed";

export type TeamMember = {
  id: string;
  userId: string | null;
  firstName: string;
  lastName: string;
  email: string;
  whatsapp: string | null;
  jobTitleId: string | null;
  jobTitle: string | null;
  permissions: PermissionKey[];
  status: MemberStatus;
  suspendedFrom: "invited" | "active" | null;
  invitedAt: string;
  activatedAt: string | null;
  inviteExpiresAt: string | null;
  lastSignInAt: string | null;
};

export type JobTitle = {
  id: string;
  name: string;
  suggestedPermissions: PermissionKey[];
  // Who the suggestion comes from (frame 4: «los mismos permisos de Luis
  // Herrera, el último Cajero que guardaste»). Null when nobody holds it now.
  lastMemberName: string | null;
};

type MemberRow = {
  id: string;
  user_id: string | null;
  first_name: string;
  last_name: string;
  email: string;
  whatsapp: string | null;
  job_title_id: string | null;
  permissions: string[] | null;
  status: MemberStatus;
  suspended_from: "invited" | "active" | null;
  invited_at: string;
  activated_at: string | null;
  invite_expires_at: string | null;
  business_job_titles: { name: string } | null;
};

const MEMBER_COLUMNS =
  "id, user_id, first_name, last_name, email, whatsapp, job_title_id, permissions, status, suspended_from, invited_at, activated_at, invite_expires_at, business_job_titles(name)";

function toMember(r: MemberRow, lastSignInAt: string | null = null): TeamMember {
  return {
    id: r.id,
    userId: r.user_id,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    whatsapp: r.whatsapp,
    jobTitleId: r.job_title_id,
    jobTitle: r.business_job_titles?.name ?? null,
    permissions: expandPermissions(r.permissions ?? []),
    status: r.status,
    suspendedFrom: r.suspended_from,
    invitedAt: r.invited_at,
    activatedAt: r.activated_at,
    inviteExpiresAt: r.invite_expires_at,
    lastSignInAt,
  };
}

// The team as the owner sees it: everyone not removed, in the order they joined.
export async function listTeam(ownerId: string): Promise<TeamMember[]> {
  const service = createServiceClient();
  const { data, error } = await service
    .from("business_members")
    .select(MEMBER_COLUMNS)
    .eq("owner_id", ownerId)
    .neq("status", "removed")
    .order("invited_at", { ascending: true });
  if (error) throw new Error(`listTeam: ${error.message}`);
  const rows = (data ?? []) as unknown as MemberRow[];
  // «Entró por última vez hoy, 9:42» (frame 3) is Auth's, not ours. At most ten
  // people (D1), so one lookup each is cheap and needs no new column.
  const seen = await Promise.all(
    rows.map(async (r) => {
      if (!r.user_id || r.status !== "active") return null;
      const { data: u } = await service.auth.admin.getUserById(r.user_id);
      return u?.user?.last_sign_in_at ?? null;
    }),
  );
  return rows.map((r, i) => toMember(r, seen[i]));
}

export async function getMember(ownerId: string, memberId: string): Promise<TeamMember | null> {
  const service = createServiceClient();
  const { data } = await service
    .from("business_members")
    .select(MEMBER_COLUMNS)
    .eq("owner_id", ownerId)
    .eq("id", memberId)
    .neq("status", "removed")
    .maybeSingle();
  return data ? toMember(data as unknown as MemberRow) : null;
}

export async function listJobTitles(ownerId: string): Promise<JobTitle[]> {
  const service = createServiceClient();
  const [{ data }, { data: members }] = await Promise.all([
    service
      .from("business_job_titles")
      .select("id, name, suggested_permissions")
      .eq("owner_id", ownerId)
      .order("name"),
    service
      .from("business_members")
      .select("job_title_id, first_name, last_name, updated_at")
      .eq("owner_id", ownerId)
      .neq("status", "removed")
      .order("updated_at", { ascending: false }),
  ]);
  const lastBy = new Map<string, string>();
  for (const m of members ?? []) {
    const id = m.job_title_id as string | null;
    if (id && !lastBy.has(id)) lastBy.set(id, `${m.first_name} ${m.last_name}`);
  }
  return (data ?? []).map((t) => ({
    id: t.id as string,
    name: t.name as string,
    suggestedPermissions: expandPermissions((t.suggested_permissions as string[]) ?? []),
    lastMemberName: lastBy.get(t.id as string) ?? null,
  }));
}

export async function teamCap(ownerId: string): Promise<number> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("team_cap", { p_owner: ownerId });
  if (error) {
    console.error("teamCap:", error.message);
    return 0;
  }
  return typeof data === "number" ? data : 0;
}

// D6: picking a title again offers the permissions of the last person saved
// with it. Created on first use, matched case- and space-insensitively.
export async function saveJobTitle(
  ownerId: string,
  name: string,
  permissions: PermissionKey[],
): Promise<string> {
  const service = createServiceClient();
  const clean = name.trim().replace(/\s+/g, " ");
  const { data: existing } = await service
    .from("business_job_titles")
    .select("id, name")
    .eq("owner_id", ownerId);
  const match = (existing ?? []).find((t) => (t.name as string).trim().toLowerCase() === clean.toLowerCase());
  if (match) {
    await service
      .from("business_job_titles")
      .update({ suggested_permissions: permissions, updated_at: new Date().toISOString() })
      .eq("id", match.id)
      .eq("owner_id", ownerId);
    return match.id as string;
  }
  const { data, error } = await service
    .from("business_job_titles")
    .insert({ owner_id: ownerId, name: clean, suggested_permissions: permissions })
    .select("id")
    .single();
  if (error) throw new Error(`saveJobTitle: ${error.message}`);
  return data.id as string;
}

// ── The invitation link ─────────────────────────────────────────────────────

export function inviteUrl(token: string): string {
  return `${siteUrl()}/equipo/entrar?t=${encodeURIComponent(token)}`;
}

// A fresh link for an invitee: the old one stops working (frame 6, «Enviar de
// nuevo» annuls the previous link). Returns the link and when it expires.
export async function issueInviteLink(memberId: string): Promise<{ url: string; expiresAt: string }> {
  const service = createServiceClient();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_HOURS * 3600_000).toISOString();
  const { error: e1 } = await service
    .from("business_member_invite_links")
    .upsert({ member_id: memberId, token, created_at: new Date().toISOString() }, { onConflict: "member_id" });
  if (e1) throw new Error(`issueInviteLink: ${e1.message}`);
  const { error: e2 } = await service
    .from("business_members")
    .update({ invite_expires_at: expiresAt })
    .eq("id", memberId);
  if (e2) throw new Error(`issueInviteLink: ${e2.message}`);
  return { url: inviteUrl(token), expiresAt };
}

// The live link, for «Copiar enlace» on a valid invitation: the same link the
// email carried, so copying it does not break the one Ana may be opening.
export async function currentInviteLink(
  memberId: string,
): Promise<{ url: string; expiresAt: string } | null> {
  const service = createServiceClient();
  const [{ data: link }, { data: m }] = await Promise.all([
    service.from("business_member_invite_links").select("token").eq("member_id", memberId).maybeSingle(),
    service.from("business_members").select("invite_expires_at, status").eq("id", memberId).maybeSingle(),
  ]);
  if (!link?.token || !m?.invite_expires_at || m.status !== "invited") return null;
  if (new Date(m.invite_expires_at as string).getTime() <= Date.now()) return null;
  return { url: inviteUrl(link.token as string), expiresAt: m.invite_expires_at as string };
}

// Sends the invitation through Supabase's invite email (D31). The template
// must print {{ .Data.sevenz_invite_link }}: Supabase's own link would log the
// person in without a password and expire in at most 24 hours.
//
// false when Supabase refuses, which happens when the address already has a
// confirmed account (a person removed and invited again). The screen then
// tells the owner to copy the link instead; nothing is half-done, because the
// row and the link already exist.
export async function sendInviteEmail(
  member: { id: string; email: string; firstName: string; userId: string | null },
  inviteKey: string | null,
  url: string,
): Promise<boolean> {
  // Reserved top-level domains (RFC 2606) never receive mail. The QA suites
  // invite such addresses; sending to them would only bounce through the
  // project's mail sender and hurt its standing. The owner copies the link.
  if (/\.(test|example|invalid|localhost)$/i.test(member.email.trim())) return false;
  const service = createServiceClient();
  // What the email says (frame 7) and the key that links the account to this
  // team. The key is read here and never left to the caller: a resend or an
  // address change used to pass none, and an invitation without it makes
  // handle_new_user open a business of the employee's own (migration 262).
  const { data: row } = await service
    .from("business_members")
    .select("invite_key, owner_id, business_job_titles(name)")
    .eq("id", member.id)
    .maybeSingle();
  const { data: owner } = row
    ? await service
        .rpc("team_business_facts", { p_owner: row.owner_id })
        .maybeSingle<{ first_name: string | null; last_name: string | null; business_name: string | null }>()
    : { data: null };
  // Once an account is linked, handle_new_user clears the key: re-inviting an
  // existing account fires no trigger, so it needs none. Without an account,
  // the invitation creates one, and then the key is what keeps it out of
  // handle_new_user's «new business» branch: no key, no email.
  const key = inviteKey ?? (row?.invite_key as string | null | undefined) ?? null;
  if (!key && !member.userId) {
    console.error("sendInviteEmail: no invite key and no account for", member.id);
    return false;
  }
  const title = (row?.business_job_titles as { name?: string } | null)?.name ?? "";
  const data: Record<string, string> = {
    sevenz_invite_link: url,
    first_name: member.firstName,
    // For the template (frame 7): «Marta González te agregó como Vendedora al
    // equipo de Bodega La Esquina en Sevenz».
    sevenz_owner_name: [owner?.first_name, owner?.last_name].filter(Boolean).join(" ") || "Tu jefe",
    sevenz_business_name: (owner?.business_name as string | null) ?? "su negocio",
    sevenz_job_title: title,
  };
  if (key) data.sevenz_invite_key = key;
  if (member.userId) {
    // An existing unconfirmed invitee: refresh the link in the metadata the
    // template reads, then ask Supabase to send the invitation again.
    await service.auth.admin.updateUserById(member.userId, { user_metadata: data });
  }
  const { error } = await service.auth.admin.inviteUserByEmail(member.email, {
    data,
    redirectTo: `${siteUrl()}/equipo/entrar`,
  });
  if (error) {
    console.error("sendInviteEmail:", error.message);
    return false;
  }
  return true;
}

export async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("auth_user_id_by_email", { p_email: email });
  if (error) {
    console.error("findAuthUserIdByEmail:", error.message);
    return null;
  }
  return (data as string | null) ?? null;
}
