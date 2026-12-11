-- ENVIRONMENT: run in DEV first (vzqppwrwnmlbrxizskdh). Production (rabmiyqodnvnrwiartuj) comes
-- later, in its release window, with its own green light, and BEFORE the code: a payment saved
-- as «Cashea» is refused by a check that does not list it, so the sale, the abono, the layaway
-- payment or the return would not save.
-- Re-runnable: each constraint is dropped and added again.
--
-- ===========================================================================
-- 255: «CASHEA», ONE MORE PAYMENT METHOD, VENEZUELA ONLY
--
-- Owner's request of 2026-12-11: «En método de pago agrega la opción Cashea». Stored as 'cashea'
-- (CLAUDE.md: stored values in English; a brand name has no translation). The app offers it in
-- the Venezuelan list only (`lib/payments/methods.ts`); the checks below are one list for both
-- countries, as they have been since 214.
--
-- FIVE CHECKS, NOT THREE. 220 and 224 rewrote three: the payments of a sale, the abonos, and how
-- a return handed the cash back. The layaway (236, 237) added two more with the same list
-- written inline: the payments of a layaway and how a cancelled one handed the money back.
-- Leaving those two out would let a sale be paid with Cashea and refuse a layaway's abono with
-- it, from the same field.
--
-- THE TWO LAYAWAY CHECKS WERE CREATED INLINE, so their names are whatever Postgres gave them.
-- They are found by what they check, not by a guessed name, and re-added under an explicit one.
-- The condition of each of the five is unchanged. No row is rewritten.

begin;

alter table public.sale_payments drop constraint if exists sale_payments_payment_method_check;
alter table public.sale_payments add constraint sale_payments_payment_method_check
  check (payment_method is null or payment_method in ('mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt', 'zelle', 'paypal', 'zinli', 'cashea', 'nequi', 'qr', 'other'));

alter table public.movements drop constraint if exists movements_payment_method_check;
alter table public.movements add constraint movements_payment_method_check
  check (payment_method is null or (type = 'payment' and payment_method in ('mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt', 'zelle', 'paypal', 'zinli', 'cashea', 'nequi', 'qr', 'other')));

alter table public.sale_returns drop constraint if exists sale_returns_refund_method_check;
alter table public.sale_returns add constraint sale_returns_refund_method_check
  check (refund_method is null or (to_cash > 0 and refund_method in ('mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt', 'zelle', 'paypal', 'zinli', 'cashea', 'nequi', 'qr', 'other')));

do $$
declare
  c record;
begin
  for c in
    select con.conrelid::regclass as tabla, con.conname
      from pg_constraint con
     where con.contype = 'c'
       and (
         (con.conrelid = 'public.layaway_payments'::regclass and pg_get_constraintdef(con.oid) like '%payment_method%')
         or (con.conrelid = 'public.layaway_cancellations'::regclass and pg_get_constraintdef(con.oid) like '%refund_method%')
       )
  loop
    execute format('alter table %s drop constraint %I', c.tabla, c.conname);
  end loop;
end $$;

alter table public.layaway_payments add constraint layaway_payments_payment_method_check
  check (payment_method is null or payment_method in ('mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt', 'zelle', 'paypal', 'zinli', 'cashea', 'nequi', 'qr', 'other'));

alter table public.layaway_cancellations add constraint layaway_cancellations_refund_method_check
  check (refund_method is null or refund_method in ('mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt', 'zelle', 'paypal', 'zinli', 'cashea', 'nequi', 'qr', 'other'));

insert into public.schema_migrations (key, description)
values (
  '255_payment_method_cashea',
  '«Cashea» como método de pago (pedido del dueño del 2026-12-11), solo en Venezuela en la app: entra en las cinco listas que guardan un método, los pagos de una venta, los abonos, cómo se devolvió el dinero de una devolución, los abonos de un apartado y cómo se devolvió el dinero de un apartado cancelado. No se reescribe ninguna fila.'
)
on conflict (key) do nothing;

commit;
