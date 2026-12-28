"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { formatAmountForInput, parseTypedAmount } from "@/lib/products/price";
import type { ReadLine } from "@/lib/products/ai-reading";
import { packOptions, readPerPack, type PackAs, type PackChoice } from "@/lib/products/pack";

// «¿CÓMO LO REGISTRAS?», ON EACH PRODUCT THAT CAME IN A PACK. Owner's request of 2026-12-27, and his
// answer to where: «En cada producto». Nothing comes marked: a default would be answered by not
// looking, and it multiplies the stock. `RadioGroup` pills because it is a value chosen, not an
// action (DESIGN-SYSTEM.md, «Una elección se marca; una acción se pulsa»).

export const PILL = "flex h-10 cursor-pointer items-center gap-2 rounded-full border border-border bg-background px-3.5 text-sm text-foreground";

const amount = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 3 });

export function PackQuestion({ line, choice, onChoose }: { line: ReadLine; choice: PackChoice | null; onChoose: (c: PackChoice) => void }) {
  const id = useId();
  const pack = line.presentacion ?? "paquete";
  const label: Record<PackAs, string> = { unit: "Por unidad", kilo: "Por kilo", pack: `Por ${pack}` };
  const per = line.unidades_por_presentacion ?? line.kilos_por_presentacion;
  const [text, setText] = useState(() => formatAmountForInput(choice?.perPack ?? per) ?? "");
  // Units inside a pack are whole; the kilos of a sack may not be.
  const { ref, onChange } = useGroupedAmount(text, change, line.kilos_por_presentacion != null ? 3 : 0);

  function change(value: string) {
    setText(value);
    if (choice) onChoose({ ...choice, perPack: parseTypedAmount(value) });
  }

  return (
    <div className="flex flex-col gap-2">
      <p id={id} className="text-sm font-medium">
        {line.kilos_por_presentacion != null
          ? `Cada ${pack} trae ${amount.format(line.kilos_por_presentacion)} kg. ¿Cómo lo registras?`
          : per != null
            ? `Cada ${pack} trae ${amount.format(per)} unidades. ¿Cómo lo registras?`
            : `Lo compraste por ${pack}. ¿Cómo lo registras?`}
      </p>
      <RadioGroup
        aria-labelledby={id}
        value={choice?.as ?? ""}
        onValueChange={(v) => {
          const as = v as PackAs;
          onChoose({ as, perPack: as === "pack" ? null : (parseTypedAmount(text) ?? readPerPack(line, as)) });
        }}
        className="flex flex-row flex-wrap gap-2"
      >
        {packOptions(line).map((as) => (
          <label key={as} className={PILL}>
            <RadioGroupItem value={as} />
            <span className="whitespace-nowrap">{label[as]}</span>
          </label>
        ))}
      </RadioGroup>
      {choice && choice.as !== "pack" ? (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-per`} className="text-sm font-normal text-muted-foreground">
            {choice.as === "kilo" ? `Kilos por ${pack}` : `Unidades por ${pack}`}
          </Label>
          <Input ref={ref} id={`${id}-per`} inputMode={choice.as === "kilo" ? "decimal" : "numeric"} className="w-24 bg-background text-right tabular-nums" value={text} onChange={onChange} />
        </div>
      ) : null}
    </div>
  );
}
