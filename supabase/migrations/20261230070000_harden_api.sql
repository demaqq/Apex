-- Hardening before the shared database goes online. Changes no behaviour of the app.
--
-- 1. New functions, tables and sequences in the public schema are no longer callable or readable by visitors or
--    signed-in users unless a later migration grants it on purpose. Supabase grants them by default, so a helper
--    added later in public would otherwise be open to anyone with the publishable key.
-- PostgreSQL itself lets everyone run a new function, so that default is removed too (for functions this role creates).
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- 2. A quicker clean-up of old rate-limit entries, which runs on every call a visitor makes.
create index if not exists attempts_at on private.attempts (at);

-- 3. Why each function that Supabase's advisor flags is open. Every one runs as its owner on purpose, with an empty
--    search_path, and checks the caller itself; the tables in the private schema stay unreachable.
comment on function public.price_list() is 'Open to visitors on purpose: the public price list for the plan page.';
comment on function public.apply_for_plan(jsonb, text) is 'Open to visitors on purpose: a facility applies for a plan. Rate-limited per visitor and capped at 200 waiting applications.';
comment on function public.application_status(text) is 'Open to visitors on purpose: an applicant checks their application with its secret reference. Rate-limited per visitor.';
comment on function public.pay_as_applicant(text, text, text, text) is 'Open to visitors on purpose: an applicant reports a payment for review. Changes nothing but the status to Payment review.';
comment on function public.open_workspace(text) is 'Open to visitors on purpose: after approval, the holder of the application reference gets the first administrator''s one-time code. The reference works like a password until the workspace is opened.';
comment on function public.whoami() is 'Signed-in users only; returns nothing for an account that no hospital invited.';
comment on function public.pull(bigint, bigint) is 'Signed-in users only; sends only what the person''s job may see in their own hospital.';
comment on function public.push(jsonb) is 'Signed-in users only; the database decides what the person''s job may change.';
comment on function public.claim(text) is 'Signed-in hospital staff only; refuses accounts with no hospital.';
comment on function public.create_invite(text, text) is 'Administrators and the super admin only; refuses everyone else.';
comment on function public.refresh_usage() is 'The super admin only; refuses everyone else.';
