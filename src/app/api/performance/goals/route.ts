import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin } from "@/lib/performance/server";
import { loadReview, peopleAndNames, uplineOf } from "@/lib/performance/reviews-server";
import { validateGoal, type GoalInput } from "@/lib/performance/validation";
import { reviewAccess } from "@/lib/performance/workflow";
import { fail, setup } from "../_shared";
import { pickGoal } from "./fields";

/** Create a goal for the next period from a review (manager or admin), as a draft for approval. */
export async function POST(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown> & { reviewId?: string };
  if (!b.reviewId) return fail("Goals are agreed in a review.");
  const bundle = await loadReview(db, b.reviewId, viewer.isDemo);
  if (!bundle) return fail("Review not found.", 404);
  const { people } = await peopleAndNames(db, viewer.isDemo);
  const access = reviewAccess(viewer, bundle.review, uplineOf(people, bundle.review.manager_id));
  if (!(access.isManager || isAdmin(viewer) || access.isEmployee) || ["FINALISED", "LOCKED"].includes(bundle.review.status)) {
    return fail("You can't add goals to this review.", 403);
  }
  const fields = pickGoal(b);
  if (!fields.category) fields.category = bundle.review.config.growth[0]?.key ?? "GENERAL";
  if (fields.category && !bundle.review.config.growth.some((g) => g.key === fields.category)) return fail("Choose a goal category.");
  const v = validateGoal(fields as GoalInput, false, bundle.review.period_end);
  if (v.errors.length) return NextResponse.json({ ok: false, error: v.errors[0], errors: v.errors, warnings: v.warnings }, { status: 400 });
  const { data, error } = await db.from("perf_goals").insert({
    ...fields, employee_id: bundle.review.employee_id, review_id: bundle.review.id, owner_id: fields.owner_id ?? bundle.review.employee_id,
    approver_id: bundle.review.manager_id, status: "DRAFT", created_by_id: viewer.id, is_demo: viewer.isDemo,
  }).select("id").single();
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "GOAL_CREATED", "perf_goal", data.id, null, fields);
  return NextResponse.json({ ok: true, id: data.id, warnings: v.warnings });
}
