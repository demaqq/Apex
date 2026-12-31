-- Rule found in the review of Dec 31. Changes no behaviour of the app, which only ever adds payments.
--
-- A payment recorded on an invoice stays as it was: a later save may add payments but cannot remove one or change
-- its amount, method or time. Without this, cash taken at the desk could be taken off the invoice again through the
-- API, and the audit trail would only say that the invoice "changed".

create or replace function private.payment_problem(p_old jsonb, p_new jsonb) returns boolean language sql immutable set search_path = '' as $$
  with fresh as (
    select x from jsonb_array_elements(case when jsonb_typeof(p_new -> 'payments') = 'array' then p_new -> 'payments' else '[]' end) x
    where not (case when jsonb_typeof(p_old -> 'payments') = 'array' then p_old -> 'payments' else '[]' end) @> jsonb_build_array(x)),
  paid as (
    select coalesce(sum(case when x ->> 'method' <> 'Insurer' and jsonb_typeof(x -> 'amount') = 'number' then (x ->> 'amount')::numeric else 0 end), 0) as patient,
           count(*) filter (where x ->> 'method' = 'Insurer') as insurer
    from jsonb_array_elements(case when jsonb_typeof(p_new -> 'payments') = 'array' then p_new -> 'payments' else '[]' end) x),
  owed as (
    select greatest(0, coalesce(sum(case when jsonb_typeof(i -> 'quantity') = 'number' and jsonb_typeof(i -> 'unitPrice') = 'number' then (i ->> 'quantity')::numeric * (i ->> 'unitPrice')::numeric else 0 end), 0)
           - case when jsonb_typeof(p_new -> 'discount') = 'number' then (p_new ->> 'discount')::numeric else 0 end
           - case when jsonb_typeof(p_new -> 'insuranceCovered') = 'number' then (p_new ->> 'insuranceCovered')::numeric else 0 end) as patient
    from jsonb_array_elements(case when jsonb_typeof(p_new -> 'items') = 'array' then p_new -> 'items' else '[]' end) i)
  select p_old is not null and (
    -- Every earlier payment is still there, unchanged.
    exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_old -> 'payments') = 'array' then p_old -> 'payments' else '[]' end) x
            where not (case when jsonb_typeof(p_new -> 'payments') = 'array' then p_new -> 'payments' else '[]' end) @> jsonb_build_array(x))
    or (exists (select 1 from fresh) and (
      p_old ->> 'status' = 'Paid'
      or (select insurer from paid) > 1
      -- Money taken online in another currency is not compared with the bill's own currency.
      or (p_new -> 'currency' is null and (select patient from paid) > (select patient from owed) + 0.005))))
$$;
revoke execute on function private.payment_problem(jsonb, jsonb) from public, anon, authenticated;
