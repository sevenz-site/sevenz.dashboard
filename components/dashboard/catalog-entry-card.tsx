import Link from "next/link";
import { ChevronRight } from "lucide-react";

// ONE CARD OF THE ROW UNDER THE CATALOGUE'S TITLE: «Pedidos» and «Promociones» side by side, frame
// `2607:22169` (owner's request of 2026-12-11). Born here and not copied into each card because
// the two have to stay identical, the rule for any visual value shown in more than one place.
//
// From the frame: border, radius 10, 6px of padding, a 32px icon, a 16/24 medium title over a
// 12/16 muted line, and a 16px chevron at the end. The icon has no gap of its own: its drawing
// already leaves room inside the 32px box.
export function CatalogEntryCard({
  href,
  icon,
  title,
  subtitle,
  badge,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  // The red count before the chevron. Nothing at zero.
  badge?: number;
}) {
  return (
    <Link
      href={href}
      className="flex min-w-0 flex-1 items-center rounded-[10px] border p-1.5 drop-shadow-[0px_2px_1px_rgba(0,0,0,0.02)]"
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-base leading-6 font-medium">{title}</span>
        <span className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5">
        {badge && badge > 0 ? (
          <span className="flex h-4 min-w-4 items-center justify-center rounded-full border border-primary-foreground bg-destructive px-1 text-xs leading-4 text-primary-foreground">
            {badge}
          </span>
        ) : null}
        <ChevronRight className="size-4 text-foreground" aria-hidden="true" />
      </span>
    </Link>
  );
}
