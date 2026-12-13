"use client";

import { useEffect } from "react";

// THE TILL SOUND ON A NEW ORDER (MS-5). Owner's request of 2026-12-12: «a las notificaciones push
// agregales un sonido, sonido de caja registradora ingresando dinero», and then «con la app
// abierta y también cerrada».
//
// WHAT IS POSSIBLE, told to the owner before building: a web page cannot choose the sound of its
// notifications. Chrome on Android, Safari on iPhone and the Play app (which shows its
// notifications through Chrome) all play the phone's own tone. So with the app closed it rings
// the phone's tone, and only the open app, on screen, can play this one. The worker tells every
// open window (public/sw.js); this plays the till only when the window is visible.
//
// ONLY A NEW CATALOG ORDER RINGS: it is money coming in. «Un aviso no llegó» is a problem to fix,
// and a till sound on it would say the opposite.
//
// THE SOUND IS SYNTHESISED, not a file: no licence to check, nothing to download. A short
// mechanical rattle (the drawer) and then two bell strikes (the «ching»).
//
// AUTOPLAY: a browser only lets a page make sound after a tap on it. The context is unlocked on
// the first tap of the visit, so a page opened and never touched stays silent -- the
// notification still shows.
const RINGS: ReadonlySet<string> = new Set(["catalog_order"]);

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx ??= new Ctor();
  return ctx;
}

function bell(a: AudioContext, at: number, gain: number) {
  // Bell partials of a small till bell, decaying at different speeds.
  for (const [freq, level, decay] of [
    [2093, 1, 0.9],
    [2637, 0.6, 0.6],
    [4186, 0.25, 0.3],
  ] as const) {
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain * level, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(g).connect(a.destination);
    osc.start(at);
    osc.stop(at + decay + 0.05);
  }
}

function drawer(a: AudioContext, at: number) {
  // Filtered noise in three quick clicks: the drawer sliding out.
  const length = Math.floor(a.sampleRate * 0.18);
  const buffer = a.createBuffer(1, length, a.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const t = i / a.sampleRate;
    const click = Math.exp(-((t % 0.06) * 90));
    data[i] = (Math.random() * 2 - 1) * click;
  }
  const src = a.createBufferSource();
  src.buffer = buffer;
  const filter = a.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 1800;
  filter.Q.value = 0.8;
  const g = a.createGain();
  g.gain.value = 0.35;
  src.connect(filter).connect(g).connect(a.destination);
  src.start(at);
}

export function playCashSound() {
  const a = audio();
  if (!a) return;
  void a.resume().then(() => {
    const t = a.currentTime + 0.02;
    drawer(a, t);
    bell(a, t + 0.2, 0.35);
    bell(a, t + 0.32, 0.25);
  });
}

export function PushCashSound() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const unlock = () => {
      void audio()?.resume();
    };
    window.addEventListener("pointerdown", unlock, { once: true });

    const onMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; kind?: string | null } | null;
      if (msg?.type !== "sevenz-push" || !msg.kind || !RINGS.has(msg.kind)) return;
      if (document.visibilityState !== "visible") return;
      playCashSound();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, []);

  return null;
}
