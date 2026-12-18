import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { closeIfResetPending } from "@/lib/security/reset-gate";

// WHAT A SIGNED-IN PERSON WHO IS NOT AN OWNER IS (migration 275's
// my_membership). The employee screens of phase 1 branch on `access`:
//   active   welcome and «Mi perfil» (frames 8c, 12)
//   no_plan  «Tu acceso está en pausa» (frame 9c)
//   removed  «Ya no formas parte de este equipo» (frame 10)
//   invited  has no password yet: nothing to show but the sign-in

export type Membership = {
  memberId: string;
  ownerId: string;
  access: "active" | "no_plan" | "removed" | "invited";
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  businessName: string;
  ownerName: string;
};

export const getMyMembership = cache(async (): Promise<Membership | null> => {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await getRequestClient();
  const { data, error } = await supabase.rpc("my_membership");
  if (error) {
    console.error("getMyMembership:", error.message);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        member_id: string;
        owner_id: string;
        access: Membership["access"];
        first_name: string;
        last_name: string;
        job_title: string | null;
        business_name: string | null;
        owner_first_name: string | null;
        owner_last_name: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    memberId: row.member_id,
    ownerId: row.owner_id,
    access: row.access,
    firstName: row.first_name,
    lastName: row.last_name,
    jobTitle: row.job_title,
    businessName: row.business_name ?? "tu negocio",
    ownerName: [row.owner_first_name, row.owner_last_name].filter(Boolean).join(" ") || "el dueño",
  };
});

// Where a non-owner belongs right now. Used by the app's door (an employee who
// reaches an owner screen) and by each employee screen (to land on the right one).
export function memberHome(m: Membership | null): string {
  if (!m || m.access === "invited") return "/login";
  if (m.access === "removed") return "/equipo/fuera";
  if (m.access === "no_plan") return "/equipo/sin-acceso";
  return "/equipo/perfil";
}

// For a screen meant for one `access`: anyone else goes where they belong.
export async function requireMembership(access: Membership["access"]): Promise<Membership> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const [m] = await Promise.all([getMyMembership(), closeIfResetPending()]);
  if (!m) redirect("/dashboard"); // an owner, or nobody we know: the app decides
  if (m.access !== access) redirect(memberHome(m));
  return m;
}
