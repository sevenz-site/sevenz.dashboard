"use client";

import { esIphone, yaEstaInstalada } from "@/lib/install-prompt";
import { installSource } from "@/lib/install-source";

// WHAT THIS BROWSER CAN DO WITH PUSH (MS-5). Shared by the Inicio card and Mi negocio, so the
// two never disagree about whether this phone can receive notices.
//
//   unsupported -- no Push API at all (an old browser). Nothing is drawn: there is nothing
//                  the owner can do from here, and the frames draw no state for it.
//   iphone_not_installed -- iPhone in Safari: push only reaches an app added to the home
//                  screen (iOS 16.4+). Frame 4 explains how; the Inicio card is not shown.
//   denied      -- the owner said «No permitir», or blocked it later. The page cannot ask
//                  again; frame 4 says where to change it.
//   default     -- never asked: the card can offer it.
//   granted     -- the permission is there (always so in the Play app). Whether THIS device
//                  is subscribed is a separate question: `currentEndpoint`.
export type PushCapability = "unsupported" | "iphone_not_installed" | "denied" | "default" | "granted";

export function pushCapability(): PushCapability {
  if (typeof window === "undefined") return "unsupported";
  const hasApi = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!hasApi) return esIphone() && !yaEstaInstalada() ? "iphone_not_installed" : "unsupported";
  const p = Notification.permission;
  return p === "granted" ? "granted" : p === "denied" ? "denied" : "default";
}

export function pushSource(): "web" | "play" {
  return installSource() === "play" ? "play" : "web";
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  try {
    // components/sw-register.tsx registers /sw.js on every page; wait for it, bounded, so a
    // worker that never activates cannot hang the switch.
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
    ]);
  } catch {
    return null;
  }
}

export async function currentEndpoint(): Promise<string | null> {
  if (pushCapability() !== "granted") return null;
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub?.endpoint ?? null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type DeviceSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

// Asks for the permission if it was never asked (this is what opens the phone's own dialog,
// frame 2), then subscribes this browser. Returns null with the permission's answer when
// there is nothing to save.
type SubscribeResult =
  | { ok: true; device: DeviceSubscription }
  | { ok: false; reason: "denied" | "dismissed" | "unsupported" | "error" };

// One subscription at a time. Two calls that overlap (the silent re-subscription of
// push-prompt-dialog.tsx runs again when its effect re-runs) each found no subscription and each
// created one, so the owner got two rows for one browser, and the older endpoint failed as
// «gone» on the next send. Seen in the test of 2026-12-12; the overlapping call now waits for
// the first.
let inFlight: Promise<SubscribeResult> | null = null;

export function subscribeThisDevice(): Promise<SubscribeResult> {
  inFlight ??= subscribeOnce().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function subscribeOnce(): Promise<SubscribeResult> {
  if (pushCapability() === "unsupported" || pushCapability() === "iphone_not_installed") {
    return { ok: false, reason: "unsupported" };
  }
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key) return { ok: false, reason: "unsupported" };
  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission === "denied") return { ok: false, reason: "denied" };
  if (permission !== "granted") return { ok: false, reason: "dismissed" };
  try {
    const reg = await registration();
    if (!reg) return { ok: false, reason: "error" };
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return { ok: false, reason: "error" };
    return { ok: true, device: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } } };
  } catch (e) {
    console.error("[push] subscribe:", e);
    return { ok: false, reason: "error" };
  }
}

// Turning push off on this device: the browser forgets the address, so even a send that
// raced the server's update cannot reach it.
export async function unsubscribeThisDevice(): Promise<string | null> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  try {
    await sub.unsubscribe();
  } catch {
    // The server side is what stops the sends; this is the second lock.
  }
  return endpoint;
}

// The owner switched push off on this device from Mi negocio: the Play app's automatic
// subscription must not switch it back on at the next visit.
const OFF_KEY = "sevenz:push-off-here";

function flag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function setFlag(key: string, on: boolean) {
  try {
    if (on) window.localStorage.setItem(key, "1");
    else window.localStorage.removeItem(key);
  } catch {
    // Private mode: the flag is lost, and the Play app may subscribe again on its own.
  }
}

export const pushOffHere = () => flag(OFF_KEY);
export const setPushOffHere = (on: boolean) => setFlag(OFF_KEY, on);
