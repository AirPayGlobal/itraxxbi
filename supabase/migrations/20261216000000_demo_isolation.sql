-- =============================================================
-- Demo isolation: demo logins see only demo data, real logins never see it.
--
-- Every row carries is_demo. A RESTRICTIVE policy on each table (ANDed with the
-- existing permissive ones) only lets a caller see or write rows whose is_demo
-- matches their own profile. New rows default to the caller's flag, so a demo
-- client's ticket is demo data and a real user's record is real.
-- Server-side code using the service role bypasses this, as before.
-- Not isolated: company_settings (one shared row) and invitations (admins only).
-- =============================================================

alter table public.profiles add column if not exists is_demo boolean not null default false;

-- The caller's flag; false for anyone without a demo profile (and for server-side code).
create or replace function public.viewer_is_demo()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select is_demo from public.profiles where clerk_user_id = public.clerk_user_id()), false)
$$;
grant execute on function public.viewer_is_demo() to authenticated, anon;

do $$
declare
  t text;
  tables text[] := array[
    'activity_logs','asset_assignments','assets','attachments','comments','communications',
    'customer_onboarding','customers','deals','debtor_age_lines','debtor_age_reports',
    'document_versions','documents','employees','expenses','folders','invoice_items','invoices',
    'job_card_parts','job_cards','leave_requests','meetings','notifications','payments','payslips',
    'performance_kpis','projects','record_files','tasks','ticket_comments','tickets','trainings',
    'vehicle_inspections','vehicles'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I add column if not exists is_demo boolean not null default false', t);
    execute format('alter table public.%I alter column is_demo set default public.viewer_is_demo()', t);
    execute format('create index if not exists %I on public.%I (is_demo)', t || '_is_demo_idx', t);
    execute format('drop policy if exists "demo isolation" on public.%I', t);
    execute format(
      'create policy "demo isolation" on public.%I as restrictive for all to authenticated
         using (is_demo = (select public.viewer_is_demo()))
         with check (is_demo = (select public.viewer_is_demo()))', t);
  end loop;
end $$;

-- Profiles: same rule, so real users never see demo staff and vice versa.
drop policy if exists "demo isolation" on public.profiles;
create policy "demo isolation" on public.profiles as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo()))
  with check (is_demo = (select public.viewer_is_demo()));

-- ---- Mark the existing demo data (from 20261114200000_demo_data.sql) ----------
update public.profiles set is_demo = true
 where email like '%@demo.example' or email in ('demo@sinapsedi.com', 'demo.client@sinapsedi.com');
update public.customers set is_demo = true where name like '% (Demo)';
update public.vehicles set is_demo = true where vin like 'DEMOVIN%' or customer_id in (select id from public.customers where is_demo);
update public.projects set is_demo = true
 where id in ('f0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000003');
update public.tasks set is_demo = true where created_by_id in (select id from public.profiles where is_demo);
update public.job_cards set is_demo = true where job_number like 'JC-DEMO-%' or customer_id in (select id from public.customers where is_demo);
update public.vehicle_inspections set is_demo = true
 where job_card_id in (select id from public.job_cards where is_demo) or customer_id in (select id from public.customers where is_demo);
update public.tickets set is_demo = true where ticket_number like 'TKT-DEMO-%' or customer_id in (select id from public.customers where is_demo);
update public.ticket_comments set is_demo = true where ticket_id in (select id from public.tickets where is_demo);
update public.invoices set is_demo = true where invoice_number like 'INV-DEMO-%' or customer_id in (select id from public.customers where is_demo);
update public.invoice_items set is_demo = true where invoice_id in (select id from public.invoices where is_demo);
update public.payments set is_demo = true
 where invoice_id in (select id from public.invoices where is_demo) or notes = 'Demo data'
    or customer_id in (select id from public.customers where is_demo);
update public.expenses set is_demo = true where description like '% (Demo)';
update public.assets set is_demo = true where asset_number like 'AST-DEMO-%';
update public.employees set is_demo = true where user_id in (select id from public.profiles where is_demo);
update public.leave_requests set is_demo = true where user_id in (select id from public.profiles where is_demo);
update public.payslips set is_demo = true where user_id in (select id from public.profiles where is_demo);
update public.performance_kpis set is_demo = true where user_id in (select id from public.profiles where is_demo);
update public.trainings set is_demo = true where employee_id in (select id from public.employees where is_demo);
update public.deals set is_demo = true where company like '% (Demo)' or customer_id in (select id from public.customers where is_demo);
update public.customer_onboarding set is_demo = true where customer_id in (select id from public.customers where is_demo);
update public.meetings set is_demo = true where created_by_id in (select id from public.profiles where is_demo);
update public.notifications set is_demo = true where user_id in (select id from public.profiles where is_demo);
update public.debtor_age_reports set is_demo = true where id = 'a5000000-0000-0000-0000-000000000001';
update public.debtor_age_lines set is_demo = true where report_id in (select id from public.debtor_age_reports where is_demo);
