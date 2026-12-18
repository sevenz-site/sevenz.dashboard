"use client";

import { useState } from "react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

// «Cargo» (frame 4, node 2630:36073): pick one already used, or type a new one.
// Free text that the server saves and offers next time (D6). A popover that
// acts as a select is a field, so its trigger is 32px like the inputs around it
// (DESIGN-SYSTEM.md, «Un PopoverTrigger que hace de select es un campo»).

export type JobTitleOption = { id: string; name: string };

export function JobTitleField({
  value,
  options,
  onChange,
  invalid,
}: {
  value: string;
  options: readonly JobTitleOption[];
  // `existing` is the title picked from the list, or null for a typed one.
  onChange: (name: string, existing: JobTitleOption | null) => void;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const typed = query.trim().replace(/\s+/g, " ");
  const exact = options.find((o) => o.name.toLowerCase() === typed.toLowerCase()) ?? null;

  function pick(name: string, existing: JobTitleOption | null) {
    onChange(name, existing);
    setQuery("");
    setOpen(false);
  }

  return (
    <>
      <input type="hidden" name="job_title" value={value} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id="job_title"
            aria-invalid={invalid || undefined}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-left text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm",
            )}
          >
            <span className={cn("min-w-0 flex-1 truncate", !value && "text-muted-foreground")}>
              {value || "Elige o escribe un cargo"}
            </span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)] p-0"
        >
          <Command shouldFilter>
            <CommandInput placeholder="Buscar o escribir un cargo" value={query} onValueChange={setQuery} maxLength={40} />
            <CommandList className="max-h-[min(16rem,var(--radix-popover-content-available-height))] overflow-y-auto">
              {options.length === 0 && !typed ? (
                <CommandEmpty>Escribe el cargo, por ejemplo Cajero.</CommandEmpty>
              ) : null}
              {options.length ? (
                <CommandGroup>
                  {options.map((o) => (
                    <CommandItem key={o.id} value={o.name} onSelect={() => pick(o.name, o)}>
                      {o.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
              {typed && !exact ? (
                <CommandGroup forceMount>
                  <CommandItem forceMount value={`__new__${typed}`} onSelect={() => pick(typed, null)}>
                    <PlusIcon className="size-4" aria-hidden />
                    Crear «{typed}»
                  </CommandItem>
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </>
  );
}
