"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { FotoDeVenta } from "@/lib/sales-chat/assistant";

// EVERY PHOTO OPENS WHOLE WHEN TAPPED (CLAUDE.md, «TODA FOTO SE ABRE COMPLETA AL TOCARLA», owner's
// rule of 2026-12-28). Born in the assistant's sale form (D84, frame B10b); it moved to its own
// file on 2026-12-29 when that form went (D85), so every screen mounts this one and never a copy.

/**
 * B10b: one photo open whole, over a dark background, to check with one's own eyes what Sevenz
 * read. Several photos pass sideways. Closing (×, or the phone's back, which is this step's own
 * history position) returns to the screen it was opened from, in the same place.
 */
export function FotoCompleta({
  fotos,
  urls,
  inicial,
  pagoLeido,
  onCerrar,
}: {
  fotos: FotoDeVenta[];
  urls: Record<string, string>;
  inicial: number;
  pagoLeido: string | null;
  onCerrar: () => void;
}) {
  const [i, setI] = useState(inicial);
  const tira = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tira.current;
    if (el) el.scrollLeft = inicial * el.clientWidth;
  }, [inicial]);
  const f = fotos[i] ?? fotos[0];
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-4 rounded-none border-0 bg-[#0a0a0a] p-4 text-[#f5f5f5] sm:max-w-none"
      >
        <DialogTitle className="sr-only">Foto completa</DialogTitle>
        <div className="flex items-center justify-between">
          <span className="text-sm">
            Foto {i + 1} de {fotos.length}
          </span>
          <button type="button" aria-label="Cerrar la foto" onClick={onCerrar} className="flex size-8 items-center justify-center rounded-md">
            <X className="size-6" />
          </button>
        </div>
        <div
          ref={tira}
          onScroll={(e) => {
            const el = e.currentTarget;
            const n = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
            if (n !== i && n >= 0 && n < fotos.length) setI(n);
          }}
          className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto"
        >
          {fotos.map((x) => (
            <div key={x.path} className="flex h-full w-full shrink-0 snap-center items-center justify-center">
              {urls[x.path] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={urls[x.path]} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
              ) : (
                <div className="h-full w-full rounded-lg bg-[#262626]" />
              )}
            </div>
          ))}
        </div>
        <span className="self-start rounded-md bg-[#f5f5f5] px-2.5 py-1 text-xs font-medium text-[#272727]">
          {f.kind === "pago" ? "Pago" : "Producto"}
        </span>
        {f.kind === "pago" && pagoLeido ? <p className="text-sm text-[#d4d4d4]">Pago leído: {pagoLeido}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
