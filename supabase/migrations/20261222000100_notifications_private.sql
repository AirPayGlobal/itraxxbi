-- Notifications are personal. Until now any active member could read (and
-- update or delete) every notification in the dataset. Every screen already
-- filters by user_id, so this only closes the gap at the database.

drop policy if exists "authenticated read notifications" on public.notifications;
drop policy if exists "write notifications (non-viewer)" on public.notifications;
drop policy if exists "read own notifications" on public.notifications;
drop policy if exists "send notifications" on public.notifications;
drop policy if exists "update own notifications" on public.notifications;
drop policy if exists "delete own notifications" on public.notifications;

create policy "read own notifications" on public.notifications
  for select to authenticated
  using (user_id = public.current_profile_id());

-- Features notify other people (leave approvals, job updates), so sending
-- stays open to active non-viewer members.
create policy "send notifications" on public.notifications
  for insert to authenticated
  with check (not public.is_viewer() and public.is_active_member());

create policy "update own notifications" on public.notifications
  for update to authenticated
  using (user_id = public.current_profile_id())
  with check (user_id = public.current_profile_id());

create policy "delete own notifications" on public.notifications
  for delete to authenticated
  using (user_id = public.current_profile_id());
