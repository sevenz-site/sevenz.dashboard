-- 279: the door behind the «¡Ayúdanos a mejorar!» banner is closed.
--
-- The owner removed that banner from the client's balance link for good on 2026-12-18
-- («eliminemos definitivo el banner de feedback»). `submit_shared_feedback` was granted to anon,
-- so with the banner gone it was still callable by anyone holding a share token: a public write
-- that no screen uses any more.
--
-- THE ANSWERS STAY. `client_feedback` is not touched: what the clients already wrote is the only
-- record of it. The table keeps RLS on with no policies and no grants, so only the service role
-- and the SQL editor read it.
--
-- BETWEEN THIS MIGRATION AND THE DEPLOY, the old screen still shows the banner. Someone who
-- answers it in that gap reads «No pudimos guardar tu respuesta. Intenta de nuevo.» and loses
-- one suggestion; the balance is not affected. Same thing if the code is ever rolled back.
--
-- Re-runnable: `if exists` makes the second run a no-op. To bring the function back, run the
-- `create or replace` block of `064_client_feedback.sql` with its two grants.

begin;

drop function if exists public.submit_shared_feedback(text, text);

insert into public.schema_migrations (key, description)
values ('279_close_shared_feedback', 'Se elimina submit_shared_feedback: el banner de sugerencias del enlace del cliente ya no existe. Las respuestas guardadas en client_feedback se conservan')
on conflict (key) do nothing;

commit;
