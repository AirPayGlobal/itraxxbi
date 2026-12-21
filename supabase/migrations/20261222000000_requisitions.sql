-- Payment requisitions: staff request payment for anything the company must pay (supplies,
-- fuel, repairs, services, reimbursements...), attach proof (quotes, invoices, receipts), and an
-- administrator approves or rejects, then records the payment. Each requisition can be printed or
-- saved as a PDF.
--
-- Workflow (enforced in the database, not only in the app):
--   DRAFT -> SUBMITTED            requester submits (needs at least one line and a total above 0)
--   SUBMITTED -> DRAFT            requester withdraws to edit
--   DRAFT/SUBMITTED -> CANCELLED  requester cancels
--   SUBMITTED -> APPROVED         administrator
--   SUBMITTED -> REJECTED         administrator, with a reason
--   APPROVED -> PAID              administrator, with the payment date and reference
--   APPROVED -> CANCELLED         administrator, with a reason
-- Content can only change while the requisition is a draft. Who approved or paid, and when, is
-- stamped by the database. Every step is kept in requisition_events (append-only).

create sequence if not exists public.requisition_number_seq;

create table if not exists public.requisitions (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default (
    'REQ-' || to_char(now() at time zone 'Africa/Windhoek', 'YYYY') || '-' || lpad(nextval('public.requisition_number_seq')::text, 4, '0')
  ),
  requested_by_id uuid not null references public.profiles(id) on delete restrict default public.current_profile_id(),
  department text,
  title text not null check (length(trim(title)) > 0),
  purpose text,
  category text not null default 'OTHER' check (category in (
    'SUPPLIES', 'EQUIPMENT', 'FUEL_TRAVEL', 'REPAIRS', 'SERVICES', 'UTILITIES', 'STAFF_REIMBURSEMENT', 'CLIENT_REFUND', 'OTHER')),
  payee_name text not null check (length(trim(payee_name)) > 0),
  payee_bank_name text,
  payee_account_number text,
  payee_branch_code text,
  payee_reference text,
  payment_method text not null default 'EFT' check (payment_method in ('EFT', 'CASH', 'CARD', 'CHEQUE', 'OTHER')),
  currency text not null default 'NAD',
  amount numeric(14, 2) not null default 0,
  needed_by date,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED')),
  submitted_at timestamptz,
  decided_by_id uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  paid_by_id uuid references public.profiles(id) on delete set null,
  paid_at timestamptz,
  payment_date date,
  payment_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default public.viewer_is_demo()
);
create index if not exists requisitions_requester_idx on public.requisitions (requested_by_id, created_at desc);
create index if not exists requisitions_status_idx on public.requisitions (status, created_at desc);
create index if not exists requisitions_is_demo_idx on public.requisitions (is_demo);

create table if not exists public.requisition_lines (
  id uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references public.requisitions(id) on delete cascade,
  position integer not null default 0,
  description text not null check (length(trim(description)) > 0),
  quantity numeric(12, 2) not null default 1 check (quantity > 0),
  unit_price numeric(14, 2) not null default 0 check (unit_price >= 0),
  amount numeric(14, 2) generated always as (round(quantity * unit_price, 2)) stored,
  created_at timestamptz not null default now(),
  is_demo boolean not null default public.viewer_is_demo()
);
create index if not exists requisition_lines_req_idx on public.requisition_lines (requisition_id, position);

create table if not exists public.requisition_events (
  id uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references public.requisitions(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  note text,
  created_at timestamptz not null default now(),
  is_demo boolean not null default false
);
create index if not exists requisition_events_req_idx on public.requisition_events (requisition_id, created_at);

-- ---- Workflow guard ------------------------------------------------------------------------------
create or replace function public.requisitions_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.current_profile_id();
  admin boolean := public.is_admin();
  owner boolean;
  line_total numeric;
  line_count integer;
begin
  -- Server-side code (service role) and migrations have no signed-in profile: trusted.
  if me is null then
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.requested_by_id := me;
    new.amount := 0;
    new.decided_by_id := null; new.decided_at := null; new.decision_note := null;
    new.paid_by_id := null; new.paid_at := null; new.payment_date := null; new.payment_reference := null;
    if new.status <> 'DRAFT' then
      raise exception 'Save the requisition as a draft, add its items, then submit it.';
    end if;
    new.submitted_at := null;
    return new;
  end if;

  -- The total is maintained from the lines (by the lines trigger, one level down).
  if pg_trigger_depth() > 1 and new.status = old.status then
    new.updated_at := now();
    return new;
  end if;

  owner := old.requested_by_id = me;
  new.number := old.number;
  new.requested_by_id := old.requested_by_id;
  new.is_demo := old.is_demo;
  new.created_at := old.created_at;
  new.amount := old.amount;
  new.updated_at := now();

  -- Content only changes while it is a draft, and only by the requester.
  if row(new.department, new.title, new.purpose, new.category, new.payee_name, new.payee_bank_name, new.payee_account_number,
         new.payee_branch_code, new.payee_reference, new.payment_method, new.currency, new.needed_by)
     is distinct from
     row(old.department, old.title, old.purpose, old.category, old.payee_name, old.payee_bank_name, old.payee_account_number,
         old.payee_branch_code, old.payee_reference, old.payment_method, old.currency, old.needed_by) then
    if not (owner and old.status = 'DRAFT') then
      raise exception 'Only the requester can edit a requisition, and only while it is a draft.';
    end if;
  end if;

  -- Stamps are set below, never by the caller.
  new.submitted_at := old.submitted_at;
  new.decided_by_id := old.decided_by_id; new.decided_at := old.decided_at;
  new.paid_by_id := old.paid_by_id; new.paid_at := old.paid_at;
  if new.status = old.status then
    new.decision_note := old.decision_note;
    new.payment_date := old.payment_date; new.payment_reference := old.payment_reference;
    return new;
  end if;

  if old.status = 'DRAFT' and new.status = 'SUBMITTED' and owner then
    select coalesce(sum(amount), 0), count(*) into line_total, line_count from public.requisition_lines where requisition_id = old.id;
    if line_count = 0 or line_total <= 0 then
      raise exception 'Add at least one item with an amount before submitting.';
    end if;
    new.submitted_at := now();
    new.decision_note := null;
  elsif old.status = 'SUBMITTED' and new.status = 'DRAFT' and owner then
    new.submitted_at := null;
  elsif old.status in ('DRAFT', 'SUBMITTED') and new.status = 'CANCELLED' and owner then
    null;
  elsif old.status = 'SUBMITTED' and new.status = 'APPROVED' and admin then
    new.decided_by_id := me; new.decided_at := now();
  elsif old.status = 'SUBMITTED' and new.status = 'REJECTED' and admin then
    if coalesce(trim(new.decision_note), '') = '' then
      raise exception 'Give a reason for rejecting the requisition.';
    end if;
    new.decided_by_id := me; new.decided_at := now();
  elsif old.status = 'APPROVED' and new.status = 'PAID' and admin then
    if new.payment_date is null or coalesce(trim(new.payment_reference), '') = '' then
      raise exception 'Record the payment date and reference.';
    end if;
    new.paid_by_id := me; new.paid_at := now();
  elsif old.status = 'APPROVED' and new.status = 'CANCELLED' and admin then
    if coalesce(trim(new.decision_note), '') = '' then
      raise exception 'Give a reason for cancelling an approved requisition.';
    end if;
  else
    raise exception 'A requisition can''t move from % to % (or you don''t have permission).', lower(old.status), lower(new.status);
  end if;
  return new;
end $$;

drop trigger if exists requisitions_guard on public.requisitions;
create trigger requisitions_guard before insert or update on public.requisitions
  for each row execute function public.requisitions_guard();

-- ---- History and notifications -------------------------------------------------------------------
create or replace function public.requisitions_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  requester_name text;
  link text := '/requisitions/' || new.id;
  money text := new.currency || ' ' || to_char(new.amount, 'FM999G999G990D00');
begin
  if tg_op = 'INSERT' then
    insert into public.requisition_events (requisition_id, actor_id, action, is_demo) values (new.id, public.current_profile_id(), 'CREATED', new.is_demo);
    return new;
  end if;
  if new.status = old.status then return new; end if;
  insert into public.requisition_events (requisition_id, actor_id, action, note, is_demo)
  values (new.id, public.current_profile_id(), new.status,
          case when new.status = 'PAID' then 'Paid ' || to_char(new.payment_date, 'DD Mon YYYY') || ', ref ' || new.payment_reference
               when new.status in ('REJECTED', 'CANCELLED', 'APPROVED') then new.decision_note end,
          new.is_demo);

  select name into requester_name from public.profiles where id = new.requested_by_id;
  if new.status = 'SUBMITTED' then
    insert into public.notifications (user_id, title, message, type, channel, is_read, link, is_demo)
    select p.id, 'Requisition to approve', coalesce(requester_name, 'A colleague') || ' requested ' || money || ' for "' || new.title || '" (' || new.number || ').',
           'TASK', 'APP', false, link, new.is_demo
      from public.profiles p
     where p.role = 'ADMIN' and p.is_active and p.is_demo = new.is_demo and p.id <> new.requested_by_id;
  elsif new.status in ('APPROVED', 'REJECTED', 'PAID') or (new.status = 'CANCELLED' and old.status = 'APPROVED') then
    insert into public.notifications (user_id, title, message, type, channel, is_read, link, is_demo)
    values (new.requested_by_id,
            'Requisition ' || lower(new.status),
            new.number || ' (' || new.title || ', ' || money || ') was ' || lower(new.status) ||
              case when new.status in ('REJECTED', 'CANCELLED') and new.decision_note is not null then ': ' || new.decision_note else '.' end,
            'TASK', 'APP', false, link, new.is_demo);
  end if;
  return new;
end $$;

drop trigger if exists requisitions_log on public.requisitions;
create trigger requisitions_log after insert or update on public.requisitions
  for each row execute function public.requisitions_log();

-- Lines: only on the requester's drafts; the requisition total follows the lines.
create or replace function public.requisition_lines_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  req record;
  rid uuid := coalesce(new.requisition_id, old.requisition_id);
begin
  select status, requested_by_id into req from public.requisitions where id = rid;
  if not found and tg_op = 'DELETE' then
    return old;  -- the draft itself is being deleted
  end if;
  if public.current_profile_id() is not null
     and (req.status is distinct from 'DRAFT' or req.requested_by_id is distinct from public.current_profile_id()) then
    raise exception 'Items can only be changed by the requester while the requisition is a draft.';
  end if;
  if tg_op = 'UPDATE' and new.requisition_id <> old.requisition_id then
    raise exception 'An item can''t be moved to another requisition.';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists requisition_lines_guard on public.requisition_lines;
create trigger requisition_lines_guard before insert or update or delete on public.requisition_lines
  for each row execute function public.requisition_lines_guard();

create or replace function public.requisition_lines_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  rid uuid := coalesce(new.requisition_id, old.requisition_id);
begin
  update public.requisitions
     set amount = (select coalesce(sum(amount), 0) from public.requisition_lines where requisition_id = rid)
   where id = rid;
  return null;
end $$;

drop trigger if exists requisition_lines_total on public.requisition_lines;
create trigger requisition_lines_total after insert or update or delete on public.requisition_lines
  for each row execute function public.requisition_lines_total();

create or replace function public.requisition_events_append_only()
returns trigger language plpgsql as $$
begin
  -- Deleting a draft cascades here after the requisition row is gone; that is the only way out.
  if tg_op = 'DELETE' and not exists (select 1 from public.requisitions where id = old.requisition_id) then
    return old;
  end if;
  raise exception 'Requisition history can''t be changed.';
end $$;
drop trigger if exists requisition_events_append_only on public.requisition_events;
create trigger requisition_events_append_only before update or delete on public.requisition_events
  for each row execute function public.requisition_events_append_only();

-- ---- Row-level security --------------------------------------------------------------------------
grant select, insert, update, delete on public.requisitions, public.requisition_lines to authenticated;
grant select on public.requisition_events to authenticated;
grant usage, select on sequence public.requisition_number_seq to authenticated;

-- Requesters see their own; administrators, managers and the read-only viewer see all.
create or replace function public.can_read_requisition(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.requisitions r
     where r.id = rid
       and r.is_demo = public.viewer_is_demo()
       and (r.requested_by_id = public.current_profile_id() or public.is_manager_plus() or public.is_viewer())
  ) and public.is_active_member()
$$;
grant execute on function public.can_read_requisition(uuid) to authenticated;

alter table public.requisitions enable row level security;
drop policy if exists "read requisitions" on public.requisitions;
create policy "read requisitions" on public.requisitions for select to authenticated
  using (public.is_active_member() and (requested_by_id = public.current_profile_id() or public.is_manager_plus() or public.is_viewer()));
drop policy if exists "create requisitions" on public.requisitions;
create policy "create requisitions" on public.requisitions for insert to authenticated
  with check (public.is_active_member() and public.current_user_role()::text in ('ADMIN', 'MANAGER', 'TECHNICIAN', 'STAFF'));
drop policy if exists "update requisitions" on public.requisitions;
create policy "update requisitions" on public.requisitions for update to authenticated
  using (public.is_active_member() and (requested_by_id = public.current_profile_id() or public.is_admin()));
drop policy if exists "delete draft requisitions" on public.requisitions;
create policy "delete draft requisitions" on public.requisitions for delete to authenticated
  using (requested_by_id = public.current_profile_id() and status = 'DRAFT');

alter table public.requisition_lines enable row level security;
drop policy if exists "read requisition lines" on public.requisition_lines;
create policy "read requisition lines" on public.requisition_lines for select to authenticated
  using (public.can_read_requisition(requisition_id));
drop policy if exists "write requisition lines" on public.requisition_lines;
create policy "write requisition lines" on public.requisition_lines for all to authenticated
  using (exists (select 1 from public.requisitions r where r.id = requisition_id and r.requested_by_id = public.current_profile_id() and r.status = 'DRAFT'))
  with check (exists (select 1 from public.requisitions r where r.id = requisition_id and r.requested_by_id = public.current_profile_id() and r.status = 'DRAFT'));

alter table public.requisition_events enable row level security;
drop policy if exists "read requisition events" on public.requisition_events;
create policy "read requisition events" on public.requisition_events for select to authenticated
  using (public.can_read_requisition(requisition_id));

-- Demo isolation, as on every other table.
do $$
declare t text;
begin
  foreach t in array array['requisitions', 'requisition_lines', 'requisition_events'] loop
    execute format('drop policy if exists "demo isolation" on public.%I', t);
    execute format('create policy "demo isolation" on public.%I as restrictive for all to authenticated
         using (is_demo = (select public.viewer_is_demo()))
         with check (is_demo = (select public.viewer_is_demo()))', t);
  end loop;
end $$;

-- ---- Attachments: quotes, invoices, receipts and proof of payment ----------------------------
alter table public.record_files drop constraint if exists record_files_area_check;
alter table public.record_files add constraint record_files_area_check
  check (area in ('payslip', 'deal', 'payment', 'debtors', 'requisition'));

create or replace function public.can_access_record(area text, entity uuid, for_write boolean)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_active_member() and case area
    when 'payslip' then
      case when for_write then public.is_manager_plus()
           else public.is_manager_plus()
                or exists (select 1 from public.payslips p where p.id = entity and p.user_id = public.current_profile_id())
      end
    when 'deal' then (not for_write) or not public.is_viewer()
    when 'payment' then
      case when for_write then public.is_manager_plus()
           else public.current_user_role()::text in ('ADMIN', 'MANAGER', 'VIEWER') end
    when 'debtors' then
      case when for_write then public.is_manager_plus()
           else public.current_user_role()::text in ('ADMIN', 'MANAGER', 'VIEWER') end
    -- Requisitions: the requester attaches proof until it is decided; administrators can always
    -- attach (for example proof of payment). Readers follow the requisition.
    when 'requisition' then
      case when for_write then exists (
             select 1 from public.requisitions r
              where r.id = entity and r.is_demo = public.viewer_is_demo()
                and ((r.requested_by_id = public.current_profile_id() and r.status in ('DRAFT', 'SUBMITTED')) or public.is_admin()))
           else public.can_read_requisition(entity) end
    else false
  end
$$;
grant execute on function public.can_access_record(text, uuid, boolean) to authenticated;
