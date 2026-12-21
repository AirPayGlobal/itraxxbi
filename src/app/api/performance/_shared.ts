import "server-only";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getViewer, PERFORMANCE_ENABLED, type Db, type Viewer } from "@/lib/performance/server";

export function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * Common setup: feature flag, service client and signed-in viewer. `demoObserver` lets the
 * read-only demo login (a VIEWER in the demo dataset) through on read-only endpoints; a VIEWER
 * on the live app is never allowed in.
 */
export async function setup(opts: { demoObserver?: boolean } = {}): Promise<{ db: Db; viewer: Viewer } | NextResponse> {
  if (!PERFORMANCE_ENABLED) return fail("Performance reviews aren't enabled.", 404);
  let db: Db;
  try {
    db = createAdminClient();
  } catch (e) {
    return fail((e as Error).message, 500);
  }
  const viewer = await getViewer(db);
  if (!viewer) return fail("Sign in first.", 401);
  if (isDemoObserver(viewer)) {
    if (!opts.demoObserver) return fail("The demo login is read-only.", 403);
  } else if (!["ADMIN", "MANAGER", "TECHNICIAN", "STAFF"].includes(viewer.role)) return fail("Performance is for staff accounts.", 403);
  return { db, viewer };
}

/** The read-only demo login: sees the demo organisation's reviews, never reviewer names, can't act. */
export const isDemoObserver = (viewer: Viewer) => viewer.role === "VIEWER" && viewer.isDemo;

export const DATE = /^\d{4}-\d{2}-\d{2}$/;
