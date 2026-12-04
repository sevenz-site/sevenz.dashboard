-- ===========================================================================
-- 239 · LAYAWAYS, STAGE 4: RESTORING ONE FROM THE TRASH (CT-186)
--
-- Owner's decision of 2026-12-04, asked with frame 17c in front of him, whose
-- copy promises «Va a la papelera, desde donde puedes restaurarlo»: «Construir
-- restaurar». Until today `trash_layaway` (237/238) only sent a layaway to the
-- trash; nothing brought it back.
--
-- WHAT RESTORING DOES, per the state the layaway was trashed in:
--
--   cancelled   Only `deleted_at` is cleared. The money was settled when it
--               was cancelled (refunded, retained, to fiados, to credit) and
--               the trash never touched it, so there is nothing to undo: the
--               frame's own words, «Lo que pasó con el dinero no cambia».
--
--   open        Only a layaway with no payments and no deliveries can be in
--               the trash open (`trash_layaway` refuses the rest), and trashing
--               it released its lines and gave their units back to the shelf.
--               Restoring sets them aside again, with the SAME rule as setting
--               aside (238, owner's decision of 2026-12-03): what is not on
--               the shelf is added first, so the line takes its whole
--               quantity. The function returns what had to be added, so the
--               screen can say it (the owner's answer: «si no lo hay, avisa»).
--
-- A product that stopped counting its stock since (stock_opening null) moves
-- nothing, exactly like 236's trigger for such a product, and the line keeps
-- no reservation (`stock_taken` null), so delivering or cancelling it later
-- gives nothing back that was never taken.
--
-- Re-runnable: `create or replace` on a new name with a fixed signature, the
-- drop names it, and the ledger insert does nothing the second time.
-- Order: 236, 237, 238, then this one.
-- ===========================================================================

drop function if exists public.restore_layaway(uuid);
create function public.restore_layaway(p_layaway_id uuid)
returns table (layaway_id uuid, added jsonb)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_line record;
  v_available numeric(14, 3);
  v_added numeric(14, 3);
  v_report jsonb := '[]'::jsonb;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is not null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;

  if v_layaway.status = 'open' then
    for v_line in
      select l.* from public.layaway_lines l
      where l.layaway_id = p_layaway_id
        and l.released_at is not null and l.delivered_at is null
      order by l.created_at, l.id
    loop
      v_available := null;
      if v_line.product_id is not null then
        select stock_opening into v_available from public.products
         where id = v_line.product_id
         for update;
      end if;

      if v_available is null then
        update public.layaway_lines
           set released_at = null, stock_taken = null, stock_added = null
         where id = v_line.id;
      else
        v_added := greatest(v_line.quantity - v_available, 0);
        update public.products
           set stock_opening = v_available + v_added - v_line.quantity,
               updated_at = now()
         where id = v_line.product_id;
        update public.layaway_lines
           set released_at = null, stock_taken = v_line.quantity, stock_added = v_added
         where id = v_line.id;
        if v_added > 0 then
          v_report := v_report || jsonb_build_object('name', v_line.name, 'added', v_added);
        end if;
      end if;
    end loop;
  end if;

  update public.layaways set deleted_at = null where id = p_layaway_id;

  return query select p_layaway_id, v_report;
end;
$$;

revoke execute on function public.restore_layaway(uuid) from public, anon;
grant execute on function public.restore_layaway(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The ledger. The description is read by the owner during the parity check,
-- so it stays in Spanish (CLAUDE.md).
insert into public.schema_migrations (key, description)
values (
  '239_layaway_restore',
  'CT-186, apartado etapa 4: restaurar un apartado desde la papelera (restore_layaway). Uno cancelado vuelve tal cual, sin mover dinero; uno sin abonos vuelve a apartar sus productos, sumando al inventario lo que falte como al apartar, y dice cuánto sumó. Decisión del dueño del 2026-12-04, «Construir restaurar».'
)
on conflict (key) do nothing;
