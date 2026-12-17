"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// Frame 8c: once, on the first entry. «Activar» leads to «Seguridad de la
// cuenta» on this same screen (frame 12).
export function WelcomeDialog({ businessName, ownerName }: { businessName: string; ownerName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  function close(goTo?: string) {
    setOpen(false);
    router.replace(goTo ?? "/equipo/perfil");
  }
  return (
    <AlertDialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Ya estás en {businessName}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <p>
                Ves y haces lo que {ownerName} te permitió. Si necesitas algo más, pídeselo a {ownerName}.
              </p>
              <p>
                Protege tu cuenta: con la verificación en dos pasos te pedimos un código por WhatsApp al entrar desde
                otro aparato.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={() => close("/equipo/perfil#seguridad")}>
            Activar verificación en dos pasos
          </AlertDialogAction>
          <AlertDialogCancel onClick={() => close()}>Ahora no</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
