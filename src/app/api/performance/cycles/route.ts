import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin } from "@/lib/performance/server";
import { DATE, fail, setup } from "../_shared";

/** Admin: create a review cycle (draft). */
export async function POST(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can create review cycles.", 403);
  const b = (await request.json().catch(() => ({}))) as { name?: string; periodStart?: string; periodEnd?: string; cutoffDate?: string; dueDate?: string; notes?: string };
  if (!b.name?.trim()) return fail("Name the cycle, e.g. \"Q1 2027\".");
  for (const [k, v] of [["start", b.periodStart], ["end", b.periodEnd], ["cut-off", b.cutoffDate], ["due", b.dueDate]] as const) {
    if (!DATE.test(v ?? "")) return fail(`Choose a ${k} date.`);
  }
  if (b.periodEnd! < b.periodStart!) return fail("The period ends before it starts.");
  if (b.cutoffDate! < b.periodStart!) return fail("The cut-off must be inside or after the period.");
  const { data, error } = await db.from("perf_cycles").insert({
    name: b.name.trim(), period_start: b.periodStart, period_end: b.periodEnd, cutoff_date: b.cutoffDate, due_date: b.dueDate,
    notes: b.notes?.trim() || null, created_by_id: viewer.id, is_demo: viewer.isDemo,
  }).select("id").single();
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "CYCLE_CREATED", "perf_cycle", data.id, null, b);
  return NextResponse.json({ ok: true, id: data.id });
}
