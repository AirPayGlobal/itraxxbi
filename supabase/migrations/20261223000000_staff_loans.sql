-- Staff loans, repaid through payroll.
--
-- An employee applies (amount, term, purpose) and signs the deduction authorisation (Labour Act
-- s 12: deductions for a loan need the employee's written consent). An administrator approves
-- (optionally adjusting amount, term and first deduction month) or rejects. While a loan is active
-- each payslip carries a "staff_loan_repayment" deduction; this file keeps the loan ledger in step
-- with the payslips (insert, edit or delete a payslip and the repayment follows), stamps the
-- balance after the deduction onto the payslip, and settles the loan when it reaches zero.
-- One open (pending or active) loan per employee. Loans are interest-free.

create sequence if not exists public.staff_loan_number_seq;

create table if not exists public.staff_loans (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default (
    'LOAN-' || to_char(now() at time zone 'Africa/Windhoek', 'YYYY') || '-' || lpad(nextval('public.staff_loan_number_seq')::text, 4, '0')
  ),
  employee_id uuid not null references public.profiles(id) on delete restrict default public.current_profile_id(),
  purpose_type text not null default 'PERSONAL' check (purpose_type in ('PERSONAL', 'EMERGENCY', 'MEDICAL', 'STUDY', 'OTHER')),
  reason text,
  amount_requested numeric(14, 2) not null check (amount_requested > 0),
  months_requested integer not null check (months_requested between 1 and 36),
  -- Set on approval.
  principal numeric(14, 2),
  months integer check (months between 1 and 60),
  instalment numeric(14, 2),
  first_period text check (first_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- Deduction authorisation.
  consent_at timestamptz,
  consent_name text,
  status text not null default 'PENDING' check (status in ('PENDING', 'ACTIVE', 'SETTLED', 'REJECTED', 'CANCELLED')),
  decided_by_id uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  disbursed_on date,
  disbursement_reference text,
  repaid numeric(14, 2) not null default 0,
  balance numeric(14, 2) not null default 0,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default public.viewer_is_demo()
);
create index if not exists staff_loans_employee_idx on public.staff_loans (employee_id);
create unique index if not exists staff_loans_one_open on public.staff_loans (employee_id) where status in ('PENDING', 'ACTIVE');

create table if not exists public.staff_loan_repayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.staff_loans(id) on delete cascade,
  payslip_id uuid unique references public.payslips(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount numeric(14, 2) not null check (amount > 0),
  source text not null default 'MANUAL' check (source in ('PAYSLIP', 'MANUAL')),
  note text,
  recorded_by_id uuid references public.profiles(id) on delete set null default public.current_profile_id(),
  created_at timestamptz not null default now(),
  is_demo boolean not null default public.viewer_is_demo()
);
create index if not exists staff_loan_repayments_loan_idx on public.staff_loan_repayments (loan_id, period);

create table if not exists public.staff_loan_events (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.staff_loans(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  note text,
  created_at timestamptz not null default now(),
  is_demo boolean not null default false
);
create index if not exists staff_loan_events_loan_idx on public.staff_loan_events (loan_id, created_at);

-- ---- Workflow guard ------------------------------------------------------------------------------
create or replace function public.staff_loans_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.current_profile_id();
  admin boolean := public.is_admin();
  owner boolean;
begin
  new.updated_at := now();
  if me is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.employee_id := me;
    new.status := 'PENDING';
    new.principal := null; new.months := null; new.instalment := null; new.first_period := null;
    new.decided_by_id := null; new.decided_at := null; new.decision_note := null;
    new.disbursed_on := null; new.disbursement_reference := null;
    new.repaid := 0; new.balance := 0; new.settled_at := null;
    if new.consent_at is null or coalesce(trim(new.consent_name), '') = '' then
      raise exception 'Sign the deduction authorisation (type your full name) to apply.';
    end if;
    new.consent_at := now();
    if exists (select 1 from public.staff_loans where employee_id = me and status in ('PENDING', 'ACTIVE')) then
      raise exception 'You already have an open loan. It must be settled before you apply for another.';
    end if;
    return new;
  end if;

  -- Ledger updates from the repayments trigger (one level down).
  if pg_trigger_depth() > 1 then
    return new;
  end if;

  owner := old.employee_id = me;
  new.number := old.number; new.employee_id := old.employee_id; new.is_demo := old.is_demo; new.created_at := old.created_at;
  new.consent_at := old.consent_at; new.consent_name := old.consent_name;
  new.repaid := old.repaid; new.balance := old.balance; new.settled_at := old.settled_at;
  new.decided_by_id := old.decided_by_id; new.decided_at := old.decided_at;

  if row(new.purpose_type, new.reason, new.amount_requested, new.months_requested)
     is distinct from row(old.purpose_type, old.reason, old.amount_requested, old.months_requested)
     and not (owner and old.status = 'PENDING') then
    raise exception 'Only the applicant can change the application, and only while it is pending.';
  end if;

  if new.status = old.status then
    if old.status = 'ACTIVE' and admin then
      -- Administrators may reschedule an active loan and record the disbursement.
      if new.months is null or new.months < 1 or new.first_period is null then
        raise exception 'An active loan needs a term and a first deduction month.';
      end if;
      new.principal := old.principal;
      new.instalment := coalesce(new.instalment, old.instalment);
      if new.instalment <= 0 then
        raise exception 'The monthly instalment must be more than zero.';
      end if;
    else
      new.principal := old.principal; new.months := old.months; new.instalment := old.instalment;
      new.first_period := old.first_period; new.decision_note := old.decision_note;
      new.disbursed_on := old.disbursed_on; new.disbursement_reference := old.disbursement_reference;
    end if;
    return new;
  end if;

  if old.status = 'PENDING' and new.status = 'CANCELLED' and owner then
    null;
  elsif old.status = 'PENDING' and new.status = 'ACTIVE' and admin then
    new.principal := round(coalesce(new.principal, old.amount_requested), 2);
    new.months := coalesce(new.months, old.months_requested);
    if new.principal <= 0 then
      raise exception 'The approved amount must be more than zero.';
    end if;
    if new.first_period is null then
      raise exception 'Choose the payroll month of the first deduction.';
    end if;
    new.instalment := coalesce(new.instalment, ceil(new.principal * 100 / new.months) / 100);
    new.balance := new.principal;
    new.decided_by_id := me; new.decided_at := now();
  elsif old.status = 'PENDING' and new.status = 'REJECTED' and admin then
    if coalesce(trim(new.decision_note), '') = '' then
      raise exception 'Give a reason for declining the loan.';
    end if;
    new.decided_by_id := me; new.decided_at := now();
  elsif old.status = 'ACTIVE' and new.status = 'CANCELLED' and admin then
    if coalesce(trim(new.decision_note), '') = '' then
      raise exception 'Give a reason for writing off or cancelling an active loan.';
    end if;
  else
    raise exception 'A loan can''t move from % to % (or you don''t have permission).', lower(old.status), lower(new.status);
  end if;
  return new;
end $$;

drop trigger if exists staff_loans_guard on public.staff_loans;
create trigger staff_loans_guard before insert or update on public.staff_loans
  for each row execute function public.staff_loans_guard();

-- ---- History and notifications -------------------------------------------------------------------
create or replace function public.staff_loans_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  who text;
  link text := '/loans/' || new.id;
  money text;
begin
  select name into who from public.profiles where id = new.employee_id;
  if tg_op = 'INSERT' then
    insert into public.staff_loan_events (loan_id, actor_id, action, note, is_demo)
    values (new.id, public.current_profile_id(), 'APPLIED',
            'N$ ' || to_char(new.amount_requested, 'FM999G999G990D00') || ' over ' || new.months_requested || ' months', new.is_demo);
    insert into public.notifications (user_id, title, message, type, channel, is_read, link, is_demo)
    select p.id, 'Loan application', coalesce(who, 'A colleague') || ' applied for a staff loan of N$ ' ||
           to_char(new.amount_requested, 'FM999G999G990D00') || ' (' || new.number || ').', 'TASK', 'APP', false, link, new.is_demo
      from public.profiles p
     where p.role = 'ADMIN' and p.is_active and p.is_demo = new.is_demo and p.id <> new.employee_id;
    return new;
  end if;

  if old.status = 'SETTLED' and new.status = 'ACTIVE' then
    insert into public.staff_loan_events (loan_id, actor_id, action, note, is_demo)
    values (new.id, public.current_profile_id(), 'REOPENED',
            'Payroll correction: N$ ' || to_char(new.balance, 'FM999G999G990D00') || ' outstanding again', new.is_demo);
  elsif new.status is distinct from old.status then
    money := 'N$ ' || to_char(coalesce(new.principal, new.amount_requested), 'FM999G999G990D00');
    insert into public.staff_loan_events (loan_id, actor_id, action, note, is_demo)
    values (new.id, public.current_profile_id(), new.status,
            case new.status
              when 'ACTIVE' then money || ', N$ ' || to_char(new.instalment, 'FM999G999G990D00') || ' a month from ' || new.first_period ||
                                 coalesce('. ' || nullif(trim(new.decision_note), ''), '')
              when 'SETTLED' then 'Balance repaid in full'
              else new.decision_note end,
            new.is_demo);
    if new.status in ('ACTIVE', 'REJECTED', 'SETTLED') or (new.status = 'CANCELLED' and old.status = 'ACTIVE') then
      insert into public.notifications (user_id, title, message, type, channel, is_read, link, is_demo)
      values (new.employee_id,
              case new.status when 'ACTIVE' then 'Loan approved' when 'REJECTED' then 'Loan declined'
                              when 'SETTLED' then 'Loan settled' else 'Loan cancelled' end,
              case new.status
                when 'ACTIVE' then 'Your loan ' || new.number || ' of ' || money || ' was approved. N$ ' ||
                                   to_char(new.instalment, 'FM999G999G990D00') || ' will be deducted from your salary each month from ' ||
                                   to_char(to_date(new.first_period, 'YYYY-MM'), 'FMMonth YYYY') || '.'
                when 'SETTLED' then 'Your loan ' || new.number || ' is fully repaid.'
                else 'Your loan ' || new.number || ' was ' || lower(new.status) || coalesce(': ' || new.decision_note, '.') end,
              'TASK', 'APP', false, link, new.is_demo);
    end if;
  elsif new.status = 'ACTIVE' and row(new.months, new.instalment, new.first_period) is distinct from row(old.months, old.instalment, old.first_period) then
    insert into public.staff_loan_events (loan_id, actor_id, action, note, is_demo)
    values (new.id, public.current_profile_id(), 'RESCHEDULED',
            'N$ ' || to_char(new.instalment, 'FM999G999G990D00') || ' a month from ' || new.first_period, new.is_demo);
  end if;
  return new;
end $$;

drop trigger if exists staff_loans_log on public.staff_loans;
create trigger staff_loans_log after insert or update on public.staff_loans
  for each row execute function public.staff_loans_log();

-- ---- Ledger ---------------------------------------------------------------------------------------
create or replace function public.staff_loan_recompute(lid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  paid numeric;
  l record;
begin
  select * into l from public.staff_loans where id = lid for update;
  if not found or l.principal is null then
    return;
  end if;
  select coalesce(sum(amount), 0) into paid from public.staff_loan_repayments where loan_id = lid;
  if paid > l.principal then
    raise exception 'Repayments (N$ %) would exceed the loan amount (N$ %) on %.', paid, l.principal, l.number;
  end if;
  update public.staff_loans
     set repaid = paid,
         balance = principal - paid,
         status = case when status = 'ACTIVE' and principal - paid <= 0 then 'SETTLED'
                       when status = 'SETTLED' and principal - paid > 0 then 'ACTIVE'
                       else status end,
         settled_at = case when principal - paid <= 0 then coalesce(settled_at, now()) else null end
   where id = lid;
end $$;

create or replace function public.staff_loan_repayments_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.staff_loan_recompute(old.loan_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if tg_op = 'INSERT' and new.source = 'MANUAL' then
      insert into public.staff_loan_events (loan_id, actor_id, action, note, is_demo)
      values (new.loan_id, public.current_profile_id(), 'REPAYMENT',
              'N$ ' || to_char(new.amount, 'FM999G999G990D00') || coalesce(' – ' || nullif(trim(new.note), ''), ''), new.is_demo);
    end if;
    perform public.staff_loan_recompute(new.loan_id);
  end if;
  return null;
end $$;

drop trigger if exists staff_loan_repayments_sync on public.staff_loan_repayments;
create trigger staff_loan_repayments_sync after insert or update or delete on public.staff_loan_repayments
  for each row execute function public.staff_loan_repayments_sync();

-- ---- Payslip link ---------------------------------------------------------------------------------
-- Before a payslip is saved: find the loan its "staff_loan_repayment" deduction pays, refuse
-- over-repayment, and stamp the balance after this deduction onto the payslip.
create or replace function public.payslip_staff_loan_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  amt numeric := round(coalesce((new.deductions ->> 'staff_loan_repayment')::numeric, 0), 2);
  loan record;
  earlier numeric;
  outstanding numeric;
begin
  -- Linked already (an edit), otherwise the employee's active loan.
  select l.* into loan from public.staff_loan_repayments r join public.staff_loans l on l.id = r.loan_id
   where tg_op = 'UPDATE' and r.payslip_id = new.id;
  if not found then
    select * into loan from public.staff_loans
     where employee_id = new.user_id and status = 'ACTIVE' and is_demo = new.is_demo
     order by decided_at desc limit 1;
  end if;
  if not found then
    if amt > 0 then
      raise exception 'There is no active staff loan for this employee, so the staff loan repayment can''t be deducted.';
    end if;
    return new;
  end if;
  if amt < 0 then
    raise exception 'The staff loan repayment can''t be negative.';
  end if;

  select coalesce(sum(amount), 0) into earlier from public.staff_loan_repayments
   where loan_id = loan.id and payslip_id is distinct from new.id and period <= new.period;
  select loan.principal - coalesce(sum(amount), 0) into outstanding from public.staff_loan_repayments
   where loan_id = loan.id and payslip_id is distinct from new.id;
  if amt > outstanding then
    raise exception 'The staff loan repayment (N$ %) is more than the outstanding balance (N$ %).', amt, outstanding;
  end if;
  if amt > 0 or new.meta ? 'staff_loan' then
    new.meta := coalesce(new.meta, '{}'::jsonb)
      || jsonb_build_object(
           'loan_balance', greatest(loan.principal - earlier - amt, 0),
           'staff_loan', jsonb_build_object('loan_id', loan.id, 'number', loan.number, 'principal', loan.principal,
                                            'balance_before', loan.principal - earlier, 'repayment', amt));
  end if;
  return new;
end $$;

drop trigger if exists payslip_staff_loan_before on public.payslips;
create trigger payslip_staff_loan_before before insert or update of deductions, period, user_id on public.payslips
  for each row execute function public.payslip_staff_loan_before();

-- After: the repayment row follows the payslip.
create or replace function public.payslip_staff_loan_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  amt numeric := round(coalesce((new.deductions ->> 'staff_loan_repayment')::numeric, 0), 2);
  lid uuid := nullif(new.meta -> 'staff_loan' ->> 'loan_id', '')::uuid;
begin
  if amt > 0 and lid is not null then
    insert into public.staff_loan_repayments (loan_id, payslip_id, period, amount, source, recorded_by_id, is_demo)
    values (lid, new.id, new.period, amt, 'PAYSLIP', public.current_profile_id(), new.is_demo)
    on conflict (payslip_id) do update set amount = excluded.amount, period = excluded.period, loan_id = excluded.loan_id;
  else
    delete from public.staff_loan_repayments where payslip_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists payslip_staff_loan_after on public.payslips;
create trigger payslip_staff_loan_after after insert or update of deductions, period, user_id on public.payslips
  for each row execute function public.payslip_staff_loan_after();

create or replace function public.staff_loan_events_append_only()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.staff_loans where id = old.loan_id) then
    return old;
  end if;
  raise exception 'Loan history can''t be changed.';
end $$;
drop trigger if exists staff_loan_events_append_only on public.staff_loan_events;
create trigger staff_loan_events_append_only before update or delete on public.staff_loan_events
  for each row execute function public.staff_loan_events_append_only();

-- ---- Row-level security --------------------------------------------------------------------------
grant select, insert, update on public.staff_loans to authenticated;
grant select, insert, delete on public.staff_loan_repayments to authenticated;
grant select on public.staff_loan_events to authenticated;
grant usage, select on sequence public.staff_loan_number_seq to authenticated;

-- Same audience as employee records: the employee, managers and administrators (payroll), and the
-- read-only viewer.
create or replace function public.can_read_staff_loan(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_member() and exists (
    select 1 from public.staff_loans l
     where l.id = lid and l.is_demo = public.viewer_is_demo()
       and (l.employee_id = public.current_profile_id() or public.is_manager_plus() or public.is_viewer())
  )
$$;
grant execute on function public.can_read_staff_loan(uuid) to authenticated;

alter table public.staff_loans enable row level security;
drop policy if exists "read staff loans" on public.staff_loans;
create policy "read staff loans" on public.staff_loans for select to authenticated
  using (public.is_active_member() and (employee_id = public.current_profile_id() or public.is_manager_plus() or public.is_viewer()));
drop policy if exists "apply for staff loans" on public.staff_loans;
create policy "apply for staff loans" on public.staff_loans for insert to authenticated
  with check (public.is_active_member() and public.current_user_role()::text in ('ADMIN', 'MANAGER', 'TECHNICIAN', 'STAFF'));
drop policy if exists "update staff loans" on public.staff_loans;
create policy "update staff loans" on public.staff_loans for update to authenticated
  using (public.is_active_member() and (employee_id = public.current_profile_id() or public.is_admin()));
drop policy if exists "demo isolation" on public.staff_loans;
create policy "demo isolation" on public.staff_loans as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo())) with check (is_demo = (select public.viewer_is_demo()));

alter table public.staff_loan_repayments enable row level security;
drop policy if exists "read staff loan repayments" on public.staff_loan_repayments;
create policy "read staff loan repayments" on public.staff_loan_repayments for select to authenticated
  using (public.can_read_staff_loan(loan_id));
drop policy if exists "record manual repayments" on public.staff_loan_repayments;
create policy "record manual repayments" on public.staff_loan_repayments for insert to authenticated
  with check (public.is_admin() and public.is_active_member() and source = 'MANUAL' and payslip_id is null
              and exists (select 1 from public.staff_loans l where l.id = loan_id and l.status = 'ACTIVE'));
drop policy if exists "remove manual repayments" on public.staff_loan_repayments;
create policy "remove manual repayments" on public.staff_loan_repayments for delete to authenticated
  using (public.is_admin() and public.is_active_member() and source = 'MANUAL');
drop policy if exists "demo isolation" on public.staff_loan_repayments;
create policy "demo isolation" on public.staff_loan_repayments as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo())) with check (is_demo = (select public.viewer_is_demo()));

alter table public.staff_loan_events enable row level security;
drop policy if exists "read staff loan events" on public.staff_loan_events;
create policy "read staff loan events" on public.staff_loan_events for select to authenticated
  using (public.can_read_staff_loan(loan_id));
drop policy if exists "demo isolation" on public.staff_loan_events;
create policy "demo isolation" on public.staff_loan_events as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo()));
