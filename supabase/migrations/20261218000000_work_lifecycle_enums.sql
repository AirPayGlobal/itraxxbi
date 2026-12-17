-- Work-management lifecycle (performance spec v2, section 21.1/21.2).
-- New enum values live in their own migration: Postgres can't use a value added
-- in the same transaction, and each migration file runs in one transaction.
--
-- Tasks:   Backlog -> Ready (TODO) -> In Progress -> In Review -> Accepted/Done,
--          plus Blocked, Cancelled and Reopened.
-- Tickets: WAITING pauses the SLA clock (waiting on customer / third party, with a reason).

alter type public.task_status add value if not exists 'BACKLOG' before 'TODO';
alter type public.task_status add value if not exists 'BLOCKED' after 'IN_PROGRESS';
alter type public.task_status add value if not exists 'REOPENED';

alter type public.ticket_status add value if not exists 'WAITING' after 'IN_PROGRESS';
