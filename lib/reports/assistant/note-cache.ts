import { assistantDay } from "@/lib/reports/assistant/day";

// TODAY'S ASSISTANT NOTE, KEPT ON THE PHONE.
//
// Owner's decision of 2026-12-27, asked how Reportes' assistant should stop waiting on the server
// every visit: «Nota guardada en el teléfono». The AI still writes the note on the server once a
// day (`app/api/reportes/asistente/route.ts`, its three attempts and its fallback untouched); the
// phone keeps what came back, so every later visit that day draws it at once instead of waiting
// for a request, a session check and a database read.
//
// WHAT IS NOT KEPT: a degraded note (the fallback when the AI failed). The server tries the AI
// again on the next visit while attempts remain, and a kept fallback would hide the real note
// behind it for the rest of the day.
//
// THE KEY carries the business, Venezuela's day (same as the server's, `assistantDay`) and the
// decimals of dollars and euros, because the note's figures are written with them: changing the
// option must not leave a note with the old decimals on screen.
//
// Signing out deletes every kept note (`clearAssistantNotes`, from the logout dialog), like the
// sale's catalogue: no business's figures stay on a shared phone.
const PREFIX = "sevenz:asistente:";

export type KeptNote = {
  summary: string;
  recommendations: string[];
  links?: unknown[];
  degraded: boolean;
  rating: "useful" | "not_useful" | null;
  empty: boolean;
};

const keyFor = (ownerId: string, decimals: number) => `${PREFIX}${ownerId}:${assistantDay()}:${decimals}`;

export function readKeptNote(ownerId: string, decimals: number): KeptNote | null {
  try {
    const raw = window.localStorage.getItem(keyFor(ownerId, decimals));
    if (!raw) return null;
    const note = JSON.parse(raw) as KeptNote;
    return note && typeof note.summary === "string" && note.summary && !note.degraded ? note : null;
  } catch {
    return null;
  }
}

export function keepNote(ownerId: string, decimals: number, note: KeptNote) {
  if (note.degraded || !note.summary) return;
  try {
    const key = keyFor(ownerId, decimals);
    // Only today's note of this business: yesterday's are dropped as today's arrives.
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(`${PREFIX}${ownerId}:`) && k !== key) window.localStorage.removeItem(k);
    }
    window.localStorage.setItem(key, JSON.stringify(note));
  } catch {
    // Private mode or a full storage: the next visit simply asks the server, as before.
  }
}

export function rateKeptNote(ownerId: string, decimals: number, rating: "useful" | "not_useful") {
  const note = readKeptNote(ownerId, decimals);
  if (note) keepNote(ownerId, decimals, { ...note, rating });
}

export function clearAssistantNotes() {
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PREFIX)) window.localStorage.removeItem(k);
    }
  } catch {}
}
