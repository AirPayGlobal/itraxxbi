import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin } from "@/lib/performance/server";
import { notify, peopleAndNames, refreshReview } from "@/lib/performance/reviews-server";
import { validateGoal, type GoalInput } from "@/lib/performance/validation";
import { fail, setup } from "../../_shared";
import { pickGoal } from "../fields";

type Params = { params: Promise<{ id: string }> };

const OUTCOMES = ["ACHIEVED", "PARTIALLY_ACHIEVED", "NOT_ACHIEVED", "CANCELLED"];

/**
 * Goal actions:
 * - update: edit a draft (manager, admin or the employee)
 * - approve: SMART check, then APPROVED (manager / approver / admin)
 * - result: employee or manager records progress and evidence
 * - verify: manager / approver / admin confirms completion % and evidence; only verified goals score
 * - delete: drafts only
 */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const { id } = await params;
  const { data: goal } = await db.from("perf_goals").select("*").eq("id", id).eq("is_demo", viewer.isDemo).maybeSingle();
  if (!goal) return fail("Goal not found.", 404);
  const { people } = await peopleAndNames(db, viewer.isDemo);
  const employee = people.find((p) => p.id === goal.employee_id);
  const isEmployee = goal.employee_id === viewer.id;
  const isManager = !isEmployee && (employee?.reports_to_id === viewer.id || goal.approver_id === viewer.id);
  const canApprove = isAdmin(viewer) || isManager;
  if (!isEmployee && !canApprove) return fail("You can't change this goal.", 403);
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown> & { action?: string };
  const { data: review } = goal.review_id ? await db.from("perf_reviews").select("period_end, status").eq("id", goal.review_id).maybeSingle() : { data: null };

  switch (b.action) {
    case "update": {
      if (goal.status !== "DRAFT") return fail("Approved goals can't be edited. Agree a change in the next review.");
      const fields = pickGoal(b);
      const v = validateGoal({ ...goal, ...fields } as GoalInput, false, review?.period_end);
      if (v.errors.length) return fail(v.errors[0]);
      await db.from("perf_goals").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id);
      await audit(db, viewer, "GOAL_UPDATED", "perf_goal", id, goal, fields);
      return NextResponse.json({ ok: true, warnings: v.warnings });
    }
    case "approve": {
      if (!canApprove) return fail("The manager approves goals.", 403);
      if (goal.status !== "DRAFT") return fail("This goal is already approved.");
      const v = validateGoal(goal as GoalInput, true, review?.period_end);
      if (v.errors.length) return NextResponse.json({ ok: false, error: v.errors.join(" "), errors: v.errors }, { status: 400 });
      await db.from("perf_goals").update({ status: "APPROVED", approved_at: new Date().toISOString(), approver_id: viewer.id, updated_at: new Date().toISOString() }).eq("id", id);
      await notify(db, goal.employee_id, "Goal approved", `Your goal "${goal.title}" was approved.`, goal.review_id ? `/reviews/${goal.review_id}` : "/reviews", viewer.isDemo);
      await audit(db, viewer, "GOAL_APPROVED", "perf_goal", id, null, null);
      return NextResponse.json({ ok: true, warnings: v.warnings });
    }
    case "result": {
      if (goal.status === "DRAFT") return fail("Approve the goal first.");
      if (goal.verified) return fail("This goal's result is already verified.");
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof b.actualResult === "string") patch.actual_result = b.actualResult.trim() || null;
      if (typeof b.evidenceReference === "string") patch.evidence_reference = b.evidenceReference.trim() || null;
      if (typeof b.comment === "string") patch[isEmployee ? "employee_comment" : "manager_comment"] = b.comment.trim() || null;
      if (typeof b.varianceReason === "string") patch.variance_reason = b.varianceReason.trim() || null;
      if (goal.status === "APPROVED") patch.status = "IN_PROGRESS";
      await db.from("perf_goals").update(patch).eq("id", id);
      await audit(db, viewer, "GOAL_RESULT_RECORDED", "perf_goal", id, null, patch);
      return NextResponse.json({ ok: true });
    }
    case "verify": {
      if (!canApprove) return fail("The manager verifies goal results.", 403);
      if (goal.status === "DRAFT") return fail("Approve the goal first.");
      const pct = b.completionPercentage === null || b.completionPercentage === undefined || b.completionPercentage === "" ? null : Number(b.completionPercentage);
      const outcome = String(b.outcome ?? "");
      if (!OUTCOMES.includes(outcome)) return fail("Choose the outcome.");
      if (outcome !== "CANCELLED" && (pct === null || !Number.isFinite(pct) || pct < 0 || pct > 300)) return fail("Enter the share of the target achieved (0–300%).");
      const evidence = String(b.evidenceReference ?? goal.evidence_reference ?? "").trim();
      if (outcome !== "CANCELLED" && !evidence) return fail("Record the evidence the result is verified against.");
      if (outcome !== "CANCELLED" && pct !== null && pct < 100 && !String(b.varianceReason ?? goal.variance_reason ?? "").trim()) return fail("Explain the variance from the target.");
      const patch = {
        status: outcome, completion_percentage: outcome === "CANCELLED" ? null : pct, evidence_reference: evidence || null,
        variance_reason: String(b.varianceReason ?? goal.variance_reason ?? "").trim() || null,
        actual_result: String(b.actualResult ?? goal.actual_result ?? "").trim() || null,
        manager_comment: String(b.comment ?? goal.manager_comment ?? "").trim() || null,
        verified: outcome !== "CANCELLED", verified_by_id: viewer.id, verified_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      await db.from("perf_goals").update(patch).eq("id", id);
      await audit(db, viewer, "GOAL_VERIFIED", "perf_goal", id, { status: goal.status, completion: goal.completion_percentage }, patch);
      // The goal may count in an open review whose period contains its due date.
      const { data: open } = await db.from("perf_reviews").select("id").eq("employee_id", goal.employee_id).eq("is_demo", viewer.isDemo).lte("period_start", goal.due_date ?? "9999-12-31").gte("period_end", goal.due_date ?? "0000-01-01");
      for (const r of open ?? []) await refreshReview(db, r.id, viewer.isDemo);
      return NextResponse.json({ ok: true });
    }
    case "delete": {
      if (goal.status !== "DRAFT") return fail("Only draft goals can be deleted.");
      await db.from("perf_goals").delete().eq("id", id);
      await audit(db, viewer, "GOAL_DELETED", "perf_goal", id, goal, null);
      return NextResponse.json({ ok: true });
    }
  }
  return fail("Unknown action.");
}
