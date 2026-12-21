import { NextResponse, type NextRequest } from "next/server";
import { audit, liveProjection, reportsOf, type Viewer } from "@/lib/performance/server";
import { captureSnapshot, loadReview, notify, peopleAndNames, refreshReview, uplineOf } from "@/lib/performance/reviews-server";
import { ACKNOWLEDGEMENT_TEXT } from "@/lib/performance/defaults";
import { bandFor, finalScore, round4 } from "@/lib/performance/scoring";
import { buildReviewView, computeReviewScore, goalsInScope, reviewAccess, reviewerWarnings, type ReviewRecord } from "@/lib/performance/workflow";
import type { ApprovedFallback, ComponentCode, RaterSource } from "@/lib/performance/types";
import { DATE, fail, setup } from "../../_shared";

type Params = { params: Promise<{ id: string }> };

const COLLECTING = ["CONFIGURED", "OPEN", "IN_PROGRESS", "AWAITING_MANAGER", "AWAITING_CALIBRATION"];

async function context(id: string, read = false) {
  const ctx = await setup({ demoObserver: read });
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const bundle = await loadReview(db, id, viewer.isDemo);
  if (!bundle) return fail("Review not found.", 404);
  const { people, names } = await peopleAndNames(db, viewer.isDemo);
  const upline = uplineOf(people, bundle.review.manager_id);
  const access = reviewAccess(viewer, bundle.review, upline);
  if (!access.canView) return fail("You can't open this review.", 403);
  return { db, viewer, ...bundle, people, names, upline, access };
}

/** The review as this viewer may see it (anonymity enforced by buildReviewView). */
export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const c = await context(id, true);
  if (c instanceof NextResponse) return c;
  const { db, viewer, review, assignments, goals, people, names, upline, access } = c;

  // Before the cut-off snapshot exists, managers and admins see a live projection.
  let liveKpi = null;
  if (!review.kpi_snapshot && access.canSeeResults && !access.isEmployee) {
    const subject = people.find((p) => p.id === review.employee_id);
    if (subject) {
      try {
        const live = await liveProjection(db, subject, people, review.period_start, review.period_end, null, review.config);
        liveKpi = live.kpi;
      } catch {
        liveKpi = null;
      }
    }
  }

  const view = buildReviewView({ review, assignments, goals, names, viewer, uplineIds: upline, liveKpi });
  const [{ data: cycle }, { data: calibrations }, { data: signoffs }] = await Promise.all([
    db.from("perf_cycles").select("id, name, cutoff_date, due_date, status").eq("id", review.cycle_id).single(),
    access.canSeeResults ? db.from("perf_calibrations").select("*").eq("review_id", id).order("authorised_at") : Promise.resolve({ data: [] }),
    db.from("perf_signoffs").select("*").eq("review_id", id).order("created_at"),
  ]);
  const inScope = goalsInScope(goals, review);
  const nextGoals = goals.filter((g) => g.review_id === id);
  const candidates = access.canManageReviewers || (access.isEmployee && COLLECTING.includes(review.status))
    ? people.filter((p) => p.id !== review.employee_id).map((p) => ({ id: p.id, name: p.name, isReport: p.reports_to_id === review.employee_id }))
    : [];

  return NextResponse.json({
    ok: true,
    ...view,
    cycle,
    goals: { inScope, next: nextGoals },
    calibrations: (calibrations ?? []).map((x: Record<string, unknown>) => ({ ...x, by: names.get(String(x.authorised_by_id)) ?? "" })),
    signoffs: (signoffs ?? []).map((x: Record<string, unknown>) => ({ ...x, by: names.get(String(x.actor_id)) ?? "" })),
    candidates,
    canSuggestPeers: access.isEmployee && COLLECTING.includes(review.status),
    team: access.canSeeResults ? reportsOf(people, review.employee_id).filter((p) => p.reports_to_id === review.employee_id).map((p) => p.name) : [],
    viewerId: viewer.id,
  });
}

type Body = {
  action?: string;
  reviewerId?: string;
  relationship?: RaterSource;
  confirm?: boolean;
  assignmentId?: string;
  reason?: string;
  component?: ComponentCode | "SELF";
  transferTo?: Partial<Record<ComponentCode, number>>;
  adjustedScore?: number | null;
  meetingDate?: string;
  managerComments?: string;
  agreedActions?: string;
  disagreements?: string;
  pipRequired?: boolean;
  response?: string;
  comments?: string;
};

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const c = await context(id);
  if (c instanceof NextResponse) return c;
  const { db, viewer, review, assignments, goals, names, access } = c;
  const b = (await request.json().catch(() => ({}))) as Body;
  const reason = b.reason?.trim() ?? "";
  const done = async (action: string, before: unknown, after: unknown, why?: string) => {
    await audit(db, viewer, action, "perf_review", id, before, after, why);
    return NextResponse.json({ ok: true });
  };

  switch (b.action) {
    case "add_reviewer": {
      const suggesting = access.isEmployee && !access.isAdmin;
      if (suggesting) {
        if (!COLLECTING.includes(review.status)) return fail("Reviewers can't be suggested at this stage.");
        if (b.relationship !== "PEER") return fail("You can suggest peers only.");
      } else if (!access.canManageReviewers) return fail("You can't change reviewers on this review.", 403);
      const rel = b.relationship;
      if (!rel || !["MANAGER", "PEER", "DIRECT_REPORT"].includes(rel)) return fail("Choose the relationship.");
      if (!b.reviewerId || !names.has(b.reviewerId)) return fail("Choose a reviewer.");
      if (b.reviewerId === review.employee_id) return fail("The employee's own view is the self-reflection.");
      if (assignments.some((a) => a.reviewer_id === b.reviewerId && a.relationship === rel && a.status !== "REMOVED")) return fail("They're already a reviewer here.");
      const { data: cycleReviews } = await db.from("perf_reviews").select("id, employee_id").eq("cycle_id", review.cycle_id);
      const ids = (cycleReviews ?? []).map((r) => r.id);
      const { data: cycleAsg } = await db.from("perf_assignments").select("review_id, reviewer_id, relationship, status").in("review_id", ids);
      const empOf = new Map((cycleReviews ?? []).map((r) => [r.id, r.employee_id]));
      const warnings = reviewerWarnings(b.reviewerId, review.employee_id, (cycleAsg ?? []).map((a) => ({ ...a, employee_id: empOf.get(a.review_id) ?? "" })));
      if (warnings.length && !b.confirm && !suggesting) return NextResponse.json({ ok: false, needsConfirm: true, warnings, error: warnings.join(" ") }, { status: 409 });
      const { data: cycle } = await db.from("perf_cycles").select("due_date, name").eq("id", review.cycle_id).single();
      const { data: row, error } = await db.from("perf_assignments").insert({
        review_id: id, reviewer_id: b.reviewerId, relationship: rel, suggested_by_employee: suggesting, due_at: cycle?.due_date ?? null, created_by_id: viewer.id, is_demo: viewer.isDemo,
      }).select("id").single();
      if (error) return fail(error.message, 500);
      if (!["DRAFT", "CONFIGURED"].includes(review.status)) {
        await notify(db, b.reviewerId, "Review assigned", `${cycle?.name ?? "Review"}: please complete a review for ${review.employee_name}${cycle?.due_date ? ` by ${cycle.due_date}` : ""}.`, `/reviews/form/${row.id}`, viewer.isDemo);
      }
      if (suggesting && review.manager_id) {
        await notify(db, review.manager_id, "Peer reviewer suggested", `${review.employee_name} suggested a peer reviewer. You can keep or remove them.`, `/reviews/${id}`, viewer.isDemo);
      }
      await refreshReview(db, id, viewer.isDemo);
      // The audit log keeps who was added; the employee never sees who reviews them afterwards.
      await audit(db, viewer, "REVIEWER_ADDED", "perf_review", id, null, { reviewerId: b.reviewerId, relationship: rel, warnings, suggested: suggesting });
      return NextResponse.json({ ok: true, warnings });
    }

    case "remove_reviewer": {
      if (!access.canManageReviewers) return fail("You can't change reviewers on this review.", 403);
      const a = assignments.find((x) => x.id === b.assignmentId && x.status !== "REMOVED");
      if (!a) return fail("Reviewer not found.");
      if (a.relationship === "SELF") return fail("The self-reflection can't be removed; an administrator can waive it with a fallback.");
      if (!reason) return fail("Give a reason for removing this reviewer.");
      if (a.status === "SUBMITTED" && !access.isAdmin) return fail("Only an administrator can remove a submitted response.");
      await db.from("perf_assignments").update({ status: "REMOVED", removed_reason: reason }).eq("id", a.id);
      await refreshReview(db, id, viewer.isDemo);
      return done("REVIEWER_REMOVED", { assignmentId: a.id, relationship: a.relationship, status: a.status }, null, reason);
    }

    case "capture_snapshot": {
      if (!access.canCaptureSnapshot) return fail("You can't capture the snapshot.", 403);
      if (["DRAFT", "CONFIGURED"].includes(review.status)) return fail("Open the review first.");
      try {
        await captureSnapshot(db, viewer, review);
      } catch (e) {
        return fail((e as Error).message);
      }
      return NextResponse.json({ ok: true });
    }

    case "approve_fallback": {
      if (!access.canApproveFallback) return fail("Only an administrator can approve a fallback.", 403);
      if (!b.component || !["OBJECTIVE", "MANAGER", "PEER", "DIRECT_REPORT", "SELF"].includes(b.component)) return fail("Choose the component.");
      if (!reason) return fail("Give the reason for the fallback. It is shown on the review.");
      if ((review.fallbacks ?? []).some((f) => f.component === b.component)) return fail("A fallback is already approved for this component.");
      let transferTo = b.transferTo;
      if (!transferTo && b.component === "PEER") transferTo = review.config.fallback.peerInsufficient;
      if (!transferTo && b.component === "DIRECT_REPORT") transferTo = review.config.fallback.directReportInsufficient;
      if (transferTo) {
        const total = Object.values(transferTo).reduce((s, v) => s + (v ?? 0), 0);
        if (Math.abs(total - 1) > 0.001) return fail("The transferred shares must total 100%.");
        if (transferTo[b.component as ComponentCode]) return fail("A component can't transfer weight to itself.");
      }
      const fb: ApprovedFallback = { component: b.component, reason, by: names.get(viewer.id) ?? viewer.id, at: new Date().toISOString(), ...(transferTo && b.component !== "OBJECTIVE" && b.component !== "SELF" ? { transferTo } : {}) };
      const { error } = await db.from("perf_reviews").update({ fallbacks: [...(review.fallbacks ?? []), fb] }).eq("id", id);
      if (error) return fail(error.message, 500);
      await refreshReview(db, id, viewer.isDemo);
      return done("FALLBACK_APPROVED", null, fb, reason);
    }

    case "calibrate": {
      if (!access.canCalibrate) return fail("You can't calibrate this review.", 403);
      if (!reason) return fail("Give the reason (also for \"no change\").");
      const score = computeReviewScore(review, assignments, goals);
      if (score.finalScore === null) return fail(`The calculated score isn't complete yet: ${score.blockers.join(" ") || "waiting for inputs."}`);
      const adjusted = b.adjustedScore === null || b.adjustedScore === undefined ? null : Number(b.adjustedScore);
      if (adjusted !== null && (!Number.isFinite(adjusted) || adjusted < 1 || adjusted > 5)) return fail("The calibrated score must be between 1 and 5.");
      const prior = finalScore(score.finalScore, review.calibrated_score);
      await db.from("perf_calibrations").insert({ review_id: id, prior_score: prior, adjusted_score: adjusted === null ? prior : round4(adjusted), reason, authorised_by_id: viewer.id, is_demo: viewer.isDemo });
      const patch: Record<string, unknown> = { provisional_score: score.finalScore };
      if (adjusted !== null) patch.calibrated_score = round4(adjusted);
      if (review.status === "AWAITING_CALIBRATION") patch.status = "AWAITING_MEETING";
      await db.from("perf_reviews").update(patch).eq("id", id);
      if (patch.status === "AWAITING_MEETING" && review.manager_id) {
        await notify(db, review.manager_id, "Review meeting due", `Calibration for ${review.employee_name} is done. Hold the review meeting and record it.`, `/reviews/${id}`, viewer.isDemo);
      }
      return done("REVIEW_CALIBRATED", { score: prior }, { score: adjusted ?? prior, noChange: adjusted === null }, reason);
    }

    case "record_meeting": {
      if (!access.canRecordMeeting) return fail("You can't record the meeting for this review.", 403);
      if (!DATE.test(b.meetingDate ?? "")) return fail("Choose the meeting date.");
      const score = computeReviewScore(review, assignments, goals);
      if (score.finalScore === null) return fail(`The score isn't complete: ${score.blockers.join(" ")}`);
      const { count } = await db.from("perf_calibrations").select("id", { count: "exact", head: true }).eq("review_id", id);
      if (!count) return fail("Calibration (or a recorded \"no change\") is needed before the meeting.");
      if (typeof b.pipRequired !== "boolean") return fail("Say whether a performance-improvement plan is needed.");
      const patch = {
        meeting_date: b.meetingDate, manager_comments: b.managerComments?.trim() || null, agreed_actions: b.agreedActions?.trim() || null,
        disagreements: b.disagreements?.trim() || null, pip_required: b.pipRequired, provisional_score: score.finalScore, status: "AWAITING_ACKNOWLEDGEMENT",
      };
      await db.from("perf_reviews").update(patch).eq("id", id);
      await notify(db, review.employee_id, "Your review is ready", "Your performance review has been released. Please read it and acknowledge that you received it.", `/reviews/${id}`, viewer.isDemo);
      return done("MEETING_RECORDED", null, { meetingDate: b.meetingDate, pipRequired: b.pipRequired });
    }

    case "employee_comments": {
      if (!access.isEmployee || ["FINALISED", "LOCKED"].includes(review.status)) return fail("You can't comment on this review now.", 403);
      await db.from("perf_reviews").update({ employee_comments: b.comments?.trim() || null }).eq("id", id);
      return done("EMPLOYEE_COMMENTED", null, null);
    }

    case "acknowledge": {
      if (!access.canAcknowledge) return fail("You can't acknowledge this review now.", 403);
      const { data: prior } = await db.from("perf_signoffs").select("id").eq("review_id", id).eq("action", "EMPLOYEE_ACKNOWLEDGED").eq("review_version", review.version);
      if (prior?.length) return fail("You've already acknowledged this version.");
      await db.from("perf_signoffs").insert({ review_id: id, action: "EMPLOYEE_ACKNOWLEDGED", actor_id: viewer.id, review_version: review.version, statement: ACKNOWLEDGEMENT_TEXT, response: b.response?.trim() || null, is_demo: viewer.isDemo });
      await db.from("perf_reviews").update({ employee_response: b.response?.trim() || null, ...(b.comments !== undefined ? { employee_comments: b.comments.trim() || null } : {}) }).eq("id", id);
      if (review.manager_id) await notify(db, review.manager_id, "Review acknowledged", `${review.employee_name} acknowledged their review. It's ready for your approval.`, `/reviews/${id}`, viewer.isDemo);
      return done("EMPLOYEE_ACKNOWLEDGED", null, { response: !!b.response?.trim() });
    }

    case "approve": {
      if (!access.canApprove) return fail("You can't approve this review now.", 403);
      const { data: signoffs } = await db.from("perf_signoffs").select("action").eq("review_id", id).eq("review_version", review.version);
      const has = (a: string) => (signoffs ?? []).some((s) => s.action === a);
      if (!has("EMPLOYEE_ACKNOWLEDGED") && !(access.isAdmin && reason)) {
        return fail("The employee hasn't acknowledged the review yet. An administrator can approve without it by giving a reason.");
      }
      let step: "MANAGER_APPROVED" | "CEO_OR_HR_APPROVED";
      if (!has("MANAGER_APPROVED")) {
        if (!access.isManager && !access.isAdmin) return fail("The manager approves first.", 403);
        step = "MANAGER_APPROVED";
      } else if (review.config.requiresExecutiveApproval && !has("CEO_OR_HR_APPROVED")) {
        if (!access.isAdmin) return fail("CEO or HR approval is required next.", 403);
        step = "CEO_OR_HR_APPROVED";
      } else return fail("Already approved.");
      await db.from("perf_signoffs").insert({ review_id: id, action: step, actor_id: viewer.id, review_version: review.version, statement: reason || null, is_demo: viewer.isDemo });
      const needsExec = review.config.requiresExecutiveApproval && step === "MANAGER_APPROVED";
      if (needsExec) {
        const { people } = c;
        for (const a of people.filter((p) => p.role === "ADMIN")) await notify(db, a.id, "Approval required", `The review for ${review.employee_name} needs CEO/HR approval.`, `/reviews/${id}`, viewer.isDemo);
        return done(step, null, null, reason || undefined);
      }
      return finalise(c, step, reason);
    }

    case "lock": {
      if (!access.canLock) return fail("Only an administrator can lock a finalised review.", 403);
      await db.from("perf_reviews").update({ status: "LOCKED", locked_at: new Date().toISOString() }).eq("id", id);
      await db.from("perf_signoffs").insert({ review_id: id, action: "LOCKED", actor_id: viewer.id, review_version: review.version, is_demo: viewer.isDemo });
      return done("REVIEW_LOCKED", null, null);
    }

    case "reopen": {
      if (!access.canReopen) return fail("Only an administrator can reopen a review.", 403);
      if (!reason) return fail("Give the reason for reopening. It is kept with the review.");
      const { error } = await db.from("perf_reviews").update({ status: "REOPENED", reopened_reason: reason, version: review.version + 1, locked_at: null }).eq("id", id);
      if (error) return fail(error.message, 500);
      await db.from("perf_signoffs").insert({ review_id: id, action: "REOPENED", actor_id: viewer.id, review_version: review.version + 1, statement: reason, is_demo: viewer.isDemo });
      if (review.manager_id) await notify(db, review.manager_id, "Review reopened", `The review for ${review.employee_name} was reopened.`, `/reviews/${id}`, viewer.isDemo);
      return done("REVIEW_REOPENED", { status: review.status, version: review.version, finalScore: review.final_score }, { version: review.version + 1 }, reason);
    }
  }
  return fail("Unknown action.");
}

/** Stores the final result: the frozen score breakdown, calculated, calibrated and final score and band. */
async function finalise(c: { db: Parameters<typeof notify>[0]; viewer: Viewer; review: ReviewRecord; assignments: Parameters<typeof computeReviewScore>[1]; goals: Parameters<typeof computeReviewScore>[2] }, step: string, reason: string) {
  const { db, viewer, review } = c;
  const score = computeReviewScore(review, c.assignments, c.goals);
  if (score.finalScore === null) return fail(`The score isn't complete: ${score.blockers.join(" ")}`);
  const final = finalScore(score.finalScore, review.calibrated_score);
  const band = bandFor(final, review.config.bands);
  const { error } = await db.from("perf_reviews").update({
    status: "FINALISED", score_result: score, provisional_score: score.finalScore, final_score: final, final_band: band?.label ?? null, finalised_at: new Date().toISOString(),
  }).eq("id", review.id);
  if (error) return fail(error.message, 500);
  await notify(db, review.employee_id, "Review finalised", "Your performance review has been finalised.", `/reviews/${review.id}`, viewer.isDemo);
  await audit(db, viewer, step, "perf_review", review.id, null, { finalScore: final, band: band?.label ?? null, calculationVersion: score.calculationVersion }, reason || undefined);
  return NextResponse.json({ ok: true, finalised: true });
}
