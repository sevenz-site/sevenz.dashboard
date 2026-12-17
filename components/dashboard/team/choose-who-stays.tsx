"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { chooseWhoStays } from "@/app/(app)/profile/equipo/actions";

// «Elige quién sigue» (frame 9 of PL-52, D2). With the cap reached, the other
// boxes are off and the line under the list says how to change.
export function ChooseWhoStays({
  people,
  cap,
  initiallyChosen,
}: {
  people: { id: string; name: string; jobTitle: string | null }[];
  cap: number;
  // Who is in now (after an earlier pick): ticked from the start.
  initiallyChosen: string[];
}) {
  const router = useRouter();
  const room = cap;
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(initiallyChosen.slice(0, cap)));
  const [pending, setPending] = useState(false);
  const atCap = chosen.size >= room;

  function flip(id: string) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < room) next.add(id);
      return next;
    });
  }

  async function save() {
    setPending(true);
    const result = await chooseWhoStays([...chosen]);
    setPending(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    router.push("/profile/equipo");
    router.refresh();
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <p className="text-sm font-medium">
        Elegidas: {chosen.size} de {room}
      </p>
      <section className="flex flex-col rounded-xl border">
        {people.map((p, i) => {
          const on = chosen.has(p.id);
          const off = !on && atCap;
          return (
            <label
              key={p.id}
              className={`flex items-center gap-3 px-4 py-3 ${i > 0 ? "border-t" : ""} ${off ? "" : "cursor-pointer"}`}
            >
              <Checkbox checked={on} disabled={off} onCheckedChange={() => flip(p.id)} />
              <span className="flex min-w-0 flex-col">
                <span className={`text-sm font-medium ${off ? "text-muted-foreground" : ""}`}>{p.name}</span>
                {p.jobTitle ? <span className="text-[13px] text-muted-foreground">{p.jobTitle}</span> : null}
              </span>
            </label>
          );
        })}
      </section>
      {atCap && room > 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Para elegir a otra persona, desmarca primero a una de las elegidas.
        </p>
      ) : null}
      <StickyActions>
        <Button type="button" className="w-full" disabled={pending || chosen.size === 0} onClick={save}>
          {pending
            ? "Guardando…"
            : `Guardar: ${chosen.size === 1 ? "sigue 1 persona" : `siguen ${chosen.size} personas`}`}
        </Button>
      </StickyActions>
    </div>
  );
}
