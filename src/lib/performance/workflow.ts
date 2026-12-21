// Review workflow rules (spec v2 sections 9, 12, 13, 16): pure functions shared by the server
// routes and tests. Nothing here talks to the database.
//
// Anonymity: individual peer and direct-report answers never leave the server. The review view
// built here carries only protected aggregates (suppressed below the threshold), comments and
// answers from groups that meet the threshold in a fixed non-chronological order, and for the
// employee only per-relationship counts, never reviewer names or timestamps.

import { ACKNOWLEDGEMENT_TEXT } from "./defaults";
import { aggregateResponses, finalScore, round4, scoreReview, type ScoreResult } from "./scoring";
import type { ApprovedFallback, GoalScoreInput, GoalStatus, KpiValues, RaterSource, RatingEntry, ResponseInput, ReviewConfig } from "./types";

export type ReviewStatus =
  | "DRAFT" | "CONFIGURED" | "OPEN" | "IN_PROGRESS" | "AWAITING_MANAGER" | "AWAITING_CALIBRATION"
  | "AWAITING_MEETING" | "AWAITING_ACKNOWLEDGEMENT" | "FINALISED" | "LOCKED" | "REOPENED";

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  DRAFT: "Draft",
  CONFIGURED: "Ready to open",
  OPEN: "Open",
  IN_PROGRESS: "Collecting feedback",
  AWAITING_MANAGER: "Waiting for the manager",
  AWAITING_CALIBRATION: "Waiting for calibration",
  AWAITING_MEETING: "Review meeting due",
  AWAITING_ACKNOWLEDGEMENT: "Waiting for acknowledgement",
  FINALISED: "Finalised",
  LOCKED: "Locked",
  REOPENED: "Reopened",
};

/** Ordered steps for the progress display. */
export const REVIEW_STEPS: ReviewStatus[] = [
  "OPEN", "IN_PROGRESS", "AWAITING_MANAGER", "AWAITING_CALIBRATION", "AWAITING_MEETING", "AWAITING_ACKNOWLEDGEMENT", "FINALISED", "LOCKED",
];

/** Statuses in which the employee can see their results (after the review meeting). */
export const RELEASED: ReviewStatus[] = ["AWAITING_ACKNOWLEDGEMENT", "FINALISED", "LOCKED"];
export const CLOSED: ReviewStatus[] = ["FINALISED", "LOCKED"];

export interface ReviewRecord {
  id: string;
  cycle_id: string;
  employee_id: string;
  employee_name: string;
  company: string | null;
  department: string | null;
  position: string | null;
  manager_id: string | null;
  manager_name: string | null;
  reviewer_id: string | null;
  reviewer_name: string | null;
  reviewer_title: string | null;
  template_code: string;
  template_version: number;
  role_profile_code: string | null;
  role_profile_version: number | null;
  role_function: string | null;
  calculation_version: string;
  config: ReviewConfig;
  period_start: string;
  period_end: string;
  last_review_date: string | null;
  first_review: boolean;
  meeting_date: string | null;
  status: ReviewStatus;
  kpi_snapshot: { values: KpiValues; facts?: unknown[]; computedAt: string; dataAsOf?: string | null; warnings?: unknown[] } | null;
  kpi_snapshot_at: string | null;
  fallbacks: ApprovedFallback[];
  score_result: ScoreResult | null;
  provisional_score: number | null;
  calibrated_score: number | null;
  final_score: number | null;
  final_band: string | null;
  employee_comments: string | null;
  manager_comments: string | null;
  agreed_actions: string | null;
  disagreements: string | null;
  employee_response: string | null;
  pip_required: boolean | null;
  version: number;
  finalised_at: string | null;
  locked_at: string | null;
  reopened_reason: string | null;
  created_at: string;
  is_demo: boolean;
}

export interface AssignmentRecord {
  id: string;
  review_id: string;
  reviewer_id: string;
  relationship: RaterSource;
  status: "PENDING" | "IN_PROGRESS" | "SUBMITTED" | "REMOVED";
  suggested_by_employee: boolean;
  due_at: string | null;
  submitted_at: string | null;
  ratings: Record<string, RatingEntry>;
  objective_ratings: Record<string, RatingEntry>;
  answers: Record<string, string>;
}

export interface GoalRecord {
  id: string;
  employee_id: string;
  review_id: string | null;
  prior_goal_id: string | null;
  category: string;
  title: string;
  business_purpose: string | null;
  measure: string | null;
  baseline: string | null;
  target: string | null;
  weight: number | null;
  owner_id: string | null;
  start_date: string | null;
  due_date: string | null;
  check_in_dates: string | null;
  dependencies: string | null;
  support_required: string | null;
  evidence_source: string | null;
  approver_id: string | null;
  status: GoalStatus;
  approved_at: string | null;
  completion_percentage: number | null;
  actual_result: string | null;
  evidence_reference: string | null;
  employee_comment: string | null;
  manager_comment: string | null;
  variance_reason: string | null;
  verified: boolean;
  verified_at: string | null;
  created_at: string;
}

export interface ReviewViewer {
  id: string;
  role: string;
}

/** What a viewer may do and see on one review. `upline` = the employee's manager's managers. */
export function reviewAccess(viewer: ReviewViewer, review: Pick<ReviewRecord, "employee_id" | "manager_id" | "reviewer_id" | "status">, uplineIds: string[] = []) {
  const isAdmin = viewer.role === "ADMIN";
  const isEmployee = review.employee_id === viewer.id;
  const isManager = !isEmployee && (review.manager_id === viewer.id || review.reviewer_id === viewer.id);
  const isUpline = !isEmployee && uplineIds.includes(viewer.id);
  // Read-only demo login (the server only lets a VIEWER through for the demo dataset).
  const isObserver = viewer.role === "VIEWER";
  const released = RELEASED.includes(review.status);
  return {
    isAdmin,
    isObserver,
    isEmployee,
    isManager,
    isUpline,
    /** Can open the review page at all. */
    canView: isAdmin || isEmployee || isManager || isUpline || isObserver,
    /** Sees calculated results and protected aggregates. Employees only after the meeting. */
    canSeeResults: isAdmin || isManager || isUpline || isObserver || (isEmployee && released),
    /** Sees who the reviewers are (to nominate and chase them). Never which answer is whose. */
    canSeeReviewerNames: isAdmin || isManager,
    canManageReviewers: (isAdmin || isManager) && !CLOSED.includes(review.status),
    canCalibrate: (isAdmin || isUpline) && ["AWAITING_CALIBRATION", "AWAITING_MEETING", "REOPENED"].includes(review.status),
    canRecordMeeting: (isAdmin || isManager) && ["AWAITING_MEETING", "REOPENED"].includes(review.status),
    canAcknowledge: isEmployee && review.status === "AWAITING_ACKNOWLEDGEMENT",
    canApprove: (isManager || isAdmin) && review.status === "AWAITING_ACKNOWLEDGEMENT",
    canLock: isAdmin && review.status === "FINALISED",
    canReopen: isAdmin && CLOSED.includes(review.status),
    canApproveFallback: isAdmin && !CLOSED.includes(review.status),
    canCaptureSnapshot: (isAdmin || isManager) && !CLOSED.includes(review.status),
  };
}

/** Submitted responses as scoring input. */
export function toResponses(assignments: AssignmentRecord[]): ResponseInput[] {
  return assignments
    .filter((a) => a.status === "SUBMITTED")
    .map((a) => ({ relationship: a.relationship, ratings: a.ratings ?? {}, objectiveRatings: a.objective_ratings ?? {}, answers: a.answers ?? {} }));
}

/**
 * Goals that count in this review: goals agreed in an earlier review (or set directly) whose due
 * date falls in the review period. Goals created in this review are for the next period.
 */
export function goalsInScope(goals: GoalRecord[], review: Pick<ReviewRecord, "id" | "employee_id" | "period_start" | "period_end">): GoalRecord[] {
  return goals.filter(
    (g) =>
      g.employee_id === review.employee_id &&
      g.review_id !== review.id &&
      g.status !== "DRAFT" &&
      !!g.due_date &&
      g.due_date >= review.period_start &&
      g.due_date <= review.period_end,
  );
}

export function goalsForScoring(goals: GoalRecord[]): GoalScoreInput[] {
  return goals.map((g) => ({
    id: g.id,
    title: g.title,
    category: g.category,
    weight: g.weight,
    status: g.status,
    verified: g.verified,
    attainmentPct: g.completion_percentage,
  }));
}

/** The review's score from its frozen configuration, KPI snapshot (or live values), responses, goals and fallbacks. */
export function computeReviewScore(review: ReviewRecord, assignments: AssignmentRecord[], goals: GoalRecord[], liveKpi?: KpiValues | null): ScoreResult {
  return scoreReview({
    config: review.config,
    kpi: review.kpi_snapshot?.values ?? liveKpi ?? null,
    responses: toResponses(assignments),
    goals: goalsForScoring(goalsInScope(goals, review)),
    fallbacks: review.fallbacks ?? [],
  });
}

/** Status after a submission or reviewer change, while the review is still collecting input. */
export function progressStatus(review: Pick<ReviewRecord, "status" | "kpi_snapshot">, assignments: AssignmentRecord[]): ReviewStatus {
  if (!["OPEN", "IN_PROGRESS", "AWAITING_MANAGER", "AWAITING_CALIBRATION"].includes(review.status)) return review.status;
  const live = assignments.filter((a) => a.status !== "REMOVED");
  const manager = live.filter((a) => a.relationship === "MANAGER");
  const others = live.filter((a) => a.relationship !== "MANAGER");
  const managerDone = manager.length > 0 && manager.every((a) => a.status === "SUBMITTED");
  const othersDone = others.every((a) => a.status === "SUBMITTED");
  if (managerDone && review.kpi_snapshot) return "AWAITING_CALIBRATION";
  if (othersDone && !managerDone) return "AWAITING_MANAGER";
  if (live.some((a) => a.status === "SUBMITTED" || a.status === "IN_PROGRESS")) return "IN_PROGRESS";
  return "OPEN";
}

/** Warnings when choosing reviewers (spec 9): reciprocal reviews and reviewer load. */
export function reviewerWarnings(
  candidateId: string,
  employeeId: string,
  cycleAssignments: { reviewer_id: string; employee_id: string; relationship: string; status: string }[],
): string[] {
  const live = cycleAssignments.filter((a) => a.status !== "REMOVED" && a.relationship !== "SELF");
  const warnings: string[] = [];
  if (live.some((a) => a.reviewer_id === employeeId && a.employee_id === candidateId && a.relationship === "PEER")) {
    warnings.push("These two people are already reviewing each other in this cycle (reciprocal review).");
  }
  const load = live.filter((a) => a.reviewer_id === candidateId).length;
  if (load >= 5) warnings.push(`This person already has ${load} reviews to complete in this cycle.`);
  return warnings;
}

export interface ReviewView {
  review: Omit<ReviewRecord, "config" | "kpi_snapshot" | "score_result" | "fallbacks"> & { templateName: string; roleProfileName: string | null };
  access: ReturnType<typeof reviewAccess>;
  statusLabel: string;
  /** Per-relationship counts (always), and names + status only for those allowed to see them. */
  reviewers: { relationship: RaterSource; assigned: number; submitted: number; people?: { assignmentId: string; name: string; status: string; suggested: boolean }[] }[];
  results: null | {
    score: ScoreResult;
    calculated: number | null;
    final: number | null;
    /** Per competency: self, manager and protected group means (null when suppressed). */
    comparison: { key: string; name: string; weight: number; ratings: Partial<Record<RaterSource, number | null>>; suppressed: Partial<Record<RaterSource, boolean>> }[];
    comments: { group: string; dimension: string; text: string }[];
    answers: { group: string; question: string; text: string }[];
    /** Identified answers: self (to manager and employee) and manager (to employee after release). */
    selfAnswers: Record<string, string> | null;
    managerAnswers: Record<string, string> | null;
    snapshotAt: string | null;
    usingLiveKpi: boolean;
  };
  fallbacks: ApprovedFallback[];
  acknowledgementText: string;
}

export function buildReviewView(args: {
  review: ReviewRecord;
  assignments: AssignmentRecord[];
  goals: GoalRecord[];
  names: Map<string, string>;
  viewer: ReviewViewer;
  uplineIds: string[];
  liveKpi?: KpiValues | null;
}): ReviewView {
  const { review, assignments, goals, names, viewer, uplineIds } = args;
  const access = reviewAccess(viewer, review, uplineIds);
  const live = assignments.filter((a) => a.status !== "REMOVED");
  const rels: RaterSource[] = ["SELF", "MANAGER", "PEER", "DIRECT_REPORT"];
  const reviewers = rels
    .map((relationship) => {
      const xs = live.filter((a) => a.relationship === relationship);
      return {
        relationship,
        assigned: xs.length,
        submitted: xs.filter((a) => a.status === "SUBMITTED").length,
        people: access.canSeeReviewerNames
          ? xs.map((a) => ({ assignmentId: a.id, name: names.get(a.reviewer_id) ?? "Unknown", status: a.status, suggested: a.suggested_by_employee }))
          : undefined,
      };
    })
    .filter((r) => r.assigned > 0 || r.relationship === "PEER");

  let results: ReviewView["results"] = null;
  if (access.canSeeResults) {
    const score = review.score_result && CLOSED.includes(review.status) ? review.score_result : computeReviewScore(review, assignments, goals, args.liveKpi);
    const agg = aggregateResponses(review.config, toResponses(assignments));
    const comparison = review.config.competencies.map((c) => {
      const d = agg.dimensions[c.key] ?? {};
      const ratings: Partial<Record<RaterSource, number | null>> = {};
      const suppressed: Partial<Record<RaterSource, boolean>> = {};
      for (const s of rels) {
        if (!c.sources.includes(s)) continue;
        const a = d[s];
        ratings[s] = a?.mean === null || a?.mean === undefined ? null : round4(a.mean);
        suppressed[s] = !!a?.suppressed || ((s === "PEER" || s === "DIRECT_REPORT") && !agg.groups[s].sufficient && agg.groups[s].submitted > 0);
      }
      return { key: c.key, name: c.name, weight: c.weight, ratings, suppressed };
    });
    const self = live.find((a) => a.relationship === "SELF" && a.status === "SUBMITTED");
    const mgr = live.find((a) => a.relationship === "MANAGER" && a.status === "SUBMITTED");
    const calculated = CLOSED.includes(review.status) ? review.provisional_score : score.finalScore;
    results = {
      score,
      calculated,
      final: CLOSED.includes(review.status) ? review.final_score : finalScore(calculated, review.calibrated_score),
      comparison,
      comments: agg.anonymousComments,
      answers: agg.anonymousAnswers,
      selfAnswers: self && (access.isEmployee || access.isManager || access.isAdmin || access.isUpline) ? self.answers : null,
      managerAnswers: mgr ? mgr.answers : null,
      snapshotAt: review.kpi_snapshot_at,
      usingLiveKpi: !review.kpi_snapshot,
    };
  }

  const { config, kpi_snapshot, score_result, fallbacks, ...rest } = review;
  void kpi_snapshot;
  void score_result;
  return {
    review: { ...rest, templateName: config.templateName, roleProfileName: config.roleProfileName },
    access,
    statusLabel: REVIEW_STATUS_LABELS[review.status],
    reviewers,
    results,
    fallbacks: access.canSeeResults ? fallbacks ?? [] : [],
    acknowledgementText: ACKNOWLEDGEMENT_TEXT,
  };
}
