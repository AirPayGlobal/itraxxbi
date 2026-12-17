-- Approving / rejecting leave in one safe step.
--
-- review_leave_request(id, decision, days):
-- * only active managers/admins may review; a manager can't review their own
--   request (an admin can, since there may be no one above them);
-- * PENDING -> APPROVED deducts the working days from the matching balance
--   (annual / sick / compassionate) and refuses if the balance is too low;
-- * PENDING -> REJECTED changes nothing else;
-- * APPROVED -> CANCELLED gives the days back;
-- * the employee gets an in-app notification.
-- Demo rows stay separate from real rows, as with the table's RLS.

create or replace function public.review_leave_request(
  p_id uuid,
  p_decision public.leave_status,
  p_days double precision default null
) returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  lr public.leave_requests;
  me uuid := public.current_profile_id();
  col text;
  balance double precision;
  charge double precision;
begin
  if me is null or not public.is_active_member() or not public.is_manager_plus() then
    raise exception 'Only managers and admins can approve or reject leave.' using errcode = '42501';
  end if;

  select * into lr from public.leave_requests where id = p_id for update;
  if not found or lr.is_demo is distinct from public.viewer_is_demo() then
    raise exception 'Leave request not found.' using errcode = 'P0002';
  end if;
  if lr.user_id = me and public.current_user_role() <> 'ADMIN' then
    raise exception 'You can''t approve or reject your own leave request.' using errcode = '42501';
  end if;

  col := case lr.leave_type
    when 'ANNUAL' then 'annual_leave_balance'
    when 'SICK' then 'sick_leave_balance'
    when 'COMPASSIONATE' then 'compassionate_leave_balance'
    else null end;

  if p_decision in ('APPROVED', 'REJECTED') then
    if lr.status <> 'PENDING' then
      raise exception 'This request has already been %.', lower(lr.status::text);
    end if;
    charge := coalesce(p_days, lr.days);
    if charge is null or charge < 0 then
      raise exception 'Days must be zero or more.';
    end if;

    if p_decision = 'APPROVED' and col is not null and charge > 0 then
      execute format('select %I from public.employees where user_id = $1 for update', col)
        into balance using lr.user_id;
      if balance is null then
        raise exception 'This person has no employee record, so their leave balance can''t be updated. Add their employment details first.';
      end if;
      if balance < charge then
        raise exception 'Not enough leave: % day(s) requested, % available.', charge, balance;
      end if;
      execute format('update public.employees set %I = %I - $1 where user_id = $2', col, col)
        using charge, lr.user_id;
    end if;

    update public.leave_requests
       set status = p_decision, days = charge, approved_by_id = me, approved_at = now()
     where id = p_id
     returning * into lr;

  elsif p_decision = 'CANCELLED' then
    if lr.status = 'APPROVED' and col is not null and lr.days > 0 then
      execute format('update public.employees set %I = %I + $1 where user_id = $2', col, col)
        using lr.days, lr.user_id;
    elsif lr.status not in ('PENDING', 'APPROVED') then
      raise exception 'This request has already been %.', lower(lr.status::text);
    end if;
    update public.leave_requests
       set status = 'CANCELLED', approved_by_id = me, approved_at = now()
     where id = p_id
     returning * into lr;
  else
    raise exception 'Unsupported decision %.', p_decision;
  end if;

  insert into public.notifications (user_id, title, message, type, channel, is_read, link, is_demo)
  values (
    lr.user_id,
    'Leave request ' || lower(lr.status::text),
    'Your ' || lower(lr.leave_type::text) || ' leave (' || to_char(lr.start_date, 'DD Mon YYYY') || ' – '
      || to_char(lr.end_date, 'DD Mon YYYY') || ', ' || lr.days || ' day(s)) was ' || lower(lr.status::text) || '.',
    'LEAVE', 'APP', false, '/my-portal', lr.is_demo
  );

  return lr;
end;
$$;

revoke all on function public.review_leave_request(uuid, public.leave_status, double precision) from public, anon;
grant execute on function public.review_leave_request(uuid, public.leave_status, double precision) to authenticated;
