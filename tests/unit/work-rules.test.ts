import { test } from "node:test";
import assert from "node:assert/strict";
import { deadlineState, outcomeTime, projectHealth, ticketSla } from "@/lib/work";

const now = Date.parse("2026-12-17T12:00:00Z");
const base = { completed_at: null, submitted_at: null, acceptance_required: false, blocker_type: null } as const;

test("deadline states", () => {
  assert.equal(deadlineState({ ...base, status: "TODO", due_date: "2026-12-17T00:00:00+00:00" }, now), "OPEN_ON_SCHEDULE");
  assert.equal(deadlineState({ ...base, status: "IN_PROGRESS", due_date: "2026-12-16" }, now), "OVERDUE");
  assert.equal(deadlineState({ ...base, status: "BLOCKED", blocker_type: "EXTERNAL", due_date: "2026-12-01" }, now), "BLOCKED_EXTERNAL");
  assert.equal(deadlineState({ ...base, status: "CANCELLED", due_date: "2026-12-01" }, now), "CANCELLED");
  assert.equal(deadlineState({ ...base, status: "DONE", due_date: "2026-12-10", completed_at: "2026-12-12T10:00:00Z" }, now), "COMPLETED_LATE");
});

test("acceptance: submitted on time counts as on time even if accepted later", () => {
  const t = { ...base, status: "DONE" as const, acceptance_required: true, due_date: "2026-12-10", submitted_at: "2026-12-10T15:00:00Z", completed_at: "2026-12-13T10:00:00Z" };
  assert.equal(deadlineState(t, now), "COMPLETED_ON_TIME");
  assert.equal(outcomeTime(t), Date.parse("2026-12-10T15:00:00Z"));
});

test("ticket SLA phases", () => {
  const t = { status: "IN_PROGRESS", sla_ack_due_at: "2026-12-17T10:00:00Z", sla_resolve_due_at: "2026-12-17T13:00:00Z", first_response_at: "2026-12-17T09:30:00Z", resolved_at: null, first_resolved_at: null, sla_paused_at: null } as const;
  assert.equal(ticketSla(t, now).ack.phase, "MET");
  assert.equal(ticketSla(t, now).resolve.phase, "AT_RISK");
  assert.equal(ticketSla({ ...t, sla_resolve_due_at: "2026-12-17T11:00:00Z" }, now).resolve.phase, "BREACHED");
  assert.equal(ticketSla({ ...t, status: "WAITING", sla_paused_at: "2026-12-17T11:00:00Z" }, now).resolve.phase, "PAUSED");
  // First resolution counts, so a later reopen doesn't rewrite history.
  assert.equal(ticketSla({ ...t, status: "RESOLVED", resolved_at: "2026-12-17T14:00:00Z", first_resolved_at: "2026-12-17T12:30:00Z" }, now).resolve.phase, "MET");
});

test("project health uses weighted milestones and leaf tasks only", () => {
  const h = projectHealth(
    [{ status: "ACCEPTED", weight: 3, due_date: "2026-12-01" }, { status: "IN_PROGRESS", weight: 1, due_date: "2026-12-30" }, { status: "CANCELLED", weight: 5, due_date: null }],
    [
      { id: "p", parent_id: null, status: "IN_PROGRESS", due_date: null, ...base },
      { id: "c1", parent_id: "p", status: "DONE", due_date: null, ...base, completed_at: "2026-12-01" },
      { id: "c2", parent_id: "p", status: "BLOCKED", due_date: null, ...base, blocker_type: "INTERNAL" },
    ] as never,
    now,
  );
  assert.equal(h.milestoneProgress, 75);
  assert.equal(h.taskProgress, 50);
  assert.equal(h.status, "AT_RISK");
});
