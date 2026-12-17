import { requireMembership } from "@/lib/team/membership";
import { SignOutButton } from "../sign-out-button";

// Frame 10: taken out of the team while the app was open.
export default async function RemovedPage() {
  const m = await requireMembership("removed");
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Ya no formas parte de este equipo</h1>
        <p className="text-sm text-muted-foreground">
          {m.ownerName} te quitó del equipo de {m.businessName}. Si crees que es un error, habla con {m.ownerName}.
        </p>
      </div>
      <SignOutButton />
    </div>
  );
}
