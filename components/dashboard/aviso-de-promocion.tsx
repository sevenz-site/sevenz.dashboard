// THE AMBER NOTE THAT SAYS WHY A TOTAL CHANGED WITH THE WAY OF PAYING (frames 28 and 29, approved
// 2026-11-28): a promotion that holds only de contado, only a fiado, or not in a layaway.
//
// One component since 2026-12-27, when the layaway got its own note (owner's choice «Avisar en
// pantalla», after a $10 product read $5 de contado and $10 as a layaway with nothing saying why).
// Until then it was written inline in `PagoCampos`, and a second copy in the layaway's fields
// would have been the drift CLAUDE.md warns about: one value, two screens, one component.
export function AvisoDePromocion({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div role="status" className="flex flex-col gap-1.5 rounded-[10px] border border-amber-200 bg-amber-50 p-3.5 text-amber-900">
      <p className="text-sm leading-5 font-semibold">{titulo}</p>
      <p className="text-[13px] leading-[19px]">{texto}</p>
    </div>
  );
}
