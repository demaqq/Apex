-- Northstar CareOS shared database.
--
-- Every record of the app is one row in private.records. "scope" is who it belongs to: a client's id, or 'platform'
-- for clients, platform invoices and the price list. Browsers cannot reach the tables at all: they call the functions
-- in the public schema below, and those check who is asking, which client they work for and what their job may touch.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create sequence private.rev_seq;

create table private.records (
  scope text not null,
  collection text not null,
  id text not null,
  data jsonb not null,
  pos double precision not null default 0,
  rev bigint not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (scope, collection, id)
);
create index records_rev on private.records (scope, rev);
create index records_tenant_invoices on private.records ((data ->> 'tenantId')) where scope = 'platform' and collection = 'platformInvoices';
create unique index records_application_reference on private.records ((data #>> '{application,reference}')) where scope = 'platform' and collection = 'tenants';
-- A client is never billed twice for the same month, whoever presses the button.
create unique index records_one_subscription_a_month on private.records ((data ->> 'tenantId'), (data ->> 'period'))
  where scope = 'platform' and collection = 'platformInvoices' and not deleted and data ->> 'purpose' = 'Subscription' and data ->> 'status' <> 'Rejected';

-- Who may sign in. The job, department and suspension come from the person's staff record, which only the administrator edits.
create table private.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tenant_id text,                -- null: the super admin
  staff_id text,
  created_at timestamptz not null default now(),
  check ((tenant_id is null) = (staff_id is null))
);
create unique index members_staff on private.members (tenant_id, staff_id);

create table private.invites (
  code_hash text primary key,
  tenant_id text,
  staff_id text,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  check ((tenant_id is null) = (staff_id is null))
);
create index invites_staff on private.invites (tenant_id, staff_id);

-- Append-only trail of every change made through the functions.
create table private.audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  scope text not null,
  collection text not null,
  record_id text not null,
  action text not null,
  rev bigint
);
create index audit_scope on private.audit (scope, id);

create table private.attempts (key text not null, at timestamptz not null default now());
create index attempts_key on private.attempts (key, at);

create table private.claims (scope text not null, key text not null, at timestamptz not null default now(), primary key (scope, key));

alter table private.records enable row level security;
alter table private.members enable row level security;
alter table private.invites enable row level security;
alter table private.audit enable row level security;
alter table private.attempts enable row level security;
alter table private.claims enable row level security;

create function private.forbid_change() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The audit trail cannot be changed'; end $$;
create trigger audit_append_only before update or delete on private.audit for each row execute function private.forbid_change();
create trigger audit_no_truncate before truncate on private.audit for each statement execute function private.forbid_change();

/* ---------- Who is asking ---------- */

create type private.member as (user_id uuid, tenant_id text, staff_id text, role text, tenant_status text, staff jsonb);

create function private.me() returns private.member language plpgsql stable security definer set search_path = '' as $$
declare m private.members; s jsonb; t jsonb; r private.member;
begin
  select * into m from private.members where user_id = (select auth.uid());
  if not found then return null; end if;
  if m.tenant_id is null then return row(m.user_id, null, null, 'provider', null, null)::private.member; end if;
  select data into s from private.records where scope = m.tenant_id and collection = 'staff' and id = m.staff_id and not deleted;
  select data into t from private.records where scope = 'platform' and collection = 'tenants' and id = m.tenant_id and not deleted;
  if s is null or t is null then return null; end if;
  if coalesce((s ->> 'suspended')::boolean, false) or coalesce(s ->> 'status', 'Active') <> 'Active' then return null; end if;
  -- A client can never create a super admin.
  if coalesce(s ->> 'roleId', 'provider') = 'provider' then return null; end if;
  -- Before a client is live, and while it is suspended, only its administrator gets in (to finish set-up or pay).
  if s ->> 'roleId' <> 'administrator' and t ->> 'status' not in ('Active', 'Trial') then return null; end if;
  r := row(m.user_id, m.tenant_id, m.staff_id, s ->> 'roleId', t ->> 'status', s)::private.member;
  return r;
end $$;

/** What a job may do with a kind of record of its own hospital: '' nothing, 'r' read, 'a' read and add, 'i' add only, 'p' read and change some fields, 'w' read and change. */
create function private.access(p_role text, p_live boolean, p_collection text) returns text language sql immutable set search_path = '' as $$
  select case
    when p_role = 'administrator' then case
      when p_collection in ('settings', 'departments', 'staff', 'wards', 'beds', 'formulary', 'investigations', 'providers', 'services', 'network', 'connections', 'codes', 'pages') then 'w'
      when p_collection in ('activities', 'securityEvents') then 'a'
      when p_collection = 'assessments' then 'r'
      else '' end          -- administrators never see patient records
    when not p_live then ''
    when p_role not in ('physician', 'nurse', 'consultant', 'diagnostics', 'radiographer', 'laboratory', 'coordinator', 'intern', 'pharmacist', 'receptionist', 'theatre', 'allied', 'billing') then ''
    when p_collection in ('patients', 'orders', 'referrals', 'externalReferrals', 'prescriptions', 'invoices', 'appointments', 'beds', 'codes', 'pages') then 'w'
    when p_collection in ('cosignNotes', 'handovers', 'theatreCases', 'messageThreads', 'assessments') then case when p_role in ('receptionist', 'billing') then '' else 'w' end
    when p_collection in ('activities', 'stockMovements', 'smsLog', 'accessGrants') then 'a'
    when p_collection = 'securityEvents' then 'i'
    when p_collection = 'formulary' then case when p_role = 'pharmacist' then 'w' else 'r' end
    when p_collection = 'investigations' then case when p_role in ('laboratory', 'diagnostics') then 'w' else 'r' end
    when p_collection in ('departments', 'staff') then 'p'
    when p_collection in ('settings', 'wards', 'providers', 'services', 'network', 'connections') then 'r'
    else '' end
$$;

create function private.pick(p_data jsonb, p_keys text[]) returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(p_data) where key = any (p_keys)
$$;

create function private.write(p_scope text, p_collection text, p_id text, p_data jsonb, p_pos double precision, p_deleted boolean, p_user uuid, p_action text) returns bigint language plpgsql set search_path = '' as $$
declare v_rev bigint := nextval('private.rev_seq');
begin
  insert into private.records as r (scope, collection, id, data, pos, rev, deleted, updated_by)
  values (p_scope, p_collection, p_id, p_data, coalesce(p_pos, 0), v_rev, p_deleted, p_user)
  on conflict (scope, collection, id) do update set data = excluded.data, pos = coalesce(p_pos, r.pos), rev = v_rev, deleted = excluded.deleted, updated_at = now(), updated_by = excluded.updated_by;
  insert into private.audit (user_id, scope, collection, record_id, action, rev) values (p_user, p_scope, p_collection, p_id, p_action, v_rev);
  return v_rev;
end $$;

/** Writers of one scope wait for each other, so a reader who has seen revision N has seen everything before it. */
create function private.lock_scope(p_scope text) returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('careos:' || p_scope, 0))
$$;

/* ---------- Limits for visitors without an account ---------- */

create function private.visitor() returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(trim(split_part(nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip', ',', 1)), ''),
                  nullif(trim(split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1)), ''), 'unknown')
$$;

create function private.limit_rate(p_what text, p_limit integer, p_window interval) returns void language plpgsql set search_path = '' as $$
declare v_key text := p_what || ':' || private.visitor();
begin
  delete from private.attempts where at < now() - interval '1 day';
  if (select count(*) from private.attempts where key = v_key and at > now() - p_window) >= p_limit then
    raise exception 'Too many tries. Please wait a while and try again.' using errcode = 'P0429';
  end if;
  insert into private.attempts (key) values (v_key);
end $$;

create function private.code(p_length integer) returns text language plpgsql volatile set search_path = '' as $$
declare v_letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_bytes bytea := extensions.gen_random_bytes(p_length); v_out text := '';
begin
  for i in 0 .. p_length - 1 loop v_out := v_out || substr(v_letters, (get_byte(v_bytes, i) % 32) + 1, 1); end loop;
  return v_out;
end $$;

create function private.hash(p_code text) returns text language sql immutable set search_path = '' as $$
  select encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
$$;

/* ---------- Usage a client is billed for ---------- */

create function private.moment(p_text text) returns timestamptz language plpgsql stable set search_path = '' as $$
begin return p_text::timestamptz; exception when others then return null; end $$;

create function private.usage(p_tenant text) returns jsonb language sql stable set search_path = '' as $$
  with r as (select collection, data from private.records where scope = p_tenant and not deleted
             and collection in ('staff', 'beds', 'patients', 'orders', 'departments', 'assessments', 'appointments')),
       since as (select now() - interval '30 days' as t)
  select jsonb_build_object(
    'users', count(*) filter (where collection = 'staff' and not coalesce((data ->> 'suspended')::boolean, false) and coalesce(data ->> 'status', 'Active') <> 'Pending approval'),
    'beds', count(*) filter (where collection = 'beds'),
    'visits', count(*) filter (where collection = 'patients' and private.moment(data ->> 'arrival') >= t),
    'labTests', count(*) filter (where collection = 'orders' and data ->> 'kind' = 'Laboratory' and data ->> 'externalProviderId' is null and private.moment(data ->> 'createdAt') >= t),
    'imagingStudies', count(*) filter (where collection = 'orders' and data ->> 'kind' = 'Imaging' and data ->> 'externalProviderId' is null and private.moment(data ->> 'createdAt') >= t),
    'departments', count(*) filter (where collection = 'departments' and coalesce((data ->> 'active')::boolean, true) and data ->> 'id' not in ('laboratory', 'radiology', 'pharmacy')),
    'trainees', count(distinct data ->> 'traineeId') filter (where collection = 'assessments' and private.moment(data ->> 'at') >= t),
    'teleconsults', count(*) filter (where collection = 'appointments' and data ->> 'mode' = 'Video' and data ->> 'status' = 'Completed' and private.moment(coalesce(data ->> 'endedAt', data ->> 'startsAt')) >= t))
  from r cross join since
$$;

/* ---------- Signed-in people ---------- */

create function public.whoami() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m private.member := private.me();
begin
  if m.user_id is null then return null; end if;
  return jsonb_build_object('userId', m.user_id, 'tenantId', m.tenant_id, 'staffId', m.staff_id, 'role', m.role, 'status', m.tenant_status,
    'staff', m.staff, 'email', (select email from auth.users where id = m.user_id));
end $$;

/** Everything that changed since the two revisions the browser already has (0 for all of it). */
create function public.pull(p_since bigint default 0, p_platform bigint default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m private.member := private.me(); v_live boolean; v_own jsonb := '[]'; v_platform jsonb := '[]'; v_facts jsonb;
begin
  if m.user_id is null then raise exception 'You no longer have access' using errcode = '42501'; end if;
  if m.tenant_id is null then
    select coalesce(jsonb_agg(jsonb_build_object('scope', 'platform', 'collection', collection, 'id', id, 'data', data, 'pos', pos, 'rev', rev, 'deleted', deleted) order by rev), '[]')
      into v_platform from private.records where scope = 'platform' and rev > p_platform and (p_platform > 0 or not deleted);
  else
    v_live := m.tenant_status in ('Active', 'Trial');
    with visible as (
      select r.*, row_number() over (partition by collection order by r.rev desc) as n from private.records r
      where scope = m.tenant_id and rev > p_since and (p_since > 0 or not deleted) and private.access(m.role, v_live, collection) not in ('', 'i'))
    select coalesce(jsonb_agg(jsonb_build_object('scope', 'own', 'collection', collection, 'id', id, 'data', data, 'pos', pos, 'rev', rev, 'deleted', deleted) order by rev), '[]')
      into v_own from visible where collection not in ('activities', 'securityEvents', 'smsLog', 'stockMovements') or n <= 300;
    select coalesce(jsonb_agg(jsonb_build_object('scope', 'platform', 'collection', collection, 'id', id,
        'data', case when collection = 'tenants' and m.role <> 'administrator' then data - 'application' - 'discount' - 'contact' - 'usage' else data end,
        'pos', pos, 'rev', rev, 'deleted', deleted) order by rev), '[]')
      into v_platform from private.records
      where scope = 'platform' and rev > p_platform and (p_platform > 0 or not deleted)
        and ((collection = 'tenants' and id = m.tenant_id)
          or (m.role = 'administrator' and (collection = 'pricing' or (collection = 'platformInvoices' and data ->> 'tenantId' = m.tenant_id))));
    -- Administrators see counts, never the patients behind them.
    if m.role = 'administrator' then
      v_facts := jsonb_build_object('usage', private.usage(m.tenant_id), 'here', (
        select coalesce(jsonb_object_agg(d, n), '{}') from (select data ->> 'department' d, count(*) n from private.records
          where scope = m.tenant_id and collection = 'patients' and not deleted and data ->> 'status' <> 'discharged' and data ->> 'department' is not null group by 1) x));
    end if;
  end if;
  return jsonb_build_object('own', v_own, 'platform', v_platform, 'facts', v_facts);
end $$;

/**
 * Saves changes. Each one names the revision it was based on; if someone else saved the record since, nothing is
 * overwritten and the newer copy comes back so the browser can merge the two and try again.
 */
create function public.push(p_changes jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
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
        elsif c ->> 'collection' = 'staff' then v_data := v_old || private.pick(v_data, v_staff_keys);
        else v_data := v_old || private.pick(v_data, v_dept_keys); end if;
      elsif v_deleted and c ->> 'collection' = 'patients' then v_reason := 'kept for the record';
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

/** True for the first device that asks: used so a reminder is sent once, not by every open computer. */
create function public.claim(p_key text) returns boolean language plpgsql security definer set search_path = '' as $$
declare m private.member := private.me();
begin
  if m.tenant_id is null or length(p_key) > 200 then return false; end if;
  insert into private.claims (scope, key) values (m.tenant_id, p_key) on conflict do nothing;
  return found;
end $$;

/** Super admin: counts what every live client really used in the last 30 days. */
create function public.refresh_usage() returns void language plpgsql security definer set search_path = '' as $$
declare m private.member := private.me(); t record; v_usage jsonb;
begin
  if m.user_id is null or m.tenant_id is not null then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform private.lock_scope('platform');
  for t in select id, data from private.records r where scope = 'platform' and collection = 'tenants' and not deleted and data ->> 'status' in ('Active', 'Trial')
             and exists (select 1 from private.records s where s.scope = r.id and s.collection = 'settings') loop
    v_usage := private.usage(t.id);
    if v_usage is distinct from t.data -> 'usage' then perform private.write('platform', 'tenants', t.id, t.data || jsonb_build_object('usage', v_usage), null, false, m.user_id, 'usage counted'); end if;
  end loop;
end $$;

/* ---------- Invitations: how people get an account ---------- */

create function private.new_invite(p_tenant text, p_staff text, p_email text, p_user uuid) returns text language plpgsql set search_path = '' as $$
declare v_code text := private.code(20);
begin
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'This person needs an email address first'; end if;
  -- Only the newest code works.
  update private.invites set expires_at = now() where tenant_id is not distinct from p_tenant and staff_id is not distinct from p_staff and used_at is null and expires_at > now();
  insert into private.invites (code_hash, tenant_id, staff_id, email, expires_at, created_by) values (private.hash(v_code), p_tenant, p_staff, lower(trim(p_email)), now() + interval '7 days', p_user);
  insert into private.audit (user_id, scope, collection, record_id, action) values (p_user, coalesce(p_tenant, 'platform'), 'invites', coalesce(p_staff, 'super admin'), 'sign-in code created');
  return v_code;
end $$;

/** The client's first administrator, taken from the application when the workspace does not have one yet. */
create function private.first_admin(p_tenant text, p_user uuid) returns text language plpgsql set search_path = '' as $$
declare v_staff text; t jsonb;
begin
  select id into v_staff from private.records where scope = p_tenant and collection = 'staff' and not deleted and data ->> 'roleId' = 'administrator' order by pos, rev limit 1;
  if v_staff is not null then return v_staff; end if;
  select data into t from private.records where scope = 'platform' and collection = 'tenants' and id = p_tenant;
  perform private.write(p_tenant, 'staff', 'ST-01', jsonb_build_object('id', 'ST-01', 'name', coalesce(t #>> '{application,contactName}', t ->> 'contact'), 'role', 'Hospital Administrator', 'roleId', 'administrator',
    'department', 'emergency', 'specialty', 'Administration', 'shift', 'Day · 07:00–15:00', 'onDuty', true, 'pager', '—', 'email', coalesce(t #>> '{application,email}', ''), 'phone', coalesce(t #>> '{application,phone}', ''), 'license', '—'), 0, false, p_user, 'added');
  return 'ST-01';
end $$;

/** A sign-in code for a member of staff (by the administrator) or for a client's administrator (by the super admin). Also resets a forgotten password. */
create function public.create_invite(p_staff text default null, p_tenant text default null) returns text language plpgsql security definer set search_path = '' as $$
declare m private.member := private.me(); v_tenant text; v_staff text; s jsonb;
begin
  if m.role = 'administrator' and m.tenant_status in ('Active', 'Trial') then v_tenant := m.tenant_id; v_staff := p_staff;
  elsif m.role = 'provider' and p_tenant is not null then
    v_tenant := p_tenant;
    if not exists (select 1 from private.records where scope = 'platform' and collection = 'tenants' and id = p_tenant and not deleted and data ->> 'status' in ('Active', 'Trial')) then raise exception 'This client is not live yet'; end if;
    perform private.lock_scope(v_tenant);
    v_staff := private.first_admin(v_tenant, m.user_id);
  else raise exception 'Not allowed' using errcode = '42501'; end if;
  select data into s from private.records where scope = v_tenant and collection = 'staff' and id = v_staff and not deleted;
  if s is null or s ->> 'roleId' is null or coalesce((s ->> 'suspended')::boolean, false) or coalesce(s ->> 'status', 'Active') <> 'Active' then raise exception 'This account is not active'; end if;
  return private.new_invite(v_tenant, v_staff, coalesce(s ->> 'email', ''), m.user_id);
end $$;

/** The accept-invite function (server key only) checks a code, then uses it up once the account exists. */
create function public.invite_check(p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare i private.invites; v_user uuid;
begin
  select * into i from private.invites where code_hash = private.hash(p_code) and used_at is null and expires_at > now();
  if not found then return null; end if;
  select id into v_user from auth.users where lower(email) = i.email;
  return jsonb_build_object('email', i.email,
    'name', coalesce((select data ->> 'name' from private.records where scope = i.tenant_id and collection = 'staff' and id = i.staff_id), 'Northstar Cloud'),
    'facility', coalesce((select data ->> 'name' from private.records where scope = 'platform' and collection = 'tenants' and id = i.tenant_id), 'Northstar Cloud'),
    'existingUser', v_user,
    -- The same email can't join two hospitals. An account that belongs nowhere (signed up by a stranger) does not block its owner.
    'taken', exists (select 1 from private.members where user_id = v_user and (tenant_id is distinct from i.tenant_id or staff_id is distinct from i.staff_id)));
end $$;

create function public.invite_use(p_code text, p_user uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare i private.invites;
begin
  update private.invites set used_at = now() where code_hash = private.hash(p_code) and used_at is null and expires_at > now() returning * into i;
  if not found then return false; end if;
  if exists (select 1 from private.members where user_id = p_user and (tenant_id is distinct from i.tenant_id or staff_id is distinct from i.staff_id)) then raise exception 'This email already belongs to another account'; end if;
  -- A new password signs the person out everywhere else.
  delete from auth.sessions where user_id = p_user;
  -- The person's previous account, if their email was changed, loses its place.
  delete from private.members where tenant_id is not distinct from i.tenant_id and staff_id is not distinct from i.staff_id and user_id <> p_user and tenant_id is not null;
  insert into private.members (user_id, tenant_id, staff_id) values (p_user, i.tenant_id, i.staff_id)
    on conflict (user_id) do nothing;
  insert into private.audit (user_id, scope, collection, record_id, action) values (p_user, coalesce(i.tenant_id, 'platform'), 'members', coalesce(i.staff_id, 'super admin'), 'sign-in code used');
  return true;
end $$;

/* ---------- Public plans page (no account) ---------- */

create function public.price_list() returns jsonb language sql stable security definer set search_path = '' as $$
  select data from private.records where scope = 'platform' and collection = 'pricing' and id = 'main'
$$;

create function private.application(p_reference text) returns private.records language sql stable set search_path = '' as $$
  select * from private.records where scope = 'platform' and collection = 'tenants' and not deleted and data #>> '{application,reference}' = upper(trim(p_reference))
$$;

/** A new clinic or hospital applies, or sends a returned application again. Everything is checked here; the price is only decided when the super admin approves. */
create function public.apply_for_plan(p_tenant jsonb, p_reference text default null) returns text language plpgsql security definer set search_path = '' as $$
declare cur private.records; a jsonb := p_tenant -> 'application'; v_ref text; v_id text; v_data jsonb;
  v_num constant text[] := array['users', 'beds', 'visits', 'labTests', 'imagingStudies', 'departments']; k text; v_usage jsonb := '{}';
begin
  perform private.limit_rate('apply', 10, interval '1 hour');
  perform private.lock_scope('platform');
  if p_reference is not null then
    cur := private.application(p_reference);
    if cur.id is null or cur.data ->> 'status' <> 'Setup' then raise exception 'This application cannot be changed now'; end if;
  elsif (select count(*) from private.records where scope = 'platform' and collection = 'tenants' and not deleted and data ->> 'status' = 'Pending approval') >= 200 then
    raise exception 'Too many applications are waiting. Please call Northstar Cloud.';
  end if;
  if length(trim(coalesce(p_tenant ->> 'name', ''))) < 3 or length(trim(coalesce(a ->> 'contactName', ''))) < 3 or coalesce(a ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(regexp_replace(coalesce(a ->> 'phone', ''), '\D', '', 'g')) < 9 then raise exception 'Please complete the marked fields'; end if;
  if coalesce(p_tenant ->> 'type', '') not in ('Hospital', 'Clinic', 'Health centre', 'Diagnostic centre') then raise exception 'Choose the type of facility'; end if;
  if jsonb_typeof(p_tenant -> 'offModules') is distinct from 'array' or jsonb_typeof(p_tenant -> 'departments') is distinct from 'array'
     or jsonb_array_length(p_tenant -> 'offModules') > 50 or jsonb_array_length(p_tenant -> 'departments') > 60 or length((p_tenant -> 'offModules')::text || (p_tenant -> 'departments')::text) > 6000
     or exists (select 1 from jsonb_array_elements((p_tenant -> 'offModules') || (p_tenant -> 'departments')) x where jsonb_typeof(x) <> 'string') then raise exception 'The plan is not valid'; end if;
  foreach k in array v_num loop
    v_usage := v_usage || jsonb_build_object(k, least(1000000, greatest(0, case when jsonb_typeof(p_tenant #> array['usage', k]) = 'number' then round((p_tenant #>> array['usage', k])::numeric) else 0 end)));
  end loop;
  v_ref := coalesce(cur.data #>> '{application,reference}', 'NC-' || private.code(10));
  v_id := coalesce(cur.id, 't-' || lower(private.code(12)));
  v_data := jsonb_build_object('id', v_id, 'name', left(trim(p_tenant ->> 'name'), 80), 'type', p_tenant ->> 'type', 'city', left(trim(coalesce(p_tenant ->> 'city', '')), 60), 'status', 'Pending approval',
    'since', to_jsonb(now()), 'contact', left(trim(a ->> 'contactName'), 80), 'offModules', p_tenant -> 'offModules', 'departments', p_tenant -> 'departments',
    'discount', coalesce(cur.data -> 'discount', '0'), 'usage', v_usage,
    'application', jsonb_strip_nulls(jsonb_build_object('reference', v_ref, 'size', left(coalesce(a ->> 'size', ''), 20), 'contactName', left(trim(a ->> 'contactName'), 80), 'phone', left(trim(a ->> 'phone'), 30),
      'email', left(lower(trim(a ->> 'email')), 120), 'message', nullif(left(trim(coalesce(a ->> 'message', '')), 500), ''), 'at', to_jsonb(now()))));
  perform private.write('platform', 'tenants', v_id, v_data, case when cur.id is null then extract(epoch from now()) end, false, null, 'applied');
  return v_ref;
end $$;

/** The applicant follows the application with the reference. */
create function public.application_status(p_reference text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cur private.records;
begin
  perform private.limit_rate('status', 60, interval '10 minutes');
  cur := private.application(p_reference);
  if cur.id is null then return null; end if;
  return jsonb_build_object('tenant', cur.data,
    'invoices', (select coalesce(jsonb_agg(data order by data ->> 'issuedAt' desc), '[]') from private.records where scope = 'platform' and collection = 'platformInvoices' and not deleted and data ->> 'tenantId' = cur.id),
    'canOpen', cur.data ->> 'status' in ('Active', 'Trial') and not exists (select 1 from private.members where tenant_id = cur.id));
end $$;

create function public.pay_as_applicant(p_reference text, p_invoice text, p_method text, p_payment text) returns void language plpgsql security definer set search_path = '' as $$
declare cur private.records; inv private.records;
begin
  perform private.limit_rate('pay', 20, interval '1 hour');
  perform private.lock_scope('platform');
  cur := private.application(p_reference);
  select * into inv from private.records where scope = 'platform' and collection = 'platformInvoices' and id = p_invoice and not deleted;
  if cur.id is null or inv.id is null or inv.data ->> 'tenantId' <> cur.id or inv.data ->> 'status' <> 'Issued' then raise exception 'This invoice cannot be paid now'; end if;
  if length(trim(coalesce(p_payment, ''))) < 4 then raise exception 'Enter the transaction reference'; end if;
  perform private.write('platform', 'platformInvoices', inv.id, inv.data || jsonb_build_object('status', 'Payment review', 'method', left(p_method, 40), 'reference', left(trim(p_payment), 60), 'paidAt', now()), null, false, null, 'payment reported');
  if cur.data ->> 'status' = 'Awaiting payment' then perform private.write('platform', 'tenants', cur.id, cur.data || '{"status":"Payment review"}', null, false, null, 'payment reported'); end if;
end $$;

/** Once live, and only until the first administrator has an account, the reference opens the workspace. */
create function public.open_workspace(p_reference text) returns text language plpgsql security definer set search_path = '' as $$
declare cur private.records; v_staff text;
begin
  perform private.limit_rate('open', 10, interval '1 hour');
  cur := private.application(p_reference);
  if cur.id is null or cur.data ->> 'status' not in ('Active', 'Trial') or exists (select 1 from private.members where tenant_id = cur.id) then raise exception 'This workspace is already open. Ask your administrator for a sign-in code.'; end if;
  perform private.lock_scope(cur.id);
  v_staff := private.first_admin(cur.id, null);
  return private.new_invite(cur.id, v_staff, coalesce(cur.data #>> '{application,email}', ''), null);
end $$;

/* ---------- Who may call what ---------- */

revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all sequences in schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.whoami(), public.pull(bigint, bigint), public.push(jsonb), public.claim(text), public.refresh_usage(), public.create_invite(text, text), public.invite_check(text), public.invite_use(text, uuid),
  public.price_list(), public.apply_for_plan(jsonb, text), public.application_status(text), public.pay_as_applicant(text, text, text, text), public.open_workspace(text) from public, anon, authenticated;
grant execute on function public.whoami(), public.pull(bigint, bigint), public.push(jsonb), public.claim(text), public.refresh_usage(), public.create_invite(text, text) to authenticated;
grant execute on function public.price_list(), public.apply_for_plan(jsonb, text), public.application_status(text), public.pay_as_applicant(text, text, text, text), public.open_workspace(text) to anon, authenticated;
grant execute on function public.invite_check(text), public.invite_use(text, uuid) to service_role;
