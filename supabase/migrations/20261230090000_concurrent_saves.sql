-- Rules found in the review of Dec 30, for records two computers change at the same time (or one of them offline).
-- Changes no behaviour of a single computer: the app itself never sends what is refused here.
--
-- 1. Orders, prescriptions, invoices, appointments and the other clinical and money records cannot be deleted
--    through the API (the app only removes departments, tests and partner providers).
-- 2. A bed that already holds a patient is not given to a second patient (two nurses transferring at once).
-- 3. A payment is not added to an invoice that is already paid, the insurer settles once, and patients never pay
--    more than they owe in total (two cashiers, or one offline, taking the same bill).
-- 4. An order or operation is billed once: a second invoice for the same order of the same patient is refused
--    (two billing clerks pressing "Generate invoice" at once), unless the first invoice was refunded.
-- 5. Staff other than the administrator change only the duty of colleagues; phone, pager and shift only on their own record.

/** Why a save would record a payment twice or more than is owed; null when it is fine. Only payments new in this save are judged. */
create function private.payment_problem(p_old jsonb, p_new jsonb) returns boolean language sql immutable set search_path = '' as $$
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
  select p_old is not null and exists (select 1 from fresh) and (
    p_old ->> 'status' = 'Paid'
    or (select insurer from paid) > 1
    -- Money taken online in another currency is not compared with the bill's own currency.
    or (p_new -> 'currency' is null and (select patient from paid) > (select patient from owed) + 0.005))
$$;
revoke execute on function private.payment_problem(jsonb, jsonb) from public, anon, authenticated;

/** True when a new invoice bills an order (OR-…) or operation (TC-…) that is already on another invoice of the same patient. */
create function private.billed_before(p_scope text, p_id text, p_new jsonb) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from private.records r
      cross join lateral jsonb_array_elements(case when jsonb_typeof(r.data -> 'items') = 'array' then r.data -> 'items' else '[]' end) old_line
    where r.scope = p_scope and r.collection = 'invoices' and not r.deleted and r.id <> p_id
      and r.data ->> 'patientId' = p_new ->> 'patientId' and r.data -> 'refund' is null
      and old_line ->> 'code' ~ '^(OR|TC)-'
      and (case when jsonb_typeof(p_new -> 'items') = 'array' then p_new -> 'items' else '[]' end) @> jsonb_build_array(jsonb_build_object('code', old_line ->> 'code')))
$$;
revoke execute on function private.billed_before(text, text, jsonb) from public, anon, authenticated;
create index if not exists records_invoices_patient on private.records (scope, (data ->> 'patientId')) where collection = 'invoices';

create or replace function public.push(p_changes jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m private.member := private.me();
  c jsonb; cur private.records; v_scope text; v_access text; v_data jsonb; v_old jsonb; v_rev bigint; v_out jsonb := '[]'; v_deleted boolean; v_reason text; v_paid boolean; v_show boolean;
  v_staff_keys constant text[] := array['onDuty', 'shift', 'pager', 'phone'];
  v_dept_keys constant text[] := array['occupied', 'averageWait'];
begin
  if m.user_id is null then raise exception 'You no longer have access' using errcode = '42501'; end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 2000 then raise exception 'Too many changes at once'; end if;
  -- Always the same order, so two people saving at once cannot block each other.
  if m.tenant_id is null or exists (select 1 from jsonb_array_elements(p_changes) x where x ->> 'scope' = 'platform') then perform private.lock_scope('platform'); end if;
  if m.tenant_id is not null then perform private.lock_scope(m.tenant_id); end if;

  for c in select * from jsonb_array_elements(p_changes) loop
    v_reason := null; v_access := null; v_paid := false; v_show := false; v_deleted := coalesce((c ->> 'deleted')::boolean, false); v_data := c -> 'data';
    v_scope := case when c ->> 'scope' = 'platform' then 'platform' else m.tenant_id end;
    cur := null;
    if v_scope is not null then select * into cur from private.records where scope = v_scope and collection = c ->> 'collection' and id = c ->> 'id'; end if;
    v_old := case when cur.id is null or cur.deleted then null else cur.data end;

    if v_scope is null or coalesce(c ->> 'id', '') = '' or length(c ->> 'id') > 120 or (not v_deleted and jsonb_typeof(v_data) is distinct from 'object') then v_reason := 'not valid';
    elsif v_scope = 'platform' and m.tenant_id is null then
      v_show := true;
      if c ->> 'collection' not in ('tenants', 'platformInvoices', 'pricing') then v_reason := 'not allowed';
      elsif v_deleted then v_reason := 'kept for the record'; end if;
    elsif v_scope = 'platform' then
      -- A client's administrator: choose departments and services, apply, and report a payment. Nothing else.
      if m.role <> 'administrator' or v_old is null or v_deleted then v_reason := 'not allowed';
      elsif c ->> 'collection' = 'tenants' and c ->> 'id' = m.tenant_id then
        v_data := v_old || private.pick(v_data, array['offModules', 'departments'])
          || case when v_old ->> 'status' = 'Setup' and v_data ->> 'status' = 'Pending approval' then '{"status":"Pending approval"}'::jsonb else '{}'::jsonb end;
        if jsonb_typeof(v_data -> 'offModules') is distinct from 'array' or jsonb_typeof(coalesce(v_data -> 'departments', '[]')) <> 'array' then v_reason := 'not valid'; end if;
      elsif c ->> 'collection' = 'platformInvoices' and v_old ->> 'tenantId' = m.tenant_id and v_old ->> 'status' = 'Issued' and v_data ->> 'status' = 'Payment review' then
        v_data := v_old || jsonb_build_object('status', 'Payment review', 'method', left(v_data ->> 'method', 40), 'reference', left(v_data ->> 'reference', 60), 'paidAt', now());
        v_paid := true;
      else v_reason := 'not allowed'; end if;
    else
      v_access := private.access(m.role, m.tenant_status in ('Active', 'Trial'), c ->> 'collection');
      v_show := v_access not in ('', 'i');
      if v_access in ('', 'r') then v_reason := 'not allowed';
      elsif v_access in ('a', 'i') and (cur.id is not null or v_deleted) then v_reason := 'kept for the record';
      elsif v_access = 'p' then
        if v_old is null or v_deleted then v_reason := 'not allowed';
        -- Duty for anyone (a charge nurse sets the roster); phone, pager and shift only on one's own record.
        elsif c ->> 'collection' = 'staff' then v_data := v_old || private.pick(v_data, case when c ->> 'id' = m.staff_id then v_staff_keys else array['onDuty'] end);
        else v_data := v_old || private.pick(v_data, v_dept_keys); end if;
      -- Only catalogue entries are ever removed from a screen; clinical and money records stay (the app never deletes them).
      elsif v_deleted and c ->> 'collection' not in ('departments', 'investigations', 'providers') then v_reason := 'kept for the record';
      -- One patient per bed: a bed someone else just gave to another patient is not taken over.
      elsif c ->> 'collection' = 'beds' and not v_deleted and v_old ->> 'patientId' is not null and v_data ->> 'patientId' is not null and v_data ->> 'patientId' <> v_old ->> 'patientId' then v_reason := 'already there';
      -- A payment recorded on another computer meanwhile is not recorded twice.
      elsif c ->> 'collection' = 'invoices' and not v_deleted and private.payment_problem(v_old, v_data) then v_reason := 'already there';
      -- An order already billed on another invoice of this patient is not billed again.
      elsif c ->> 'collection' = 'invoices' and not v_deleted and v_old is null and private.billed_before(v_scope, c ->> 'id', v_data) then v_reason := 'already there';
      elsif c ->> 'collection' = 'staff' then
        if v_data ->> 'roleId' = 'provider' then v_reason := 'not allowed';
        -- Nobody locks themselves out.
        elsif c ->> 'id' = m.staff_id and (v_deleted or v_data ->> 'roleId' is distinct from 'administrator' or coalesce((v_data ->> 'suspended')::boolean, false)) then v_reason := 'your own account'; end if;
      end if;
    end if;

    if v_reason is null and cur.id is not null and cur.rev is distinct from (c ->> 'rev')::bigint then
      v_out := v_out || jsonb_build_object('status', 'conflict', 'data', cur.data, 'rev', cur.rev, 'pos', cur.pos, 'deleted', cur.deleted);
      continue;
    end if;
    if v_reason is null then
      begin
        v_rev := private.write(v_scope, c ->> 'collection', c ->> 'id', coalesce(v_data, v_old, '{}'), (c ->> 'pos')::double precision, v_deleted, m.user_id,
          case when v_deleted then 'deleted' when v_old is null then 'added' else 'changed' end);
        if v_paid then
          perform private.write('platform', 'tenants', id, data || '{"status":"Payment review"}', null, false, m.user_id, 'payment reported')
            from private.records where scope = 'platform' and collection = 'tenants' and id = m.tenant_id and data ->> 'status' = 'Awaiting payment';
        end if;
        v_out := v_out || jsonb_build_object('status', 'saved', 'rev', v_rev, 'data', case when v_data is distinct from c -> 'data' and not v_deleted then v_data end);
        continue;
      exception when unique_violation then v_reason := 'already there';
      end;
    end if;
    v_out := v_out || jsonb_build_object('status', 'refused', 'reason', v_reason, 'data', case when v_show then v_old end, 'rev', case when v_show then cur.rev end, 'pos', case when v_show then cur.pos end, 'deleted', not v_show or v_old is null);
  end loop;
  return v_out;
end $$;
