import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin, loadPeople } from "@/lib/performance/server";
import { addEmployeesToCycle, notify, type CycleRecord } from "@/lib/performance/reviews-server";
import { fail, setup } from "../../_shared";

type Params = { params: Promise<{ id: string }> };

/**
 * Admin cycle actions:
 * - add: create reviews for people ({ profileIds } or { all: true })
 * - open: open every configured review and notify reviewers
 * - close: lock finalised reviews and close the cycle
 * - remind: notify reviewers with unsubmitted forms
 */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can manage review cycles.", 403);
  const { id } = await params;
  const { data: cycle } = await db.from("perf_cycles").select("*").eq("id", id).eq("is_demo", viewer.isDemo).maybeSingle();
  if (!cycle) return fail("Cycle not found.", 404);
  const c = cycle as CycleRecord;
  const b = (await request.json().catch(() => ({}))) as { action?: string; profileIds?: string[]; all?: boolean };

  if (b.action === "add") {
    if (c.status === "CLOSED") return fail("This cycle is closed.");
    const people = await loadPeople(db, viewer.isDemo);
    const ids = b.all ? people.map((p) => p.id) : (b.profileIds ?? []).filter((x) => people.some((p) => p.id === x));
    if (!ids.length) return fail("Choose who to include.");
    const res = await addEmployeesToCycle(db, viewer, c, ids);
    // Adding people to an open cycle opens their reviews straight away.
    if (c.status === "OPEN") await openReviews(db, viewer.isDemo, c);
    return NextResponse.json({ ok: true, ...res });
  }

  if (b.action === "open") {
    if (c.status !== "DRAFT") return fail("Only a draft cycle can be opened.");
    const { count } = await db.from("perf_reviews").select("id", { count: "exact", head: true }).eq("cycle_id", id);
    if (!count) return fail("Add people to the cycle first.");
    await db.from("perf_cycles").update({ status: "OPEN", opened_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
    const n = await openReviews(db, viewer.isDemo, c);
    await audit(db, viewer, "CYCLE_OPENED", "perf_cycle", id, null, { reviews: n });
    return NextResponse.json({ ok: true, opened: n });
  }

  if (b.action === "remind") {
    const { data: reviews } = await db.from("perf_reviews").select("id").eq("cycle_id", id).in("status", ["OPEN", "IN_PROGRESS", "AWAITING_MANAGER"]);
    const ids = (reviews ?? []).map((r) => r.id);
    const { data: pending } = ids.length ? await db.from("perf_assignments").select("id, reviewer_id").in("review_id", ids).in("status", ["PENDING", "IN_PROGRESS"]) : { data: [] as { id: string; reviewer_id: string }[] };
    const overdue = c.due_date < new Date().toISOString().slice(0, 10);
    for (const a of pending ?? []) {
      await notify(db, a.reviewer_id, overdue ? "Review overdue" : "Review due soon", `You have a review form to complete for ${c.name} (due ${c.due_date}).`, `/reviews/form/${a.id}`, viewer.isDemo);
    }
    await audit(db, viewer, "CYCLE_REMINDERS_SENT", "perf_cycle", id, null, { count: pending?.length ?? 0 });
    return NextResponse.json({ ok: true, reminded: pending?.length ?? 0 });
  }

  if (b.action === "close") {
    if (c.status !== "OPEN") return fail("Only an open cycle can be closed.");
    const { data: reviews } = await db.from("perf_reviews").select("id, status, version").eq("cycle_id", id);
    const unfinished = (reviews ?? []).filter((r) => !["FINALISED", "LOCKED"].includes(r.status));
    if (unfinished.length) return fail(`${unfinished.length} review(s) aren't finalised yet. Finish them before closing the cycle.`);
    const now = new Date().toISOString();
    for (const r of reviews ?? []) {
      if (r.status !== "FINALISED") continue;
      await db.from("perf_reviews").update({ status: "LOCKED", locked_at: now }).eq("id", r.id);
      await db.from("perf_signoffs").insert({ review_id: r.id, action: "LOCKED", actor_id: viewer.id, review_version: r.version, is_demo: viewer.isDemo });
    }
    await db.from("perf_cycles").update({ status: "CLOSED", closed_at: now, updated_at: now }).eq("id", id);
    await audit(db, viewer, "CYCLE_CLOSED", "perf_cycle", id, null, { locked: reviews?.length ?? 0 });
    return NextResponse.json({ ok: true });
  }

  return fail("Unknown action.");
}

async function openReviews(db: Parameters<typeof notify>[0], isDemo: boolean, c: CycleRecord) {
  const { data: reviews } = await db.from("perf_reviews").select("id, employee_name").eq("cycle_id", c.id).in("status", ["DRAFT", "CONFIGURED"]);
  for (const r of reviews ?? []) {
    await db.from("perf_reviews").update({ status: "OPEN" }).eq("id", r.id);
    const { data: asg } = await db.from("perf_assignments").select("id, reviewer_id, relationship").eq("review_id", r.id).neq("status", "REMOVED");
    for (const a of asg ?? []) {
      const what = a.relationship === "SELF" ? "your self-reflection" : `a review for ${r.employee_name}`;
      await notify(db, a.reviewer_id, "Review assigned", `${c.name}: please complete ${what} by ${c.due_date}.`, `/reviews/form/${a.id}`, isDemo);
    }
  }
  return reviews?.length ?? 0;
}
