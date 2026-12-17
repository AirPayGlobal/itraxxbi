// Objective KPI facts measured from platform records (spec v2, sections 7 and 21.3–21.5).
//
// Pure, deterministic functions: the server loads source rows plus the append-only work-event
// history, this projects them into per-item facts (with outcome and exclusion reason, for
// drill-through) and aggregated KPI values. Replaying the same inputs always gives the same facts,
// so retries and duplicate events can't multiply credit (events are de-duplicated by id).
//
// Attribution rules:
// - Tasks: leaf deliverables only (a parent with subtasks isn't counted on top of its children).
//   The deadline is the baseline or the latest *approved* revision; changes an assignee made to
//   their own deadline don't move it. Responsibility sits with the owner at the deadline, except
//   that a transfer shortly before the deadline leaves it with the previous owner.
// - Work blocked at its deadline with a documented blocker, cancelled work, work created after the
//   cut-off, and manual exclusions aren't failures; every exclusion keeps its reason code.
// - Pending work that isn't due yet is never scored as late; overdue open work enters the denominator.
// - Tickets count once at the canonical case (merged duplicates are excluded). SLA targets already
//   include documented pause time. Reopen rate only counts cases whose observation window has passed.
// Nothing here looks at message volume, hours online or any surveillance-style signal (spec §20).

import { endOfDueDay, endOfOrgDay, startOfOrgDay } from "@/lib/work";
import type { KpiValues, PlatformMetricKey, PlatformValue, TemplateConfig } from "./types";

export interface TaskRow {
  id: string;
  title?: string;
  status: string;
  priority: string;
  due_date: string | null;
  original_due_date?: string | null;
  completed_at: string | null;
  submitted_at?: string | null;
  acceptance_required?: boolean | null;
  assignee_id: string | null;
  parent_id?: string | null;
  blocker_type?: string | null;
  blocked_since?: string | null;
  created_at: string;
}

export interface TicketRow {
  id: string;
  ticket_number?: string;
  subject?: string;
  status: string;
  priority: string;
  assigned_to_id: string | null;
  created_at: string;
  resolved_at: string | null;
  first_response_at?: string | null;
  first_resolved_at?: string | null;
  sla_ack_due_at?: string | null;
  sla_resolve_due_at?: string | null;
  sla_paused_seconds?: number | null;
  reopened_count?: number | null;
  last_reopened_at?: string | null;
  merged_into_id?: string | null;
}

export interface TicketCommentRow {
  ticket_id: string;
  author_id: string | null;
  is_internal: boolean;
  created_at: string;
}

export interface JobRow {
  id: string;
  job_number?: string;
  title?: string;
  status: string;
  technician_id: string | null;
  scheduled_date: string | null;
  completed_at: string | null;
}

export interface InspectionRow {
  id: string;
  status: string;
  created_by_id: string | null;
  created_at: string;
}

export interface WorkEventInput {
  id: string;
  source_type: string;
  source_id: string;
  event_type: string;
  occurred_at: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
}

export interface Exclusion {
  entity: "task" | "ticket" | "job" | "inspection";
  entity_id: string;
  reason_code: string;
}

export interface MetricInputs {
  /** First day of the period (YYYY-MM-DD, inclusive, Africa/Windhoek). */
  periodStart: string;
  /** Last day of the period (YYYY-MM-DD, inclusive). */
  cutoff: string;
  /** Calculation time (ms). Work due after this isn't due yet. Defaults to the end of the cut-off day. */
  asOf?: number;
  employeeId: string;
  /** The employee's direct reports, for team metrics (managers only). */
  teamIds: string[];
  tasks: TaskRow[];
  tickets: TicketRow[];
  comments: TicketCommentRow[];
  jobs: JobRow[];
  inspections: InspectionRow[];
  events?: WorkEventInput[];
  exclusions: Exclusion[];
  sla: TemplateConfig["sla"];
  taskEffortPoints: TemplateConfig["taskEffortPoints"];
  /** A reassignment this close to the deadline leaves responsibility with the previous owner. */
  lateTransferHours?: number;
  /** Days after first resolution during which a reopen counts against the case. */
  reopenWindowDays?: number;
}

export type FactOutcome =
  | "ON_TIME"
  | "LATE"
  | "OVERDUE"
  | "MET"
  | "MISSED"
  | "FIRST_PASS"
  | "REWORKED"
  | "REOPENED"
  | "NOT_REOPENED"
  | "OPEN_OVERDUE"
  | "EXCLUDED";

/** One source item's contribution to one KPI. Drill-through shows these. */
export interface PerformanceFact {
  metric: PlatformMetricKey;
  sourceType: "task" | "ticket" | "job" | "inspection";
  sourceId: string;
  label: string;
  outcome: FactOutcome;
  /** Weight in the KPI (effort points for tasks, 1 otherwise). */
  weight: number;
  /** For ratio metrics: the measured value for this item. */
  value?: number;
  deadline?: string | null;
  at?: string | null;
  exclusion?: string;
  note?: string;
}

export interface MetricsResult {
  values: KpiValues;
  facts: PerformanceFact[];
}

const HOUR = 3600_000;
const DAY = 86_400_000;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const pct = (num: number, den: number): number | null => (den > 0 ? r4((num / den) * 100) : null);
const t = (s: string | null | undefined) => (s ? new Date(s).getTime() : NaN);
const iso = (ms: number) => (isFinite(ms) ? new Date(ms).toISOString() : null);
const value = (v: number | null, sample: number, detail: string): PlatformValue => ({ value: v, sample, detail });

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---- Event history helpers ----------------------------------------------------------------------

export type EventIndex = Map<string, WorkEventInput[]>;

/** Groups events by item, de-duplicated by id and ordered by occurrence (ties by id) for deterministic replay. */
export function indexEvents(events: WorkEventInput[] = []): EventIndex {
  const seen = new Set<string>();
  const out: EventIndex = new Map();
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const k = `${e.source_type}:${e.source_id}`;
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(e);
  }
  for (const list of out.values()) list.sort((a, b) => t(a.occurred_at) - t(b.occurred_at) || (a.id < b.id ? -1 : 1));
  return out;
}

const ofType = (idx: EventIndex, type: string, id: string, ...kinds: string[]) =>
  (idx.get(`${type}:${id}`) ?? []).filter((e) => kinds.includes(e.event_type));

/** Owner at a moment, replayed from ASSIGNED events; falls back to the current owner. */
export function ownerAt(idx: EventIndex, type: "task" | "ticket", id: string, field: string, current: string | null, at: number): string | null {
  const changes = ofType(idx, type, id, "ASSIGNED");
  if (!changes.length) return current;
  let owner = (changes[0].old_value?.[field] as string | null | undefined) ?? null;
  for (const e of changes) {
    if (t(e.occurred_at) > at) break;
    owner = (e.new_value?.[field] as string | null | undefined) ?? null;
  }
  return owner;
}

/** Owner accountable for a deadline: the owner at the deadline unless the transfer came too late. */
function accountableOwner(idx: EventIndex, type: "task" | "ticket", id: string, field: string, current: string | null, deadline: number, lateMs: number): { owner: string | null; lateTransfer: boolean } {
  const atDeadline = ownerAt(idx, type, id, field, current, deadline);
  const before = ownerAt(idx, type, id, field, current, deadline - lateMs);
  if (before && before !== atDeadline) return { owner: before, lateTransfer: true };
  return { owner: atDeadline, lateTransfer: false };
}

/** The deadline that counts: baseline, moved only by approved revisions. */
export function approvedDeadline(idx: EventIndex, task: TaskRow): string | null {
  const changes = ofType(idx, "task", task.id, "DUE_DATE_CHANGED");
  if (!changes.length) return task.due_date;
  let due = task.original_due_date ?? ((changes[0].old_value?.due_date as string | null | undefined) ?? task.due_date);
  for (const e of changes) if (e.new_value?.approved !== false) due = (e.new_value?.due_date as string | null | undefined) ?? due;
  return due;
}

/** Whether the task was blocked (documented) at a moment. */
function blockedAt(idx: EventIndex, task: TaskRow, at: number): string | null {
  const statuses = (idx.get(`task:${task.id}`) ?? []).filter((e) => e.new_value && "status" in e.new_value && e.event_type !== "DUE_DATE_CHANGED");
  if (statuses.length) {
    let st: string | null = null;
    let type: string | null = null;
    for (const e of statuses) {
      if (t(e.occurred_at) > at) break;
      st = (e.new_value?.status as string) ?? st;
      type = (e.new_value?.blocker_type as string | null) ?? null;
    }
    if (st === "BLOCKED") return type === "EXTERNAL" ? "BLOCKED_EXTERNAL" : "BLOCKED_INTERNAL";
    return null;
  }
  if (task.status === "BLOCKED" && task.blocked_since && t(task.blocked_since) <= at) {
    return task.blocker_type === "EXTERNAL" ? "BLOCKED_EXTERNAL" : "BLOCKED_INTERNAL";
  }
  return null;
}

// ---- Tasks --------------------------------------------------------------------------------------

interface Ctx {
  start: number;
  end: number;
  idx: EventIndex;
  lateMs: number;
  excluded: Map<string, string>;
}

function taskOutcome(x: TaskRow, end: number): number | null {
  if (x.status !== "DONE") return null;
  const submitted = x.acceptance_required && x.submitted_at ? t(x.submitted_at) : NaN;
  const completed = t(x.completed_at);
  const at = isFinite(submitted) && isFinite(completed) ? Math.min(submitted, completed) : isFinite(submitted) ? submitted : completed;
  return isFinite(at) && at <= end ? at : null;
}

function taskMetrics(inputs: MetricInputs, ctx: Ctx, subjects: Set<string>, team: boolean) {
  const pts = (p: string) => (inputs.taskEffortPoints as unknown as Record<string, number>)[p] ?? 1;
  const parents = new Set(inputs.tasks.map((x) => x.parent_id).filter(Boolean) as string[]);
  const facts: PerformanceFact[] = [];
  const key = (k: string) => (team ? `team_${k}` : k) as PlatformMetricKey;
  let wAll = 0, wOnTime = 0, wOverdue = 0, hiAll = 0, hiOnTime = 0, n = 0;

  for (const x of inputs.tasks) {
    if (parents.has(x.id)) continue; // leaf deliverables only
    const due = approvedDeadline(ctx.idx, x);
    if (!due) continue;
    const deadline = endOfDueDay(due);
    if (deadline < ctx.start || deadline > ctx.end) continue; // not due in this period (or not due yet)
    const { owner, lateTransfer } = accountableOwner(ctx.idx, "task", x.id, "assignee_id", x.assignee_id, deadline, ctx.lateMs);
    if (!owner || !subjects.has(owner)) continue;
    const label = x.title ?? x.id;
    const w = pts(x.priority);
    const base = { metric: key("task_on_time_rate"), sourceType: "task" as const, sourceId: x.id, label, weight: w, deadline: iso(deadline), note: lateTransfer ? "Reassigned shortly before the deadline: stays with the previous owner." : undefined };

    const exclusion =
      ctx.excluded.get(`task:${x.id}`) ??
      (x.status === "CANCELLED" ? "CANCELLED" : null) ??
      (t(x.created_at) > ctx.end ? "ASSIGNED_AFTER_CUTOFF" : null) ??
      blockedAt(ctx.idx, x, deadline);
    if (exclusion) {
      facts.push({ ...base, outcome: "EXCLUDED", exclusion });
      continue;
    }
    n++;
    const outcome = taskOutcome(x, ctx.end);
    const onTime = outcome !== null && outcome <= deadline;
    const overdueOpen = outcome === null; // due has passed (deadline <= end) and not done
    wAll += w;
    if (onTime) wOnTime += w;
    if (overdueOpen) wOverdue += w;
    facts.push({ ...base, outcome: onTime ? "ON_TIME" : overdueOpen ? "OVERDUE" : "LATE", at: iso(outcome ?? NaN) });
    if (x.priority === "HIGH" || x.priority === "URGENT") {
      hiAll++;
      if (onTime) hiOnTime++;
      facts.push({ ...base, metric: key("task_high_priority_completion"), weight: 1, outcome: onTime ? "ON_TIME" : overdueOpen ? "OVERDUE" : "LATE", at: iso(outcome ?? NaN) });
    }
  }

  return {
    facts,
    onTime: value(pct(wOnTime, wAll), n, `${wOnTime} of ${wAll} effort points delivered by the agreed deadline (${n} tasks due)`),
    highPriority: value(pct(hiOnTime, hiAll), hiAll, `${hiOnTime} of ${hiAll} high/urgent commitments met by the agreed deadline`),
    overdue: value(pct(wOverdue, wAll), n, `${wOverdue} of ${wAll} effort points still open past the deadline`),
  };
}

/** First-pass acceptance of tasks that needed sign-off: accepted without being returned for rework. */
function taskFirstPass(inputs: MetricInputs, ctx: Ctx, subjects: Set<string>) {
  const facts: PerformanceFact[] = [];
  let first = 0, mature = 0;
  for (const x of inputs.tasks) {
    if (!x.acceptance_required) continue;
    const evs = (ctx.idx.get(`task:${x.id}`) ?? []).filter((e) => ["SUBMITTED", "ACCEPTED", "REWORK_REQUESTED"].includes(e.event_type));
    const submitted = evs.find((e) => e.event_type === "SUBMITTED");
    const decision = evs.find((e) => (e.event_type === "ACCEPTED" || e.event_type === "REWORK_REQUESTED") && t(e.occurred_at) <= ctx.end);
    if (!decision) continue; // not yet reviewed: not mature
    const at = t(decision.occurred_at);
    if (at < ctx.start) continue;
    const owner = ownerAt(ctx.idx, "task", x.id, "assignee_id", x.assignee_id, submitted ? t(submitted.occurred_at) : at);
    if (!owner || !subjects.has(owner)) continue;
    if (ctx.excluded.has(`task:${x.id}`)) continue;
    mature++;
    const ok = decision.event_type === "ACCEPTED";
    if (ok) first++;
    facts.push({ metric: "task_first_pass_rate", sourceType: "task", sourceId: x.id, label: x.title ?? x.id, weight: 1, outcome: ok ? "FIRST_PASS" : "REWORKED", at: decision.occurred_at });
  }
  return { facts, value: value(pct(first, mature), mature, `${first} of ${mature} submitted tasks accepted first time`) };
}

// ---- Tickets ------------------------------------------------------------------------------------

function ticketMetrics(inputs: MetricInputs, ctx: Ctx, subjects: Set<string>, team: boolean) {
  const facts: PerformanceFact[] = [];
  const key = (k: string) => (team ? `team_${k}` : k) as PlatformMetricKey;
  const windowMs = (inputs.reopenWindowDays ?? 14) * DAY;
  const replies = new Map<string, number[]>();
  for (const c of inputs.comments) {
    if (c.is_internal || !c.author_id) continue;
    if (!replies.has(c.ticket_id)) replies.set(c.ticket_id, []);
    replies.get(c.ticket_id)!.push(t(c.created_at));
  }
  const resolveTargetMs = (x: TicketRow) => {
    if (x.sla_resolve_due_at) return t(x.sla_resolve_due_at) - t(x.created_at) - (x.sla_paused_seconds ?? 0) * 1000;
    return ((inputs.sla.resolveHours as unknown as Record<string, number>)[x.priority] ?? inputs.sla.resolveHours.MEDIUM) * HOUR;
  };
  const resolveDue = (x: TicketRow) => (x.sla_resolve_due_at ? t(x.sla_resolve_due_at) : t(x.created_at) + resolveTargetMs(x));
  const ackDue = (x: TicketRow) =>
    x.sla_ack_due_at ? t(x.sla_ack_due_at) : t(x.created_at) + ((inputs.sla.ackHours as unknown as Record<string, number>)[x.priority] ?? inputs.sla.ackHours.MEDIUM) * HOUR;

  let ackMet = 0, ackN = 0, resMet = 0, resN = 0, ftN = 0, ftMet = 0, reN = 0, reopened = 0, aged = 0, openN = 0;
  const ratios: number[] = [];

  for (const x of inputs.tickets) {
    const label = x.ticket_number ? `${x.ticket_number}${x.subject ? ` · ${x.subject}` : ""}` : x.id;
    const created = t(x.created_at);
    if (created > ctx.end) continue;
    const excluded = ctx.excluded.get(`ticket:${x.id}`) ?? (x.merged_into_id ? "DUPLICATE" : null);
    const firstResolved = t(x.first_resolved_at ?? x.resolved_at);
    const resolved = isFinite(firstResolved) && firstResolved <= ctx.end ? firstResolved : NaN;

    // Acknowledgement: cases created in the period whose response decision is due or happened.
    if (created >= ctx.start) {
      const due = ackDue(x);
      const resp = t(x.first_response_at);
      const responded = isFinite(resp) && resp <= ctx.end;
      if (responded || due <= ctx.end) {
        const owner = accountableOwner(ctx.idx, "ticket", x.id, "assigned_to_id", x.assigned_to_id, responded ? Math.min(resp, due) : due, ctx.lateMs).owner;
        if (owner && subjects.has(owner)) {
          const base = { metric: key("ticket_sla_ack_rate"), sourceType: "ticket" as const, sourceId: x.id, label, weight: 1, deadline: iso(due) };
          if (excluded) facts.push({ ...base, outcome: "EXCLUDED", exclusion: excluded });
          else {
            ackN++;
            const met = responded && resp <= due;
            if (met) ackMet++;
            facts.push({ ...base, outcome: met ? "MET" : "MISSED", at: iso(resp) });
          }
        }
      }
    }

    // Resolution: cases whose resolution happened in the period, or whose target passed in it.
    const due = resolveDue(x);
    const decided = isFinite(resolved) ? resolved : x.status === "WAITING" ? NaN : due <= ctx.end ? due : NaN;
    if (isFinite(decided) && decided >= ctx.start) {
      const owner = accountableOwner(ctx.idx, "ticket", x.id, "assigned_to_id", x.assigned_to_id, Math.min(decided, due), ctx.lateMs).owner;
      if (owner && subjects.has(owner)) {
        const base = { sourceType: "ticket" as const, sourceId: x.id, label, weight: 1 };
        if (excluded) facts.push({ ...base, metric: key("ticket_sla_resolution_rate"), outcome: "EXCLUDED", exclusion: excluded, deadline: iso(due) });
        else {
          resN++;
          const met = isFinite(resolved) && resolved <= due;
          if (met) resMet++;
          facts.push({ ...base, metric: key("ticket_sla_resolution_rate"), outcome: met ? "MET" : "MISSED", deadline: iso(due), at: iso(resolved) });
          if (isFinite(resolved)) {
            const target = resolveTargetMs(x);
            const active = resolved - created - (x.sla_paused_seconds ?? 0) * 1000;
            if (target > 0) {
              const ratio = r4(Math.max(0, active) / target);
              ratios.push(ratio);
              facts.push({ ...base, metric: key("ticket_resolution_time_ratio"), outcome: ratio <= 1 ? "MET" : "MISSED", value: ratio, at: iso(resolved) });
            }
            const touches = (replies.get(x.id) ?? []).filter((r) => r <= resolved).length;
            const ft = touches <= 1 && !(x.reopened_count ?? 0);
            ftN++;
            if (ft) ftMet++;
            facts.push({ ...base, metric: key("ticket_first_touch_rate"), outcome: ft ? "MET" : "MISSED", at: iso(resolved), note: `${touches} customer-facing repl${touches === 1 ? "y" : "ies"}` });

            // Reopen within the observation window, counted only once the window has matured.
            const reopenEv = ofType(ctx.idx, "ticket", x.id, "REOPENED")[0];
            const reopenAt = reopenEv ? t(reopenEv.occurred_at) : t(x.last_reopened_at);
            const reopenedInWindow = isFinite(reopenAt) && reopenAt - resolved <= windowMs && reopenAt <= ctx.end;
            if (reopenedInWindow || resolved + windowMs <= ctx.end) {
              reN++;
              if (reopenedInWindow) reopened++;
              facts.push({ ...base, metric: key("ticket_reopen_rate"), outcome: reopenedInWindow ? "REOPENED" : "NOT_REOPENED", at: iso(reopenedInWindow ? reopenAt : resolved) });
            }
          }
        }
      }
    }

    // Aged backlog: canonical open cases past their resolution target at the end of the period.
    const openAtEnd = !isFinite(resolved) || (x.status === "REOPENED" && t(x.last_reopened_at) <= ctx.end);
    if (!excluded && openAtEnd && x.status !== "CLOSED" && x.status !== "RESOLVED") {
      const owner = ownerAt(ctx.idx, "ticket", x.id, "assigned_to_id", x.assigned_to_id, ctx.end);
      if (owner && subjects.has(owner)) {
        openN++;
        if (x.status !== "WAITING" && due < ctx.end) {
          aged++;
          facts.push({ metric: key("ticket_aged_backlog"), sourceType: "ticket", sourceId: x.id, label, weight: 1, outcome: "OPEN_OVERDUE", deadline: iso(due) });
        }
      }
    }
  }

  const med = median(ratios);
  return {
    facts,
    ack: value(pct(ackMet, ackN), ackN, `${ackMet} of ${ackN} cases got a first response within target`),
    resolution: value(pct(resMet, resN), resN, `${resMet} of ${resN} cases resolved within target`),
    ratio: value(med === null ? null : r4(med), ratios.length, `median active resolution time over ${ratios.length} cases (1.0 = on target)`),
    firstTouch: value(pct(ftMet, ftN), ftN, `${ftMet} of ${ftN} resolved with at most one reply and never reopened`),
    reopen: value(pct(reopened, reN), reN, `${reopened} of ${reN} resolved cases reopened within ${inputs.reopenWindowDays ?? 14} days`),
    backlog: value(aged, openN, `${aged} of ${openN} open cases past their resolution target`),
  };
}

// ---- Job cards and inspections ------------------------------------------------------------------

function jobMetrics(inputs: MetricInputs, ctx: Ctx, subjects: Set<string>) {
  const facts: PerformanceFact[] = [];
  let n = 0, onTime = 0;
  for (const x of inputs.jobs) {
    if (!x.technician_id || !subjects.has(x.technician_id) || !x.scheduled_date) continue;
    const deadline = endOfOrgDay(x.scheduled_date.slice(0, 10));
    if (deadline < ctx.start || deadline > ctx.end) continue;
    const label = x.job_number ? `${x.job_number}${x.title ? ` · ${x.title}` : ""}` : x.id;
    const excl = ctx.excluded.get(`job:${x.id}`) ?? (x.status === "CANCELLED" ? "CANCELLED" : null);
    if (excl) {
      facts.push({ metric: "job_on_time_rate", sourceType: "job", sourceId: x.id, label, weight: 1, outcome: "EXCLUDED", exclusion: excl, deadline: iso(deadline) });
      continue;
    }
    n++;
    const done = t(x.completed_at);
    const ok = isFinite(done) && done <= deadline;
    if (ok) onTime++;
    facts.push({ metric: "job_on_time_rate", sourceType: "job", sourceId: x.id, label, weight: 1, outcome: ok ? "ON_TIME" : isFinite(done) && done <= ctx.end ? "LATE" : "OVERDUE", deadline: iso(deadline), at: iso(done) });
  }
  return { facts, value: value(pct(onTime, n), n, `${onTime} of ${n} scheduled jobs completed on the day`) };
}

function inspectionMetrics(inputs: MetricInputs, ctx: Ctx, subjects: Set<string>) {
  const facts: PerformanceFact[] = [];
  let n = 0, ok = 0;
  for (const x of inputs.inspections) {
    if (!x.created_by_id || !subjects.has(x.created_by_id)) continue;
    const at = t(x.created_at);
    if (at < ctx.start || at > ctx.end || (x.status !== "APPROVED" && x.status !== "REJECTED")) continue;
    if (ctx.excluded.has(`inspection:${x.id}`)) continue;
    n++;
    if (x.status === "APPROVED") ok++;
    facts.push({ metric: "inspection_first_pass_rate", sourceType: "inspection", sourceId: x.id, label: `Inspection ${x.id.slice(0, 8)}`, weight: 1, outcome: x.status === "APPROVED" ? "FIRST_PASS" : "REWORKED", at: x.created_at });
  }
  return { facts, value: value(pct(ok, n), n, `${ok} of ${n} inspections approved`) };
}

// ---- Entry point --------------------------------------------------------------------------------

/** Every platform KPI value for one employee over the period, with per-item facts for drill-through. */
export function computeMetrics(inputs: MetricInputs): MetricsResult {
  const start = startOfOrgDay(inputs.periodStart);
  const end = Math.min(endOfOrgDay(inputs.cutoff), inputs.asOf ?? Infinity);
  const ctx: Ctx = {
    start,
    end,
    idx: indexEvents(inputs.events),
    lateMs: (inputs.lateTransferHours ?? 24) * HOUR,
    excluded: new Map(inputs.exclusions.map((e) => [`${e.entity}:${e.entity_id}`, e.reason_code])),
  };
  const me = new Set([inputs.employeeId]);
  const team = new Set([inputs.employeeId, ...inputs.teamIds]);
  const tasks = taskMetrics(inputs, ctx, me, false);
  const firstPass = taskFirstPass(inputs, ctx, me);
  const tickets = ticketMetrics(inputs, ctx, me, false);
  const jobs = jobMetrics(inputs, ctx, me);
  const insp = inspectionMetrics(inputs, ctx, me);
  const hasTeam = inputs.teamIds.length > 0;
  const teamTasks = hasTeam ? taskMetrics(inputs, ctx, team, true) : null;
  const teamTickets = hasTeam ? ticketMetrics(inputs, ctx, team, true) : null;
  const none = value(null, 0, "No direct reports are set up.");

  const values: KpiValues = {
    task_on_time_rate: tasks.onTime,
    task_high_priority_completion: tasks.highPriority,
    task_overdue_burden: tasks.overdue,
    task_first_pass_rate: firstPass.value,
    ticket_sla_ack_rate: tickets.ack,
    ticket_sla_resolution_rate: tickets.resolution,
    ticket_resolution_time_ratio: tickets.ratio,
    ticket_first_touch_rate: tickets.firstTouch,
    ticket_reopen_rate: tickets.reopen,
    ticket_aged_backlog: tickets.backlog,
    job_on_time_rate: jobs.value,
    inspection_first_pass_rate: insp.value,
    team_task_on_time_rate: teamTasks?.onTime ?? none,
    team_task_high_priority_completion: teamTasks?.highPriority ?? none,
    team_task_overdue_burden: teamTasks?.overdue ?? none,
    team_ticket_sla_resolution_rate: teamTickets?.resolution ?? none,
    team_ticket_reopen_rate: teamTickets?.reopen ?? none,
    team_ticket_aged_backlog: teamTickets?.backlog ?? none,
  };
  const facts = [
    ...tasks.facts, ...firstPass.facts, ...tickets.facts, ...jobs.facts, ...insp.facts,
    ...(teamTasks?.facts ?? []), ...(teamTickets?.facts ?? []),
  ];
  return { values, facts };
}

/** Backwards-compatible wrapper: KPI values only. */
export function computePlatformMetrics(inputs: MetricInputs): KpiValues {
  return computeMetrics(inputs).values;
}
