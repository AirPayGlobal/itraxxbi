import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin, loadPeople } from "@/lib/performance/server";
import { LEGACY_CHARACTERISTICS, LEGACY_SCALE } from "@/lib/performance/defaults";
import { legacyResult, type LegacyItem } from "@/lib/performance/validation";
import { DATE, fail, setup } from "../_shared";

/** Admin: record a result from the previous spreadsheet process. Kept separate; never mixed with v2 scores. */
export async function POST(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can import legacy reviews.", 403);
  const b = (await request.json().catch(() => ({}))) as { employeeId?: string; reviewDate?: string; reviewerName?: string; fileReference?: string; items?: LegacyItem[] };
  const people = await loadPeople(db, viewer.isDemo);
  if (!people.some((p) => p.id === b.employeeId)) return fail("Choose the employee.");
  if (!DATE.test(b.reviewDate ?? "")) return fail("Choose the review date.");
  const items = (b.items ?? []).filter((i) => LEGACY_CHARACTERISTICS.includes(i.characteristic) && LEGACY_SCALE[i.label] !== undefined);
  if (!items.length) return fail("Rate at least one characteristic.");
  const r = legacyResult(items);
  const { data, error } = await db.from("perf_legacy_reviews").insert({
    employee_id: b.employeeId, review_date: b.reviewDate, actual_points: r.actualPoints, potential_points: r.potentialPoints,
    unrounded_percentage: r.unroundedPercentage, displayed_percentage: r.displayedPercentage, items: r.items,
    original_file_reference: b.fileReference?.trim() || null, reviewer_name: b.reviewerName?.trim() || null, created_by_id: viewer.id, is_demo: viewer.isDemo,
  }).select("id").single();
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "LEGACY_REVIEW_IMPORTED", "perf_legacy_review", data.id, null, { employeeId: b.employeeId, ...r });
  return NextResponse.json({ ok: true, id: data.id, result: r });
}
