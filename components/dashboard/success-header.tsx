import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

// THE HEAD OF A «REGISTRADO CON ÉXITO» SCREEN: the green check, the title, and under it the
// date and the code of what was just saved.
//
// ONE COMPONENT SINCE 2026-12-11, when the layaway's success screen became the third to draw it
// (owner's request of that day: «se debe ver el ícono de success verde con el check igual al
// registro de transacción, iguala la pantalla con los estilo de esa pantalla»). Until then the
// sale's summary and the abono's success page each carried a copy of these classes, and the
// layaway's drew a plain left-aligned title with no icon: three screens answering «¿se guardó?»
// in three ways (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un
// componente»).
//
// WHAT EACH PIECE IS, and why, as the two copies had it written:
//
//   · THE CHECK IS GREEN, `text-emerald-600`, never the text's black. The owner reported a black
//     one on 2026-10-19: «debe ser el mismo de las otras pantallas de confirmación, este tiene un
//     color distinto». A black check reads as one more icon; the green is what says it went well.
//   · THE TITLE IS 20px REGULAR, not semibold: the frame's own weight, and the difference between
//     a notice and a celebration. The shopkeeper reads it fifty times a day.
//   · THE DATE AND THE CODE BELONG TO THE TITLE, not to a card: they label the whole transaction.
//     A sale can leave two cards -- dollars and euros -- and a code inside the first would read as
//     that book's. Hence `-mt-2`: the caller's gap separates blocks, and these two are not blocks.
//     Same position as in the PNG shared from the sale and the abono, so image and screen match.
//
// THE OUTER SPACING IS THE CALLER'S (`className`: its gap and paddings). The three screens sit
// under different things -- nothing, a card stack, a back row -- and what must not drift is what
// is inside.
export function SuccessHeader({
  title,
  when,
  code,
  className,
}: {
  title: string;
  /** Date and time, already formatted in the business's zone (`formatReceiptDateTime`). */
  when?: string | null;
  /** The transaction code. Absent on rows older than migration 147: then nothing is drawn. */
  code?: string | null;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center", className)}>
      <CheckCircle2 className="size-20 text-emerald-600" aria-hidden="true" />
      <h1 className="text-center text-xl leading-7 font-normal">{title}</h1>
      {when ? <p className="-mt-2 text-center text-sm text-muted-foreground">{when}</p> : null}
      {code ? (
        <p className="-mt-2 text-center text-sm font-medium text-muted-foreground tabular-nums">
          Código de transacción: {code}
        </p>
      ) : null}
    </div>
  );
}
