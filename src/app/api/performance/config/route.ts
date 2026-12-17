import { NextResponse, type NextRequest } from "next/server";
import { PLATFORM_METRICS, EXCLUSION_REASONS } from "@/lib/performance/defaults";
import { audit, isAdmin, loadConfigs, type ConfigRow } from "@/lib/performance/server";
import { validateConfigRow } from "@/lib/performance/config-validation";
import { fail, setup } from "../_shared";

/** Admin: every template and role-profile version with its validation result. */
export async function GET() {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can manage review templates.", 403);
  const rows = await loadConfigs(db);
  return NextResponse.json({
    ok: true,
    configs: rows.map((r) => ({ ...r, validation: validateConfigRow(r, rows) })),
    platformMetrics: PLATFORM_METRICS,
    exclusionReasons: EXCLUSION_REASONS,
  });
}

/** Admin: start a new draft version, copied from an existing version (or a built-in default). */
export async function POST(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can manage review templates.", 403);
  const body = (await request.json().catch(() => ({}))) as { fromId?: string; code?: string; name?: string };
  const rows = await loadConfigs(db);
  const source = rows.find((r) => r.id === body.fromId);
  if (!source) return fail("Choose the version to copy.");
  const code = (body.code?.trim().toUpperCase() || source.code).replace(/[^A-Z0-9_]/g, "_");
  if (!/^[A-Z][A-Z0-9_]*$/.test(code)) return fail("Codes use capital letters, digits and underscores, starting with a letter.");
  const sameCode = rows.filter((r) => r.code === code && !r.builtIn);
  if (sameCode.some((r) => r.kind !== source.kind)) return fail("That code is already used for a different kind of configuration.");
  if (sameCode.some((r) => r.status === "DRAFT")) return fail(`${code} already has a draft. Edit or delete it first.`, 409);

  const insertRow = async (row: Partial<ConfigRow>) => {
    const { data, error } = await db.from("perf_configs").insert(row).select("*").single();
    if (error) throw new Error(error.message);
    return data as ConfigRow;
  };
  try {
    // Saving a built-in default for the first time records it as version 1 (active), so history starts from it.
    if (source.builtIn && code === source.code && !sameCode.length) {
      const v1 = await insertRow({ kind: source.kind, code, name: source.name, description: source.description, version: 1, config: source.config, change_note: "Built-in default (spec v2.0)", created_by_id: viewer.id } as never);
      await db.from("perf_configs").update({ status: "ACTIVE", activated_by_id: viewer.id }).eq("id", v1.id);
      await audit(db, viewer, "CONFIG_ACTIVATED", "perf_config", v1.id, null, { code, version: 1, builtIn: true });
      sameCode.push({ ...v1, status: "ACTIVE" });
    }
    const version = Math.max(0, ...sameCode.map((r) => r.version)) + 1;
    const draft = await insertRow({
      kind: source.kind, code, name: body.name?.trim() || source.name, description: source.description,
      version, config: source.config, change_note: null, created_by_id: viewer.id,
    } as never);
    await audit(db, viewer, "CONFIG_DRAFT_CREATED", "perf_config", draft.id, null, { code, version, from: source.id });
    return NextResponse.json({ ok: true, id: draft.id });
  } catch (e) {
    return fail((e as Error).message, 500);
  }
}
