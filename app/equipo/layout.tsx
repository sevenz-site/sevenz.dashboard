// The employee's own screens in PL-52 phase 1: the first entry (frames 8, 8b),
// the welcome (8c), «Mi perfil» (12) and the no-access ones (9c, 10). Outside
// app/(app) on purpose: they carry no app header (frame 8: «todavía no está
// dentro»), and the app layout lets only the owner through until phase 2.
//
// After «No fui yo» these screens close like the owner's app does: each one asks through
// requireMembership (lib/security/reset-gate.ts).
export default function TeamMemberLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col p-4 pt-8 md:pt-16">{children}</main>;
}
