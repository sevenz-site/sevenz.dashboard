import { createSessionlessBrowserClient } from "@/lib/supabase/client";
import { removeUploads, signUpload, type UploadBucket } from "@/lib/storage/signed-upload-actions";

// EVERY BROWSER UPLOAD GOES THROUGH HERE since the session cookie became HttpOnly
// (2026-12-08). The server signs, the browser sends: see lib/storage/signed-upload-actions.ts.
//
// Throws on failure, like the `storage.upload` calls it replaced did, so each screen keeps
// its own catch and its own message without changing.

export async function uploadFile(
  bucket: UploadBucket,
  path: string,
  body: Blob,
  options: { contentType: string; cacheControl?: string },
): Promise<void> {
  const signed = await signUpload(bucket, path);
  if (!signed.ok) throw new Error(signed.error);
  const { error } = await createSessionlessBrowserClient()
    .storage.from(bucket)
    .uploadToSignedUrl(path, signed.value.token, body, options);
  if (error) throw error;
}

/** Best effort; never throws. */
export function discardUploads(bucket: UploadBucket, paths: string[]): void {
  void removeUploads(bucket, paths).catch((e) => console.error("[discardUploads]", e));
}
