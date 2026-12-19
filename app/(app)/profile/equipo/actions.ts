"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session-context";
import { createServiceClient } from "@/lib/supabase/service";
import { expandPermissions } from "@/lib/permissions/catalog";
import {
  currentInviteLink,
  findAuthUserIdByEmail,
  getMember,
  issueInviteLink,
  saveJobTitle,
  sendInviteEmail,
} from "@/lib/team/server";

// THE TEAM'S SERVER ACTIONS (PL-52 phase 1).
//
// Phase 1: only the owner manages the team. Decision D33 (another person with
// the «Equipo» permissions, within limits) is enforced in phase 2, together
// with every other permission, so the gate here is `isOwner` and nothing else.
//
// Every id that comes from the browser is checked against the owner's own team
// before anything is written (CLAUDE.md, "Explicit ownership checks"): writes
// go through the service client, which bypasses RLS, so this is the only lock.

const TEAM_PATH = "/profile/equipo";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type MemberFormState = {
  error: string | null;
  fieldErrors: Record<string, string>;
  // After an invitation: whether the email left, and the link to copy.
  done: null | { memberId: string; emailSent: boolean; url: string; expiresAt: string };
};

const EMPTY: MemberFormState = { error: null, fieldErrors: {}, done: null };

async function ownerOnly() {
  const ctx = await getSessionContext();
  if (!ctx || !ctx.isOwner) return null;
  return ctx;
}

type Fields = {
  firstName: string;
  lastName: string;
  email: string;
  whatsapp: string;
  jobTitle: string;
  permissions: ReturnType<typeof expandPermissions>;
};

function readFields(formData: FormData): { fields: Fields; fieldErrors: Record<string, string> } {
  const fields: Fields = {
    firstName: String(formData.get("first_name") ?? "").trim(),
    lastName: String(formData.get("last_name") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim().toLowerCase(),
    whatsapp: String(formData.get("whatsapp") ?? "").trim(),
    jobTitle: String(formData.get("job_title") ?? "").trim().replace(/\s+/g, " "),
    // Expanded here, whatever the browser sent: a requirement unticked by a
    // tampered form comes back, and an unknown key is dropped.
    permissions: expandPermissions(formData.getAll("permissions")),
  };
  const fieldErrors: Record<string, string> = {};
  if (!fields.firstName) fieldErrors.first_name = "Completa este campo.";
  else if (fields.firstName.length > 60) fieldErrors.first_name = "Máximo 60 letras.";
  if (!fields.lastName) fieldErrors.last_name = "Completa este campo.";
  else if (fields.lastName.length > 60) fieldErrors.last_name = "Máximo 60 letras.";
  if (!EMAIL_PATTERN.test(fields.email)) fieldErrors.email = "Escribe un correo válido, por ejemplo nombre@correo.com.";
  if (!fields.whatsapp) fieldErrors.whatsapp = "Escribe el número de WhatsApp.";
  if (!fields.jobTitle) fieldErrors.job_title = "Elige un cargo o escribe uno nuevo.";
  else if (fields.jobTitle.length > 40) fieldErrors.job_title = "Máximo 40 letras.";
  return { fields, fieldErrors };
}

// The cap trigger and the guard of 262 speak Postgres; the owner reads this.
function friendlyDbError(message: string, code?: string): string {
  if (code === "SZ102" || message.includes("equipo está completo")) {
    return message.replace(/^.*?(Tu equipo está completo[^"]*).*$/, "$1");
  }
  if (code === "SZ101" || message.includes("ya tiene un negocio")) {
    return "Ese correo ya tiene un negocio en Sevenz. Pídele otro correo.";
  }
  if (code === "23505") return "Esa persona ya está en tu equipo.";
  return "No pudimos guardar. Inténtalo de nuevo.";
}

// Can this address join the owner's team? Shared by «Agregar persona» and by
// an address changed in «Editar persona» (frame 5, decision of 2026-12-11).
// `exceptMemberId` is the person being edited, who may keep their own address.
async function checkEmail(
  ctx: { userId: string; ownerId: string },
  email: string,
  exceptMemberId: string | null,
): Promise<{ error: string } | { existingUserId: string | null; reuseRowId: string | null }> {
  const service = createServiceClient();
  const { data: self } = await service.auth.admin.getUserById(ctx.userId);
  if (self?.user?.email?.toLowerCase() === email) {
    return { error: "Ese es tu correo. Usa el de la persona que vas a agregar." };
  }
  const { data: live } = await service
    .from("business_members")
    .select("id, owner_id")
    .ilike("email", email)
    .neq("status", "removed");
  const clash = (live ?? []).find((r) => r.id !== exceptMemberId);
  if (clash) {
    return {
      error: clash.owner_id === ctx.ownerId ? "Esa persona ya está en tu equipo." : "Esa persona ya está en el equipo de otro negocio.",
    };
  }
  const existingUserId = await findAuthUserIdByEmail(email);
  if (!existingUserId) return { existingUserId: null, reuseRowId: null };
  const { data: isOwner, error: ownerError } = await service.rpc("team_business_facts", { p_owner: existingUserId }).maybeSingle();
  if (ownerError) {
    console.error("team_business_facts:", ownerError.message);
    return { error: "No pudimos comprobar ese correo. Inténtalo otra vez." };
  }
  if (isOwner) return { error: "Ese correo ya tiene un negocio en Sevenz. Pídele otro correo." };
  const { data: rows } = await service
    .from("business_members")
    .select("id, owner_id, status")
    .eq("user_id", existingUserId);
  const mine = (rows ?? []).filter((r) => r.id !== exceptMemberId);
  if (mine.some((r) => r.status !== "removed")) return { error: "Esa persona ya está en el equipo de otro negocio." };
  const here = mine.find((r) => r.owner_id === ctx.ownerId);
  if (here) return { existingUserId, reuseRowId: here.id as string };
  if (mine.length) {
    // Removed from ANOTHER business: the account stays tied to that row (it
    // names them on that business's records), and v1 allows one business per
    // person. Rare enough to refuse plainly.
    return { error: "Ese correo estuvo en el equipo de otro negocio. Pídele otro correo." };
  }
  // An auth user with no row anywhere: an invitation whose row was later
  // reused, or an account from elsewhere. Linking it is the entry page's job.
  return { existingUserId, reuseRowId: null };
}

export async function inviteMember(_prev: MemberFormState, formData: FormData): Promise<MemberFormState> {
  const ctx = await ownerOnly();
  if (!ctx) return { ...EMPTY, error: "Solo el dueño del negocio puede agregar personas." };
  const { fields, fieldErrors } = readFields(formData);
  if (Object.keys(fieldErrors).length) return { ...EMPTY, fieldErrors };

  const service = createServiceClient();
  const check = await checkEmail(ctx, fields.email, null);
  if ("error" in check) return { ...EMPTY, fieldErrors: { email: check.error } };
  const existingUserId = check.existingUserId;
  const reuseRowId = check.reuseRowId;

  let jobTitleId: string;
  try {
    jobTitleId = await saveJobTitle(ctx.ownerId, fields.jobTitle, fields.permissions);
  } catch (e) {
    console.error("inviteMember: job title", e);
    return { ...EMPTY, error: "No pudimos guardar. Inténtalo de nuevo." };
  }

  const row = {
    first_name: fields.firstName,
    last_name: fields.lastName,
    email: fields.email,
    whatsapp: fields.whatsapp,
    job_title_id: jobTitleId,
    permissions: fields.permissions,
    status: "invited" as const,
    invited_at: new Date().toISOString(),
    activated_at: null,
    removed_at: null,
    suspended_from: null,
  };

  let memberId: string;
  let inviteKey: string | null = null;
  if (reuseRowId) {
    const { error } = await service
      .from("business_members")
      .update(row)
      .eq("id", reuseRowId)
      .eq("owner_id", ctx.ownerId);
    if (error) return { ...EMPTY, error: friendlyDbError(error.message, error.code) };
    memberId = reuseRowId;
  } else {
    const { data, error } = await service
      .from("business_members")
      .insert({ ...row, owner_id: ctx.ownerId })
      .select("id, invite_key")
      .single();
    if (error || !data) return { ...EMPTY, error: friendlyDbError(error?.message ?? "", error?.code) };
    memberId = data.id as string;
    inviteKey = data.invite_key as string;
  }

  const link = await issueInviteLink(memberId);
  const emailSent = existingUserId
    ? false // Supabase will not invite a confirmed account: the owner copies the link.
    : await sendInviteEmail(
        { id: memberId, email: fields.email, firstName: fields.firstName, userId: null },
        inviteKey,
        link.url,
      );

  revalidatePath(TEAM_PATH);
  return { ...EMPTY, done: { memberId, emailSent, ...link } };
}

export async function updateMember(_prev: MemberFormState, formData: FormData): Promise<MemberFormState> {
  const ctx = await ownerOnly();
  if (!ctx) return { ...EMPTY, error: "Solo el dueño del negocio puede editar el equipo." };
  const memberId = String(formData.get("member_id") ?? "");
  const member = await getMember(ctx.ownerId, memberId);
  if (!member) return { ...EMPTY, error: "Esa persona ya no está en tu equipo." };

  const { fields, fieldErrors } = readFields(formData);
  if (Object.keys(fieldErrors).length) return { ...EMPTY, fieldErrors };

  const service = createServiceClient();
  // Frame 5, decision of 2026-12-11: the owner may change the address. An
  // active person signs in with the new one from their next sign-in, same
  // password; an invitee gets the invitation at the new one and the old link
  // stops working.
  const emailChanged = fields.email !== member.email.toLowerCase();
  if (emailChanged) {
    const check = await checkEmail(ctx, fields.email, member.id);
    if ("error" in check) return { ...EMPTY, fieldErrors: { email: check.error } };
    if (check.existingUserId && check.existingUserId !== member.userId) {
      return { ...EMPTY, fieldErrors: { email: "Ese correo ya tiene una cuenta en Sevenz. Pídele otro correo." } };
    }
    if (member.userId) {
      const { error: authError } = await service.auth.admin.updateUserById(member.userId, {
        email: fields.email,
        email_confirm: true,
      });
      if (authError) {
        console.error("updateMember: auth email", authError.message);
        return { ...EMPTY, error: "No pudimos cambiar el correo. Inténtalo de nuevo." };
      }
    }
  }
  let jobTitleId: string;
  try {
    jobTitleId = await saveJobTitle(ctx.ownerId, fields.jobTitle, fields.permissions);
  } catch (e) {
    console.error("updateMember: job title", e);
    return { ...EMPTY, error: "No pudimos guardar. Inténtalo de nuevo." };
  }
  const { error } = await service
    .from("business_members")
    .update({
      first_name: fields.firstName,
      last_name: fields.lastName,
      email: fields.email,
      whatsapp: fields.whatsapp,
      job_title_id: jobTitleId,
      permissions: fields.permissions,
    })
    .eq("id", member.id)
    .eq("owner_id", ctx.ownerId);
  if (error) return { ...EMPTY, error: friendlyDbError(error.message, error.code) };

  if (emailChanged && member.status === "invited") {
    const link = await issueInviteLink(member.id);
    const emailSent = await sendInviteEmail(
      { id: member.id, email: fields.email, firstName: fields.firstName, userId: member.userId },
      null,
      link.url,
    );
    revalidatePath(TEAM_PATH);
    return { ...EMPTY, done: { memberId: member.id, emailSent, ...link } };
  }

  revalidatePath(TEAM_PATH);
  return { ...EMPTY, done: { memberId: member.id, emailSent: false, url: "", expiresAt: "" } };
}

export type SimpleResult = { ok: true } | { ok: false; error: string };

// Frame 7: the row stays (it names the person on what they recorded); the
// access ends now, on the phone already in their hand.
export async function removeMember(memberId: string): Promise<SimpleResult> {
  const ctx = await ownerOnly();
  if (!ctx) return { ok: false, error: "Solo el dueño del negocio puede quitar personas." };
  const member = await getMember(ctx.ownerId, memberId);
  if (!member) return { ok: false, error: "Esa persona ya no está en tu equipo." };
  const service = createServiceClient();
  const { error } = await service
    .from("business_members")
    .update({ status: "removed", removed_at: new Date().toISOString(), suspended_from: null, invite_expires_at: null })
    .eq("id", member.id)
    .eq("owner_id", ctx.ownerId);
  if (error) return { ok: false, error: "No pudimos quitarla. Inténtalo de nuevo." };
  await service.from("business_member_invite_links").delete().eq("member_id", member.id);
  if (member.userId) {
    const { error: e2 } = await service.rpc("end_member_sessions", { p_user: member.userId });
    if (e2) console.error("removeMember: end_member_sessions", e2.message);
  }
  revalidatePath(TEAM_PATH);
  return { ok: true };
}

export type LinkResult =
  | { ok: true; url: string; expiresAt: string; emailSent: boolean }
  | { ok: false; error: string };

// «Enviar de nuevo» (frame 6): a new link, the old one stops working.
export async function resendInvite(memberId: string): Promise<LinkResult> {
  const ctx = await ownerOnly();
  if (!ctx) return { ok: false, error: "Solo el dueño del negocio puede invitar." };
  const member = await getMember(ctx.ownerId, memberId);
  if (!member || member.status !== "invited") return { ok: false, error: "Esa invitación ya no está pendiente." };
  const link = await issueInviteLink(member.id);
  const emailSent = await sendInviteEmail(
    { id: member.id, email: member.email, firstName: member.firstName, userId: member.userId },
    null,
    link.url,
  );
  revalidatePath(TEAM_PATH);
  return { ok: true, ...link, emailSent };
}

// «Copiar enlace» on a live invitation (frame 3): the same link the email
// carried. An expired one is not copied; the card offers «Enviar de nuevo».
export async function copyInviteLink(memberId: string): Promise<LinkResult> {
  const ctx = await ownerOnly();
  if (!ctx) return { ok: false, error: "Solo el dueño del negocio puede invitar." };
  const member = await getMember(ctx.ownerId, memberId);
  if (!member || member.status !== "invited") return { ok: false, error: "Esa invitación ya no está pendiente." };
  const link = await currentInviteLink(member.id);
  if (!link) return { ok: false, error: "El enlace venció. Toca «Enviar de nuevo»." };
  return { ok: true, ...link, emailSent: false };
}

// Frame 9: after a plan change, the owner picks who stays. The list carries
// everyone still in the team, so it also changes the pick later («puedes
// cambiarlas cuando quieras»): whoever is in and not picked steps out first,
// freeing their place, then the picked ones come back as they were.
export async function chooseWhoStays(memberIds: string[]): Promise<SimpleResult> {
  const ctx = await ownerOnly();
  if (!ctx) return { ok: false, error: "Solo el dueño del negocio puede elegir." };
  const ids = [...new Set(memberIds.filter((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))];
  const service = createServiceClient();
  const { data: rows } = await service
    .from("business_members")
    .select("id, status")
    .eq("owner_id", ctx.ownerId)
    .in("status", ["invited", "active", "suspended"]);
  const known = new Map((rows ?? []).map((r) => [r.id as string, r.status as string]));
  if (ids.some((id) => !known.has(id))) return { ok: false, error: "Esa persona ya no está en tu equipo." };

  const stepOut = [...known].filter(([id, st]) => st !== "suspended" && !ids.includes(id)).map(([id]) => id);
  const comeBack = ids.filter((id) => known.get(id) === "suspended");

  for (const id of stepOut) {
    const st = known.get(id) as "invited" | "active";
    await service
      .from("business_members")
      .update({ status: "suspended", suspended_from: st })
      .eq("id", id)
      .eq("owner_id", ctx.ownerId);
  }
  const { error } = await service.rpc("choose_team_after_plan_change", {
    p_owner: ctx.ownerId,
    p_members: comeBack,
  });
  if (error) {
    // Put back whoever stepped out, so a refused pick changes nothing.
    if (stepOut.length) {
      await service.rpc("choose_team_after_plan_change", { p_owner: ctx.ownerId, p_members: stepOut });
    }
    if (error.code === "SZ102" || error.code === "SZ103") return { ok: false, error: error.message };
    console.error("chooseWhoStays:", error.message);
    return { ok: false, error: "No pudimos guardar. Inténtalo de nuevo." };
  }
  for (const id of stepOut) {
    const { data: m } = await service.from("business_members").select("user_id").eq("id", id).maybeSingle();
    if (m?.user_id) await service.rpc("end_member_sessions", { p_user: m.user_id });
  }
  revalidatePath(TEAM_PATH);
  return { ok: true };
}
