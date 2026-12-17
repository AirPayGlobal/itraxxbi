import { NextResponse, type NextRequest } from "next/server";
import { liveProjection, loadPeople, visiblePeople } from "@/lib/performance/server";
import { DATE, fail, setup } from "../_shared";

/**
 * Live objective projection for one person over a period. Employees see their own; managers see
 * their reporting line; administrators see everyone. No ranking or comparison is returned.
 */
export async function GET(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const sp = request.nextUrl.searchParams;
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to) || from > to) return fail("Choose a valid period.");
  const people = await loadPeople(db, viewer.isDemo);
  const subjectId = sp.get("profileId") || viewer.id;
  const subject = visiblePeople(viewer, people).find((p) => p.id === subjectId);
  if (!subject) return fail("You can only view your own performance or that of people who report to you.", 403);
  try {
    const result = await liveProjection(db, subject, people, from, to);
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    return fail(`Couldn't calculate: ${(e as Error).message}`, 500);
  }
}
