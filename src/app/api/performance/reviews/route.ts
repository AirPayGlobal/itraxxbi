import { NextResponse } from "next/server";
import { isAdmin, reportsOf } from "@/lib/performance/server";
import { peopleAndNames } from "@/lib/performance/reviews-server";
import { RELEASED, REVIEW_STATUS_LABELS, type ReviewStatus } from "@/lib/performance/workflow";
import { isDemoObserver, setup } from "../_shared";

/**
 * Review dashboard for the signed-in person: forms to complete, their own reviews (scores only
 * once released), reviews of their reporting line (managers) or everyone (admins), cycles and
 * legacy records. No individual reviewer answers are returned here.
 */
export async function GET() {
  const ctx = await setup({ demoObserver: true });
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const { people, names } = await peopleAndNames(db, viewer.isDemo);
  const seesAll = isAdmin(viewer) || isDemoObserver(viewer);
  const line = new Set(reportsOf(people, viewer.id).map((p) => p.id));

  const [{ data: cycles }, { data: mine }, { data: tasks }, { data: legacy }] = await Promise.all([
    db.from("perf_cycles").select("*").eq("is_demo", viewer.isDemo).order("period_start", { ascending: false }),
    db.from("perf_reviews").select("id, cycle_id, status, final_score, final_band, period_start, period_end, meeting_date, finalised_at")
      .eq("employee_id", viewer.id).eq("is_demo", viewer.isDemo).order("period_end", { ascending: false }),
    db.from("perf_assignments").select("id, review_id, relationship, status, due_at, submitted_at")
      .eq("reviewer_id", viewer.id).eq("is_demo", viewer.isDemo).neq("status", "REMOVED"),
    db.from("perf_legacy_reviews").select("id, review_date, actual_points, potential_points, unrounded_percentage, displayed_percentage, reviewer_name, items")
      .eq("employee_id", viewer.id).eq("is_demo", viewer.isDemo).order("review_date", { ascending: false }),
  ]);
  const cycleName = new Map((cycles ?? []).map((c) => [c.id, c.name]));

  // Forms to complete, with who/what they're about (never other reviewers).
  const taskReviewIds = [...new Set((tasks ?? []).map((t) => t.review_id))];
  const { data: taskReviews } = taskReviewIds.length
    ? await db.from("perf_reviews").select("id, employee_name, cycle_id, status").in("id", taskReviewIds)
    : { data: [] as { id: string; employee_name: string; cycle_id: string; status: string }[] };
  const open = new Set(["OPEN", "IN_PROGRESS", "AWAITING_MANAGER", "AWAITING_CALIBRATION", "REOPENED"]);
  const toComplete = (tasks ?? [])
    .map((t) => {
      const r = taskReviews?.find((x) => x.id === t.review_id);
      return { ...t, employeeName: r?.employee_name ?? "", cycleName: cycleName.get(r?.cycle_id ?? "") ?? "", reviewOpen: !!r && open.has(r.status) };
    })
    .filter((t) => t.reviewOpen || t.status === "SUBMITTED");

  // Team (managers: their reporting line; admins: everyone). Status and completion only.
  let team: unknown[] = [];
  if (seesAll || line.size > 0) {
    let q = db.from("perf_reviews").select("id, cycle_id, employee_id, employee_name, manager_name, department, status, provisional_score, calibrated_score, final_score, final_band, meeting_date").eq("is_demo", viewer.isDemo);
    if (!seesAll) q = q.in("employee_id", [...line]);
    const { data: reviews } = await q.order("employee_name");
    const ids = (reviews ?? []).map((r) => r.id);
    const { data: asg } = ids.length ? await db.from("perf_assignments").select("review_id, relationship, status").in("review_id", ids).neq("status", "REMOVED") : { data: [] as { review_id: string; relationship: string; status: string }[] };
    team = (reviews ?? []).map((r) => {
      const a = (asg ?? []).filter((x) => x.review_id === r.id);
      return {
        ...r,
        cycleName: cycleName.get(r.cycle_id) ?? "",
        statusLabel: REVIEW_STATUS_LABELS[r.status as ReviewStatus],
        assigned: a.length,
        submitted: a.filter((x) => x.status === "SUBMITTED").length,
        peers: a.filter((x) => x.relationship === "PEER").length,
      };
    });
  }

  return NextResponse.json({
    ok: true,
    viewer: { id: viewer.id, role: viewer.role, name: names.get(viewer.id) ?? "", observer: isDemoObserver(viewer) },
    cycles: cycles ?? [],
    toComplete,
    myReviews: (mine ?? []).map((r) => {
      const released = RELEASED.includes(r.status as ReviewStatus);
      return { ...r, cycleName: cycleName.get(r.cycle_id) ?? "", statusLabel: REVIEW_STATUS_LABELS[r.status as ReviewStatus], final_score: released ? r.final_score : null, final_band: released ? r.final_band : null, released };
    }),
    team,
    legacy: legacy ?? [],
    people: seesAll ? people.map((p) => ({ id: p.id, name: p.name, role: p.role, reports_to_id: p.reports_to_id })) : people.filter((p) => p.id === viewer.id || line.has(p.id)).map((p) => ({ id: p.id, name: p.name, role: p.role, reports_to_id: p.reports_to_id })),
    allPeople: people.map((p) => ({ id: p.id, name: p.name })),
  });
}
