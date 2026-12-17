import { findOpenInvite } from "@/lib/team/entry";
import { EntryForm } from "./entry-form";
import { LinkGone } from "./link-gone";

// The link of the invitation (frames 8 and 8b of PL-52). Public route: see
// lib/supabase/middleware.ts.
export default async function EntryPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const invite = t ? await findOpenInvite(t) : null;
  if (!invite || !t) return <LinkGone />;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Crea tu contraseña</h1>
        <p className="text-sm text-muted-foreground">
          Entrarás a {invite.businessName} como {invite.firstName} {invite.lastName}.
        </p>
      </div>
      <EntryForm token={t} email={invite.email} />
    </div>
  );
}
