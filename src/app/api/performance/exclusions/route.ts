import { NextResponse, type NextRequest } from "next/server";
import { EXCLUSION_REASONS } from "@/lib/performance/defaults";
import { audit, isAdmin, isManagerPlus, loadPeople, visiblePeople } from "@/lib/performance/server";
import { fail, setup } from "../_shared";

const TABLE = { task: ["tasks", "assignee_id"], ticket: ["tickets", "assigned_to_id"], job: ["job_cards", "technician_id"], inspection: ["vehicle_inspections", "created_by_id"] } as const;
type SourceType = keyof typeof TABLE;

/** Manager or admin: approve an exclusion (with a reason code and note) so an item isn't counted. */
export async function POST(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isManagerPlus(viewer)) return fail("Only managers and administrators can approve exclusions.", 403);
  const body = (await request.json().catch(() => ({}))) as { sourceType?: string; sourceId?: string; reasonCode?: string; note?: string };
  const type = body.sourceType as SourceType;
  if (!TABLE[type]) return fail("Unknown item type.");
  if (!body.reasonCode || !EXCLUSION_REASONS[body.reasonCode]) return fail("Choose a reason.");
  const note = body.note?.trim();
  if (!note || note.length < 5) return fail("Explain why this item shouldn't count.");
  const [table, ownerCol] = TABLE[type];
  const { data: item } = await db.from(table).select(`id, is_demo, ${ownerCol}`).eq("id", body.sourceId ?? "").maybeSingle();
  if (!item || item.is_demo !== viewer.isDemo) return fail("Item not found.", 404);
  const owner = (item as Record<string, unknown>)[ownerCol] as string | null;
  if (!isAdmin(viewer)) {
    const people = await loadPeople(db, viewer.isDemo);
    const mine = visiblePeople(viewer, people).filter((p) => p.id !== viewer.id).map((p) => p.id);
    if (!owner || !mine.includes(owner)) return fail("You can only approve exclusions for people who report to you.", 403);
  }
  const { data, error } = await db.from("perf_exclusions").insert({
    source_type: type, source_id: item.id, reason_code: body.reasonCode, note, created_by_id: viewer.id, is_demo: viewer.isDemo,
  }).select("id").single();
  if (error) return fail(error.code === "23505" ? "This item is already excluded." : error.message, error.code === "23505" ? 409 : 500);
  await audit(db, viewer, "EXCLUSION_APPROVED", type, item.id, null, { reason_code: body.reasonCode, note, owner });
  return NextResponse.json({ ok: true, id: data.id });
}

/** Revoke an exclusion (kept on record). */
export async function DELETE(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isManagerPlus(viewer)) return fail("Only managers and administrators can revoke exclusions.", 403);
  const sp = request.nextUrl.searchParams;
  const reason = sp.get("reason")?.trim();
  if (!reason) return fail("Give a reason for revoking.");
  const { data: ex } = await db.from("perf_exclusions").select("*").eq("source_type", sp.get("sourceType") ?? "").eq("source_id", sp.get("sourceId") ?? "")
    .is("revoked_at", null).eq("is_demo", viewer.isDemo).maybeSingle();
  if (!ex) return fail("No active exclusion for that item.", 404);
  if (!isAdmin(viewer) && ex.created_by_id !== viewer.id) return fail("Only the approver or an administrator can revoke this exclusion.", 403);
  const { error } = await db.from("perf_exclusions").update({ revoked_at: new Date().toISOString(), revoked_by_id: viewer.id, revoke_reason: reason }).eq("id", ex.id);
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "EXCLUSION_REVOKED", ex.source_type, ex.source_id, ex, null, reason);
  return NextResponse.json({ ok: true });
}
