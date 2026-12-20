-- 290 · The welcome carousel knows whether an owner already saw it.
--
-- WHY. Owner's request of 2026-12-20: the first time a new owner signs in, a full-screen carousel
-- explains the key features. «The first time» has to be remembered on the server: iPhone erases
-- what a browser stores, and the carousel would come back.
--
-- NOT `onboarding_completed_at`, which already exists: that is the tour of balloons over Inicio,
-- and the owner chose that day to keep it, AFTER the carousel. One column cannot say both.
--
-- WHOEVER IS ALREADY HERE NEVER SEES IT: the column is born filled with «now» for every owner that
-- exists when this runs, and empty for the ones that sign up later.
--
-- RE-RUNNABLE. That fill happens only when the column is created: filling on a second run would
-- take the carousel away from every owner who signed up in between.
--
-- GRANTS: none. `authenticated` already reads and updates its own `owners` row (policy
-- `id = auth.uid()`), which is how the tour's date is saved. The worst an owner can do with this
-- column is see the carousel again.
--
-- ORDER: before the code, as always, though the code also works without the column: it then shows
-- no carousel.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'owners' and column_name = 'welcome_completed_at'
  ) then
    -- The default fills the owners that exist; dropping it leaves the next ones empty. Not an
    -- `update`: it would run the triggers of `owners` over every row.
    alter table public.owners add column welcome_completed_at timestamptz default now();
    alter table public.owners alter column welcome_completed_at drop default;
  end if;
end $$;

comment on column public.owners.welcome_completed_at is
  'When the owner finished the welcome carousel. Null: shown at the next sign-in. Migration 290.';

insert into public.schema_migrations (key, description)
values (
  '290_welcome_carousel',
  'Columna owners.welcome_completed_at: cuándo terminó cada dueño el carrusel de bienvenida. Los que ya existían quedan como que ya lo vieron.'
)
on conflict (key) do nothing;

notify pgrst, 'reload schema';
