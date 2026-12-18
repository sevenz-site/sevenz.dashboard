// The dates of the team screens, written as the PL-52 frames write them:
// «2 de dic de 2026» (frame 5), «13 de dic, 10:15» (frames 3 and 6) and
// «hoy, 9:42» (frame 3). In the business's own zone (zonaDelNegocio).

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function parts(iso: string, zona: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zona,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return {
    ymd: `${p.year}-${p.month}-${p.day}`,
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    time: `${Number(p.hour)}:${p.minute}`,
  };
}

export function teamDay(iso: string, zona: string): string {
  const d = parts(iso, zona);
  return `${d.day} de ${MONTHS[d.month - 1]} de ${d.year}`;
}

export function teamDayTime(iso: string, zona: string): string {
  const d = parts(iso, zona);
  return `${d.day} de ${MONTHS[d.month - 1]}, ${d.time}`;
}

// «hoy, 9:42», «ayer, 18:05», or «13 de dic, 10:15».
export function teamLastSeen(iso: string, zona: string, now: Date = new Date()): string {
  const d = parts(iso, zona);
  const today = parts(now.toISOString(), zona).ymd;
  const yesterday = parts(new Date(now.getTime() - 86_400_000).toISOString(), zona).ymd;
  if (d.ymd === today) return `hoy, ${d.time}`;
  if (d.ymd === yesterday) return `ayer, ${d.time}`;
  return teamDayTime(iso, zona);
}
