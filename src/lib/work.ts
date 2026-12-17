// Shared work-management rules: task lifecycle, deadline states, SLA clocks and project health.
// Spec v2 section 21. Pure functions so the UI and the performance engine agree.

import type {
  ProjectMilestoneRow,
  TaskRow,
  TaskStatus,
  TicketRow,
  TicketStatus,
  WorkLinkType,
} from "@/lib/supabase/database.types";

export const TASK_STATUSES: { key: TaskStatus; label: string; meaning: string; color: string; column: string }[] = [
  { key: "BACKLOG", label: "Backlog", meaning: "Not yet committed", color: "bg-slate-100 text-slate-600", column: "border-t-slate-300" },
  { key: "TODO", label: "Ready", meaning: "Committed and ready to start", color: "bg-gray-100 text-gray-700", column: "border-t-gray-400" },
  { key: "IN_PROGRESS", label: "In Progress", meaning: "Being worked on", color: "bg-blue-100 text-blue-700", column: "border-t-blue-500" },
  { key: "BLOCKED", label: "Blocked", meaning: "Waiting on a documented blocker", color: "bg-orange-100 text-orange-700", column: "border-t-orange-500" },
  { key: "REVIEW", label: "In Review", meaning: "Submitted, waiting for acceptance", color: "bg-yellow-100 text-yellow-800", column: "border-t-yellow-500" },
  { key: "REOPENED", label: "Reopened", meaning: "Was done, needs more work", color: "bg-purple-100 text-purple-700", column: "border-t-purple-500" },
  { key: "DONE", label: "Done", meaning: "Accepted / complete", color: "bg-green-100 text-green-700", column: "border-t-green-500" },
  { key: "CANCELLED", label: "Cancelled", meaning: "No longer required", color: "bg-red-100 text-red-700", column: "border-t-red-500" },
];

export const taskStatusLabel = (s: string) => TASK_STATUSES.find((x) => x.key === s)?.label ?? s;
export const taskStatusColor = (s: string) => TASK_STATUSES.find((x) => x.key === s)?.color ?? "bg-gray-100 text-gray-700";

export const CLOSED_TASK: TaskStatus[] = ["DONE", "CANCELLED"];
export const isTaskClosed = (s: string) => s === "DONE" || s === "CANCELLED";
export const isTicketClosed = (s: string) => s === "RESOLVED" || s === "CLOSED";

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In Progress",
  WAITING: "Waiting (SLA paused)",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
  REOPENED: "Reopened",
};

export const LINK_TYPES: Record<WorkLinkType, { out: string; in: string }> = {
  RESOLVES: { out: "Resolves", in: "Resolved by" },
  RELATES_TO: { out: "Relates to", in: "Relates to" },
  BLOCKS: { out: "Blocks", in: "Blocked by" },
  FOLLOW_UP: { out: "Follow-up of", in: "Has follow-up" },
  DUPLICATE_OF: { out: "Duplicate of", in: "Has duplicate" },
};

// ---- Task deadlines (spec 7.1: distinguish every state) ------------------------------------------

export type DeadlineState =
  | "COMPLETED_ON_TIME"
  | "COMPLETED_LATE"
  | "OPEN_ON_SCHEDULE"
  | "OVERDUE"
  | "BLOCKED_INTERNAL"
  | "BLOCKED_EXTERNAL"
  | "CANCELLED"
  | "NO_DEADLINE";

export const DEADLINE_LABELS: Record<DeadlineState, string> = {
  COMPLETED_ON_TIME: "Completed on time",
  COMPLETED_LATE: "Completed late",
  OPEN_ON_SCHEDULE: "On schedule",
  OVERDUE: "Overdue",
  BLOCKED_INTERNAL: "Blocked (internal)",
  BLOCKED_EXTERNAL: "Blocked (external)",
  CANCELLED: "Cancelled",
  NO_DEADLINE: "No deadline",
};

export const DEADLINE_COLORS: Record<DeadlineState, string> = {
  COMPLETED_ON_TIME: "text-green-700 bg-green-50",
  COMPLETED_LATE: "text-amber-700 bg-amber-50",
  OPEN_ON_SCHEDULE: "text-slate-600 bg-slate-50",
  OVERDUE: "text-red-700 bg-red-50",
  BLOCKED_INTERNAL: "text-orange-700 bg-orange-50",
  BLOCKED_EXTERNAL: "text-orange-700 bg-orange-50",
  CANCELLED: "text-slate-500 bg-slate-50",
  NO_DEADLINE: "text-slate-400 bg-slate-50",
};

/** End of the due day, so a task due "on the 5th" is on time all of the 5th. */
/**
 * Organisation time zone for day boundaries and period cut-offs: Africa/Windhoek (UTC+2 all year,
 * no daylight saving since 2017). Timestamps are stored in UTC.
 */
export const ORG_TIME_ZONE = "Africa/Windhoek";
export const ORG_UTC_OFFSET_MS = 2 * 3600_000;

/** Start of a calendar day (YYYY-MM-DD or a date-only timestamp) in the organisation's time zone. */
export function startOfOrgDay(day: string): number {
  const d = new Date(day.length === 10 ? `${day}T00:00:00Z` : day);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ORG_UTC_OFFSET_MS;
}

/** End of a calendar day in the organisation's time zone. */
export function endOfOrgDay(day: string): number {
  return startOfOrgDay(day) + 86_400_000 - 1;
}

/** Deadline instant: a date-only due date means the end of that day (Windhoek); a timestamp is exact. */
export function endOfDueDay(due: string): number {
  if (/T00:00:00(\.000)?(Z|\+00:00)?$/.test(due) || /^\d{4}-\d{2}-\d{2}$/.test(due)) return endOfOrgDay(due.slice(0, 10));
  return new Date(due).getTime();
}

/**
 * When the outcome happened for deadline purposes: submission for acceptance when the work was
 * later accepted (so slow sign-off doesn't count against the assignee), otherwise completion.
 */
export function outcomeTime(task: Pick<TaskRow, "status" | "completed_at" | "submitted_at" | "acceptance_required">): number | null {
  if (task.status !== "DONE") return null;
  const submitted = task.acceptance_required && task.submitted_at ? new Date(task.submitted_at).getTime() : null;
  const completed = task.completed_at ? new Date(task.completed_at).getTime() : null;
  if (submitted !== null && completed !== null) return Math.min(submitted, completed);
  return submitted ?? completed;
}

export function deadlineState(
  task: Pick<TaskRow, "status" | "due_date" | "completed_at" | "submitted_at" | "acceptance_required" | "blocker_type">,
  now = Date.now(),
): DeadlineState {
  if (task.status === "CANCELLED") return "CANCELLED";
  if (task.status === "BLOCKED") return task.blocker_type === "EXTERNAL" ? "BLOCKED_EXTERNAL" : "BLOCKED_INTERNAL";
  if (!task.due_date) return task.status === "DONE" ? "COMPLETED_ON_TIME" : "NO_DEADLINE";
  const due = endOfDueDay(task.due_date);
  if (task.status === "DONE") {
    const at = outcomeTime(task);
    return at === null || at <= due ? "COMPLETED_ON_TIME" : "COMPLETED_LATE";
  }
  return now > due ? "OVERDUE" : "OPEN_ON_SCHEDULE";
}

// ---- SLA clocks ----------------------------------------------------------------------------------

export type SlaPhase = "MET" | "BREACHED" | "RUNNING" | "AT_RISK" | "PAUSED" | "NONE";

export interface SlaClock {
  phase: SlaPhase;
  dueAt: number | null;
  /** Milliseconds left (negative when overdue); null when not running. */
  remainingMs: number | null;
  label: string;
}

function fmtDuration(ms: number): string {
  const abs = Math.abs(ms);
  const m = Math.round(abs / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function clock(dueIso: string | null, doneIso: string | null, paused: boolean, now: number): SlaClock {
  if (!dueIso) return { phase: "NONE", dueAt: null, remainingMs: null, label: "No SLA" };
  const due = new Date(dueIso).getTime();
  if (doneIso) {
    const done = new Date(doneIso).getTime();
    return done <= due
      ? { phase: "MET", dueAt: due, remainingMs: null, label: `Met with ${fmtDuration(due - done)} to spare` }
      : { phase: "BREACHED", dueAt: due, remainingMs: null, label: `Missed by ${fmtDuration(done - due)}` };
  }
  if (paused) return { phase: "PAUSED", dueAt: due, remainingMs: due - now, label: "Paused" };
  const left = due - now;
  if (left < 0) return { phase: "BREACHED", dueAt: due, remainingMs: left, label: `Overdue by ${fmtDuration(left)}` };
  return { phase: left < 3600_000 * 2 ? "AT_RISK" : "RUNNING", dueAt: due, remainingMs: left, label: `${fmtDuration(left)} left` };
}

export function ticketSla(
  t: Pick<TicketRow, "status" | "sla_ack_due_at" | "sla_resolve_due_at" | "first_response_at" | "resolved_at" | "first_resolved_at" | "sla_paused_at">,
  now = Date.now(),
) {
  const paused = t.status === "WAITING";
  // While paused, the due time keeps moving out; show it as of now.
  const shift = paused && t.sla_paused_at ? now - new Date(t.sla_paused_at).getTime() : 0;
  const shifted = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + shift).toISOString() : null);
  return {
    ack: clock(t.first_response_at ? t.sla_ack_due_at : shifted(t.sla_ack_due_at), t.first_response_at, paused, now),
    resolve: clock(shifted(t.sla_resolve_due_at), t.first_resolved_at ?? t.resolved_at, paused, now),
  };
}

export const SLA_COLORS: Record<SlaPhase, string> = {
  MET: "bg-green-100 text-green-700",
  BREACHED: "bg-red-100 text-red-700",
  RUNNING: "bg-blue-50 text-blue-700",
  AT_RISK: "bg-amber-100 text-amber-800",
  PAUSED: "bg-slate-100 text-slate-600",
  NONE: "bg-slate-50 text-slate-400",
};

// ---- Project health ------------------------------------------------------------------------------

export interface ProjectHealth {
  /** Weighted milestone progress (accepted weight / eligible weight), 0–100; null without milestones. */
  milestoneProgress: number | null;
  /** Leaf-task progress (done leaf tasks / eligible leaf tasks), 0–100; parents are never double-counted. */
  taskProgress: number | null;
  overdueMilestones: number;
  overdueTasks: number;
  blockedTasks: number;
  status: "ON_TRACK" | "AT_RISK" | "OFF_TRACK" | "NOT_STARTED";
}

export function projectHealth(
  milestones: Pick<ProjectMilestoneRow, "status" | "weight" | "due_date">[],
  tasks: Pick<TaskRow, "id" | "parent_id" | "status" | "due_date" | "completed_at" | "submitted_at" | "acceptance_required" | "blocker_type">[],
  now = Date.now(),
): ProjectHealth {
  const ms = milestones.filter((m) => m.status !== "CANCELLED");
  const msW = ms.reduce((s, m) => s + Number(m.weight || 0), 0);
  const msDone = ms.filter((m) => m.status === "ACCEPTED").reduce((s, m) => s + Number(m.weight || 0), 0);
  const overdueMilestones = ms.filter((m) => m.status !== "ACCEPTED" && m.due_date && endOfDueDay(m.due_date) < now).length;

  const parents = new Set(tasks.map((t) => t.parent_id).filter(Boolean) as string[]);
  const leaves = tasks.filter((t) => !parents.has(t.id) && t.status !== "CANCELLED");
  const doneLeaves = leaves.filter((t) => t.status === "DONE").length;
  const overdueTasks = leaves.filter((t) => deadlineState(t, now) === "OVERDUE").length;
  const blockedTasks = leaves.filter((t) => t.status === "BLOCKED").length;

  const milestoneProgress = msW > 0 ? Math.round((msDone / msW) * 1000) / 10 : null;
  const taskProgress = leaves.length ? Math.round((doneLeaves / leaves.length) * 1000) / 10 : null;
  const progress = milestoneProgress ?? taskProgress;

  let status: ProjectHealth["status"] = "ON_TRACK";
  if (progress === null || (progress === 0 && overdueTasks === 0 && overdueMilestones === 0)) status = "NOT_STARTED";
  if (overdueMilestones > 0 || overdueTasks >= 3) status = "OFF_TRACK";
  else if (overdueTasks > 0 || blockedTasks > 0) status = "AT_RISK";
  return { milestoneProgress, taskProgress, overdueMilestones, overdueTasks, blockedTasks, status };
}

export const HEALTH_LABELS: Record<ProjectHealth["status"], { label: string; color: string }> = {
  ON_TRACK: { label: "On track", color: "bg-green-100 text-green-700" },
  AT_RISK: { label: "At risk", color: "bg-amber-100 text-amber-800" },
  OFF_TRACK: { label: "Off track", color: "bg-red-100 text-red-700" },
  NOT_STARTED: { label: "Not started", color: "bg-slate-100 text-slate-600" },
};

// ---- Event wording -------------------------------------------------------------------------------

export function describeEvent(e: { event_type: string; new_value: Record<string, unknown> | null; old_value: Record<string, unknown> | null; reason: string | null }): string {
  const nv = e.new_value ?? {};
  const ov = e.old_value ?? {};
  const s = (v: unknown) => (v === null || v === undefined || v === "" ? "none" : String(v));
  switch (e.event_type) {
    case "CREATED": return nv.backfilled ? "Created (history before this point wasn't recorded)" : "Created";
    case "ASSIGNED": return "Owner changed";
    case "DUE_DATE_CHANGED": {
      const d = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "none");
      const from = d(ov.due_date ?? ov.scheduled_date);
      const to = d(nv.due_date ?? nv.scheduled_date);
      return `Deadline ${from} → ${to}${nv.approved === false ? " (not approved: set by the assignee)" : ""}`;
    }
    case "PRIORITY_CHANGED": return `Priority ${s(ov.priority)} → ${s(nv.priority)}`;
    case "BLOCKED": return `Blocked (${String(nv.blocker_type ?? "").toLowerCase() || "unspecified"})`;
    case "UNBLOCKED": return "Unblocked";
    case "SUBMITTED": return "Submitted for acceptance";
    case "ACCEPTED": return "Accepted";
    case "COMPLETED": return "Completed";
    case "CANCELLED": return "Cancelled";
    case "REOPENED": return "Reopened";
    case "REWORK_REQUESTED": return "Returned for rework";
    case "STATUS_CHANGED": return `Status ${s(ov.status).replace(/_/g, " ").toLowerCase()} → ${s(nv.status).replace(/_/g, " ").toLowerCase()}`;
    case "FIRST_RESPONSE": return nv.within_sla === false ? "First response (after the SLA target)" : "First response";
    case "SLA_PAUSED": return "SLA paused";
    case "SLA_RESUMED": return "SLA resumed";
    case "RESOLVED": return "Resolved";
    case "CLOSED": return "Closed";
    case "MERGED": return "Merged into another ticket";
    case "READY_FOR_RESOLUTION": return "All required work done — ready for resolution";
    case "LINKED_WORK_UPDATED": return `Linked task "${s(nv.title)}" is now ${s(nv.status).replace(/_/g, " ").toLowerCase()}`;
    case "LINK_ADDED": return `Linked to a ${s(nv.other_type)}`;
    case "LINK_REMOVED": return `Unlinked from a ${s(nv.other_type)}`;
    case "LINK_CHANGED": return nv.required_for_resolution ? "Link marked required for resolution" : "Link marked not required";
    case "ACCEPTANCE_RULE_CHANGED": return nv.acceptance_required ? "Acceptance now required" : "Acceptance no longer required";
    case "QA_RESULT": return `Inspection ${s(nv.status).toLowerCase()}`;
    case "DELETED": return "Deleted";
    default: return e.event_type.replace(/_/g, " ").toLowerCase();
  }
}
