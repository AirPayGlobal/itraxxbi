import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin, loadConfigs } from "@/lib/performance/server";
import { validateConfigRow } from "@/lib/performance/config-validation";
import { DATE, fail, setup } from "../../../_shared";

type Params = { params: Promise<{ id: string }> };

/** Activate a valid draft. The previously active version of the same code is retired; activated versions are frozen. */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can activate review templates.", 403);
  const { id } = await params;
  const rows = await loadConfigs(db);
  const row = rows.find((r) => r.id === id);
  if (!row || row.builtIn) return fail("Version not found.", 404);
  if (row.status !== "DRAFT") return fail("Only drafts can be activated.", 409);
  const body = (await request.json().catch(() => ({}))) as { effectiveFrom?: string; changeNote?: string };
  if (body.effectiveFrom && !DATE.test(body.effectiveFrom)) return fail("Choose a valid effective date.");
  const note = body.changeNote?.trim() || row.change_note;
  if (!note) return fail("Describe what changed in this version.");
  const v = validateConfigRow(row, rows);
  if (v.errors.length) return fail(`This version can't be activated yet: ${v.errors.join(" ")}`);
  const previous = rows.find((r) => r.code === row.code && r.status === "ACTIVE" && !r.builtIn);
  const { error } = await db.from("perf_configs")
    .update({ status: "ACTIVE", activated_by_id: viewer.id, change_note: note, effective_from: body.effectiveFrom || null })
    .eq("id", row.id).eq("status", "DRAFT");
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "CONFIG_ACTIVATED", "perf_config", row.id, previous ? { id: previous.id, version: previous.version } : null, { code: row.code, version: row.version, note });
  return NextResponse.json({ ok: true, warnings: v.warnings });
}
