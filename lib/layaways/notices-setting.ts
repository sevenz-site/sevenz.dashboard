// THE LAYAWAY NOTICES' SETTING, AS THE OWNER SEES IT (CT-186, frames 1d, 1e, 1f, 1g, 28, 28b, 28c).
//
// Owner's decision of 2026-12-08: «Las notificaciones de apartado deben ser un checkbox
// independiente a las notificaciones ya existentes». Its own switch in Mi negocio, and a box in
// the layaway payment, both writing `owners.layaway_whatsapp_notices` (236, default true): «Es el
// mismo interruptor que el de Mi negocio» (frame 1g). With Max or in the trial they come on by
// default (his answer that day, «Encendida, como dicen 1d y 1e»).
//
// THE PLAN IS DECIDED IN SQL, by `layaway_notices_plan` (244), the same function the sender reads
// through `layaway_notices_blocked_reason`: this file only turns its answer into what each screen
// draws, so the payment box and the Mi negocio switch cannot disagree with each other, nor with
// whether the message actually goes out.

export type LayawayNoticesPlan = "max" | "trial" | "none";

export type LayawayNoticesSetting = {
  plan: LayawayNoticesPlan;
  // The owner's own choice (the column). A business without the plan keeps its `true` default,
  // but nothing goes out: `effectiveOn` is what the switch shows.
  switchedOn: boolean;
  // The trial's last day, written in the business's own calendar («31 de diciembre»), for 1e.
  // Null outside the trial, or with no end date.
  trialEndsLabel: string | null;
  // A paused account sends nothing and cannot set a layaway aside; the box is not drawn.
  paused: boolean;
};

// What the payment's box draws, under «Si el cliente cancela»:
//   active  -- 1d: «Ya tienes activas…», no box.
//   trial   -- 1e: «Tienes activas… durante tu prueba gratis», no box.
//   off     -- 1g: the box, unticked; ticking it switches them on at once.
//   upsell  -- 1f: the box, unticked; ticking it opens the Max notice and saves nothing.
//   null    -- nothing (paused, or the setting could not be read: yesterday's screen).
export type LayawayNoticesBox = "active" | "trial" | "off" | "upsell";

export function layawayNoticesBox(s: LayawayNoticesSetting | null): LayawayNoticesBox | null {
  if (!s || s.paused) return null;
  if (s.plan === "none") return "upsell";
  if (!s.switchedOn) return "off";
  return s.plan === "trial" ? "trial" : "active";
}

// Whether the Mi negocio switch reads «on»: the owner's choice AND a plan that includes them.
// Frame 28 draws a business without the plan with the switch off, though its column is `true`.
export function layawayNoticesEffectiveOn(s: LayawayNoticesSetting): boolean {
  return s.switchedOn && s.plan !== "none";
}

// «31 de diciembre», in the business's zone: the trial ends at 23:59:59 of its last day there
// (migration 171), so a UTC date would move it a day for anyone after 8 p.m. in Caracas.
export function trialEndsLabel(endsAt: string | null | undefined, country: string | null | undefined): string | null {
  if (!endsAt) return null;
  const d = new Date(endsAt);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("es", {
    day: "numeric",
    month: "long",
    timeZone: country === "VE" ? "America/Caracas" : "America/Bogota",
  }).format(d);
}
