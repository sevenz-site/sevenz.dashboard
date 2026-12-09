"use server";

import { createClient } from "@/lib/supabase/server";

// THE SERVER HALF OF EVERY UPLOAD THE BROWSER MAKES (owner's decision of 2026-12-08, HttpOnly).
//
// Until that day the browser uploaded logos, covers, banners, product photos, client photos
// and receipts straight to Storage with the owner's session, read from the cookie by
// JavaScript. With the cookie HttpOnly the browser has no session, so it asks here for a
// one-use signed upload URL and sends the file with it (`lib/storage/upload.ts`). The file
// still goes browser → Storage directly: routing the bytes through a server action would
// hit its 6 MB body limit and double the upload on a weak signal.
//
// TWO CHECKS, ON PURPOSE (CLAUDE.md, «Explicit ownership checks in server actions»):
//   1. Here, in code: the path must sit in the caller's own folder, `<user id>/…`, in one of
//      the four buckets the app writes to, with no way to climb out of it.
//   2. Storage's own policy: the URL is minted with the OWNER'S client, so Supabase checks
//      the bucket's insert policy for him before signing. A service-role client would skip
//      that second layer, which is why it is not used.

const BUCKETS = ["attachments", "logos", "client-profile-pictures", "product-photos"] as const;
export type UploadBucket = (typeof BUCKETS)[number];

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const FAILED = "No pudimos subir la imagen. Revisa tu conexión e intenta de nuevo.";

function ownPath(userId: string, bucket: string, path: string): boolean {
  return (
    (BUCKETS as readonly string[]).includes(bucket) &&
    path.startsWith(`${userId}/`) &&
    path.length > userId.length + 1 &&
    !path.includes("..") &&
    !path.includes("//") &&
    !path.includes("\\")
  );
}

/** A one-use token to upload `path`, or a refusal. Never overwrites an existing object. */
export async function signUpload(bucket: UploadBucket, path: string): Promise<Result<{ token: string }>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión se cerró. Entra de nuevo para subir la imagen." };
  if (!ownPath(user.id, bucket, path)) return { ok: false, error: FAILED };

  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data) {
    console.error("[signUpload]", bucket, error?.message);
    return { ok: false, error: FAILED };
  }
  return { ok: true, value: { token: data.token } };
}

/**
 * Removes uploads nobody saved (a logo replaced before «Guardar», a dropped banner). Best
 * effort, exactly like the browser call it replaces: a leftover costs a few KB in the owner's
 * own folder, so a failure is logged and never shown.
 */
export async function removeUploads(bucket: UploadBucket, paths: string[]): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const own = paths.filter((p) => ownPath(user.id, bucket, p));
  if (own.length === 0) return;
  const { error } = await supabase.storage.from(bucket).remove(own);
  if (error) console.error("[removeUploads]", bucket, error.message);
}
