"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { removeMember } from "@/app/(app)/profile/equipo/actions";

// «Quitar del equipo» (frame 5) and its confirmation (frame 5b). Red because it
// does not undo itself: bringing the person back is a new invitation.
export function RemoveMemberCard({
  member,
}: {
  member: { id: string; firstName: string; lastName: string };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    const result = await removeMember(member.id);
    setPending(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setOpen(false);
    toast.success(`Quitaste a ${member.firstName} ${member.lastName} del equipo`);
    router.push("/profile/equipo");
    router.refresh();
  }

  return (
    <section className="flex flex-col gap-2 rounded-xl border p-4">
      <h2 className="text-[15px] font-medium leading-[22px]">Quitar del equipo</h2>
      <p className="text-[13px] leading-[19px] text-muted-foreground">
        {member.firstName} no podrá entrar más. Lo que registró sigue a su nombre en tu historial.
      </p>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="destructive" className="self-start">
            Quitar del equipo
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Quitar a {member.firstName} {member.lastName} del equipo?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2">
                <p>Deja de poder entrar desde su próxima acción y se cierra su sesión en todos sus aparatos.</p>
                <p>
                  Lo que registró sigue a su nombre en tu historial. Si cambias de idea, agrégalo de nuevo: le
                  llega otra invitación.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                void confirm();
              }}
            >
              {pending ? "Quitando…" : "Quitar del equipo"}
            </AlertDialogAction>
            <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
