"use client";

import { LockIcon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_GROUPS,
  allState,
  groupState,
  isLocked,
  toggle,
  toggleAll,
  toggleGroup,
  unlockHint,
  type PermissionKey,
  type TriState,
} from "@/lib/permissions/catalog";

// «Qué puede ver y hacer» (frame 4 of PL-52, node 2630:36080, with the
// 2026-12-13 adjustments: select all, per-group select all, the «Equipo» group).
//
// Every rule lives in lib/permissions/catalog.ts and is shared with the server,
// which expands the list again on save: this component only draws it. A
// permission another one needs is ticked, grey and locked, and says what to
// untick to free it (adjustment A2).
//
// The selection travels as one hidden `permissions` input per key, so the form
// posts it with no extra state to keep in sync.

function checkedOf(state: TriState): boolean | "indeterminate" {
  return state === "on" ? true : state === "partial" ? "indeterminate" : false;
}

export function PermissionsPicker({
  selected,
  onChange,
}: {
  selected: ReadonlySet<PermissionKey>;
  onChange: (next: Set<PermissionKey>) => void;
}) {
  const total = ALL_PERMISSION_KEYS.length;
  return (
    <div className="flex flex-col gap-3">
      {[...selected].map((key) => (
        <input key={key} type="hidden" name="permissions" value={key} />
      ))}

      <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border px-4 py-3.5">
        <Checkbox
          checked={checkedOf(allState(selected))}
          onCheckedChange={() => onChange(toggleAll(selected))}
          aria-label="Seleccionar todos los permisos"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[15px] font-medium leading-[22px]">Seleccionar todos los permisos</span>
          <span className="text-[13px] leading-[18px] text-muted-foreground">
            {selected.size} de {total} marcados
          </span>
        </span>
      </label>

      {PERMISSION_GROUPS.map((group) => {
        const ticked = group.permissions.filter((perm) => selected.has(perm.key)).length;
        return (
          <section
            key={group.id}
            aria-label={group.title}
            className="flex flex-col gap-1 rounded-xl border p-4"
          >
            <div className="flex items-center gap-2 pb-1">
              <h3 className="min-w-0 flex-1 text-[15px] font-medium leading-[22px]">{group.title}</h3>
              <span className="shrink-0 text-[13px] text-muted-foreground">
                {ticked} de {group.permissions.length}
              </span>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 py-1.5">
              <span className="pt-0.5">
                <Checkbox
                  checked={checkedOf(groupState(group, selected))}
                  onCheckedChange={() => onChange(toggleGroup(group, selected))}
                  aria-label={`Seleccionar todo en ${group.title}`}
                />
              </span>
              <span className="text-sm font-medium leading-5">Seleccionar todo</span>
            </label>
            <div className="h-px w-full bg-border" />

            {group.permissions.map((perm) => {
              const on = selected.has(perm.key);
              const locked = on && isLocked(perm.key, selected);
              const hint = locked ? unlockHint(perm.key, selected) : null;
              return (
                <label
                  key={perm.key}
                  className={locked ? "flex items-start gap-2.5 py-1.5" : "flex cursor-pointer items-start gap-2.5 py-1.5"}
                >
                  <span className="pt-0.5">
                    <Checkbox
                      checked={on}
                      disabled={locked}
                      onCheckedChange={() => onChange(toggle(perm.key, selected))}
                      aria-describedby={hint ? `hint-${perm.key}` : undefined}
                    />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={locked ? "text-sm leading-5 text-muted-foreground" : "text-sm leading-5"}>
                      {perm.label}
                    </span>
                    {hint ? (
                      <span id={`hint-${perm.key}`} className="flex items-start gap-1 text-xs text-muted-foreground">
                        <LockIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                        {hint}
                      </span>
                    ) : null}
                  </span>
                </label>
              );
            })}

            {group.footnote ? (
              <p className="pt-2 text-xs text-muted-foreground">{group.footnote}</p>
            ) : null}
          </section>
        );
      })}

      <p className="text-[13px] leading-[19px] text-muted-foreground">
        Siempre son solo tuyos: tu plan, los métodos de pago, la seguridad de tu cuenta y eliminarla.
      </p>
    </div>
  );
}
