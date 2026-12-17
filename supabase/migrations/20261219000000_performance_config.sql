-- Performance reviews, phase C (spec v2 sections 4.5, 7.4, 18 and 21.5): versioned scoring
-- configuration, employee assignment and reporting lines, approved KPI exclusions and an audit log.
-- Additive only. Writes go through server routes (service role) that validate weights and record
-- the audit trail; signed-in users get read access through row-level security.

-- Reporting line: who a person's line manager is (drives team metrics and reviewer selection).
alter table public.profiles add column if not exists reports_to_id uuid references public.profiles(id) on delete set null;
create index if not exists profiles_reports_to_idx on public.profiles (reports_to_id);
alter table public.profiles drop constraint if exists profiles_reports_to_not_self;
alter table public.profiles add constraint profiles_reports_to_not_self check (reports_to_id is null or reports_to_id <> id);

-- Versioned review templates and role profiles. A version is editable only while DRAFT; once
-- activated it is frozen, so active and historical cycles can't change silently.
create table if not exists public.perf_configs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('TEMPLATE', 'ROLE_PROFILE')),
  code text not null check (code ~ '^[A-Z][A-Z0-9_]*$'),
  name text not null,
  description text,
  version integer not null check (version > 0),
  status text not null default 'DRAFT' check (status in ('DRAFT', 'ACTIVE', 'RETIRED')),
  config jsonb not null,
  change_note text,
  effective_from date,
  effective_to date,
  created_by_id uuid references public.profiles(id) on delete set null,
  activated_by_id uuid references public.profiles(id) on delete set null,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (code, version)
);
create unique index if not exists perf_configs_one_active on public.perf_configs (code) where status = 'ACTIVE';
create index if not exists perf_configs_kind_idx on public.perf_configs (kind, code, version desc);

create or replace function public.perf_configs_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'DRAFT' then
      raise exception 'New versions start as drafts; activate them after validation.';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' then
      raise exception 'Only draft versions can be deleted. Retire this version instead.';
    end if;
    return old;
  end if;

  new.updated_at := now();
  if old.status <> 'DRAFT' then
    if new.config is distinct from old.config or new.code <> old.code or new.kind <> old.kind
       or new.version <> old.version or new.name is distinct from old.name then
      raise exception 'Version % of % is %, so it can''t be edited. Create a new version.', old.version, old.code, lower(old.status);
    end if;
    if old.status = 'RETIRED' and new.status <> 'RETIRED' then
      raise exception 'A retired version can''t be reactivated. Create a new version from it.';
    end if;
  end if;

  if new.status = 'ACTIVE' and old.status = 'DRAFT' then
    -- Activating retires the previously active version of the same code.
    update public.perf_configs
       set status = 'RETIRED', effective_to = coalesce(new.effective_from, current_date) - 1
     where code = new.code and status = 'ACTIVE' and id <> new.id;
    new.activated_at := coalesce(new.activated_at, now());
    new.effective_from := coalesce(new.effective_from, current_date);
  end if;
  return new;
end $$;

drop trigger if exists perf_configs_guard on public.perf_configs;
create trigger perf_configs_guard before insert or update or delete on public.perf_configs
  for each row execute function public.perf_configs_guard();

alter table public.perf_configs enable row level security;
drop policy if exists "perf_configs staff read" on public.perf_configs;
create policy "perf_configs staff read" on public.perf_configs for select to authenticated using (public.is_active_member());

-- Which template, role profile and function applies to each employee.
create table if not exists public.perf_employee_settings (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  template_code text,
  role_profile_code text,
  role_function text,
  updated_by_id uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false
);

alter table public.perf_employee_settings enable row level security;
drop policy if exists "perf_employee_settings read" on public.perf_employee_settings;
create policy "perf_employee_settings read" on public.perf_employee_settings for select to authenticated
  using (public.is_active_member());
drop policy if exists "perf_employee_settings demo isolation" on public.perf_employee_settings;
create policy "perf_employee_settings demo isolation" on public.perf_employee_settings as restrictive for all to authenticated
  using (is_demo = public.viewer_is_demo()) with check (is_demo = public.viewer_is_demo());

-- Approved KPI exclusions (cancelled, duplicate, reassigned, authorised exception ...). Never
-- deleted: revoking keeps the record.
create table if not exists public.perf_exclusions (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('task', 'ticket', 'job', 'inspection')),
  source_id uuid not null,
  reason_code text not null,
  note text not null check (length(trim(note)) > 0),
  created_by_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by_id uuid references public.profiles(id) on delete set null,
  revoke_reason text,
  is_demo boolean not null default false
);
create unique index if not exists perf_exclusions_one_live on public.perf_exclusions (source_type, source_id) where revoked_at is null;

alter table public.perf_exclusions enable row level security;
drop policy if exists "perf_exclusions read" on public.perf_exclusions;
create policy "perf_exclusions read" on public.perf_exclusions for select to authenticated using (public.is_active_member());
drop policy if exists "perf_exclusions demo isolation" on public.perf_exclusions;
create policy "perf_exclusions demo isolation" on public.perf_exclusions as restrictive for all to authenticated
  using (is_demo = public.viewer_is_demo()) with check (is_demo = public.viewer_is_demo());

-- Audit log for configuration changes, assignments, exclusions and sensitive access. Append-only.
create table if not exists public.perf_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text,
  created_at timestamptz not null default now(),
  is_demo boolean not null default false
);
create index if not exists perf_audit_log_entity_idx on public.perf_audit_log (entity_type, entity_id, created_at desc);

create or replace function public.perf_audit_log_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'The audit log is append-only.';
end $$;
drop trigger if exists perf_audit_log_immutable on public.perf_audit_log;
create trigger perf_audit_log_immutable before update or delete on public.perf_audit_log
  for each row execute function public.perf_audit_log_immutable();

alter table public.perf_audit_log enable row level security;
drop policy if exists "perf_audit_log admin read" on public.perf_audit_log;
create policy "perf_audit_log admin read" on public.perf_audit_log for select to authenticated using (public.is_admin());
drop policy if exists "perf_audit_log demo isolation" on public.perf_audit_log;
create policy "perf_audit_log demo isolation" on public.perf_audit_log as restrictive for all to authenticated
  using (is_demo = public.viewer_is_demo()) with check (is_demo = public.viewer_is_demo());
