"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/supabase/current-user";
import { createServiceClient } from "@/lib/supabase/service";

// The employee's own name (frame 12). The row is found by the session's own
// user id, never by an id from the browser, and only the two name columns
// change: permissions, title and address stay the owner's to decide.
export async function saveMyName(_prev: { error: string | null; ok: boolean }, formData: FormData) {
  const user = await getCurrentUser();
  if (!user) return { error: "Tu sesión terminó. Entra de nuevo.", ok: false };
  const firstName = String(formData.get("first_name") ?? "").trim();
  const lastName = String(formData.get("last_name") ?? "").trim();
  if (!firstName || !lastName) return { error: "Completa tu nombre y tu apellido.", ok: false };
  if (firstName.length > 60 || lastName.length > 60) return { error: "Máximo 60 letras.", ok: false };
  const { data, error } = await createServiceClient()
    .from("business_members")
    .update({ first_name: firstName, last_name: lastName })
    .eq("user_id", user.id)
    .eq("status", "active")
    .select("id");
  if (error || !data?.length) return { error: "No pudimos guardar. Inténtalo de nuevo.", ok: false };
  revalidatePath("/equipo/perfil");
  return { error: null, ok: true };
}
