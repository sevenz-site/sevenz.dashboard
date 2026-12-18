import Link from "next/link";
import { Button } from "@/components/ui/button";

// Frame 8b: no business and no owner named, since an old link may be in
// someone else's hands.
export function LinkGone() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Este enlace ya no sirve</h1>
        <p className="text-sm text-muted-foreground">
          Venció o ya se usó. Pídele a quien te invitó que te envíe uno nuevo desde Sevenz.
        </p>
      </div>
      <p className="text-sm">Si ya creaste tu contraseña, entra con tu correo.</p>
      <Button asChild className="w-full">
        <Link href="/login">Ir a iniciar sesión</Link>
      </Button>
    </div>
  );
}
