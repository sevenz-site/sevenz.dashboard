"use client";

import { Checkbox } from "@/components/ui/checkbox";
import {
  groupOptions,
  groupRadioLabel,
  promoCheckboxHelp,
  promoCheckboxLabel,
  type NewProductPromo,
  type NewProductPromoChoice,
} from "@/lib/promotions/new-product";

// THE CAMPAIGN BLOCK OF A NEW PRODUCT (CT-184, frames 32 to 37 of section 2337:21041, approved
// by the owner on 2026-11-28). One component for the quick sheet and «Crear producto» 2/4, so
// the two forms cannot say different things about the same campaign (CLAUDE.md: a visual value
// in two screens is born in a component). The labels and defaults live in
// lib/promotions/new-product.ts; the server applies the choice in `createProduct`.
//
// Draws nothing without a campaign on or scheduled. Also used when EDITING a product (frames
// 38 to 43, approved 2026-11-29): then each campaign carries `current` and the help line
// follows the box (`promoCheckboxHelp`).
export function PromoNewProductField({
  promos,
  choices,
  onChange,
  withWholesale,
  disabled = false,
}: {
  promos: NewProductPromo[];
  choices: NewProductPromoChoice[];
  onChange: (next: NewProductPromoChoice[]) => void;
  // «Crear producto» has a wholesale price, so a different wholesale % is named; the quick
  // sheet only has the retail one.
  withWholesale: boolean;
  disabled?: boolean;
}) {
  if (promos.length === 0) return null;
  const set = (id: string, patch: Partial<NewProductPromoChoice>) =>
    onChange(choices.map((c) => (c.promotionId === id ? { ...c, ...patch } : c)));

  return (
    <div className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      {promos.map((p) => {
        const c = choices.find((x) => x.promotionId === p.id);
        // Frames 34b and 44 to 49: more than one group (counting «Todos») asks which one.
        const options = groupOptions(p);
        const several = options.length > 1;
        return (
          <div key={p.id} className="flex flex-col gap-2.5">
            <label className="flex items-start gap-2 text-sm leading-5">
              <Checkbox
                className="mt-0.5"
                checked={c?.apply === true}
                disabled={disabled}
                onCheckedChange={(v) => set(p.id, { apply: v === true })}
              />
              <span className="flex flex-col gap-0.5">
                {promoCheckboxLabel(p, withWholesale)}
                <span className="text-xs leading-[17px] text-muted-foreground">{promoCheckboxHelp(p, c)}</span>
              </span>
            </label>
            {/* Frame 34b: with several chosen groups, ticking asks which one -- a product is in one
                group only. Our proposal, approved with the frames. */}
            {several && c?.apply ? (
              <div role="radiogroup" aria-label={`Porcentaje en ${p.name}`} className="flex flex-col gap-2.5 pl-[26px]">
                {options.map((g) => (
                  <label key={g.groupId} className="flex items-start gap-2 text-sm leading-5">
                    <input
                      type="radio"
                      name={`promo-${p.id}`}
                      className="mt-0.5 size-4 accent-[#272727]"
                      checked={c.groupId === g.groupId}
                      disabled={disabled}
                      onChange={() => set(p.id, { groupId: g.groupId })}
                    />
                    {groupRadioLabel(g, withWholesale, g === p.all)}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
      {/* Frame 33's line, when there is more than one campaign. */}
      {promos.length > 1 ? (
        <p className="text-xs leading-[17px] text-muted-foreground">Una casilla por campaña. Cada una decide solo la suya.</p>
      ) : null}
    </div>
  );
}
