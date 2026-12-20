"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, PackagePlus, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCreateWithAi } from "@/components/ai-products/create-with-ai-provider";
import { CREATE_WITH_AI_LABEL, CREATE_WITH_AI_ROUTE, IMPORT_SHEET_ROUTE } from "@/lib/products/routes";

// THE THREE WAYS TO CREATE A PRODUCT, from «Crear producto» on the Catálogo. Owner's request of
// 2026-12-18: «se debe mostrar sheet con mismos estilos y componentes del sheet que se abre desde
// el botón "Registrar" y al escanear un código de barras no existente». So: the sheet, the row and
// the title are `RegisterSheet`'s, to the class.
//
// On a computer it is a menu hanging from the button, as «Registrar» is there (his choice the same
// day). Both read `WAYS`, so one cannot gain an option the other lacks.
//
// IT DISPLACES «the floating button creates a product», the one thing it did on this screen since
// 2026-10-20. «Crear producto manual» is that same flow, with its own button to the AI one.
//
// THE AI WAY IS THE LAST ONE, with the AI icon and the flow's own name (owner's request of
// 2026-12-19: «debe tener el ícono de IA y debe ser la última opción del sheet»). It was the second,
// «Crear desde factura», and opened a screen called «Crear con AI»: one flow with two names, and a
// label that hid that a photo of the product works too.
const WAYS = [
  { href: "/productos/nuevo", label: "Crear producto manual", Icon: PackagePlus },
  { href: IMPORT_SHEET_ROUTE, label: "Importar excel", Icon: FileSpreadsheet },
  { href: CREATE_WITH_AI_ROUTE, label: CREATE_WITH_AI_LABEL, Icon: Sparkles },
] as const;

function useChooseWay() {
  const router = useRouter();
  const { setBackHref } = useCreateWithAi();
  return (href: string) => {
    // The AI flow has two doors, this one and «Crear producto», and its back arrow returns to
    // the one used (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»).
    if (href === CREATE_WITH_AI_ROUTE) setBackHref("/productos");
    router.push(href);
  };
}

export function CreateProductSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const choose = useChooseWay();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[90dvh] rounded-t-xl">
        <SheetHeader>
          <SheetTitle className="text-lg font-normal">Selecciona una opción</SheetTitle>
        </SheetHeader>
        <div className="flex flex-col gap-2 px-4 pb-6 pt-2">
          {WAYS.map(({ href, label, Icon }) => (
            <button
              key={href}
              type="button"
              // Closed BEFORE navigating, or it stays on top of the new screen while it loads.
              onClick={() => {
                onOpenChange(false);
                choose(href);
              }}
              className="flex h-14 w-full items-center gap-2 rounded-lg border border-border bg-background p-2.5 text-left outline-none transition-colors active:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon className="size-6 shrink-0" aria-hidden="true" />
              <span className="text-base font-semibold">{label}</span>
            </button>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// From `md` up. Whoever mounts it hides it on a phone, where the floating button is the door.
export function CreateProductMenu() {
  const choose = useChooseWay();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button">
          <Plus className="size-4" aria-hidden="true" /> Crear producto
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-64 p-1.5">
        {WAYS.map(({ href, label, Icon }) => (
          <DropdownMenuItem key={href} onSelect={() => choose(href)} className="h-11 gap-2.5 px-3 text-[15px] font-semibold">
            <Icon className="size-5 shrink-0" aria-hidden="true" />
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// THE EMPTY CATALOGUE'S BUTTON, the one place where both widths share it (the floating button steps
// aside there). It opens the same three ways: whoever has nothing yet is who most needs «Importar
// excel». A sheet on a phone, the menu from `md` up.
export function CreateFirstProductButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" className="h-10 w-full text-base font-semibold md:hidden" onClick={() => setOpen(true)}>
        <Plus className="size-5" aria-hidden="true" /> Crear producto
      </Button>
      <div className="hidden justify-center md:flex">
        <CreateProductMenu />
      </div>
      <CreateProductSheet open={open} onOpenChange={setOpen} />
    </>
  );
}
