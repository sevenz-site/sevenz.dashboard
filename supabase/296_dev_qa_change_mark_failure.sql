-- ENVIRONMENT: DEV ONLY (vzqppwrwnmlbrxizskdh). NEVER run this file against production. In
-- production its ledger key is registered as a no-op (the commented block at the end, which is the
-- only part that runs there), so the checklist's ledger comparison keeps meaning something: the
-- rule of CLAUDE.md «Migraciones que solo existen en un entorno», as 181 does.
--
-- ===========================================================================================
-- 296: A FAULT THE QA SUITE CAN PROVOKE INSIDE THE CHANGE MARK OF 294 (dev only)
--
-- Release, 2026-12-27, before cutting the version that ships 294: the mark is a trigger on 38
-- tables, movements, sales, sale_lines and sale_payments among them, and its promise is that it
-- never breaks a save. That promise was read in the code and never seen to hold: a failing mark
-- had never been provoked. This is how `qa:datos-en-sesion` provokes one.
--
-- A suite cannot inject a fault from outside (the data API has no DDL), so the fault is a trigger
-- on change_log that lives only in dev and fires for one marker nobody would type: a business
-- whose name is exactly 'ZZ QA FALLO MARCA'. Every mark of that business then fails INSIDE
-- mark_change(), where the real failures would happen, and the suite checks that the sale, the
-- fiado and the abono were saved anyway, and that no mark was left.
-- ===========================================================================================

create or replace function public.qa_fault_on_change_mark()
returns trigger
language plpgsql
as $$
begin
  if exists (select 1 from public.owners o where o.id = new.owner_id and o.business_name = 'ZZ QA FALLO MARCA') then
    raise exception 'QA: fallo provocado en la marca de cambios' using errcode = 'SZ998';
  end if;
  return new;
end;
$$;
revoke all on function public.qa_fault_on_change_mark() from public, anon, authenticated;

drop trigger if exists zz_qa_fault_on_change_mark on public.change_log;
create trigger zz_qa_fault_on_change_mark
  before insert on public.change_log
  for each row execute function public.qa_fault_on_change_mark();

insert into public.schema_migrations (key, description)
values (
  '296_dev_qa_change_mark_failure',
  'DEV-ONLY: un disparador que hace fallar a propósito la marca de cambios de la 294 para un negocio llamado «ZZ QA FALLO MARCA», para que qa:datos-en-sesion compruebe que una venta, un fiado y un abono se guardan aunque la marca falle.'
)
on conflict (key) do nothing;

-- ===========================================================================================
-- PRODUCTION: run ONLY this block, so the ledgers match. It installs nothing.
-- ===========================================================================================
-- insert into public.schema_migrations (key, description)
-- values (
--   '296_dev_qa_change_mark_failure',
--   'DEV-ONLY, registrada aquí como no-op para que la comparación de ledgers del checklist siga significando algo. NUNCA ejecutar este archivo contra producción: instala un disparador que hace fallar a propósito la marca de cambios, solo para la suite qa:datos-en-sesion.'
-- )
-- on conflict (key) do nothing;
