import { BASE } from "@/components/stock-badge";
import { cn } from "@/lib/utils";
import { CLIENT_STATUS_BADGE_CLASS } from "@/lib/types";

// Whether a product shows in the owner's public catalogue, as a pill.
//
// Owner, 2026-12-23: «La opción "Publicar en catálogo" en el menú del producto desde botón
// "More" debe tener ícono a la izquierda y chip a la derecha indicando el estado "oculto" chip
// gris y "Publicado" chip verde». The catalogue row uses the same chip for «Oculto» (2026-12-22),
// so both live here and cannot drift apart.
//
// The tones are the app's existing ones, not new colours: grey is `sin_deuda` (text-foreground
// on bg-muted, because muted-foreground on muted fails AA contrast) and green is `a_favor`, the
// same green as «Disponible» on the stock chip beside it.
export function CatalogVisibilityChip({
  published,
  className,
}: {
  published: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        BASE,
        published ? CLIENT_STATUS_BADGE_CLASS.a_favor : CLIENT_STATUS_BADGE_CLASS.sin_deuda,
        // The text colour again, marked important. A menu item paints EVERY descendant with
        // `focus:**:text-accent-foreground` (components/ui/dropdown-menu.tsx), so hovering
        // «Publicar en catálogo» on the web turned «Publicado» black -- measured 2026-12-23,
        // lab(7.8) instead of emerald-700. Same values as the two tones above.
        published ? "text-emerald-700! dark:text-emerald-400!" : "text-foreground!",
        // `sin_deuda` has a transparent border, and a focused menu item is painted bg-accent,
        // the same grey as the pill: «Oculto» lost its outline there (seen 2026-12-23). A real
        // border keeps it a pill on any grey; the row's own «Oculto» chip had one before too.
        published ? null : "border-border",
        className,
      )}
    >
      {published ? "Publicado" : "Oculto"}
    </span>
  );
}
