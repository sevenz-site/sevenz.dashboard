import Image from "next/image";
import { EyeOff } from "lucide-react";
import type { NotaYFotos } from "@/lib/sales/nota-y-fotos";

// THE SALE'S NOTE AND PHOTOS, inside the owner's detail (MS-58, D22, D36). Rows of the detail's
// `<dl>`, like the fiado's own «Nota» and «Foto» in `detalle-de-transaccion.tsx`, whose look this
// copies: the note with «Solo tú ves esto», the photos opening full size in a new tab.
//
// Drawn on both of the owner's pages -- the sale's and the fiado's -- and never on the client's
// (`CLAUDE.md`, «Un valor visual que sale en más de una pantalla NACE en un componente»).
//
// NOT IN A FRAME: built on 2026-12-28 from the owner's words (D22, D36) and the detail's
// existing rows, to be drawn in Figma before it launches.
export function NotaYFotosDeLaVenta({ nota, fotos }: NotaYFotos) {
  if (!nota && fotos.length === 0) return null;
  return (
    <>
      {nota ? (
        <>
          <dt className="pt-2 text-xs leading-5 text-muted-foreground">Nota de la venta</dt>
          <dd className="text-sm break-words">{nota}</dd>
        </>
      ) : null}
      {fotos.length > 0 ? (
        <>
          <dt className="pt-2 text-xs leading-5 text-muted-foreground">Fotos</dt>
          <dd className="flex flex-wrap gap-2">
            {fotos.map((f, i) => (
              <a
                key={f.url}
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="relative block size-20 overflow-hidden rounded-lg border"
                aria-label={`Abrir la foto ${i + 1}, ${f.kind === "pago" ? "del pago" : "del producto"}`}
              >
                <Image src={f.url} alt="" width={160} height={160} unoptimized className="size-full object-cover" />
                <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] leading-4 text-white">
                  {f.kind === "pago" ? "Pago" : "Producto"}
                </span>
              </a>
            ))}
          </dd>
        </>
      ) : null}
      <dd className="flex items-center gap-1 text-xs text-muted-foreground">
        <EyeOff className="size-3" aria-hidden />
        Solo tú ves esto
      </dd>
    </>
  );
}
