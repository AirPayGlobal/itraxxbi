import { test } from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, type MetricInputs, type TaskRow, type TicketRow, type WorkEventInput } from "@/lib/performance/metrics";
import { INDIVIDUAL_TEMPLATE } from "@/lib/performance/defaults";

const ME = "me";
const OTHER = "other";
const base = (over: Partial<MetricInputs> = {}): MetricInputs => ({
  periodStart: "2026-10-01",
  cutoff: "2026-12-31",
  employeeId: ME,
  teamIds: [],
  tasks: [],
  tickets: [],
  comments: [],
  jobs: [],
  inspections: [],
  events: [],
  exclusions: [],
  sla: INDIVIDUAL_TEMPLATE.sla,
  taskEffortPoints: INDIVIDUAL_TEMPLATE.taskEffortPoints,
  ...over,
});
const task = (over: Partial<TaskRow>): TaskRow => ({
  id: "t1", title: "Task", status: "TODO", priority: "MEDIUM", due_date: "2026-11-10", original_due_date: "2026-11-10",
  completed_at: null, submitted_at: null, acceptance_required: false, assignee_id: ME, parent_id: null,
  blocker_type: null, blocked_since: null, created_at: "2026-11-01T08:00:00Z", ...over,
});
let n = 0;
const ev = (source_id: string, event_type: string, occurred_at: string, old_value: Record<string, unknown> | null, new_value: Record<string, unknown> | null, source_type = "task"): WorkEventInput => ({
  id: `e${++n}`, source_type, source_id, event_type, occurred_at, old_value, new_value,
});

test("pending work that isn't due yet is not scored; once the deadline passes it is overdue without any event", () => {
  const tasks = [task({ due_date: "2026-11-20", original_due_date: "2026-11-20" })];
  const before = computeMetrics(base({ tasks, asOf: Date.parse("2026-11-15T10:00:00Z") }));
  assert.equal(before.values.task_on_time_rate!.sample, 0);
  assert.equal(before.values.task_on_time_rate!.value, null);
  const after = computeMetrics(base({ tasks, asOf: Date.parse("2026-11-21T10:00:00Z") }));
  assert.equal(after.values.task_on_time_rate!.value, 0);
  assert.equal(after.values.task_overdue_burden!.value, 100);
  assert.equal(after.facts.find((f) => f.metric === "task_on_time_rate")!.outcome, "OVERDUE");
});

test("deadline is end of day in Windhoek (UTC+2)", () => {
  const onTime = task({ status: "DONE", completed_at: "2026-11-10T21:30:00Z" }); // 23:30 Windhoek
  const late = task({ id: "t2", status: "DONE", completed_at: "2026-11-10T22:30:00Z" }); // 00:30 next day
  const res = computeMetrics(base({ tasks: [onTime, late] }));
  assert.equal(res.values.task_on_time_rate!.value, 50);
});

test("acceptance: submission time counts, not slow sign-off", () => {
  const t1 = task({ status: "DONE", acceptance_required: true, submitted_at: "2026-11-09T10:00:00Z", completed_at: "2026-11-14T10:00:00Z" });
  assert.equal(computeMetrics(base({ tasks: [t1] })).values.task_on_time_rate!.value, 100);
});

test("only approved deadline changes move the deadline; the original stays visible", () => {
  const self = task({ due_date: "2026-11-30", status: "DONE", completed_at: "2026-11-20T10:00:00Z" });
  const events = [ev("t1", "DUE_DATE_CHANGED", "2026-11-08T10:00:00Z", { due_date: "2026-11-10" }, { due_date: "2026-11-30", original_due_date: "2026-11-10", approved: false })];
  const res = computeMetrics(base({ tasks: [self], events }));
  assert.equal(res.values.task_on_time_rate!.value, 0, "assignee's own extension is ignored");
  assert.match(res.facts[0].deadline!, /^2026-11-10/);
  const approved = [{ ...events[0], new_value: { ...events[0].new_value, approved: true } }];
  assert.equal(computeMetrics(base({ tasks: [self], events: approved })).values.task_on_time_rate!.value, 100);
});

test("reassignment: owner at the deadline is accountable, but a late transfer stays with the previous owner", () => {
  const t1 = task({ assignee_id: OTHER });
  const early = [ev("t1", "ASSIGNED", "2026-11-03T10:00:00Z", { assignee_id: ME }, { assignee_id: OTHER })];
  assert.equal(computeMetrics(base({ tasks: [t1], events: early })).values.task_on_time_rate!.sample, 0, "handed over in good time");
  const late = [ev("t1", "ASSIGNED", "2026-11-10T18:00:00Z", { assignee_id: ME }, { assignee_id: OTHER })];
  const res = computeMetrics(base({ tasks: [t1], events: late }));
  assert.equal(res.values.task_on_time_rate!.sample, 1, "dumped hours before the deadline");
  assert.ok(res.facts[0].note?.includes("Reassigned"));
});

test("work blocked at its deadline, cancelled, or manually excluded is not a failure and keeps a reason", () => {
  const blocked = task({ id: "b" });
  const cancelled = task({ id: "c", status: "CANCELLED" });
  const excluded = task({ id: "x" });
  const events = [ev("b", "BLOCKED", "2026-11-05T10:00:00Z", { status: "IN_PROGRESS" }, { status: "BLOCKED", blocker_type: "EXTERNAL" })];
  const res = computeMetrics(base({ tasks: [blocked, cancelled, excluded], events, exclusions: [{ entity: "task", entity_id: "x", reason_code: "DUPLICATE" }] }));
  assert.equal(res.values.task_on_time_rate!.sample, 0);
  const reasons = Object.fromEntries(res.facts.map((f) => [f.sourceId, f.exclusion]));
  assert.deepEqual(reasons, { b: "BLOCKED_EXTERNAL", c: "CANCELLED", x: "DUPLICATE" });
});

test("leaf deliverables only: a parent isn't counted on top of its subtasks", () => {
  const parent = task({ id: "p", status: "DONE", completed_at: "2026-11-09T10:00:00Z" });
  const child = task({ id: "c", parent_id: "p" });
  const res = computeMetrics(base({ tasks: [parent, child] }));
  assert.equal(res.values.task_on_time_rate!.sample, 1);
  assert.equal(res.facts[0].sourceId, "c");
});

test("replaying duplicate and out-of-order events gives identical facts and values", () => {
  const t1 = task({ assignee_id: OTHER });
  const events = [
    ev("t1", "ASSIGNED", "2026-11-02T10:00:00Z", { assignee_id: null }, { assignee_id: ME }),
    ev("t1", "ASSIGNED", "2026-11-04T10:00:00Z", { assignee_id: ME }, { assignee_id: OTHER }),
  ];
  const a = computeMetrics(base({ tasks: [t1], events, employeeId: OTHER }));
  const b = computeMetrics(base({ tasks: [t1], events: [events[1], events[0], events[1], events[0]], employeeId: OTHER }));
  assert.deepEqual(a, b);
  assert.equal(a.values.task_on_time_rate!.sample, 1);
});

const ticket = (over: Partial<TicketRow>): TicketRow => ({
  id: "k1", ticket_number: "TKT-1", subject: "Tracker offline", status: "OPEN", priority: "HIGH", assigned_to_id: ME,
  created_at: "2026-11-01T08:00:00Z", resolved_at: null, first_response_at: null, first_resolved_at: null,
  sla_ack_due_at: "2026-11-01T12:00:00Z", sla_resolve_due_at: "2026-11-02T08:00:00Z", sla_paused_seconds: 0,
  reopened_count: 0, last_reopened_at: null, merged_into_id: null, ...over,
});

test("tickets: SLA met/missed, merged duplicates excluded, pending cases not counted early", () => {
  const met = ticket({ status: "RESOLVED", first_response_at: "2026-11-01T09:00:00Z", resolved_at: "2026-11-01T20:00:00Z", first_resolved_at: "2026-11-01T20:00:00Z" });
  const merged = ticket({ id: "k2", status: "CLOSED", merged_into_id: "k1" });
  const pending = ticket({ id: "k3", created_at: "2026-12-30T20:00:00Z", sla_ack_due_at: "2027-01-01T00:00:00Z", sla_resolve_due_at: "2027-01-01T20:00:00Z" });
  const res = computeMetrics(base({ tickets: [met, merged, pending] }));
  assert.equal(res.values.ticket_sla_ack_rate!.value, 100);
  assert.equal(res.values.ticket_sla_ack_rate!.sample, 1);
  assert.equal(res.values.ticket_sla_resolution_rate!.value, 100);
  assert.equal(res.values.ticket_sla_resolution_rate!.sample, 1);
  assert.equal(res.facts.find((f) => f.sourceId === "k2")?.exclusion, "DUPLICATE");
  assert.equal(res.values.ticket_resolution_time_ratio!.value, 0.5);
});

test("tickets: waiting on the customer isn't counted as a breach while paused", () => {
  const waiting = ticket({ status: "WAITING", sla_resolve_due_at: "2026-11-02T08:00:00Z" });
  const res = computeMetrics(base({ tickets: [waiting] }));
  assert.equal(res.values.ticket_sla_resolution_rate!.sample, 0);
  assert.equal(res.values.ticket_aged_backlog!.value, 0);
});

test("tickets: reopen counts only within the observation window, once it has matured", () => {
  const resolved = { status: "RESOLVED", resolved_at: "2026-12-25T10:00:00Z", first_resolved_at: "2026-12-25T10:00:00Z", created_at: "2026-12-24T08:00:00Z", sla_resolve_due_at: "2026-12-26T08:00:00Z" };
  const immature = ticket(resolved);
  assert.equal(computeMetrics(base({ tickets: [immature] })).values.ticket_reopen_rate!.sample, 0);
  const reopened = ticket({ ...resolved, id: "k9", status: "REOPENED", reopened_count: 1, last_reopened_at: "2026-12-28T10:00:00Z" });
  const res = computeMetrics(base({ tickets: [reopened] }));
  assert.equal(res.values.ticket_reopen_rate!.value, 100);
  assert.equal(res.values.ticket_first_touch_rate!.value, 0);
});

test("task first-pass acceptance counts rework", () => {
  const a = task({ id: "a", acceptance_required: true });
  const b = task({ id: "b", acceptance_required: true });
  const events = [
    ev("a", "SUBMITTED", "2026-11-05T10:00:00Z", null, { status: "REVIEW" }),
    ev("a", "ACCEPTED", "2026-11-06T10:00:00Z", null, { status: "DONE" }),
    ev("b", "SUBMITTED", "2026-11-05T10:00:00Z", null, { status: "REVIEW" }),
    ev("b", "REWORK_REQUESTED", "2026-11-06T10:00:00Z", null, { status: "IN_PROGRESS" }),
  ];
  assert.equal(computeMetrics(base({ tasks: [a, b], events })).values.task_first_pass_rate!.value, 50);
});
