import { test } from "node:test";
import assert from "node:assert/strict";
import { CALCULATION_VERSION, INDIVIDUAL_TEMPLATE } from "@/lib/performance/defaults";
import {
  buildReviewView,
  computeReviewScore,
  goalsInScope,
  progressStatus,
  reviewAccess,
  reviewerWarnings,
  type AssignmentRecord,
  type GoalRecord,
  type ReviewRecord,
  type ReviewStatus,
} from "@/lib/performance/workflow";
import type { Competency, MetricDef, RaterSource, ReviewConfig } from "@/lib/performance/types";

const anchors = ["1", "2", "3", "4", "5"] as [string, string, string, string, string];
const comp = (key: string, weight: number): Competency => ({ key, name: key, definition: key, weight, sources: ["MANAGER", "PEER", "SELF"], anchors });
const kpi: MetricDef = {
  key: "kpi", name: "kpi", definition: "kpi", weight: 50, type: "MANUAL_RATING", source: "MANUAL", unit: "rating",
  direction: "HIGHER_IS_BETTER", minSample: 0, evidenceRequired: true, calculationVersion: 1,
};
const config: ReviewConfig = {
  ...INDIVIDUAL_TEMPLATE,
  templateCode: "M2M_IC", templateName: "Individual contributor", templateVersion: 1,
  roleProfileCode: null, roleProfileName: null, roleProfileVersion: null, roleFunction: null,
  objectives: [kpi],
  competencies: [comp("a", 20), comp("b", 20)],
  growth: [{ key: "learning", name: "Learning", definition: "", weight: 10 } as ReviewConfig["growth"][number]],
  calculationVersion: CALCULATION_VERSION,
};

function makeReview(status: ReviewStatus, extra: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    id: "r1", cycle_id: "c1", employee_id: "emp", employee_name: "Emp", company: null, department: null, position: null,
    manager_id: "mgr", manager_name: "Mgr", reviewer_id: "mgr", reviewer_name: "Mgr", reviewer_title: null,
    template_code: "M2M_IC", template_version: 1, role_profile_code: null, role_profile_version: null, role_function: null,
    calculation_version: CALCULATION_VERSION, config, period_start: "2027-01-01", period_end: "2027-03-31",
    last_review_date: null, first_review: true, meeting_date: null, status,
    kpi_snapshot: { values: {}, computedAt: "2027-04-01T00:00:00Z" }, kpi_snapshot_at: "2027-04-01T00:00:00Z",
    fallbacks: [], score_result: null, provisional_score: null, calibrated_score: null, final_score: null, final_band: null,
    employee_comments: null, manager_comments: null, agreed_actions: null, disagreements: null, employee_response: null,
    pip_required: null, version: 1, finalised_at: null, locked_at: null, reopened_reason: null, created_at: "2027-01-01", is_demo: false,
    ...extra,
  };
}

let n = 0;
function asg(relationship: RaterSource, reviewer: string, status: AssignmentRecord["status"], a: number | null = 4, b: number | null = 4, extra: Partial<AssignmentRecord> = {}): AssignmentRecord {
  return {
    id: `a${++n}`, review_id: "r1", reviewer_id: reviewer, relationship, status, suggested_by_employee: false, due_at: null, submitted_at: null,
    ratings: { a: { rating: a, comment: "Observed example of behaviour" }, b: { rating: b, comment: "Specific example of observed behaviour" } },
    objective_ratings: relationship === "MANAGER" ? { kpi: { rating: 4, comment: "Evidence: reports" } } : {},
    answers: relationship === "PEER" ? { strengths: "Helpful in handovers" } : {},
    ...extra,
  };
}

const names = new Map([["emp", "Emp"], ["mgr", "Mgr"], ["p1", "Pia"], ["p2", "Paul"], ["p3", "Pat"], ["adm", "Admin"], ["up", "Upline"]]);
const full = () => [asg("SELF", "emp", "SUBMITTED", 5, 5), asg("MANAGER", "mgr", "SUBMITTED", 3, 4), asg("PEER", "p1", "SUBMITTED", 4, 5), asg("PEER", "p2", "SUBMITTED", 5, 4), asg("PEER", "p3", "SUBMITTED", 4, 4)];

test("access: employees see results only after the meeting; peers can't open the review", () => {
  const open = makeReview("AWAITING_CALIBRATION");
  assert.equal(reviewAccess({ id: "emp", role: "STAFF" }, open).canSeeResults, false);
  assert.equal(reviewAccess({ id: "emp", role: "STAFF" }, open).canView, true);
  assert.equal(reviewAccess({ id: "emp", role: "STAFF" }, makeReview("AWAITING_ACKNOWLEDGEMENT")).canSeeResults, true);
  assert.equal(reviewAccess({ id: "p1", role: "STAFF" }, open).canView, false);
  assert.equal(reviewAccess({ id: "mgr", role: "MANAGER" }, open).canSeeResults, true);
  assert.equal(reviewAccess({ id: "mgr", role: "MANAGER" }, open).canCalibrate, false, "managers don't calibrate their own reviews");
  assert.equal(reviewAccess({ id: "up", role: "MANAGER" }, open, ["up"]).canCalibrate, true);
  assert.equal(reviewAccess({ id: "adm", role: "ADMIN" }, open).canCalibrate, true);
  assert.equal(reviewAccess({ id: "emp", role: "ADMIN" }, open).isManager, false, "nobody manages their own review");
  assert.equal(reviewAccess({ id: "adm", role: "ADMIN" }, makeReview("FINALISED")).canReopen, true);
  assert.equal(reviewAccess({ id: "mgr", role: "MANAGER" }, makeReview("FINALISED")).canManageReviewers, false);
});

test("view: employee never gets reviewer names, and no results before release", () => {
  const v = buildReviewView({ review: makeReview("AWAITING_MEETING"), assignments: full(), goals: [], names, viewer: { id: "emp", role: "STAFF" }, uplineIds: [] });
  assert.equal(v.results, null);
  assert.ok(v.reviewers.every((g) => g.people === undefined));
  assert.equal(v.reviewers.find((g) => g.relationship === "PEER")?.submitted, 3);
  const json = JSON.stringify(v);
  for (const name of ["Pia", "Paul", "Pat"]) assert.ok(!json.includes(name), `${name} leaked`);
  assert.ok(!("config" in v.review) && !("kpi_snapshot" in v.review));
});

test("view: anonymous answers carry no reviewer identity, and fewer than 3 peers are suppressed", () => {
  const released = buildReviewView({ review: makeReview("AWAITING_ACKNOWLEDGEMENT"), assignments: full(), goals: [], names, viewer: { id: "emp", role: "STAFF" }, uplineIds: [] });
  assert.ok(released.results);
  const json = JSON.stringify(released.results);
  for (const id of ["p1", "p2", "p3", "Pia", "Paul", "Pat"]) assert.ok(!json.includes(id), `${id} leaked`);
  assert.ok(!json.includes("reviewer_id") && !json.includes("submitted_at"));
  assert.equal(released.results.comparison[0].suppressed.PEER, false);

  const two = full().filter((a) => a.reviewer_id !== "p3");
  const mv = buildReviewView({ review: makeReview("AWAITING_CALIBRATION"), assignments: two, goals: [], names, viewer: { id: "mgr", role: "MANAGER" }, uplineIds: [] });
  assert.ok(mv.results);
  assert.equal(mv.results.comparison[0].ratings.PEER ?? null, null);
  assert.equal(mv.results.comparison[0].suppressed.PEER, true);
  assert.equal(mv.results.comments.filter((c) => c.group.toLowerCase().includes("peer")).length, 0, "sub-threshold peer comments are withheld");
  assert.equal(mv.results.score.finalScore, null, "no final score without enough peers or a fallback");
  // Managers do see who was asked (to chase them), never which answer is whose.
  assert.ok(mv.reviewers.find((g) => g.relationship === "PEER")?.people?.some((p) => p.name === "Pia"));
});

test("progress: open → in progress → awaiting manager → awaiting calibration (after the snapshot)", () => {
  const noSnap = makeReview("OPEN", { kpi_snapshot: null });
  const pending = [asg("SELF", "emp", "PENDING"), asg("MANAGER", "mgr", "PENDING"), asg("PEER", "p1", "PENDING")];
  assert.equal(progressStatus(noSnap, pending), "OPEN");
  assert.equal(progressStatus(noSnap, [{ ...pending[0], status: "SUBMITTED" }, pending[1], pending[2]]), "IN_PROGRESS");
  const othersDone = [{ ...pending[0], status: "SUBMITTED" as const }, pending[1], { ...pending[2], status: "SUBMITTED" as const }];
  assert.equal(progressStatus(noSnap, othersDone), "AWAITING_MANAGER");
  const allDone = othersDone.map((a) => ({ ...a, status: "SUBMITTED" as const }));
  assert.equal(progressStatus(noSnap, allDone), "IN_PROGRESS", "waits for the KPI snapshot");
  assert.equal(progressStatus(makeReview("IN_PROGRESS"), allDone), "AWAITING_CALIBRATION");
  // Removed reviewers don't hold the review up; later statuses are never changed here.
  assert.equal(progressStatus(noSnap, [...othersDone, asg("PEER", "p2", "REMOVED")]), "AWAITING_MANAGER");
  assert.equal(progressStatus(makeReview("AWAITING_MEETING"), pending), "AWAITING_MEETING");
});

const goal = (id: string, due: string, extra: Partial<GoalRecord> = {}): GoalRecord => ({
  id, employee_id: "emp", review_id: "older", prior_goal_id: null, category: "learning", title: id, business_purpose: null, measure: "m", baseline: null,
  target: "t", weight: null, owner_id: "emp", start_date: null, due_date: due, check_in_dates: null, dependencies: null, support_required: null,
  evidence_source: "e", approver_id: "mgr", status: "ACHIEVED", approved_at: null, completion_percentage: 100, actual_result: null,
  evidence_reference: "ref", employee_comment: null, manager_comment: null, variance_reason: null, verified: true, verified_at: null, created_at: "2026-12-01",
  ...extra,
});

test("goals in scope: due in the period, agreed earlier, not drafts", () => {
  const r = makeReview("AWAITING_CALIBRATION");
  const goals = [
    goal("in", "2027-02-01"),
    goal("before", "2026-12-31"),
    goal("after", "2027-04-01"),
    goal("draft", "2027-02-01", { status: "DRAFT" }),
    goal("next", "2027-02-01", { review_id: "r1" }),
    goal("other", "2027-02-01", { employee_id: "x" }),
  ];
  assert.deepEqual(goalsInScope(goals, r).map((g) => g.id), ["in"]);
});

test("score: complete review gets a final score; only verified goals count", () => {
  const r = makeReview("AWAITING_CALIBRATION", { fallbacks: [] });
  const s = computeReviewScore(r, full(), [goal("in", "2027-02-01")]);
  assert.notEqual(s.finalScore, null, s.blockers.join(" "));
  const unverified = computeReviewScore(r, full(), [goal("in", "2027-02-01", { verified: false })]);
  assert.ok(unverified.objective.goalScore === null);
});

test("reviewer warnings: reciprocal peer reviews and heavy load", () => {
  const rows = [{ reviewer_id: "emp", employee_id: "p1", relationship: "PEER", status: "PENDING" }];
  assert.equal(reviewerWarnings("p1", "emp", rows).length, 1);
  assert.equal(reviewerWarnings("p2", "emp", rows).length, 0);
  const load = Array.from({ length: 5 }, (_, i) => ({ reviewer_id: "p2", employee_id: `e${i}`, relationship: "PEER", status: "PENDING" }));
  assert.match(reviewerWarnings("p2", "emp", load)[0], /5 reviews/);
  assert.equal(reviewerWarnings("p2", "emp", load.map((x) => ({ ...x, status: "REMOVED" }))).length, 0);
});
