import { NextResponse, type NextRequest } from "next/server";
import { audit } from "@/lib/performance/server";
import { loadReview, refreshReview } from "@/lib/performance/reviews-server";
import { RATING_LABELS, RATING_MEANINGS } from "@/lib/performance/defaults";
import { itemsFor, manualObjectiveItems, questionsFor, validateResponse } from "@/lib/performance/validation";
import type { RatingEntry, ResponseInput } from "@/lib/performance/types";
import { fail, setup } from "../../_shared";

type Params = { params: Promise<{ id: string }> };

/** Review statuses in which a reviewer may still respond. Managers may respond until calibration. */
const EDITABLE = ["OPEN", "IN_PROGRESS", "AWAITING_MANAGER", "AWAITING_CALIBRATION"];

async function context(id: string) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const { data: a } = await db.from("perf_assignments").select("*").eq("id", id).eq("is_demo", viewer.isDemo).maybeSingle();
  // Only the reviewer can open their own form; not even administrators read individual answers here.
  if (!a || a.reviewer_id !== viewer.id || a.status === "REMOVED") return fail("This review form isn't available to you.", 404);
  const bundle = await loadReview(db, a.review_id, viewer.isDemo);
  if (!bundle) return fail("Review not found.", 404);
  return { db, viewer, a, review: bundle.review };
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const c = await context(id);
  if (c instanceof NextResponse) return c;
  const { db, a, review } = c;
  const cfg = review.config;
  const { data: cycle } = await db.from("perf_cycles").select("name, due_date").eq("id", review.cycle_id).single();
  const anonymous = a.relationship === "PEER" || a.relationship === "DIRECT_REPORT";
  return NextResponse.json({
    ok: true,
    assignment: { id: a.id, relationship: a.relationship, status: a.status, due_at: a.due_at, submitted_at: a.submitted_at, ratings: a.ratings, objective_ratings: a.objective_ratings, answers: a.answers },
    review: { id: review.id, employeeName: review.employee_name, position: review.position, period: { from: review.period_start, to: review.period_end }, status: review.status },
    cycle,
    editable: a.status !== "SUBMITTED" && EDITABLE.includes(review.status),
    anonymous,
    anonymityThreshold: cfg.anonymityThreshold,
    evidenceRequiredRatings: cfg.evidenceRequiredRatings,
    competencies: itemsFor(cfg, a.relationship).competencies.map((x) => ({ key: x.key, name: x.name, definition: x.definition, anchors: x.anchors })),
    questions: questionsFor(cfg.questions, a.relationship),
    objectiveItems: a.relationship === "MANAGER" ? manualObjectiveItems(cfg) : [],
    pipQuestion: a.relationship === "MANAGER",
    ratingLabels: RATING_LABELS,
    ratingMeanings: RATING_MEANINGS,
  });
}

type Body = { ratings?: Record<string, RatingEntry>; objectiveRatings?: Record<string, RatingEntry>; answers?: Record<string, string> };

function clean(b: Body, rel: ResponseInput["relationship"]): ResponseInput {
  const ratings: Record<string, RatingEntry> = {};
  for (const [k, v] of Object.entries(b.ratings ?? {})) {
    if (!v || typeof v !== "object") continue;
    ratings[k] = { rating: v.rating === null || v.rating === undefined ? null : Number(v.rating), ...(v.comment?.trim() ? { comment: String(v.comment).trim().slice(0, 4000) } : {}) };
  }
  const objectiveRatings: Record<string, RatingEntry> = {};
  for (const [k, v] of Object.entries(b.objectiveRatings ?? {})) {
    if (!v || typeof v !== "object" || v.rating === null || v.rating === undefined) continue;
    objectiveRatings[k] = { rating: Number(v.rating), ...(v.comment?.trim() ? { comment: String(v.comment).trim().slice(0, 4000) } : {}) };
  }
  const answers: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.answers ?? {})) if (typeof v === "string" && v.trim()) answers[k] = v.trim().slice(0, 6000);
  return { relationship: rel, ratings, objectiveRatings, answers };
}

async function save(request: NextRequest, id: string, submitting: boolean) {
  const c = await context(id);
  if (c instanceof NextResponse) return c;
  const { db, viewer, a, review } = c;
  if (a.status === "SUBMITTED") return fail("You've already submitted this review.");
  if (!EDITABLE.includes(review.status)) return fail("This review isn't accepting responses now.");
  const response = clean((await request.json().catch(() => ({}))) as Body, a.relationship);
  if (a.relationship === "MANAGER" && submitting && !["yes", "no"].includes(response.answers?.pip ?? "")) {
    return fail("Say whether a performance-improvement plan should be considered.");
  }
  const v = validateResponse(review.config, response, submitting);
  if (v.errors.length) return NextResponse.json({ ok: false, error: v.errors[0], errors: v.errors, warnings: v.warnings }, { status: 400 });
  const { error } = await db.from("perf_assignments").update({
    ratings: response.ratings, objective_ratings: response.objectiveRatings ?? {}, answers: response.answers ?? {},
    status: submitting ? "SUBMITTED" : "IN_PROGRESS", ...(submitting ? { submitted_at: new Date().toISOString() } : {}),
  }).eq("id", id);
  if (error) return fail(error.message, 500);
  if (submitting) {
    // The audit records that a response was submitted, never its content.
    await audit(db, viewer, "RESPONSE_SUBMITTED", "perf_assignment", id, null, { review: review.id, relationship: a.relationship });
  }
  await refreshReview(db, review.id, viewer.isDemo);
  return NextResponse.json({ ok: true, warnings: v.warnings });
}

/** Save a draft. */
export async function PUT(request: NextRequest, { params }: Params) {
  return save(request, (await params).id, false);
}

/** Submit (final; can't be edited afterwards). */
export async function POST(request: NextRequest, { params }: Params) {
  return save(request, (await params).id, true);
}
