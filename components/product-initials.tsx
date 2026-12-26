import { cn } from "@/lib/utils";
import { productInitials } from "@/lib/products/initials";

// THE STAND-IN FOR A PRODUCT WITHOUT A PHOTO, in every square where its photo would go: the
// owner's catalogue and sale, orders, reports, and the customer's balance link, catalogue, cart
// and product page. It replaced the crossed-out-image icon on 2026-12-22 (the owner's words and
// the rule for the letters are in `lib/products/initials.ts`).
//
// IT FILLS ITS BOX AND DRAWS NOTHING ELSE: the caller keeps its square, its background and its
// rounding, which differ from one screen to the next, and passes only the type size that suits
// the square («text-sm» for a 40px one, «text-4xl» for a full-width photo box).
//
// `aria-hidden` because every caller prints the product's name beside or under it. Read out,
// «H M» before «Harina maíz» is noise.
export function ProductInitials({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-full items-center justify-center font-semibold text-muted-foreground select-none",
        className,
      )}
    >
      {productInitials(name)}
    </span>
  );
}
