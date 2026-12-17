"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardList, Loader2, ShieldCheck, Ticket as TicketIcon } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { useMyWork, useStaff } from "@/lib/hooks/use-work";
import { TaskDetail } from "@/components/work/task-detail";
import { SlaBadge, useNow } from "@/components/work/sla-badge";
import {
  DEADLINE_COLORS,
  DEADLINE_LABELS,
  deadlineState,
  endOfDueDay,
  isTaskClosed,
  isTicketClosed,
  taskStatusColor,
  taskStatusLabel,
  ticketSla,
  TICKET_STATUS_LABELS,
} from "@/lib/work";
import type { TaskRow, TicketStatus } from "@/lib/supabase/database.types";

const DAY = 86_400_000;

function Tile({ label, value, icon: Icon, tone }: { label: string; value: number; icon: React.ElementType; tone: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className={cn("flex h-10 w-10 items-center justify-center rounded-lg", tone)}>
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <p className="text-xs font-medium text-gray-500">{label}</p>
          <p className="text-2xl font-bold text-gray-900">{value}</p>
        </div>
      </div>
    </div>
  );
}

export default function MyWorkPage() {
  const { data, isLoading, isError, error } = useMyWork();
  const { data: staff = [] } = useStaff();
  const [openTask, setOpenTask] = useState<string | null>(null);
  const now = useNow();

  const groups = useMemo(() => {
    const tasks = data?.tasks ?? [];
    const open = tasks.filter((t) => !isTaskClosed(t.status));
    const overdue = open.filter((t) => deadlineState(t, now) === "OVERDUE");
    const blocked = open.filter((t) => t.status === "BLOCKED");
    const review = open.filter((t) => t.status === "REVIEW");
    const soon = open.filter(
      (t) => !overdue.includes(t) && !blocked.includes(t) && !review.includes(t) && t.due_date && endOfDueDay(t.due_date) - now <= 7 * DAY,
    );
    const rest = open.filter((t) => ![...overdue, ...blocked, ...review, ...soon].includes(t));
    const done = tasks
      .filter((t) => t.status === "DONE" && t.completed_at && now - new Date(t.completed_at).getTime() < 14 * DAY)
      .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
    return { overdue, blocked, review, soon, rest, done };
  }, [data, now]);

  const openTickets = (data?.tickets ?? []).filter((t) => !isTicketClosed(t.status));
  const atRisk = openTickets.filter((t) => {
    const c = ticketSla(t, now).resolve;
    return c.phase === "AT_RISK" || c.phase === "BREACHED";
  });

  const linkedTicketsFor = (task: TaskRow) => {
    const ids = (data?.links ?? []).filter((l) => l.source_id === task.id).map((l) => l.target_id);
    return (data?.linkedTickets ?? []).filter((t) => ids.includes(t.id));
  };
  const name = (id: string | null) => (id ? staff.find((s) => s.id === id)?.name ?? "—" : "—");

  const taskList = ({ title, tasks, empty, hint }: { title: string; tasks: TaskRow[]; empty?: string; hint?: string }) =>
    tasks.length === 0 && !empty ? null : (
      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-gray-900">
            {title} <span className="font-normal text-gray-400">({tasks.length})</span>
          </h2>
          {hint && <p className="text-xs text-gray-500">{hint}</p>}
        </div>
        {tasks.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-gray-400">{empty}</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {tasks.map((t) => {
              const st = deadlineState(t, now);
              const linked = linkedTicketsFor(t);
              return (
                <li key={t.id} className="flex flex-col gap-1.5 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <button onClick={() => setOpenTask(t.id)} className="block truncate text-left text-sm font-medium text-gray-900 hover:text-blue-600">
                      {t.title}
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", taskStatusColor(t.status))}>{taskStatusLabel(t.status)}</span>
                      {st !== "NO_DEADLINE" && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", DEADLINE_COLORS[st])}>{DEADLINE_LABELS[st]}</span>}
                      {t.due_date && <span className="text-[11px] text-gray-500">due {formatDate(t.due_date)}</span>}
                      {t.acceptance_required && t.status !== "DONE" && <span className="text-[11px] text-indigo-600">needs acceptance</span>}
                      {t.status === "BLOCKED" && t.blocked_reason && <span className="text-[11px] text-orange-700">— {t.blocked_reason}</span>}
                    </div>
                  </div>
                  {linked.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {linked.map((k) => (
                        <Link key={k.id} href={`/tickets?ticket=${k.id}`} className="inline-flex items-center gap-1 rounded-full border border-gray-200 px-2 py-0.5 text-[11px] text-gray-700 hover:bg-gray-50">
                          <TicketIcon className="h-3 w-3" />
                          {k.ticket_number}
                          <SlaBadge ticket={k} className="ml-1" />
                        </Link>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">My Work</h1>
          <p className="mt-1 text-sm text-gray-500">Your tasks, tickets, blockers, deadlines and SLA warnings in one place.</p>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-blue-500" /></div>
        ) : isError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(error as Error)?.message ?? "Couldn't load your work."}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Tile label="Overdue" value={groups.overdue.length} icon={AlertTriangle} tone="bg-red-50 text-red-600" />
              <Tile label="Due in 7 days" value={groups.soon.length} icon={CalendarClock} tone="bg-amber-50 text-amber-600" />
              <Tile label="Blocked" value={groups.blocked.length} icon={ClipboardList} tone="bg-orange-50 text-orange-600" />
              <Tile label="To accept" value={data?.toAccept.length ?? 0} icon={ShieldCheck} tone="bg-indigo-50 text-indigo-600" />
              <Tile label="Tickets at SLA risk" value={atRisk.length} icon={TicketIcon} tone="bg-rose-50 text-rose-600" />
            </div>

            {(data?.toAccept.length ?? 0) > 0 && (
              <section className="rounded-xl border border-indigo-200 bg-white shadow-sm">
                <div className="border-b border-indigo-100 px-5 py-3">
                  <h2 className="text-sm font-semibold text-indigo-900">Waiting for your acceptance ({data!.toAccept.length})</h2>
                  <p className="text-xs text-gray-500">Work you assigned that has been submitted. Accept it or return it for rework.</p>
                </div>
                <ul className="divide-y divide-gray-100">
                  {data!.toAccept.map((t) => (
                    <li key={t.id} className="flex items-center justify-between px-5 py-3">
                      <button onClick={() => setOpenTask(t.id)} className="truncate text-left text-sm font-medium text-gray-900 hover:text-blue-600">{t.title}</button>
                      <span className="text-xs text-gray-500">{name(t.assignee_id)} · submitted {t.submitted_at ? formatDate(t.submitted_at) : "—"}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                {taskList({ title: "Overdue", tasks: groups.overdue })}
                {taskList({ title: "Blocked", tasks: groups.blocked, hint: "Documented blockers aren't counted against you; keep the reason up to date." })}
                {taskList({ title: "Submitted, waiting for acceptance", tasks: groups.review })}
                {taskList({ title: "Due in the next 7 days", tasks: groups.soon })}
                {taskList({ title: "Other open tasks", tasks: groups.rest, empty: groups.overdue.length + groups.blocked.length + groups.review.length + groups.soon.length === 0 ? "No open tasks assigned to you." : undefined })}
                {taskList({ title: "Completed in the last 14 days", tasks: groups.done })}
              </div>

              <section className="h-fit rounded-xl border border-gray-200 bg-white shadow-sm">
                <div className="border-b border-gray-100 px-5 py-3">
                  <h2 className="text-sm font-semibold text-gray-900">My tickets ({openTickets.length} open)</h2>
                </div>
                {openTickets.length === 0 ? (
                  <p className="px-5 py-6 text-center text-sm text-gray-400">No open tickets assigned to you.</p>
                ) : (
                  <ul className="divide-y divide-gray-100">
                    {openTickets.map((t) => (
                      <li key={t.id} className="px-5 py-3">
                        <Link href={`/tickets?ticket=${t.id}`} className="block truncate text-sm font-medium text-gray-900 hover:text-blue-600">
                          {t.ticket_number} · {t.subject}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700">{TICKET_STATUS_LABELS[t.status as TicketStatus]}</span>
                          {!t.first_response_at && <SlaBadge ticket={t} which="ack" />}
                          <SlaBadge ticket={t} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {(data?.tickets.length ?? 0) > openTickets.length && (
                  <p className="border-t border-gray-100 px-5 py-2 text-xs text-gray-400">
                    <CheckCircle2 className="mr-1 inline h-3 w-3" />
                    {(data?.tickets.length ?? 0) - openTickets.length} resolved or closed
                  </p>
                )}
              </section>
            </div>
          </>
        )}
      </div>
      {openTask && (
        <TaskDetail
          taskId={openTask}
          onClose={() => setOpenTask(null)}
          onOpen={(type, id) => (type === "task" ? setOpenTask(id) : (window.location.href = `/tickets?ticket=${id}`))}
        />
      )}
    </div>
  );
}
