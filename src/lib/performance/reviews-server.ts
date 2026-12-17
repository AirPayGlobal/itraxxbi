import "server-only";
// Database operations for review cycles (service role). Every caller checks access first;
// everything material is audit-logged and every query is scoped to the viewer's dataset (is_demo).

import { audit, liveProjection, loadConfigs, loadPeople, reportsOf, resolveConfig, type Db, type EmployeeSettings, type PersonLite, type Viewer } from "./server";
import { computeReviewScore, progressStatus, type AssignmentRecord, type GoalRecord, type ReviewRecord } from "./workflow";
import type { RaterSource } from "./types";

export interface CycleRecord {
  id: string;
  name: string;
  period_start: string;
  period_end: string;
  cutoff_date: string;
  due_date: string;
  status: "DRAFT" | "OPEN" | "CLOSED";
  notes: string | null;
  opened_at: string | null;
  closed_at: string | null;
  created_at: string;
  is_demo: boolean;
}

/** In-app notification. Never includes ratings or scores (spec 17). */
export async function notify(db: Db, userId: string | null | undefined, title: string, message: string, link: string, isDemo: boolean) {
  if (!userId) return;
  await db.from("notifications").insert({ user_id: userId, title, message, type: "TASK", channel: "APP", is_read: false, link, is_demo: isDemo });
}

/** The employee's manager's managers (for calibration rights). */
export function uplineOf(people: PersonLite[], managerId: string | null): string[] {
  const out: string[] = [];
  let cur = people.find((p) => p.id === managerId)?.reports_to_id ?? null;
  while (cur && !out.includes(cur)) {
    out.push(cur);
    cur = people.find((p) => p.id === cur)?.reports_to_id ?? null;
  }
  return out;
}

export async function loadReview(db: Db, id: string, isDemo: boolean) {
  const { data } = await db.from("perf_reviews").select("*").eq("id", id).eq("is_demo", isDemo).maybeSingle();
  if (!data) return null;
  const review = { ...data, provisional_score: num(data.provisional_score), calibrated_score: num(data.calibrated_score), final_score: num(data.final_score) } as ReviewRecord;
  const [{ data: assignments }, { data: goals }] = await Promise.all([
    db.from("perf_assignments").select("*").eq("review_id", id),
    db.from("perf_goals").select("*").eq("employee_id", review.employee_id).eq("is_demo", isDemo).order("due_date"),
  ]);
  return {
    review,
    assignments: (assignments ?? []) as AssignmentRecord[],
    goals: ((goals ?? []) as GoalRecord[]).map((g) => ({ ...g, weight: num(g.weight), completion_percentage: num(g.completion_percentage) })),
  };
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Creates reviews for people in a cycle: snapshots, frozen configuration and default reviewers. */
export async function addEmployeesToCycle(db: Db, viewer: Viewer, cycle: CycleRecord, profileIds: string[]) {
  const people = await loadPeople(db, viewer.isDemo);
  const configs = await loadConfigs(db);
  const { data: settingsRows } = await db.from("perf_employee_settings").select("profile_id, template_code, role_profile_code, role_function").in("profile_id", profileIds);
  const { data: existing } = await db.from("perf_reviews").select("employee_id").eq("cycle_id", cycle.id);
  const { data: previous } = await db.from("perf_reviews").select("employee_id, period_end, finalised_at").in("employee_id", profileIds).neq("cycle_id", cycle.id).in("status", ["FINALISED", "LOCKED"]);
  const { data: company } = await db.from("company_settings").select("company_name").limit(1).maybeSingle();
  const taken = new Set((existing ?? []).map((r) => r.employee_id));
  const created: string[] = [];
  const skipped: { name: string; reason: string }[] = [];

  for (const pid of profileIds) {
    const person = people.find((p) => p.id === pid);
    if (!person) continue;
    if (taken.has(pid)) { skipped.push({ name: person.name, reason: "already in this cycle" }); continue; }
    const directReports = people.filter((p) => p.reports_to_id === pid);
    const settings = (settingsRows ?? []).find((s) => s.profile_id === pid) as EmployeeSettings | undefined;
    const { config } = resolveConfig(person, settings ?? null, configs, directReports.length > 0);
    const manager = people.find((p) => p.id === person.reports_to_id) ?? null;
    const last = (previous ?? []).filter((r) => r.employee_id === pid).sort((a, b) => (b.period_end ?? "").localeCompare(a.period_end ?? ""))[0];
    const { data: review, error } = await db.from("perf_reviews").insert({
      cycle_id: cycle.id,
      employee_id: pid,
      employee_name: person.name,
      company: company?.company_name ?? null,
      department: person.department,
      position: person.job_title,
      manager_id: manager?.id ?? null,
      manager_name: manager?.name ?? null,
      reviewer_id: manager?.id ?? null,
      reviewer_name: manager?.name ?? null,
      reviewer_title: manager?.job_title ?? null,
      template_code: config.templateCode,
      template_version: config.templateVersion,
      role_profile_code: config.roleProfileCode,
      role_profile_version: config.roleProfileVersion,
      role_function: config.roleFunction,
      calculation_version: config.calculationVersion,
      config,
      period_start: cycle.period_start,
      period_end: cycle.period_end,
      last_review_date: last?.period_end ?? null,
      first_review: !last,
      status: "CONFIGURED",
      created_by_id: viewer.id,
      is_demo: viewer.isDemo,
    }).select("id").single();
    if (error || !review) { skipped.push({ name: person.name, reason: error?.message ?? "couldn't create" }); continue; }

    const rows: { reviewer_id: string; relationship: RaterSource }[] = [{ reviewer_id: pid, relationship: "SELF" }];
    if (manager) rows.push({ reviewer_id: manager.id, relationship: "MANAGER" });
    if (config.componentWeights.DIRECT_REPORT > 0) for (const r of directReports) rows.push({ reviewer_id: r.id, relationship: "DIRECT_REPORT" });
    await db.from("perf_assignments").insert(rows.map((r) => ({ ...r, review_id: review.id, due_at: cycle.due_date, created_by_id: viewer.id, is_demo: viewer.isDemo })));
    created.push(person.name);
    if (!manager) skipped.push({ name: person.name, reason: "added without a line manager; set one so they get a manager assessment" });
  }
  await audit(db, viewer, "CYCLE_EMPLOYEES_ADDED", "perf_cycle", cycle.id, null, { created, skipped });
  return { created, skipped };
}

/** Recomputes and stores the derived status (and provisional score) after input changes. */
export async function refreshReview(db: Db, reviewId: string, isDemo: boolean) {
  const bundle = await loadReview(db, reviewId, isDemo);
  if (!bundle) return null;
  const { review, assignments, goals } = bundle;
  const status = progressStatus(review, assignments);
  const patch: Record<string, unknown> = {};
  if (status !== review.status) patch.status = status;
  if (!["FINALISED", "LOCKED"].includes(review.status)) {
    const score = computeReviewScore(review, assignments, goals);
    patch.provisional_score = score.finalScore;
  }
  if (Object.keys(patch).length) await db.from("perf_reviews").update(patch).eq("id", reviewId);
  if (patch.status === "AWAITING_MANAGER" && review.manager_id) {
    await notify(db, review.manager_id, "Ready for your assessment", `Feedback for ${review.employee_name} is in. Please complete your manager assessment.`, `/reviews/${reviewId}`, isDemo);
  }
  if (patch.status === "AWAITING_CALIBRATION") {
    const people = await loadPeople(db, isDemo);
    const targets = new Set([...uplineOf(people, review.manager_id), ...people.filter((p) => p.role === "ADMIN").map((p) => p.id)]);
    for (const t of targets) await notify(db, t, "Calibration required", `The review for ${review.employee_name} is ready for calibration.`, `/reviews/${reviewId}`, isDemo);
  }
  return { ...review, ...patch } as ReviewRecord;
}

/** Captures the immutable KPI evidence at the cut-off using the review's frozen configuration. */
export async function captureSnapshot(db: Db, viewer: Viewer, review: ReviewRecord) {
  if (review.kpi_snapshot) throw new Error("The KPI snapshot is already captured.");
  const people = await loadPeople(db, review.is_demo);
  const subject = people.find((p) => p.id === review.employee_id) ?? {
    id: review.employee_id, name: review.employee_name, role: "STAFF", job_title: review.position, department: review.department, reports_to_id: review.manager_id, is_demo: review.is_demo,
  };
  const { data: cycle } = await db.from("perf_cycles").select("cutoff_date").eq("id", review.cycle_id).single();
  const to = cycle?.cutoff_date && cycle.cutoff_date < review.period_end ? cycle.cutoff_date : review.period_end;
  const live = await liveProjection(db, subject, people, review.period_start, to, null, review.config);
  const snapshot = {
    values: live.kpi,
    facts: live.facts,
    computedAt: live.computedAt,
    dataAsOf: live.dataAsOf,
    warnings: live.warnings,
    period: { from: review.period_start, to },
    teamIds: reportsOf(people, review.employee_id).filter((p) => p.reports_to_id === review.employee_id).map((p) => p.id),
  };
  const { error } = await db.from("perf_reviews").update({ kpi_snapshot: snapshot, kpi_snapshot_at: live.computedAt }).eq("id", review.id).is("kpi_snapshot", null);
  if (error) throw new Error(error.message);
  await audit(db, viewer, "KPI_SNAPSHOT_CAPTURED", "perf_review", review.id, null, { period: snapshot.period, facts: live.facts.length });
  return refreshReview(db, review.id, review.is_demo);
}

/** People in the viewer's dataset plus a name lookup. */
export async function peopleAndNames(db: Db, isDemo: boolean) {
  const people = await loadPeople(db, isDemo);
  return { people, names: new Map(people.map((p) => [p.id, p.name])) };
}
