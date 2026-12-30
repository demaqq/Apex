-- Who may see and change what in the shared database. Every check raises an error when it fails.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
create schema t;
grant usage, create on schema t to public;
-- The test helpers are for every role; the migrations close new functions by default.
alter default privileges in schema t grant execute on functions to public;
create function t.ok(p boolean, what text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL: %', what; end if; raise notice 'ok - %', what; end $$;
create function t.fails(q text, what text, why text default null) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if why is not null and sqlerrm not ilike '%' || why || '%' then raise exception 'FAIL: % (other error: %)', what, sqlerrm; end if;
    raise notice 'ok - %', what; return; end;
  raise exception 'FAIL: % (it was allowed)', what;
end $$;
create function t.push1(c jsonb) returns jsonb language sql as $$ select public.push(jsonb_build_array(c)) -> 0 $$;
create function t.find(p jsonb, coll text, rid text) returns jsonb language sql as $$ select x from jsonb_array_elements((p -> 'own') || (p -> 'platform')) x where x ->> 'collection' = coll and x ->> 'id' = rid $$;
create table t.v (k text primary key, v text); grant all on t.v to public;
create function t.get(p text) returns text language sql as $$ select v from t.v where k = p $$;
create function t.join_with(p_code text, p_email text) returns uuid language plpgsql security definer as $$
declare u uuid; begin insert into auth.users (email) values (p_email) returning id into u; if not public.invite_use(p_code, u) then raise exception 'code refused'; end if; return u; end $$;

-- Super admin starts from a one-time code made in the database.
insert into private.invites (code_hash, email, expires_at) values (private.hash('SUPER-CODE'), 'owner@example.com', now() + interval '1 day');
insert into t.v values ('super', t.join_with('super code', 'owner@example.com')::text);
select t.fails($$select t.join_with('SUPER-CODE', 'again@example.com')$$, 'a sign-in code works once', 'code refused');

/* visitors */
set role anon;
select t.fails('select * from private.records', 'visitors cannot read the tables', 'permission denied');
select t.fails('select public.pull(0,0)', 'visitors cannot load a hospital', 'permission denied');
select t.fails($$select public.push('[]')$$, 'visitors cannot save', 'permission denied');
select t.fails($$select public.invite_check('x')$$, 'visitors cannot test codes in the database', 'permission denied');
insert into t.v select 'a', public.apply_for_plan('{"name":"Blue Nile Clinic","type":"Clinic","city":"Bahir Dar","status":"Active","discount":100,"offModules":["wards"],"departments":["internal-medicine"],"usage":{"users":8,"beds":-5,"visits":400,"hack":9},"application":{"size":"clinic","contactName":"Sara Alemu","phone":"+251 911 223 344","email":"Sara@Example.com","reference":"NC-MINE"}}');
insert into t.v select 'b', public.apply_for_plan('{"name":"Lake Hospital","type":"Hospital","city":"Hawassa","offModules":[],"departments":["surgery"],"usage":{"users":80},"application":{"size":"hospital","contactName":"Dawit Bekele","phone":"+251 922 334 455","email":"dawit@example.com"}}');
select t.ok(public.application_status(t.get('a')) #>> '{tenant,status}' = 'Pending approval', 'an applicant cannot approve itself');
select t.ok(public.application_status(t.get('a')) #>> '{tenant,discount}' = '0' and public.application_status(t.get('a')) #>> '{tenant,usage,beds}' = '0' and public.application_status(t.get('a')) #> '{tenant,usage,hack}' is null, 'or give itself a discount');
select t.ok(t.get('a') ~ '^NC-[A-Z2-9]{10}$', 'the reference is made by the server');
select t.ok(public.application_status('NC-WRONG12345') is null, 'a wrong reference shows nothing');
select t.fails(format('select public.open_workspace(%L)', t.get('a')), 'an unpaid client cannot open a workspace');
select t.fails($$select public.apply_for_plan('{"name":"X","type":"Clinic","offModules":[],"departments":[],"application":{}}')$$, 'incomplete applications are refused', 'marked fields');
select t.fails($$select public.apply_for_plan('{"name":"Bad plan","type":"Clinic","offModules":[{"a":1}],"departments":[],"application":{"contactName":"Abc Def","phone":"0911223344","email":"a@b.co"}}')$$, 'odd plans are refused', 'not valid');
reset role;

/* super admin */
select set_config('request.jwt.claim.sub', t.get('super'), false) \g /dev/null
set role authenticated;
select t.ok(public.whoami() ->> 'role' = 'provider', 'the super admin is recognised');
insert into t.v select 'ta', x ->> 'id' from jsonb_array_elements(public.pull(0,0) -> 'platform') x where x #>> '{data,name}' = 'Blue Nile Clinic';
insert into t.v select 'tb', x ->> 'id' from jsonb_array_elements(public.pull(0,0) -> 'platform') x where x #>> '{data,name}' = 'Lake Hospital';
create function t.set_status(tid text, st text) returns jsonb language sql as $$
  select t.push1(jsonb_build_object('scope', 'platform', 'collection', 'tenants', 'id', tid, 'rev', r -> 'rev', 'data', (r -> 'data') || jsonb_build_object('status', st))) from t.find(public.pull(0,0), 'tenants', tid) r $$;
select t.ok(t.set_status(t.get('ta'), 'Awaiting payment') ->> 'status' = 'saved', 'the super admin approves');
select t.ok(t.push1(jsonb_build_object('scope','platform','collection','platformInvoices','id','NC-1','data',jsonb_build_object('id','NC-1','tenantId',t.get('ta'),'purpose','Subscription','period','2026-12','status','Issued','amount',760))) ->> 'status' = 'saved', 'and issues an invoice');
select t.ok(t.push1(jsonb_build_object('scope','platform','collection','platformInvoices','id','NC-2','data',jsonb_build_object('id','NC-2','tenantId',t.get('ta'),'purpose','Subscription','period','2026-12','status','Issued','amount',760))) ->> 'reason' = 'already there', 'the same month cannot be billed twice');
select t.ok(t.push1(jsonb_build_object('scope','platform','collection','platformInvoices','id','NC-3','data',jsonb_build_object('id','NC-3','tenantId',t.get('tb'),'purpose','Subscription','period','2026-12','status','Issued','amount',4000))) ->> 'status' = 'saved', 'another client can be');
select t.ok(t.push1('{"scope":"own","collection":"patients","id":"p1","data":{"id":"p1"}}') ->> 'status' = 'refused', 'the super admin has no hospital records');
select t.fails(format('select public.create_invite(null, %L)', t.get('ta')), 'no sign-in before the client is live', 'not live');
reset role;

/* applicant pays */
set role anon; select set_config('request.jwt.claim.sub', '', false) \g /dev/null
select t.fails(format('select public.pay_as_applicant(%L, ''NC-3'', ''telebirr'', ''TB12345'')', t.get('a')), 'an applicant cannot touch another client''s invoice', 'cannot be paid');
select public.pay_as_applicant(t.get('a'), 'NC-1', 'telebirr', 'TB12345') \g /dev/null
select t.ok(public.application_status(t.get('a')) #>> '{tenant,status}' = 'Payment review' and public.application_status(t.get('a')) #>> '{invoices,0,amount}' = '760', 'the payment waits for confirmation');
select t.ok(jsonb_array_length(public.application_status(t.get('a')) -> 'invoices') = 1, 'and only its own invoice is shown');
reset role;
select set_config('request.jwt.claim.sub', t.get('super'), false) \g /dev/null
set role authenticated;
select t.set_status(t.get('ta'), 'Active'), t.set_status(t.get('tb'), 'Active') \g /dev/null
insert into t.v select 'code-b', public.create_invite(null, t.get('tb'));
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false) \g /dev/null
insert into t.v select 'code-a', public.open_workspace(t.get('a'));
reset role;
select t.ok(public.invite_check(t.get('code-a')) ->> 'email' = 'sara@example.com', 'the code belongs to the applicant''s email');
insert into t.v values ('adm-a', t.join_with(t.get('code-a'), 'sara@example.com')::text), ('adm-b', t.join_with(t.get('code-b'), 'dawit@example.com')::text);
set role anon;
select t.fails(format('select public.open_workspace(%L)', t.get('a')), 'the reference no longer opens the workspace', 'already open');
reset role;

/* administrator of client A */
select set_config('request.jwt.claim.sub', t.get('adm-a'), false) \g /dev/null
set role authenticated;
select t.ok(public.whoami() ->> 'role' = 'administrator' and public.whoami() ->> 'tenantId' = t.get('ta'), 'the first administrator belongs to client A');
select t.push1('{"scope":"own","collection":"settings","id":"main","data":{"name":"Blue Nile Clinic"}}'), t.push1('{"scope":"own","collection":"departments","id":"internal-medicine","data":{"id":"internal-medicine","active":true,"occupied":0}}') \g /dev/null
select t.ok(t.push1('{"scope":"own","collection":"staff","id":"ST-02","data":{"id":"ST-02","name":"Dr. Hana","roleId":"physician","email":"hana@example.com"}}') ->> 'status' = 'saved', 'the administrator adds a doctor');
select t.push1('{"scope":"own","collection":"staff","id":"ST-03","data":{"id":"ST-03","name":"Reception","roleId":"receptionist","email":"desk@example.com"}}') \g /dev/null
select t.ok(t.push1('{"scope":"own","collection":"staff","id":"ST-09","data":{"id":"ST-09","name":"Evil","roleId":"provider","email":"x@example.com"}}') ->> 'status' = 'refused', 'but cannot create a super admin');
select t.ok(t.push1(jsonb_build_object('scope','own','collection','staff','id','ST-01','rev',t.find(public.pull(0,0),'staff','ST-01') -> 'rev','data','{"id":"ST-01","roleId":"administrator","suspended":true}'::jsonb)) ->> 'reason' = 'your own account', 'or lock itself out');
select t.ok(t.push1('{"scope":"own","collection":"patients","id":"p1","data":{"id":"p1"}}') ->> 'status' = 'refused', 'or write patient records');
select t.ok(t.push1('{"scope":"platform","collection":"pricing","id":"main","data":{"platform":0}}') ->> 'status' = 'refused', 'or change prices');
select t.ok(r ->> 'status' = 'refused' and r -> 'data' = 'null', 'or look at another client') from t.push1(jsonb_build_object('scope','platform','collection','tenants','id',t.get('tb'),'data','{"offModules":[]}'::jsonb)) r;
select t.ok(r ->> 'status' = 'refused' and r -> 'data' = 'null', 'or at its invoices') from t.push1('{"scope":"platform","collection":"platformInvoices","id":"NC-3","data":{"status":"Payment review"}}') r;
select t.ok(t.push1(jsonb_build_object('scope','platform','collection','tenants','id',t.get('ta'),'rev',r -> 'rev','data',(r -> 'data') || '{"offModules":["wards","imaging"],"departments":["internal-medicine","ent"],"discount":100,"status":"Trial"}')) #>> '{data,discount}' = '0', 'it changes its plan but not its discount') from t.find(public.pull(0,0),'tenants',t.get('ta')) r;
select t.ok(r #>> '{data,status}' = 'Active' and r #> '{data,departments}' ? 'ent', 'the new plan is saved, the status is not touched') from t.find(public.pull(0,0),'tenants',t.get('ta')) r;
insert into t.v select 'code-doc', public.create_invite('ST-02'); insert into t.v select 'code-desk', public.create_invite('ST-03');
select t.fails(format('select public.create_invite(null, %L)', t.get('tb')), 'it cannot invite into another client', 'not active');
select t.fails('select public.refresh_usage()', 'or run the super admin''s counting', 'Not allowed');
reset role;
insert into t.v values ('doc', t.join_with(t.get('code-doc'), 'hana@example.com')::text), ('desk', t.join_with(t.get('code-desk'), 'desk@example.com')::text);

insert into auth.sessions (user_id) values (t.get('doc')::uuid);
select set_config('request.jwt.claim.sub', t.get('adm-b'), false) \g /dev/null
set role authenticated;
select t.push1('{"scope":"own","collection":"staff","id":"ST-07","data":{"id":"ST-07","name":"Poached","roleId":"nurse","email":"hana@example.com"}}') \g /dev/null
insert into t.v select 'code-poach', public.create_invite('ST-07');
reset role;
select t.ok((public.invite_check(t.get('code-poach')) ->> 'taken')::boolean, 'another client cannot take over a doctor''s account by using their email');
select t.fails(format('select public.invite_use(%L, %L)', t.get('code-poach'), t.get('doc')), 'not even by calling the last step directly', 'another account');
select set_config('request.jwt.claim.sub', t.get('adm-a'), false) \g /dev/null
set role authenticated;
insert into t.v select 'code-reset', public.create_invite('ST-02');
reset role;
select t.ok(not (public.invite_check(t.get('code-reset')) ->> 'taken')::boolean and public.invite_use(t.get('code-reset'), t.get('doc')::uuid), 'a new code resets the doctor''s own password');
select t.ok(not exists (select 1 from auth.sessions where user_id = t.get('doc')::uuid), 'and signs them out everywhere else');

/* doctor of client A */
select set_config('request.jwt.claim.sub', t.get('doc'), false) \g /dev/null
set role authenticated;
insert into t.v select 'rev1', t.push1(jsonb_build_object('scope','own','collection','patients','id','p1','pos',1,'data',jsonb_build_object('id','p1','name','Test Patient','department','internal-medicine','status','waiting','arrival',now()))) ->> 'rev';
select t.ok(t.find(public.pull(0,0),'patients','p1') #>> '{data,name}' = 'Test Patient', 'the doctor registers a patient');
select t.ok(t.push1(jsonb_build_object('scope','own','collection','patients','id','p1','rev',t.get('rev1')::bigint,'data','{"id":"p1","name":"First edit","department":"internal-medicine","status":"waiting"}'::jsonb)) ->> 'status' = 'saved', 'the first of two edits is saved');
select t.ok(r ->> 'status' = 'conflict' and r #>> '{data,name}' = 'First edit', 'the second gets the newer copy back instead of overwriting it') from t.push1(jsonb_build_object('scope','own','collection','patients','id','p1','rev',t.get('rev1')::bigint,'data','{"id":"p1","name":"Second edit"}'::jsonb)) r;
select t.ok(t.push1(jsonb_build_object('scope','own','collection','patients','id','p1','rev',t.find(public.pull(0,0),'patients','p1') -> 'rev','deleted',true)) ->> 'status' = 'refused', 'patients cannot be deleted');
select t.ok(t.push1('{"scope":"own","collection":"settings","id":"main","data":{"name":"Hacked"}}') ->> 'status' = 'refused', 'a doctor cannot change settings');
select t.ok(r #>> '{data,roleId}' = 'physician' and r #>> '{data,onDuty}' = 'true', 'or give itself another job, only change duty') from t.push1(jsonb_build_object('scope','own','collection','staff','id','ST-02','rev',t.find(public.pull(0,0),'staff','ST-02') -> 'rev','data','{"id":"ST-02","roleId":"administrator","permissions":["manage"],"onDuty":true}'::jsonb)) r;
select t.ok(r #>> '{data,active}' = 'true' and r #>> '{data,occupied}' = '1', 'or close a department, only change its bed count') from t.push1(jsonb_build_object('scope','own','collection','departments','id','internal-medicine','rev',t.find(public.pull(0,0),'departments','internal-medicine') -> 'rev','data','{"active":false,"occupied":1}'::jsonb)) r;
select t.push1('{"scope":"own","collection":"securityEvents","id":"SE-1","data":{"id":"SE-1"}}'), t.push1('{"scope":"own","collection":"cosignNotes","id":"CN-1","data":{"id":"CN-1"}}') \g /dev/null
select t.ok(t.push1('{"scope":"own","collection":"securityEvents","id":"SE-1","rev":1,"data":{"id":"SE-1","detail":"edited"}}') ->> 'status' = 'refused', 'the security log can only grow');
select t.ok(t.find(public.pull(0,0),'securityEvents','SE-1') is null, 'and only the administrator reads it');
select t.ok(r is not null and r #> '{data,application}' is null and r #> '{data,discount}' is null, 'staff do not see the contract') from t.find(public.pull(0,0),'tenants',t.get('ta')) r;
select t.ok(t.find(public.pull(0,0),'platformInvoices','NC-1') is null, 'or the platform invoices');
select t.fails('select public.create_invite(''ST-01'')', 'or hand out sign-in codes', 'Not allowed');
select t.ok(public.claim('reminder:1') and not public.claim('reminder:1'), 'a reminder is claimed once');
-- Two computers at once, or one of them offline (review of Dec 30).
create function t.save(coll text, rid text, d jsonb) returns jsonb language sql as $$ select t.push1(jsonb_build_object('scope','own','collection',coll,'id',rid,'rev',t.find(public.pull(0,0),coll,rid) -> 'rev','data',d)) $$;
create function t.gone(coll text, rid text) returns jsonb language sql as $$ select t.push1(jsonb_build_object('scope','own','collection',coll,'id',rid,'rev',t.find(public.pull(0,0),coll,rid) -> 'rev','deleted',true)) $$;
select t.save('orders', 'OR-1', '{"id":"OR-1","patientId":"p1","title":"CBC"}'), t.save('prescriptions', 'RX-1', '{"id":"RX-1","patientId":"p1"}') \g /dev/null
select t.ok(t.gone('orders', 'OR-1') ->> 'reason' = 'kept for the record' and t.gone('prescriptions', 'RX-1') ->> 'reason' = 'kept for the record', 'orders and prescriptions cannot be deleted');
select t.ok(t.find(public.pull(0,0),'orders','OR-1') #>> '{data,title}' = 'CBC', 'the order is still there');
select t.ok(t.save('beds', 'B-1', '{"id":"B-1","state":"Available","patientId":"p1"}') ->> 'status' = 'saved', 'a nurse puts a patient in a bed');
select t.ok(t.save('beds', 'B-1', '{"id":"B-1","state":"Available","patientId":"p2"}') ->> 'reason' = 'already there', 'a second patient cannot be put in the same bed');
select t.ok(t.save('beds', 'B-1', '{"id":"B-1","state":"Cleaning"}') ->> 'status' = 'saved', 'the bed is freed');
select t.ok(t.save('beds', 'B-1', '{"id":"B-1","state":"Available","patientId":"p2"}') ->> 'status' = 'saved', 'then the next patient can have it');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Pending","payments":[]}') ->> 'status' = 'saved', 'an invoice of 320');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Pending","payments":[{"at":"a1","method":"Cash","amount":100}]}') ->> 'status' = 'saved', 'a part payment is recorded');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Paid","payments":[{"at":"a1","method":"Cash","amount":100},{"at":"a2","method":"Cash","amount":320}]}') ->> 'reason' = 'already there', 'a second cashier cannot take the full amount on top of it');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Paid","payments":[{"at":"a1","method":"Cash","amount":100},{"at":"a3","method":"Card","amount":220}]}') ->> 'status' = 'saved', 'the rest settles it');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Paid","payments":[{"at":"a4","method":"Cash","amount":320}]}') ->> 'reason' = 'already there', 'a paid invoice takes no more payments (an offline cashier comes back)');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Paid","payments":[{"at":"a1","method":"Cash","amount":100},{"at":"a3","method":"Card","amount":220}],"receipt":"R-1"}') ->> 'status' = 'saved', 'other changes to a paid invoice are still saved');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Paid","payments":[{"at":"a3","method":"Card","amount":220}],"receipt":"R-1"}') ->> 'reason' = 'already there', 'a recorded cash payment cannot be taken off the invoice');
select t.ok(t.save('invoices', 'INV-1', '{"id":"INV-1","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":320}],"discount":0,"insuranceCovered":0,"status":"Paid","payments":[{"at":"a1","method":"Cash","amount":10},{"at":"a3","method":"Card","amount":220}],"receipt":"R-1"}') ->> 'reason' = 'already there', 'or made smaller');
select t.ok(t.find(public.pull(0,0),'invoices','INV-1') #>> '{data,payments,0,amount}' = '100', 'the payment is as it was taken');
select t.ok(t.save('invoices', 'INV-2', '{"id":"INV-2","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":500}],"discount":0,"insuranceCovered":400,"insuranceProvider":"EHIA","status":"Pending","payments":[{"at":"i1","method":"Insurer","amount":400}]}') ->> 'status' = 'saved', 'an insurer settlement is recorded');
select t.ok(t.save('invoices', 'INV-2', '{"id":"INV-2","patientId":"p1","items":[{"id":"b1","quantity":1,"unitPrice":500}],"discount":0,"insuranceCovered":400,"insuranceProvider":"EHIA","status":"Pending","payments":[{"at":"i1","method":"Insurer","amount":400},{"at":"i2","method":"Insurer","amount":400}]}') ->> 'reason' = 'already there', 'the insurer settles once');
select t.ok(t.save('invoices', 'INV-3', '{"id":"INV-3","patientId":"p1","items":[{"id":"b1","code":"OR-1","quantity":1,"unitPrice":85}],"discount":0,"insuranceCovered":0,"status":"Pending","payments":[]}') ->> 'status' = 'saved', 'the CBC is billed');
select t.ok(t.save('invoices', 'INV-4', '{"id":"INV-4","patientId":"p1","items":[{"id":"b2","code":"SV-01","quantity":1,"unitPrice":320},{"id":"b3","code":"OR-1","quantity":1,"unitPrice":85}],"discount":0,"insuranceCovered":0,"status":"Pending","payments":[]}') ->> 'reason' = 'already there', 'a second clerk cannot bill the same CBC again');
select t.ok(t.find(public.pull(0,0),'invoices','INV-4') is null, 'the second invoice is not kept');
select t.ok(t.save('invoices', 'INV-5', '{"id":"INV-5","patientId":"p1","items":[{"id":"b4","code":"OR-2","quantity":1,"unitPrice":420}],"discount":0,"insuranceCovered":0,"status":"Pending","payments":[]}') ->> 'status' = 'saved', 'a new order is billed as usual');
select t.ok(t.gone('invoices', 'INV-1') ->> 'reason' = 'kept for the record', 'invoices cannot be deleted');
select t.ok(t.find(public.pull(0,0),'invoices','INV-1') #>> '{data,receipt}' = 'R-1', 'the invoice is still there');
select t.ok(r #>> '{data,onDuty}' = 'true' and r #>> '{data,phone}' is distinct from '+251 900 000 000' and r #>> '{data,pager}' is distinct from 'PG-HACK', 'a colleague''s duty can be set, not their phone or pager') from t.save('staff', 'ST-03', '{"id":"ST-03","name":"Reception","roleId":"receptionist","onDuty":true,"phone":"+251 900 000 000","pager":"PG-HACK"}') r;
select t.ok(r #>> '{data,phone}' = '+251 911 000 111', 'one''s own phone can be') from t.save('staff', 'ST-02', '{"id":"ST-02","name":"Dr. Hana","roleId":"physician","phone":"+251 911 000 111"}') r;
reset role;

/* receptionist, administrator, other client */
select set_config('request.jwt.claim.sub', t.get('desk'), false) \g /dev/null
set role authenticated;
select t.ok(t.find(public.pull(0,0),'patients','p1') is not null and t.find(public.pull(0,0),'cosignNotes','CN-1') is null, 'reception sees patients but not notes for co-signing');
reset role;
select set_config('request.jwt.claim.sub', t.get('adm-a'), false) \g /dev/null
set role authenticated;
select t.ok(t.find(public.pull(0,0),'patients','p1') is null, 'the administrator never receives patient records');
select t.ok(public.pull(0,0) #>> '{facts,usage,visits}' = '0' and public.pull(0,0) #>> '{facts,here,internal-medicine}' = '1', 'only counts');
reset role;
select set_config('request.jwt.claim.sub', t.get('adm-b'), false) \g /dev/null
set role authenticated;
select t.ok(not exists (select 1 from jsonb_array_elements(public.pull(0,0) -> 'own') x where x ->> 'id' in ('p1', 'ST-02', 'main')), 'client B receives nothing of client A');
select t.ok((select count(*) from jsonb_array_elements(public.pull(0,0) -> 'platform') x where x ->> 'collection' = 'tenants') = 1, 'and no other client');
reset role;

/* losing access */
select set_config('request.jwt.claim.sub', t.get('adm-a'), false) \g /dev/null
set role authenticated;
select t.push1(jsonb_build_object('scope','own','collection','staff','id','ST-02','rev',r -> 'rev','data',(r -> 'data') || '{"suspended":true}')) from t.find(public.pull(0,0),'staff','ST-02') r \g /dev/null
reset role;
select set_config('request.jwt.claim.sub', t.get('doc'), false) \g /dev/null
set role authenticated;
select t.fails('select public.pull(0,0)', 'a suspended doctor is out at once', 'no longer have access');
reset role;
select set_config('request.jwt.claim.sub', t.get('super'), false) \g /dev/null
set role authenticated;
select public.refresh_usage() \g /dev/null
select t.ok(r #>> '{data,usage,users}' = '2', 'the super admin''s bill counts real, active staff') from t.find(public.pull(0,0),'tenants',t.get('ta')) r;
select t.set_status(t.get('ta'), 'Suspended') \g /dev/null
reset role;
select set_config('request.jwt.claim.sub', t.get('desk'), false) \g /dev/null
set role authenticated;
select t.fails('select public.pull(0,0)', 'staff of a suspended client are out', 'no longer have access');
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000dead', 'stranger@example.com');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000dead', false) \g /dev/null
set role authenticated;
select t.ok(public.whoami() is null, 'an account nobody invited is nobody');
select t.fails('select public.pull(0,0)', 'and gets nothing', 'no longer have access');
reset role;
select t.fails('delete from private.audit', 'the audit trail cannot be erased', 'cannot be changed');
select t.fails('truncate private.audit', 'or emptied', 'cannot be changed');
select t.ok((select count(*) from private.audit) > 15, 'and it recorded the changes');
set role anon; select set_config('request.headers', '{"x-forwarded-for":"9.9.9.9"}', false) \g /dev/null
do $$ begin for i in 1..60 loop perform public.application_status('NC-GUESS'); end loop; end $$;
select t.fails($$select public.application_status('NC-GUESS')$$, 'guessing references is slowed down', 'Too many');
reset role;
create function public.t_added_later() returns int language sql as $$ select 1 $$;
select t.ok(not has_function_privilege('anon', 'public.t_added_later()', 'execute'), 'a function added later is closed to visitors');
select t.ok(not has_function_privilege('authenticated', 'public.t_added_later()', 'execute'), 'and to signed-in users');
drop function public.t_added_later();
