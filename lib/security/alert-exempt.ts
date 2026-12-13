// ACCOUNTS THAT NEVER GET THE NEW-DEVICE WHATSAPP. Owner's decision of 2026-12-12: «Sí,
// quítalo», for the account Google Play's reviewers sign in with.
//
// Why it exists: every review signs in from a device Sevenz has never seen (Android, US), so
// every review sent the owner a «¿fuiste tú?» alert. On 2026-12-12 he answered one with «No fui
// yo», which closed the reviewers' sessions and locked the account until a new password, in the
// middle of a review. Nothing warned anybody that Google was now locked out.
//
// The list lives in an environment variable, `NEW_DEVICE_ALERTS_EXEMPT_OWNERS`: owner ids
// separated by commas. Ids and not emails because this repo is public: an email here would
// publish the review account's login. A variable and not a database column because it is one
// account, set by hand, and adding it needs no migration in two places.
//
// WHAT THE EXEMPTION COSTS, accepted by the owner: if someone outside Google ever got that
// account's password, nobody would be told. It only silences the alert: the device is still
// recorded, and the change-of-number/email alert and the second factor are untouched.

/** Owner ids listed in the raw variable. Anything that is not a uuid is ignored, so a typo
 *  silences nobody instead of everybody. */
export function exemptOwnerIds(raw: string | undefined | null): Set<string> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => uuid.test(s)),
  );
}

/** Whether this owner's sign-ins from a new device must not send the WhatsApp alert. */
export function isNewDeviceAlertExempt(ownerId: string, raw: string | undefined | null): boolean {
  return exemptOwnerIds(raw).has(ownerId.trim().toLowerCase());
}
