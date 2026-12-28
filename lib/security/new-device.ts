import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { createServiceClient } from "@/lib/supabase/service";
import { securityAccount, trackAccount } from "@/lib/security/account";
import { enviarAvisoAlDueno } from "@/lib/whatsapp/send";
import { sendEmail } from "@/lib/email/resend";
import { deliverableEmail } from "@/lib/security/code-text";
import { siteUrl } from "@/lib/site-url";
import { scheduleAccountReady } from "@/lib/whatsapp/account-ready";
import {
  DEVICE_COOKIE,
  NOT_ME_TOKEN_HOURS,
  deviceText,
  identityFromHeaders,
  newDeviceAlertEmail,
  placeText,
  templateSafe,
  whenText,
} from "@/lib/security/device-text";
import { deviceCookieOptions } from "@/lib/security/session-device";
import { isNewDeviceAlertExempt } from "@/lib/security/alert-exempt";

// WHAT HAPPENS RIGHT AFTER A SHOPKEEPER SIGNS IN (C2 of PL-22). Owner's decision of
// 2026-11-05. Three steps, none of which may fail the sign-in:
//
//   1. Recognise the device: the `sz_device` cookie, or failing that the same browser in
//      the same place in the last 90 days (`register_login_device`, migration 192).
//   2. If it is new and the account already had a known device, send the WhatsApp
//      `new_device_login_alert` with a one-use «No fui yo» button.
//   3. Record it either way, so the list of known devices fills up from day one.
//
// THE ALERT IS BEHIND `NEW_DEVICE_ALERTS=on`. Meta has to approve the template first; until
// then sending would fail at Kapso and fill `whatsapp_sends` with errors. Devices are recorded
// regardless, which is the point of shipping the switch off: by the day it turns on, every
// owner's phone is already known and the first alerts are real ones.
//
// THAT LAST SENTENCE WAS A HOPE, AND IT WAS WRONG. Measured in production on 2026-11-09,
// three days after it shipped: 4 owners had a device, because sessions last and nobody had
// signed in again. An open session now leaves the account's first device too: see
// lib/security/session-device.ts, called from the proxy.
//
// THE NUMBER IS READ INSIDE THE FUNCTION, AT THIS SIGN-IN. A thief who changes the profile's
// WhatsApp number in an earlier session would already own the account; this alert is for the
// moment they come in. Changing the number also notifies the old one (TODO with C2's second
// cut, see PL-18).
//
// AND BY EMAIL, since 2026-12-28 (owner: «También por correo»). The same alert, with the same
// one-use token as a link, goes to the email of the person signing in, so an account without a
// WhatsApp number is now warned too, and so is one whose WhatsApp Meta refuses. One token for
// both roads: whichever is tapped first closes the sessions, and the other then reads «ya usado».
//
// BUSINESS QUESTIONS, in the owner's words of 2026-11-05: «¿fuiste tú?». `New Device Alert
// Sent` says how often an owner's account is opened from an unknown device; `Session Revoked
// By Owner` (the page) says how many of those were not them. If the second stays at zero for
// months, the 90-day rule is too loose or the alerts are noise; if it is not zero, C1 (second
// factor) moves up the list. Both filed under the owner, sent from the server: the browser is
// never trusted with this. The first is a floor only as far as Kapso is.

export type LoginDeviceResult = { isNew: boolean; alerted: boolean };

/** The hash of this browser's `sz_device` cookie, or null when it carries none. What the
 *  second factor (C1) asks about BEFORE a session exists: only the cookie counts there. */
export async function currentDeviceHash(): Promise<string | null> {
  const raw = (await cookies()).get(DEVICE_COOKIE)?.value ?? "";
  return /^[A-Za-z0-9_-]{32,}$/.test(raw) ? sha256(raw) : null;
}

const SILENT: LoginDeviceResult = { isNew: false, alerted: false };

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function alertsEnabled(): boolean {
  return process.env.NEW_DEVICE_ALERTS === "on";
}

export async function recordLoginDevice(user: { id: string; email: string | null }): Promise<LoginDeviceResult> {
  try {
    const jar = await cookies();
    let raw = jar.get(DEVICE_COOKIE)?.value ?? "";
    if (!/^[A-Za-z0-9_-]{32,}$/.test(raw)) {
      raw = randomBytes(24).toString("base64url");
    }
    // Refreshed on every sign-in, and by the proxy on every page, so an active device never
    // ages out. The attributes are shared with the proxy's writer: see `deviceCookieOptions`.
    jar.set(DEVICE_COOKIE, raw, deviceCookieOptions(process.env.NODE_ENV === "production"));

    const identity = identityFromHeaders(await headers());
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("register_login_device", {
      p_owner_id: user.id,
      p_device_hash: sha256(raw),
      p_browser: identity.browser,
      p_country: identity.country,
      p_city: identity.city,
    });
    if (error) {
      console.error("[aparato nuevo] register_login_device:", error.message);
      return SILENT;
    }
    const r = data as {
      ok?: boolean;
      known?: boolean;
      first_ever?: boolean;
      known_devices?: number;
      whatsapp?: string | null;
      owner_country?: string | null;
    } | null;
    if (!r?.ok) return SILENT;
    // The account's first sign-in is also the moment it is told it went live (`account_ready`,
    // 2026-11-12). Old accounts that only now record a device are filtered out inside it.
    const account = await securityAccount(user.id);
    if (r.first_ever && !account.isMember) await scheduleAccountReady(user.id);
    if (r.known || r.first_ever) return { isNew: !r.known, alerted: false };

    const toEmail = deliverableEmail(user.email) ? user.email!.trim() : null;
    if (!alertsEnabled() || (!r.whatsapp && !toEmail)) return { isNew: true, alerted: false };
    // Google Play's review account: see lib/security/alert-exempt.ts. Checked before the
    // «No fui yo» token is created, so no unused button is left behind either.
    if (isNewDeviceAlertExempt(user.id, process.env.NEW_DEVICE_ALERTS_EXEMPT_OWNERS)) {
      return { isNew: true, alerted: false };
    }

    const token = randomBytes(24).toString("base64url");
    const { error: tokenError } = await supabase.rpc("create_not_me_token", {
      p_owner_id: user.id,
      p_token_hash: sha256(token),
      p_ttl_hours: NOT_ME_TOKEN_HOURS,
    });
    if (tokenError) {
      console.error("[aparato nuevo] create_not_me_token:", tokenError.message);
      return { isNew: true, alerted: false };
    }

    const now = new Date().toISOString();
    // One alert per device and day, on both roads: a flaky connection that signs in three times
    // in a morning must not send three messages.
    const period = `${now.slice(0, 10)}:${sha256(raw).slice(0, 12)}`;
    const when = whenText(now, r.owner_country ?? null);
    let byWhatsapp = false;
    if (r.whatsapp) {
      const envio = await enviarAvisoAlDueno({
        // Counted on the business, sent to the person's own phone (276).
        ownerId: account.businessOwnerId,
        to: r.whatsapp,
        plantilla: "new_device_login_alert",
        periodKey: period,
        parametrosCuerpo: [
          { nombre: "when", texto: templateSafe(when) },
          { nombre: "device", texto: templateSafe(deviceText(identity)) },
          { nombre: "place", texto: templateSafe(placeText(identity)) },
        ],
        parametroBoton: { nombre: "1", texto: token },
      });
      byWhatsapp = envio.estado === "enviado";
    }
    let byEmail = false;
    if (toEmail) {
      const mail = newDeviceAlertEmail({
        when,
        device: deviceText(identity),
        place: placeText(identity),
        notMeUrl: `${siteUrl()}/cuenta/no-fui-yo/${token}`,
      });
      const envio = await sendEmail({
        to: toEmail,
        subject: mail.subject,
        text: mail.text,
        idempotencyKey: `device-alert:${user.id}:${period}`,
        tag: "aviso_aparato_nuevo",
      });
      byEmail = envio.ok;
    }
    const alerted = byWhatsapp || byEmail;
    if (alerted) {
      // `by_whatsapp` / `by_email` since 2026-12-28: which road the alert took.
      await trackAccount("New Device Alert Sent", user.id, { known_devices: r.known_devices ?? 0, by_whatsapp: byWhatsapp, by_email: byEmail }, user.email);
    }
    return { isNew: true, alerted };
  } catch (e) {
    // Analytics and alerts never reach the sign-in form: the shopkeeper is already in.
    console.error("[aparato nuevo]:", e instanceof Error ? e.message : e);
    return SILENT;
  }
}

export { mustResetPassword } from "@/lib/security/reset-lock";

export function hashNotMeToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return null;
  return sha256(token);
}
