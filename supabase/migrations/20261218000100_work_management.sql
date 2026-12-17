-- =============================================================================
-- Integrated work management (M2M performance spec v2, section 21 — phases A & B)
--
-- Extends the existing tasks, projects and tickets rather than adding a competing system:
--  * work_events      append-only history of every material change, written by triggers in
--                     the same transaction as the change (transactionally reliable "outbox").
--  * work_item_links  many-to-many links between tasks and tickets (RESOLVES, RELATES_TO,
--                     BLOCKS, FOLLOW_UP, DUPLICATE_OF), no duplicates, no blocking cycles.
--  * project_milestones  deliverables with acceptance criteria, baseline and weight.
--  * sla_policies     versioned SLA targets; each ticket keeps the policy it was opened under.
--  * tasks            baseline deadline, acceptance, blockers, effort/complexity, milestone.
--  * tickets          SLA clock (ack/resolve due, pause while WAITING), first response,
--                     reopen lineage, merge into a canonical ticket, closing guard for
--                     required linked work.
-- Ticket <-> task changes propagate both ways through events and notifications.
-- =============================================================================

-- ---- helpers -----------------------------------------------------------------------------------

-- One id shared by every event written in the same transaction.
create or replace function public.work_correlation_id()
returns uuid
language plpgsql
volatile
set search_path = public
as $$
declare
  v text := current_setting('app.work_correlation_id', true);
begin
  if v is null or v = '' then
    v := gen_random_uuid()::text;
    perform set_config('app.work_correlation_id', v, true);
  end if;
  return v::uuid;
end $$;

-- ---- work_events (append-only) -----------------------------------------------------------------

create table if not exists public.work_events (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('task', 'ticket', 'milestone', 'job_card', 'inspection')),
  source_id uuid not null,
  event_type text not null,
  occurred_at timestamptz not null default clock_timestamp(),
  recorded_at timestamptz not null default now(),
  actor_id uuid,
  affected_owner_id uuid,
  old_value jsonb,
  new_value jsonb,
  reason text,
  schema_version int not null default 1,
  correlation_id uuid not null default public.work_correlation_id(),
  is_demo boolean not null default false
);
create index if not exists work_events_source_idx on public.work_events (source_type, source_id, occurred_at);
create index if not exists work_events_owner_idx on public.work_events (affected_owner_id, occurred_at);
create index if not exists work_events_type_idx on public.work_events (event_type, occurred_at);
create index if not exists work_events_is_demo_idx on public.work_events (is_demo);

create or replace function public.work_events_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Work history is append-only and can''t be changed or deleted.' using errcode = '42501';
end $$;
drop trigger if exists work_events_no_update on public.work_events;
create trigger work_events_no_update before update or delete on public.work_events
  for each row execute function public.work_events_immutable();

alter table public.work_events enable row level security;
drop policy if exists "staff read work events" on public.work_events;
create policy "staff read work events" on public.work_events
  for select to authenticated using (public.is_active_member());
drop policy if exists "demo isolation" on public.work_events;
create policy "demo isolation" on public.work_events as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo()))
  with check (is_demo = (select public.viewer_is_demo()));

create or replace function public.log_work_event(
  p_source_type text,
  p_source_id uuid,
  p_event_type text,
  p_owner uuid,
  p_old jsonb,
  p_new jsonb,
  p_reason text,
  p_is_demo boolean
) returns void
language sql
security definer
set search_path = public
as $$
  insert into public.work_events (source_type, source_id, event_type, actor_id, affected_owner_id, old_value, new_value, reason, is_demo)
  values (p_source_type, p_source_id, p_event_type, public.current_profile_id(), p_owner, p_old, p_new, nullif(trim(p_reason), ''), coalesce(p_is_demo, false));
$$;
revoke all on function public.log_work_event(text, uuid, text, uuid, jsonb, jsonb, text, boolean) from public, anon, authenticated;

create or replace function public.notify_user(p_user uuid, p_title text, p_message text, p_link text, p_is_demo boolean)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notifications (user_id, title, message, type, channel, is_read, link, is_demo)
  select p_user, p_title, p_message, 'TASK', 'APP', false, p_link, coalesce(p_is_demo, false)
  where p_user is not null and p_user is distinct from public.current_profile_id();
$$;
revoke all on function public.notify_user(uuid, text, text, text, boolean) from public, anon, authenticated;

-- ---- SLA policies (versioned) ------------------------------------------------------------------

create table if not exists public.sla_policies (
  id uuid primary key default gen_random_uuid(),
  priority public.ticket_priority not null,
  ack_minutes int not null check (ack_minutes > 0),
  resolve_minutes int not null check (resolve_minutes > 0),
  -- Calendar clock by default. Business-hours calendars are applied in reporting.
  business_hours boolean not null default false,
  version int not null default 1,
  effective_from timestamptz not null default now(),
  active boolean not null default true,
  created_by_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (priority, version)
);
create unique index if not exists sla_policies_one_active on public.sla_policies (priority) where active;

alter table public.sla_policies enable row level security;
drop policy if exists "staff read sla policies" on public.sla_policies;
create policy "staff read sla policies" on public.sla_policies
  for select to authenticated using (public.is_active_member());
drop policy if exists "admins manage sla policies" on public.sla_policies;
create policy "admins manage sla policies" on public.sla_policies
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.sla_policies (priority, ack_minutes, resolve_minutes)
select p, a, r from (values
  ('URGENT'::public.ticket_priority, 60, 480),
  ('HIGH'::public.ticket_priority, 240, 1440),
  ('MEDIUM'::public.ticket_priority, 480, 4320),
  ('LOW'::public.ticket_priority, 1440, 7200)
) v(p, a, r)
where not exists (select 1 from public.sla_policies);

-- ---- Project milestones ------------------------------------------------------------------------

create table if not exists public.project_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  description text,
  acceptance_criteria text,
  owner_id uuid references public.profiles(id) on delete set null,
  weight numeric not null default 1 check (weight > 0),
  due_date date,
  original_due_date date,
  status text not null default 'PLANNED' check (status in ('PLANNED', 'IN_PROGRESS', 'SUBMITTED', 'ACCEPTED', 'CANCELLED')),
  accepted_at timestamptz,
  accepted_by_id uuid references public.profiles(id) on delete set null,
  sort_order int not null default 0,
  created_by_id uuid references public.profiles(id) on delete set null default public.current_profile_id(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default public.viewer_is_demo()
);
create index if not exists project_milestones_project_idx on public.project_milestones (project_id, sort_order);
create index if not exists project_milestones_is_demo_idx on public.project_milestones (is_demo);

alter table public.project_milestones enable row level security;
drop policy if exists "staff read milestones" on public.project_milestones;
create policy "staff read milestones" on public.project_milestones
  for select to authenticated using (public.is_active_member());
drop policy if exists "write milestones (non-viewer)" on public.project_milestones;
create policy "write milestones (non-viewer)" on public.project_milestones
  for all to authenticated
  using (public.is_active_member() and not public.is_viewer())
  with check (public.is_active_member() and not public.is_viewer());
drop policy if exists "demo isolation" on public.project_milestones;
create policy "demo isolation" on public.project_milestones as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo()))
  with check (is_demo = (select public.viewer_is_demo()));

-- ---- Task columns ------------------------------------------------------------------------------

alter table public.tasks
  add column if not exists original_due_date timestamptz,
  add column if not exists due_date_change_reason text,
  add column if not exists acceptance_required boolean not null default false,
  add column if not exists acceptance_criteria text,
  add column if not exists submitted_at timestamptz,
  add column if not exists accepted_at timestamptz,
  add column if not exists accepted_by_id uuid references public.profiles(id) on delete set null,
  add column if not exists blocked_reason text,
  add column if not exists blocker_type text check (blocker_type in ('INTERNAL', 'EXTERNAL')),
  add column if not exists blocked_since timestamptz,
  add column if not exists cancel_reason text,
  add column if not exists estimated_hours numeric check (estimated_hours >= 0),
  add column if not exists complexity smallint check (complexity between 1 and 5),
  add column if not exists milestone_id uuid references public.project_milestones(id) on delete set null,
  add column if not exists reopened_count int not null default 0;

create index if not exists tasks_assignee_idx on public.tasks (assignee_id, due_date);
create index if not exists tasks_milestone_idx on public.tasks (milestone_id);

-- ---- Ticket columns ----------------------------------------------------------------------------

alter table public.tickets
  add column if not exists sla_policy_id uuid references public.sla_policies(id) on delete set null,
  add column if not exists sla_ack_due_at timestamptz,
  add column if not exists sla_resolve_due_at timestamptz,
  add column if not exists first_response_at timestamptz,
  add column if not exists sla_paused_at timestamptz,
  add column if not exists sla_paused_seconds numeric not null default 0,
  add column if not exists pause_reason text,
  add column if not exists first_resolved_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists reopened_count int not null default 0,
  add column if not exists last_reopened_at timestamptz,
  add column if not exists merged_into_id uuid references public.tickets(id) on delete set null;

create index if not exists tickets_assigned_idx on public.tickets (assigned_to_id, created_at);

-- ---- Work item links ---------------------------------------------------------------------------

create table if not exists public.work_item_links (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('task', 'ticket')),
  source_id uuid not null,
  target_type text not null check (target_type in ('task', 'ticket')),
  target_id uuid not null,
  link_type text not null check (link_type in ('RESOLVES', 'RELATES_TO', 'BLOCKS', 'FOLLOW_UP', 'DUPLICATE_OF')),
  -- For a task that RESOLVES a ticket: the ticket can't be resolved or closed until it's done or cancelled.
  required_for_resolution boolean not null default false,
  created_by_id uuid references public.profiles(id) on delete set null default public.current_profile_id(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default public.viewer_is_demo(),
  unique (source_type, source_id, target_type, target_id, link_type),
  check (not (source_type = target_type and source_id = target_id))
);
create index if not exists work_item_links_source_idx on public.work_item_links (source_type, source_id);
create index if not exists work_item_links_target_idx on public.work_item_links (target_type, target_id);
create index if not exists work_item_links_is_demo_idx on public.work_item_links (is_demo);

alter table public.work_item_links enable row level security;
drop policy if exists "staff read links" on public.work_item_links;
create policy "staff read links" on public.work_item_links
  for select to authenticated using (public.is_active_member());
drop policy if exists "write links (non-viewer)" on public.work_item_links;
create policy "write links (non-viewer)" on public.work_item_links
  for all to authenticated
  using (public.is_active_member() and not public.is_viewer())
  with check (public.is_active_member() and not public.is_viewer());
drop policy if exists "demo isolation" on public.work_item_links;
create policy "demo isolation" on public.work_item_links as restrictive for all to authenticated
  using (is_demo = (select public.viewer_is_demo()))
  with check (is_demo = (select public.viewer_is_demo()));

create or replace function public.work_item_exists(p_type text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case p_type
    when 'task' then exists (select 1 from public.tasks where id = p_id)
    when 'ticket' then exists (select 1 from public.tickets where id = p_id)
    else false end
$$;

create or replace function public.work_item_links_validate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cycle boolean;
begin
  if not public.work_item_exists(new.source_type, new.source_id) then
    raise exception 'The % being linked no longer exists.', new.source_type;
  end if;
  if not public.work_item_exists(new.target_type, new.target_id) then
    raise exception 'The % being linked to no longer exists.', new.target_type;
  end if;
  if new.required_for_resolution and not (new.link_type = 'RESOLVES' and new.source_type = 'task' and new.target_type = 'ticket') then
    raise exception 'Only a task that resolves a ticket can be required for its resolution.';
  end if;
  -- The same pair linked the other way round with the same type is a duplicate.
  if exists (
    select 1 from public.work_item_links l
     where l.id <> new.id and l.link_type = new.link_type
       and l.source_type = new.target_type and l.source_id = new.target_id
       and l.target_type = new.source_type and l.target_id = new.source_id
  ) then
    raise exception 'These items are already linked.';
  end if;
  -- No circular blocking dependencies.
  if new.link_type = 'BLOCKS' then
    with recursive chain(t, id, depth) as (
      select new.target_type, new.target_id, 0
      union
      select l.target_type, l.target_id, c.depth + 1
        from public.work_item_links l
        join chain c on l.source_type = c.t and l.source_id = c.id
       where l.link_type = 'BLOCKS' and l.id <> new.id and c.depth < 100
    )
    select exists (select 1 from chain where t = new.source_type and id = new.source_id) into cycle;
    if cycle then
      raise exception 'That would create a circular dependency (each item would be waiting on the other).';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists work_item_links_validate on public.work_item_links;
create trigger work_item_links_validate before insert or update on public.work_item_links
  for each row execute function public.work_item_links_validate();

create or replace function public.work_item_links_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.work_item_links := coalesce(new, old);
  kind text := case tg_op when 'INSERT' then 'LINK_ADDED' when 'DELETE' then 'LINK_REMOVED' else 'LINK_CHANGED' end;
  payload jsonb := jsonb_build_object('link_id', l.id, 'link_type', l.link_type, 'required_for_resolution', l.required_for_resolution);
begin
  if tg_op = 'UPDATE' and old.required_for_resolution = new.required_for_resolution and old.link_type = new.link_type then
    return new;
  end if;
  perform public.log_work_event(l.source_type, l.source_id, kind, null,
    case when tg_op = 'UPDATE' then jsonb_build_object('required_for_resolution', old.required_for_resolution, 'link_type', old.link_type) end,
    payload || jsonb_build_object('other_type', l.target_type, 'other_id', l.target_id, 'direction', 'outgoing'), null, l.is_demo);
  perform public.log_work_event(l.target_type, l.target_id, kind, null,
    case when tg_op = 'UPDATE' then jsonb_build_object('required_for_resolution', old.required_for_resolution, 'link_type', old.link_type) end,
    payload || jsonb_build_object('other_type', l.source_type, 'other_id', l.source_id, 'direction', 'incoming'), null, l.is_demo);
  return null;
end $$;

drop trigger if exists work_item_links_events on public.work_item_links;
create trigger work_item_links_events after insert or update or delete on public.work_item_links
  for each row execute function public.work_item_links_events();

-- ---- Task lifecycle ----------------------------------------------------------------------------

create or replace function public.tasks_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_profile_id();
  st text := new.status::text;
  was text := case when tg_op = 'UPDATE' then old.status::text end;
begin
  if tg_op = 'INSERT' then
    new.original_due_date := coalesce(new.original_due_date, new.due_date);
    if st = 'DONE' then new.completed_at := coalesce(new.completed_at, now()); end if;
    if st = 'REVIEW' then new.submitted_at := coalesce(new.submitted_at, now()); end if;
    if st = 'BLOCKED' then
      if coalesce(trim(new.blocked_reason), '') = '' or new.blocker_type is null then
        raise exception 'Say what is blocking this task and whether the blocker is internal or external.';
      end if;
      new.blocked_since := now();
    end if;
    return new;
  end if;

  -- First committed deadline becomes the baseline; later changes keep it.
  if new.due_date is distinct from old.due_date and new.original_due_date is null then
    new.original_due_date := new.due_date;
  end if;

  if st is distinct from was then
    if st = 'BLOCKED' then
      if coalesce(trim(new.blocked_reason), '') = '' or new.blocker_type is null then
        raise exception 'Say what is blocking this task and whether the blocker is internal or external.';
      end if;
      new.blocked_since := now();
    elsif was = 'BLOCKED' then
      new.blocked_since := null;
    end if;

    if st = 'REVIEW' then
      new.submitted_at := now();
    end if;

    if st = 'DONE' then
      -- Accepted work, not a button click, is the outcome when acceptance is required.
      if new.acceptance_required and me is not null
         and me = new.assignee_id and me is distinct from new.created_by_id
         and not public.is_manager_plus() then
        raise exception 'This task needs acceptance by the person who assigned it (or a manager). Move it to In Review instead.'
          using errcode = '42501';
      end if;
      new.completed_at := coalesce(new.completed_at, now());
      if new.acceptance_required then
        new.accepted_at := now();
        new.accepted_by_id := me;
      end if;
    elsif was in ('DONE', 'CANCELLED') then
      -- Reopened: the earlier outcome no longer stands, but the history keeps it.
      new.completed_at := null;
      new.accepted_at := null;
      new.accepted_by_id := null;
      if st <> 'CANCELLED' then new.reopened_count := old.reopened_count + 1; end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists tasks_lifecycle on public.tasks;
create trigger tasks_lifecycle before insert or update on public.tasks
  for each row execute function public.tasks_lifecycle();

-- Events for a task, plus propagation to linked tickets.
create or replace function public.tasks_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.current_profile_id();
  st text;
  was text;
  ev text;
  l record;
  tk public.tickets;
  outstanding int;
begin
  if tg_op = 'INSERT' then
    perform public.log_work_event('task', new.id, 'CREATED', new.assignee_id, null,
      jsonb_build_object('title', new.title, 'status', new.status, 'priority', new.priority, 'due_date', new.due_date,
                         'assignee_id', new.assignee_id, 'project_id', new.project_id, 'parent_id', new.parent_id,
                         'acceptance_required', new.acceptance_required),
      null, new.is_demo);
    if new.assignee_id is not null then
      perform public.notify_user(new.assignee_id, 'New task assigned', 'You were assigned "' || new.title || '".', '/my-work', new.is_demo);
    end if;
    return null;
  end if;

  if tg_op = 'DELETE' then
    perform public.log_work_event('task', old.id, 'DELETED', old.assignee_id,
      jsonb_build_object('title', old.title, 'status', old.status), null, null, old.is_demo);
    return null;
  end if;

  st := new.status::text;
  was := old.status::text;

  if new.assignee_id is distinct from old.assignee_id then
    -- The outgoing owner keeps responsibility for the time they held it (see the event history).
    perform public.log_work_event('task', new.id, 'ASSIGNED', new.assignee_id,
      jsonb_build_object('assignee_id', old.assignee_id), jsonb_build_object('assignee_id', new.assignee_id), null, new.is_demo);
    perform public.notify_user(new.assignee_id, 'Task assigned to you', '"' || new.title || '" is now yours.', '/my-work', new.is_demo);
  end if;

  if new.due_date is distinct from old.due_date then
    perform public.log_work_event('task', new.id, 'DUE_DATE_CHANGED', new.assignee_id,
      jsonb_build_object('due_date', old.due_date),
      jsonb_build_object('due_date', new.due_date, 'original_due_date', new.original_due_date,
        -- A deadline change counts as approved when someone other than the assignee (or a manager) made it.
        'approved', me is null or me is distinct from new.assignee_id or public.is_manager_plus()),
      new.due_date_change_reason, new.is_demo);
  end if;

  if new.priority is distinct from old.priority then
    perform public.log_work_event('task', new.id, 'PRIORITY_CHANGED', new.assignee_id,
      jsonb_build_object('priority', old.priority), jsonb_build_object('priority', new.priority), null, new.is_demo);
  end if;

  if new.acceptance_required is distinct from old.acceptance_required then
    perform public.log_work_event('task', new.id, 'ACCEPTANCE_RULE_CHANGED', new.assignee_id,
      jsonb_build_object('acceptance_required', old.acceptance_required), jsonb_build_object('acceptance_required', new.acceptance_required), null, new.is_demo);
  end if;

  if st is distinct from was then
    ev := case
      when st = 'BLOCKED' then 'BLOCKED'
      when was = 'BLOCKED' and st not in ('DONE', 'CANCELLED') then 'UNBLOCKED'
      when st = 'REVIEW' then 'SUBMITTED'
      when st = 'DONE' and new.acceptance_required then 'ACCEPTED'
      when st = 'DONE' then 'COMPLETED'
      when st = 'CANCELLED' then 'CANCELLED'
      when was in ('DONE', 'CANCELLED') then 'REOPENED'
      when was = 'REVIEW' and st in ('IN_PROGRESS', 'TODO', 'REOPENED') then 'REWORK_REQUESTED'
      else 'STATUS_CHANGED' end;
    perform public.log_work_event('task', new.id, ev, new.assignee_id,
      jsonb_build_object('status', was),
      jsonb_build_object('status', st, 'blocker_type', new.blocker_type, 'completed_at', new.completed_at, 'submitted_at', new.submitted_at),
      case when st = 'BLOCKED' then new.blocked_reason when st = 'CANCELLED' then new.cancel_reason end,
      new.is_demo);

    if ev = 'SUBMITTED' and new.acceptance_required then
      perform public.notify_user(new.created_by_id, 'Task ready for acceptance', '"' || new.title || '" was submitted for review.', '/tasks', new.is_demo);
    elsif ev = 'REWORK_REQUESTED' then
      perform public.notify_user(new.assignee_id, 'Task returned for rework', '"' || new.title || '" needs more work.', '/my-work', new.is_demo);
    end if;
  end if;

  -- Propagate to linked tickets: activity on the ticket, and alerts for the case owner.
  if st is distinct from was or new.assignee_id is distinct from old.assignee_id or new.due_date is distinct from old.due_date then
    for l in
      select w.*, case when w.source_type = 'ticket' then w.source_id else w.target_id end as ticket_id
        from public.work_item_links w
       where (w.source_type = 'task' and w.source_id = new.id and w.target_type = 'ticket')
          or (w.target_type = 'task' and w.target_id = new.id and w.source_type = 'ticket')
    loop
      select * into tk from public.tickets where id = l.ticket_id;
      continue when not found;
      perform public.log_work_event('ticket', tk.id, 'LINKED_WORK_UPDATED', tk.assigned_to_id, null,
        jsonb_build_object('task_id', new.id, 'title', new.title, 'status', st, 'assignee_id', new.assignee_id,
                           'due_date', new.due_date, 'required', l.required_for_resolution),
        null, tk.is_demo);

      if st = 'BLOCKED' and was is distinct from 'BLOCKED' then
        perform public.notify_user(tk.assigned_to_id, 'Linked work is blocked',
          'Task "' || new.title || '" for ticket ' || tk.ticket_number || ' is blocked.', '/tickets', tk.is_demo);
      end if;
      if l.required_for_resolution and new.due_date is distinct from old.due_date
         and tk.sla_resolve_due_at is not null and new.due_date > tk.sla_resolve_due_at
         and tk.status::text not in ('RESOLVED', 'CLOSED') then
        perform public.notify_user(tk.assigned_to_id, 'SLA at risk',
          'Task "' || new.title || '" is due after ticket ' || tk.ticket_number || '''s resolution target.', '/tickets', tk.is_demo);
      end if;
      if l.required_for_resolution and st in ('DONE', 'CANCELLED') and was not in ('DONE', 'CANCELLED') then
        select count(*) into outstanding
          from public.work_item_links w2 join public.tasks t2 on t2.id = w2.source_id
         where w2.target_type = 'ticket' and w2.target_id = tk.id and w2.source_type = 'task'
           and w2.required_for_resolution and t2.status::text not in ('DONE', 'CANCELLED');
        if outstanding = 0 and tk.status::text not in ('RESOLVED', 'CLOSED') then
          perform public.log_work_event('ticket', tk.id, 'READY_FOR_RESOLUTION', tk.assigned_to_id, null, null, null, tk.is_demo);
          perform public.notify_user(tk.assigned_to_id, 'Ticket ready for resolution',
            'All required work for ticket ' || tk.ticket_number || ' is done. Verify with the customer and resolve it.', '/tickets', tk.is_demo);
        end if;
      end if;
    end loop;
  end if;
  return null;
end $$;

drop trigger if exists tasks_events on public.tasks;
create trigger tasks_events after insert or update or delete on public.tasks
  for each row execute function public.tasks_events();

-- ---- Ticket SLA clock and lifecycle ------------------------------------------------------------

create or replace function public.tickets_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pol public.sla_policies;
  st text := new.status::text;
  was text := case when tg_op = 'UPDATE' then old.status::text end;
  paused interval;
  outstanding text;
begin
  -- SLA targets come from the active policy for the priority when the ticket opens (or its priority changes).
  if tg_op = 'INSERT' or new.priority is distinct from old.priority then
    select * into pol from public.sla_policies where priority = new.priority and active order by version desc limit 1;
    if found then
      new.sla_policy_id := pol.id;
      new.sla_ack_due_at := new.created_at + make_interval(mins => pol.ack_minutes) + make_interval(secs => new.sla_paused_seconds);
      new.sla_resolve_due_at := new.created_at + make_interval(mins => pol.resolve_minutes) + make_interval(secs => new.sla_paused_seconds);
    end if;
  end if;

  if tg_op = 'INSERT' then
    if st = 'WAITING' then new.sla_paused_at := now(); end if;
    return new;
  end if;

  if new.merged_into_id is not null and new.merged_into_id is distinct from old.merged_into_id then
    if new.merged_into_id = new.id then raise exception 'A ticket can''t be merged into itself.'; end if;
    if exists (select 1 from public.tickets where id = new.merged_into_id and merged_into_id is not null) then
      raise exception 'Merge into the canonical ticket, not into one that was itself merged.';
    end if;
    new.status := 'CLOSED';
    st := 'CLOSED';
  end if;

  if st is distinct from was then
    -- Pause and resume the SLA clock.
    if st = 'WAITING' then
      if coalesce(trim(new.pause_reason), '') = '' then
        raise exception 'Give a reason for pausing the SLA (for example: waiting on the customer).';
      end if;
      new.sla_paused_at := now();
    elsif was = 'WAITING' and old.sla_paused_at is not null then
      paused := now() - old.sla_paused_at;
      new.sla_paused_seconds := old.sla_paused_seconds + extract(epoch from paused);
      new.sla_resolve_due_at := old.sla_resolve_due_at + paused;
      if new.first_response_at is null then new.sla_ack_due_at := old.sla_ack_due_at + paused; end if;
      new.sla_paused_at := null;
    end if;

    if st in ('RESOLVED', 'CLOSED') and new.merged_into_id is null then
      select string_agg('"' || t.title || '"', ', ') into outstanding
        from public.work_item_links w join public.tasks t on t.id = w.source_id
       where w.target_type = 'ticket' and w.target_id = new.id and w.source_type = 'task'
         and w.required_for_resolution and t.status::text not in ('DONE', 'CANCELLED');
      if outstanding is not null then
        raise exception 'Required linked work is still open: %. Finish or cancel it, or mark it not required, first.', outstanding;
      end if;
    end if;

    if st = 'RESOLVED' or (st = 'CLOSED' and was is distinct from 'RESOLVED') then
      new.resolved_at := coalesce(new.resolved_at, now());
      new.first_resolved_at := coalesce(old.first_resolved_at, new.resolved_at);
    end if;
    if st = 'CLOSED' then new.closed_at := now(); end if;

    if was in ('RESOLVED', 'CLOSED') and st not in ('RESOLVED', 'CLOSED') then
      -- Reopened: original SLA and history stay; the reopen counts against quality.
      new.reopened_count := old.reopened_count + 1;
      new.last_reopened_at := now();
      new.resolved_at := null;
      new.closed_at := null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists tickets_lifecycle on public.tickets;
create trigger tickets_lifecycle before insert or update on public.tickets
  for each row execute function public.tickets_lifecycle();

create or replace function public.tickets_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st text;
  was text;
  ev text;
begin
  if tg_op = 'INSERT' then
    perform public.log_work_event('ticket', new.id, 'CREATED', new.assigned_to_id, null,
      jsonb_build_object('ticket_number', new.ticket_number, 'status', new.status, 'priority', new.priority, 'category', new.category,
                         'assigned_to_id', new.assigned_to_id, 'sla_ack_due_at', new.sla_ack_due_at,
                         'sla_resolve_due_at', new.sla_resolve_due_at, 'sla_policy_id', new.sla_policy_id),
      null, new.is_demo);
    if new.assigned_to_id is not null then
      perform public.notify_user(new.assigned_to_id, 'Ticket assigned to you', new.ticket_number || ': ' || new.subject, '/tickets', new.is_demo);
    end if;
    return null;
  end if;
  if tg_op = 'DELETE' then
    perform public.log_work_event('ticket', old.id, 'DELETED', old.assigned_to_id,
      jsonb_build_object('ticket_number', old.ticket_number, 'status', old.status), null, null, old.is_demo);
    return null;
  end if;

  st := new.status::text;
  was := old.status::text;

  if new.assigned_to_id is distinct from old.assigned_to_id then
    perform public.log_work_event('ticket', new.id, 'ASSIGNED', new.assigned_to_id,
      jsonb_build_object('assigned_to_id', old.assigned_to_id), jsonb_build_object('assigned_to_id', new.assigned_to_id), null, new.is_demo);
    perform public.notify_user(new.assigned_to_id, 'Ticket assigned to you', new.ticket_number || ': ' || new.subject, '/tickets', new.is_demo);
  end if;
  if new.priority is distinct from old.priority then
    perform public.log_work_event('ticket', new.id, 'PRIORITY_CHANGED', new.assigned_to_id,
      jsonb_build_object('priority', old.priority, 'sla_resolve_due_at', old.sla_resolve_due_at),
      jsonb_build_object('priority', new.priority, 'sla_resolve_due_at', new.sla_resolve_due_at), null, new.is_demo);
  end if;
  if new.first_response_at is not null and old.first_response_at is null then
    perform public.log_work_event('ticket', new.id, 'FIRST_RESPONSE', new.assigned_to_id, null,
      jsonb_build_object('first_response_at', new.first_response_at, 'sla_ack_due_at', new.sla_ack_due_at,
                         'within_sla', new.first_response_at <= new.sla_ack_due_at),
      null, new.is_demo);
  end if;
  if new.merged_into_id is not null and new.merged_into_id is distinct from old.merged_into_id then
    perform public.log_work_event('ticket', new.id, 'MERGED', new.assigned_to_id, null,
      jsonb_build_object('merged_into_id', new.merged_into_id), null, new.is_demo);
    insert into public.work_item_links (source_type, source_id, target_type, target_id, link_type, is_demo, created_by_id)
    values ('ticket', new.id, 'ticket', new.merged_into_id, 'DUPLICATE_OF', new.is_demo, public.current_profile_id())
    on conflict do nothing;
  end if;

  if st is distinct from was then
    ev := case
      when st = 'WAITING' then 'SLA_PAUSED'
      when was = 'WAITING' and st not in ('RESOLVED', 'CLOSED') then 'SLA_RESUMED'
      when st = 'RESOLVED' then 'RESOLVED'
      when st = 'CLOSED' then 'CLOSED'
      when was in ('RESOLVED', 'CLOSED') then 'REOPENED'
      else 'STATUS_CHANGED' end;
    perform public.log_work_event('ticket', new.id, ev, new.assigned_to_id,
      jsonb_build_object('status', was),
      jsonb_build_object('status', st, 'resolved_at', new.resolved_at, 'sla_resolve_due_at', new.sla_resolve_due_at,
                         'sla_paused_seconds', new.sla_paused_seconds, 'reopened_count', new.reopened_count),
      case when st = 'WAITING' then new.pause_reason end,
      new.is_demo);
    if ev = 'REOPENED' then
      perform public.notify_user(new.assigned_to_id, 'Ticket reopened',
        new.ticket_number || ' was reopened. Check whether linked work needs reopening or a remediation task.', '/tickets', new.is_demo);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists tickets_events on public.tickets;
create trigger tickets_events after insert or update or delete on public.tickets
  for each row execute function public.tickets_events();

-- First qualifying response: a public reply from staff (not the customer, not an internal note).
create or replace function public.ticket_comments_first_response()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_internal or new.author_id is null then return null; end if;
  if not exists (select 1 from public.profiles p where p.id = new.author_id and p.role::text <> 'CLIENT') then
    return null;
  end if;
  update public.tickets
     set first_response_at = new.created_at
   where id = new.ticket_id and first_response_at is null;
  return null;
end $$;

drop trigger if exists ticket_comments_first_response on public.ticket_comments;
create trigger ticket_comments_first_response after insert on public.ticket_comments
  for each row execute function public.ticket_comments_first_response();

-- ---- Milestones, job cards, inspections: events ------------------------------------------------

create or replace function public.project_milestones_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.original_due_date := coalesce(new.original_due_date, new.due_date);
  else
    if new.due_date is distinct from old.due_date and new.original_due_date is null then
      new.original_due_date := new.due_date;
    end if;
    if new.status = 'ACCEPTED' and old.status <> 'ACCEPTED' then
      new.accepted_at := now();
      new.accepted_by_id := public.current_profile_id();
    elsif new.status <> 'ACCEPTED' then
      new.accepted_at := null;
      new.accepted_by_id := null;
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists project_milestones_lifecycle on public.project_milestones;
create trigger project_milestones_lifecycle before insert or update on public.project_milestones
  for each row execute function public.project_milestones_lifecycle();

create or replace function public.project_milestones_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_work_event('milestone', new.id, 'CREATED', new.owner_id, null,
      jsonb_build_object('project_id', new.project_id, 'title', new.title, 'due_date', new.due_date, 'weight', new.weight), null, new.is_demo);
  elsif tg_op = 'DELETE' then
    perform public.log_work_event('milestone', old.id, 'DELETED', old.owner_id, jsonb_build_object('title', old.title, 'status', old.status), null, null, old.is_demo);
  else
    if new.status is distinct from old.status then
      perform public.log_work_event('milestone', new.id,
        case new.status when 'ACCEPTED' then 'ACCEPTED' when 'SUBMITTED' then 'SUBMITTED' when 'CANCELLED' then 'CANCELLED' else 'STATUS_CHANGED' end,
        new.owner_id, jsonb_build_object('status', old.status), jsonb_build_object('status', new.status), null, new.is_demo);
    end if;
    if new.due_date is distinct from old.due_date then
      perform public.log_work_event('milestone', new.id, 'DUE_DATE_CHANGED', new.owner_id,
        jsonb_build_object('due_date', old.due_date), jsonb_build_object('due_date', new.due_date, 'original_due_date', new.original_due_date), null, new.is_demo);
    end if;
    if new.owner_id is distinct from old.owner_id then
      perform public.log_work_event('milestone', new.id, 'ASSIGNED', new.owner_id,
        jsonb_build_object('owner_id', old.owner_id), jsonb_build_object('owner_id', new.owner_id), null, new.is_demo);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists project_milestones_events on public.project_milestones;
create trigger project_milestones_events after insert or update or delete on public.project_milestones
  for each row execute function public.project_milestones_events();

create or replace function public.job_cards_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_work_event('job_card', new.id, 'CREATED', new.technician_id, null,
      jsonb_build_object('job_number', new.job_number, 'status', new.status, 'scheduled_date', new.scheduled_date), null, new.is_demo);
    return null;
  end if;
  if new.technician_id is distinct from old.technician_id then
    perform public.log_work_event('job_card', new.id, 'ASSIGNED', new.technician_id,
      jsonb_build_object('technician_id', old.technician_id), jsonb_build_object('technician_id', new.technician_id), null, new.is_demo);
  end if;
  if new.status is distinct from old.status then
    perform public.log_work_event('job_card', new.id,
      case new.status::text when 'COMPLETED' then 'COMPLETED' when 'CANCELLED' then 'CANCELLED' else 'STATUS_CHANGED' end,
      new.technician_id, jsonb_build_object('status', old.status), jsonb_build_object('status', new.status, 'completed_at', new.completed_at), null, new.is_demo);
  end if;
  if new.scheduled_date is distinct from old.scheduled_date then
    perform public.log_work_event('job_card', new.id, 'DUE_DATE_CHANGED', new.technician_id,
      jsonb_build_object('scheduled_date', old.scheduled_date), jsonb_build_object('scheduled_date', new.scheduled_date), null, new.is_demo);
  end if;
  return null;
end $$;

drop trigger if exists job_cards_events on public.job_cards;
create trigger job_cards_events after insert or update on public.job_cards
  for each row execute function public.job_cards_events();

create or replace function public.inspections_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status and new.status::text in ('APPROVED', 'REJECTED') then
    perform public.log_work_event('inspection', new.id, 'QA_RESULT', new.created_by_id,
      jsonb_build_object('status', old.status), jsonb_build_object('status', new.status, 'job_card_id', new.job_card_id),
      new.review_note, new.is_demo);
  end if;
  return null;
end $$;

drop trigger if exists inspections_events on public.vehicle_inspections;
create trigger inspections_events after update on public.vehicle_inspections
  for each row execute function public.inspections_events();

-- ---- Backfill (verifiable facts only) ----------------------------------------------------------

-- Triggers are paused for the backfill so it records facts at their real times rather than "now".
alter table public.tasks disable trigger tasks_events;
alter table public.tickets disable trigger tickets_events;

update public.tasks set original_due_date = due_date where original_due_date is null and due_date is not null;

-- SLA targets for existing tickets, from the default policy.
update public.tickets t
   set sla_policy_id = p.id,
       sla_ack_due_at = t.created_at + make_interval(mins => p.ack_minutes),
       sla_resolve_due_at = t.created_at + make_interval(mins => p.resolve_minutes),
       first_resolved_at = coalesce(t.first_resolved_at, t.resolved_at)
  from public.sla_policies p
 where p.priority = t.priority and p.active and t.sla_policy_id is null;

-- First response from the existing conversation history.
update public.tickets t
   set first_response_at = fr.at
  from (
    select c.ticket_id, min(c.created_at) as at
      from public.ticket_comments c join public.profiles p on p.id = c.author_id
     where not c.is_internal and p.role::text <> 'CLIENT'
     group by c.ticket_id
  ) fr
 where fr.ticket_id = t.id and t.first_response_at is null;

-- Creation and completion events from stored timestamps; anything else is unknown, so not invented.
insert into public.work_events (source_type, source_id, event_type, occurred_at, affected_owner_id, new_value, reason, is_demo)
select 'task', id, 'CREATED', created_at, assignee_id,
       jsonb_build_object('title', title, 'status', status, 'priority', priority, 'due_date', due_date, 'assignee_id', assignee_id, 'backfilled', true),
       'Backfilled from the task record; earlier changes were not recorded.', is_demo
  from public.tasks t
 where not exists (select 1 from public.work_events e where e.source_type = 'task' and e.source_id = t.id and e.event_type = 'CREATED');

insert into public.work_events (source_type, source_id, event_type, occurred_at, affected_owner_id, new_value, reason, is_demo)
select 'task', id, 'COMPLETED', completed_at, assignee_id, jsonb_build_object('status', 'DONE', 'backfilled', true),
       'Backfilled from the task record.', is_demo
  from public.tasks t
 where completed_at is not null and status::text = 'DONE'
   and not exists (select 1 from public.work_events e where e.source_type = 'task' and e.source_id = t.id and e.event_type = 'COMPLETED');

insert into public.work_events (source_type, source_id, event_type, occurred_at, affected_owner_id, new_value, reason, is_demo)
select 'ticket', id, 'CREATED', created_at, assigned_to_id,
       jsonb_build_object('ticket_number', ticket_number, 'status', status, 'priority', priority, 'assigned_to_id', assigned_to_id, 'backfilled', true),
       'Backfilled from the ticket record; earlier changes were not recorded.', is_demo
  from public.tickets t
 where not exists (select 1 from public.work_events e where e.source_type = 'ticket' and e.source_id = t.id and e.event_type = 'CREATED');

insert into public.work_events (source_type, source_id, event_type, occurred_at, affected_owner_id, new_value, reason, is_demo)
select 'ticket', id, 'FIRST_RESPONSE', first_response_at, assigned_to_id,
       jsonb_build_object('first_response_at', first_response_at, 'backfilled', true), 'Backfilled from the conversation.', is_demo
  from public.tickets t
 where first_response_at is not null
   and not exists (select 1 from public.work_events e where e.source_type = 'ticket' and e.source_id = t.id and e.event_type = 'FIRST_RESPONSE');

insert into public.work_events (source_type, source_id, event_type, occurred_at, affected_owner_id, new_value, reason, is_demo)
select 'ticket', id, 'RESOLVED', resolved_at, assigned_to_id, jsonb_build_object('status', status, 'backfilled', true),
       'Backfilled from the ticket record.', is_demo
  from public.tickets t
 where resolved_at is not null
   and not exists (select 1 from public.work_events e where e.source_type = 'ticket' and e.source_id = t.id and e.event_type = 'RESOLVED');

alter table public.tasks enable trigger tasks_events;
alter table public.tickets enable trigger tickets_events;
