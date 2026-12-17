import { NextResponse, type NextRequest } from "next/server";
import { audit, isAdmin, loadConfigs, loadPeople, reportsOf, visiblePeople } from "@/lib/performance/server";
import { fail, setup } from "../_shared";

/** People the viewer may look at, with their performance settings and reporting line. */
export async function GET() {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  const people = await loadPeople(db, viewer.isDemo);
  const visible = visiblePeople(viewer, people);
  const { data: settings } = await db
    .from("perf_employee_settings")
    .select("profile_id, template_code, role_profile_code, role_function")
    .in("profile_id", visible.map((p) => p.id));
  const configs = isAdmin(viewer)
    ? (await loadConfigs(db)).filter((c) => c.status === "ACTIVE").map((c) => ({
        code: c.code, kind: c.kind, name: c.name, version: c.version,
        functions: c.kind === "ROLE_PROFILE" ? ((c.config as { functions?: string[] }).functions ?? []) : [],
      }))
    : [];
  return NextResponse.json({
    ok: true,
    viewer: { id: viewer.id, role: viewer.role },
    people: visible.map((p) => ({
      ...p,
      directReports: people.filter((x) => x.reports_to_id === p.id).length,
      settings: settings?.find((s) => s.profile_id === p.id) ?? null,
    })),
    configs,
  });
}

type Body = {
  profileId?: string;
  reportsToId?: string | null;
  templateCode?: string | null;
  roleProfileCode?: string | null;
  roleFunction?: string | null;
};

/** Admin: set a person's line manager, review template, role profile and function. */
export async function PUT(request: NextRequest) {
  const ctx = await setup();
  if (ctx instanceof NextResponse) return ctx;
  const { db, viewer } = ctx;
  if (!isAdmin(viewer)) return fail("Only administrators can change performance settings.", 403);
  const body = (await request.json().catch(() => ({}))) as Body;
  const people = await loadPeople(db, viewer.isDemo);
  const person = people.find((p) => p.id === body.profileId);
  if (!person) return fail("Choose a person.");

  const configs = await loadConfigs(db);
  const active = (code: string | null | undefined, kind: string) =>
    !code || configs.some((c) => c.code === code && c.kind === kind && c.status === "ACTIVE");
  if (!active(body.templateCode, "TEMPLATE")) return fail("That template has no active version.");
  if (!active(body.roleProfileCode, "ROLE_PROFILE")) return fail("That role profile has no active version.");

  if (body.reportsToId !== undefined) {
    const managerId = body.reportsToId || null;
    if (managerId) {
      if (managerId === person.id) return fail("Someone can't report to themselves.");
      if (!people.some((p) => p.id === managerId)) return fail("Choose an active staff member as line manager.");
      if (reportsOf(people, person.id).some((p) => p.id === managerId)) return fail("That would create a circular reporting line.");
    }
    if (managerId !== person.reports_to_id) {
      const { error } = await db.from("profiles").update({ reports_to_id: managerId }).eq("id", person.id);
      if (error) return fail(error.message, 500);
      await audit(db, viewer, "REPORTING_LINE_CHANGED", "profile", person.id, { reports_to_id: person.reports_to_id }, { reports_to_id: managerId });
    }
  }

  const { data: before } = await db.from("perf_employee_settings").select("*").eq("profile_id", person.id).maybeSingle();
  const next = {
    profile_id: person.id,
    template_code: body.templateCode === undefined ? before?.template_code ?? null : body.templateCode || null,
    role_profile_code: body.roleProfileCode === undefined ? before?.role_profile_code ?? null : body.roleProfileCode || null,
    role_function: body.roleFunction === undefined ? before?.role_function ?? null : body.roleFunction?.trim() || null,
    updated_by_id: viewer.id,
    updated_at: new Date().toISOString(),
    is_demo: person.is_demo,
  };
  const changed = !before || ["template_code", "role_profile_code", "role_function"].some((k) => (before as Record<string, unknown>)[k] !== (next as Record<string, unknown>)[k]);
  if (changed) {
    const { error } = await db.from("perf_employee_settings").upsert(next);
    if (error) return fail(error.message, 500);
    await audit(db, viewer, "EMPLOYEE_SETTINGS_CHANGED", "profile", person.id, before, next);
  }
  return NextResponse.json({ ok: true });
}
