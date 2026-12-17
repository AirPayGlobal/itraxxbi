-- Performance reviews, phase D (spec v2 sections 3.2, 3.3, 8.1, 9, 12-14, 17): review cycles,
-- employee reviews with frozen configuration and KPI snapshots, reviewer assignments (which hold
-- the responses), calibration, goals with carry-forward, sign-offs and legacy results.
--
-- Additive only. All writes go through server routes (service role) that enforce the workflow,
-- the anonymity rules and the audit log. Row-level security exposes only what a person may read
-- directly: their own reviewer assignments, their own goals and their own legacy results. Nobody
-- can read another reviewer's individual answers; results are served as protected aggregates.

create table if not exists public.perf_cycles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  period_start date not null,
  period_end date not null,
  cutoff_date date not null,
  due_date date not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'OPEN', 'CLOSED')),
  notes text,
  created_by_id uuid references public.profiles(id) on delete set null,
  opened_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false,
  check (period_end >= period_start),
  check (cutoff_date >= period_start)
);

create table if not exists public.perf_reviews (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.perf_cycles(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  -- Snapshot of who the employee was during the period (spec 3.3).
  employee_name text not null,
  company text,
  department text,
  position text,
  manager_id uuid references public.profiles(id) on delete set null,
  manager_name text,
  reviewer_id uuid references public.profiles(id) on delete set null,
  reviewer_name text,
  reviewer_title text,
  template_code text not null,
  template_version integer not null,
  role_profile_code text,
  role_profile_version integer,
  role_function text,
  calculation_version text not null,
  -- The full scoring configuration frozen when the review was created.
  config jsonb not null,
  period_start date not null,
  period_end date not null,
  last_review_date date,
  first_review boolean not null default true,
  meeting_date date,
  status text not null default 'DRAFT' check (status in (
    'DRAFT', 'CONFIGURED', 'OPEN', 'IN_PROGRESS', 'AWAITING_MANAGER', 'AWAITING_CALIBRATION',
    'AWAITING_MEETING', 'AWAITING_ACKNOWLEDGEMENT', 'FINALISED', 'LOCKED', 'REOPENED')),
  -- Immutable KPI evidence captured at the cut-off: values, facts, exclusions and timestamps.
  kpi_snapshot jsonb,
  kpi_snapshot_at timestamptz,
  -- Approved fallbacks (component, reason, by, at, transferTo).
  fallbacks jsonb not null default '[]'::jsonb,
  score_result jsonb,
  provisional_score numeric(6, 4),
  calibrated_score numeric(6, 4),
  final_score numeric(6, 4),
  final_band text,
  employee_comments text,
  manager_comments text,
  agreed_actions text,
  disagreements text,
  employee_response text,
  pip_required boolean,
  version integer not null default 1,
  finalised_at timestamptz,
  locked_at timestamptz,
  reopened_reason text,
  created_by_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false,
  unique (cycle_id, employee_id)
);
create index if not exists perf_reviews_employee_idx on public.perf_reviews (employee_id);
create index if not exists perf_reviews_manager_idx on public.perf_reviews (manager_id);

-- The KPI snapshot is captured once; later changes to tasks or tickets never alter it, and a
-- locked review can't change at all until it is formally reopened.
create or replace function public.perf_reviews_guard()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if old.kpi_snapshot is not null and new.kpi_snapshot is distinct from old.kpi_snapshot then
    raise exception 'The KPI snapshot for this review is already captured and can''t be changed.';
  end if;
  if old.status = 'LOCKED' and new.status <> 'REOPENED' then
    if row(new.final_score, new.calibrated_score, new.score_result, new.config, new.fallbacks, new.employee_response)
       is distinct from row(old.final_score, old.calibrated_score, old.score_result, old.config, old.fallbacks, old.employee_response) then
      raise exception 'This review is locked. Reopen it (with a reason) before making changes.';
    end if;
  end if;
  if new.config is distinct from old.config and old.status not in ('DRAFT', 'CONFIGURED') then
    raise exception 'The scoring configuration is frozen once a review has opened.';
  end if;
  return new;
end $$;
drop trigger if exists perf_reviews_guard on public.perf_reviews;
create trigger perf_reviews_guard before update on public.perf_reviews
  for each row execute function public.perf_reviews_guard();

create table if not exists public.perf_assignments (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.perf_reviews(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete cascade,
  relationship text not null check (relationship in ('SELF', 'MANAGER', 'PEER', 'DIRECT_REPORT')),
  status text not null default 'PENDING' check (status in ('PENDING', 'IN_PROGRESS', 'SUBMITTED', 'REMOVED')),
  suggested_by_employee boolean not null default false,
  due_at date,
  submitted_at timestamptz,
  removed_reason text,
  ratings jsonb not null default '{}'::jsonb,
  objective_ratings jsonb not null default '{}'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  created_by_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false
);
create unique index if not exists perf_assignments_one_live
  on public.perf_assignments (review_id, reviewer_id, relationship) where status <> 'REMOVED';
create index if not exists perf_assignments_reviewer_idx on public.perf_assignments (reviewer_id, status);

-- A submitted response can't be edited (only reopened by an administrator, which is audited).
create or replace function public.perf_assignments_guard()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if old.status = 'SUBMITTED' and new.status = 'SUBMITTED'
     and row(new.ratings, new.objective_ratings, new.answers) is distinct from row(old.ratings, old.objective_ratings, old.answers) then
    raise exception 'This response has been submitted and can''t be changed.';
  end if;
  return new;
end $$;
drop trigger if exists perf_assignments_guard on public.perf_assignments;
create trigger perf_assignments_guard before update on public.perf_assignments
  for each row execute function public.perf_assignments_guard();

create table if not exists public.perf_calibrations (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.perf_reviews(id) on delete cascade,
  prior_score numeric(6, 4),
  adjusted_score numeric(6, 4),
  reason text not null check (length(trim(reason)) > 0),
  authorised_by_id uuid references public.profiles(id) on delete set null,
  authorised_at timestamptz not null default now(),
  is_demo boolean not null default false
);

create table if not exists public.perf_signoffs (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.perf_reviews(id) on delete cascade,
  action text not null check (action in ('EMPLOYEE_ACKNOWLEDGED', 'MANAGER_APPROVED', 'CEO_OR_HR_APPROVED', 'LOCKED', 'REOPENED')),
  actor_id uuid references public.profiles(id) on delete set null,
  review_version integer not null,
  statement text,
  response text,
  created_at timestamptz not null default now(),
  is_demo boolean not null default false
);

create table if not exists public.perf_goals (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  review_id uuid references public.perf_reviews(id) on delete set null,
  prior_goal_id uuid references public.perf_goals(id) on delete set null,
  category text not null,
  title text not null check (length(trim(title)) > 0),
  business_purpose text,
  measure text,
  baseline text,
  target text,
  weight numeric(6, 2),
  owner_id uuid references public.profiles(id) on delete set null,
  start_date date,
  due_date date,
  check_in_dates text,
  dependencies text,
  support_required text,
  evidence_source text,
  approver_id uuid references public.profiles(id) on delete set null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'IN_PROGRESS', 'ACHIEVED', 'PARTIALLY_ACHIEVED', 'NOT_ACHIEVED', 'CANCELLED')),
  approved_at timestamptz,
  completion_percentage numeric(6, 2),
  actual_result text,
  evidence_reference text,
  employee_comment text,
  manager_comment text,
  variance_reason text,
  verified boolean not null default false,
  verified_by_id uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  created_by_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false
);
create index if not exists perf_goals_employee_idx on public.perf_goals (employee_id, due_date);

create table if not exists public.perf_legacy_reviews (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  review_date date not null,
  rating_scale_version text not null default 'M2M-2024-4STEP',
  actual_points integer not null,
  potential_points integer not null,
  unrounded_percentage numeric(8, 4),
  displayed_percentage integer,
  items jsonb not null default '[]'::jsonb,
  original_file_reference text,
  reviewer_name text,
  created_by_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  is_demo boolean not null default false
);

-- Append-only records.
create or replace function public.perf_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'These records are permanent and can''t be changed or deleted.';
end $$;
drop trigger if exists perf_calibrations_append_only on public.perf_calibrations;
create trigger perf_calibrations_append_only before update or delete on public.perf_calibrations
  for each row execute function public.perf_append_only();
drop trigger if exists perf_signoffs_append_only on public.perf_signoffs;
create trigger perf_signoffs_append_only before update or delete on public.perf_signoffs
  for each row execute function public.perf_append_only();

-- ---- Row-level security ----------------------------------------------------------------------
-- Everything below is readable directly only where it can't leak anything; the app reads review
-- data through server routes.

alter table public.perf_cycles enable row level security;
drop policy if exists "perf_cycles read" on public.perf_cycles;
create policy "perf_cycles read" on public.perf_cycles for select to authenticated using (public.is_active_member());

alter table public.perf_reviews enable row level security;
drop policy if exists "perf_reviews admin read" on public.perf_reviews;
create policy "perf_reviews admin read" on public.perf_reviews for select to authenticated using (public.is_admin());

alter table public.perf_assignments enable row level security;
drop policy if exists "perf_assignments own" on public.perf_assignments;
create policy "perf_assignments own" on public.perf_assignments for select to authenticated
  using (reviewer_id = public.current_profile_id());

alter table public.perf_calibrations enable row level security;
drop policy if exists "perf_calibrations admin read" on public.perf_calibrations;
create policy "perf_calibrations admin read" on public.perf_calibrations for select to authenticated using (public.is_admin());

alter table public.perf_signoffs enable row level security;
drop policy if exists "perf_signoffs admin read" on public.perf_signoffs;
create policy "perf_signoffs admin read" on public.perf_signoffs for select to authenticated using (public.is_admin());

alter table public.perf_goals enable row level security;
drop policy if exists "perf_goals own" on public.perf_goals;
create policy "perf_goals own" on public.perf_goals for select to authenticated
  using (employee_id = public.current_profile_id() or owner_id = public.current_profile_id() or public.is_admin());

alter table public.perf_legacy_reviews enable row level security;
drop policy if exists "perf_legacy own" on public.perf_legacy_reviews;
create policy "perf_legacy own" on public.perf_legacy_reviews for select to authenticated
  using (employee_id = public.current_profile_id() or public.is_admin());

do $$
declare t text;
begin
  foreach t in array array['perf_cycles','perf_reviews','perf_assignments','perf_calibrations','perf_signoffs','perf_goals','perf_legacy_reviews'] loop
    execute format('drop policy if exists "demo isolation" on public.%I', t);
    execute format(
      'create policy "demo isolation" on public.%I as restrictive for all to authenticated
         using (is_demo = (select public.viewer_is_demo())) with check (is_demo = (select public.viewer_is_demo()))', t);
  end loop;
end $$;
