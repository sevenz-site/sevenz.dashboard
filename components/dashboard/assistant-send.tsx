// THE ASSISTANT'S ROUND SEND BUTTON, drawn in two places: the assistant's own field (B1) and the
// field inside Reportes' assistant card (A1, A1b, D44). Written once so the two never drift
// (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un componente»).
// 40px, round, the D54 gradient from top to bottom (#A908B1 → #0024A8), a #dadada arrow.

export const ASSISTANT_SEND_DISC =
  "flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#A908B1] to-[#0024A8] text-[#dadada]";

export function AssistantSendIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path transform="translate(3 4)" d="M 0 16 L 0 0 L 19 8 L 0 16 Z M 2 13 L 13.850000381469727 8 L 2 3 L 2 6.5 L 8 8 L 2 9.5 L 2 13 Z" />
    </svg>
  );
}
