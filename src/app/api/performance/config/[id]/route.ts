import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin, liveProjection, loadConfigs, loadPeople, type ConfigRow } from "@/lib/performance/server";
import { validateConfigRow } from "@/lib/performance/config-validation";
import { DATE, fail, setup } from "../../_shared";

type Params = { params: Promise<{ id: string }> };

async function load(params: Params["params"]) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  if (!isAdmin(ctx.viewer)) return fail("Only administrators can manage review templates.", 403);
  const { id } = await params;
  const rows = await loadConfigs(ctx.db);
  const row = rows.find((r) => r.id === id);
  if (!row) return fail("Version not found.", 404);
  return { ...ctx, rows, row };
}

/** Save changes to a draft. Invalid drafts can be saved; they can't be activated. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const ctx = await load(params);
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer, row, rows } = ctx;
  if (row.status !== "DRAFT" || row.builtIn) return fail("Only drafts can be edited. Create a new version.", 409);
  const body = (await request.json().catch(() => ({}))) as { config?: unknown; name?: string; description?: string | null; changeNote?: string | null };
  const patch: Partial<ConfigRow> = {};
  if (body.config !== undefined) {
    if (!body.config || typeof body.config !== "object" || Array.isArray(body.config)) return fail("The configuration must be an object.");
    if (JSON.stringify(body.config).length > 200_000) return fail("The configuration is too large.");
    patch.config = body.config as ConfigRow["config"];
  }
  if (body.name !== undefined) {
    if (!body.name.trim()) return fail("Give it a name.");
    patch.name = body.name.trim();
  }
  if (body.description !== undefined) patch.description = body.description?.trim() || null;
  if (body.changeNote !== undefined) patch.change_note = body.changeNote?.trim() || null;
  const { error } = await db.from("perf_configs").update(patch).eq("id", row.id).eq("status", "DRAFT");
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "CONFIG_DRAFT_EDITED", "perf_config", row.id, { name: row.name, config: row.config }, patch);
  const updated = { ...row, ...patch } as ConfigRow;
  return NextResponse.json({ ok: true, validation: validateConfigRow(updated, rows) });
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  const ctx = await load(params);
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer, row } = ctx;
  if (row.status !== "DRAFT" || row.builtIn) return fail("Only drafts can be deleted. Retire the version instead.", 409);
  const { error } = await db.from("perf_configs").delete().eq("id", row.id);
  if (error) return fail(error.message, 500);
  await audit(db, viewer, "CONFIG_DRAFT_DELETED", "perf_config", row.id, { code: row.code, version: row.version }, null);
  return NextResponse.json({ ok: true });
}

/** Preview: calculate a person's live projection with this version instead of their current one. */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await load(params);
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer, row, rows } = ctx;
  const body = (await request.json().catch(() => ({}))) as { profileId?: string; from?: string; to?: string };
  if (!DATE.test(body.from ?? "") || !DATE.test(body.to ?? "")) return fail("Choose a valid period.");
  const v = validateConfigRow(row, rows);
  if (v.errors.length) return fail(`Fix the validation errors before previewing: ${v.errors[0]}`);
  const people = await loadPeople(db, viewer.isDemo);
  const subject = people.find((p) => p.id === body.profileId);
  if (!subject) return fail("Choose a person to preview with.");
  try {
    const result = await liveProjection(db, subject, people, body.from!, body.to!, row);
    await audit(db, viewer, "CONFIG_PREVIEWED", "perf_config", row.id, null, { subject: subject.id });
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    return fail((e as Error).message, 500);
  }
}
