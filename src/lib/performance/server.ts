import "server-only";
// Server-side loading for performance data: configuration resolution, permission checks and the
// live projection. Uses the service-role client, so every function checks access itself and keeps
// demo and real data apart by the subject's is_demo flag.

import { createAdminClient } from "@/lib/supabase/admin";
import { getSignedInProfile } from "@/lib/supabase/server";
import { CALCULATION_VERSION, DEFAULT_ROLE_PROFILES, DEFAULT_TEMPLATES } from "./defaults";
import { computeMetrics, type PerformanceFact } from "./metrics";
import { scoreReview, type ScoreResult } from "./scoring";
import type { KpiValues, MetricDef, ReviewConfig, RoleProfileConfig, TemplateConfig } from "./types";

export type Db = ReturnType<typeof createAdminClient>;

export interface Viewer {
  id: string;
  role: string;
  isDemo: boolean;
}

export interface PersonLite {
  id: string;
  name: string;
  role: string;
  job_title: string | null;
  department: string | null;
  reports_to_id: string | null;
  is_demo: boolean;
}

export interface ConfigRow {
  id: string;
  kind: "TEMPLATE" | "ROLE_PROFILE";
  code: string;
  name: string;
  description: string | null;
  version: number;
  status: "DRAFT" | "ACTIVE" | "RETIRED";
  config: TemplateConfig | RoleProfileConfig;
  change_note: string | null;
  effective_from: string | null;
  effective_to: string | null;
  activated_at: string | null;
  created_at: string;
  /** Built-in defaults that haven't been saved to the database yet. */
  builtIn?: boolean;
}

export const PERFORMANCE_ENABLED = process.env.NEXT_PUBLIC_PERFORMANCE !== "off";

/** The signed-in viewer with their demo flag, or null. */
export async function getViewer(db: Db): Promise<Viewer | null> {
  const p = await getSignedInProfile();
  if (!p) return null;
  const { data } = await db.from("profiles").select("id, role, is_demo").eq("id", p.id).maybeSingle();
  if (!data) return null;
  return { id: data.id, role: data.role, isDemo: !!data.is_demo };
}

export const isAdmin = (v: Viewer) => v.role === "ADMIN";
export const isManagerPlus = (v: Viewer) => v.role === "ADMIN" || v.role === "MANAGER";

/** Active staff in the viewer's dataset (real or demo). */
export async function loadPeople(db: Db, isDemo: boolean): Promise<PersonLite[]> {
  const { data } = await db
    .from("profiles")
    .select("id, name, role, job_title, department, reports_to_id, is_demo, is_active")
    .in("role", ["ADMIN", "MANAGER", "TECHNICIAN", "STAFF"])
    .eq("is_active", true)
    .eq("is_demo", isDemo)
    .order("name");
  return (data ?? []) as PersonLite[];
}

/** Everyone below a person in the reporting line (direct and indirect). */
export function reportsOf(people: PersonLite[], managerId: string): PersonLite[] {
  const out: PersonLite[] = [];
  const seen = new Set<string>([managerId]);
  let frontier = [managerId];
  while (frontier.length) {
    const next = people.filter((p) => p.reports_to_id && frontier.includes(p.reports_to_id) && !seen.has(p.id));
    next.forEach((p) => seen.add(p.id));
    out.push(...next);
    frontier = next.map((p) => p.id);
  }
  return out;
}

/** People whose performance the viewer may see: themselves, their reporting line, or everyone for admins. */
export function visiblePeople(viewer: Viewer, people: PersonLite[]): PersonLite[] {
  if (isAdmin(viewer)) return people;
  const self = people.filter((p) => p.id === viewer.id);
  return [...self, ...reportsOf(people, viewer.id)];
}

// ---- Configuration ------------------------------------------------------------------------------

function builtInRows(): ConfigRow[] {
  const now = new Date(0).toISOString();
  return [
    ...DEFAULT_TEMPLATES.map((t) => ({
      id: `builtin:${t.code}`, kind: "TEMPLATE" as const, code: t.code, name: t.name, description: null, version: 0,
      status: "ACTIVE" as const, config: t.config, change_note: "Built-in default (spec v2.0)", effective_from: null,
      effective_to: null, activated_at: null, created_at: now, builtIn: true,
    })),
    ...DEFAULT_ROLE_PROFILES.map((p) => ({
      id: `builtin:${p.code}`, kind: "ROLE_PROFILE" as const, code: p.code, name: p.name, description: p.description,
      version: 0, status: "ACTIVE" as const, config: p.config, change_note: "Built-in default (spec v2.0)",
      effective_from: null, effective_to: null, activated_at: null, created_at: now, builtIn: true,
    })),
  ];
}

/** All saved versions plus built-in defaults for codes that have no saved version. */
export async function loadConfigs(db: Db): Promise<ConfigRow[]> {
  const { data, error } = await db.from("perf_configs").select("*").order("code").order("version", { ascending: false });
  if (error) throw new Error(error.message);
  const saved = (data ?? []) as ConfigRow[];
  const codes = new Set(saved.map((r) => r.code));
  return [...saved, ...builtInRows().filter((b) => !codes.has(b.code))];
}

export function activeConfig(rows: ConfigRow[], code: string | null | undefined): ConfigRow | null {
  if (!code) return null;
  return rows.find((r) => r.code === code && r.status === "ACTIVE") ?? null;
}

export interface EmployeeSettings {
  profile_id: string;
  template_code: string | null;
  role_profile_code: string | null;
  role_function: string | null;
}

/** Picks the template and role profile that apply to a person (explicit settings first, then sensible defaults). */
export function resolveConfig(
  person: PersonLite,
  settings: EmployeeSettings | null,
  rows: ConfigRow[],
  hasReports: boolean,
  preview?: ConfigRow | null,
): { config: ReviewConfig; template: ConfigRow; profile: ConfigRow | null; defaulted: string[] } {
  const defaulted: string[] = [];
  const manages = hasReports || person.role === "MANAGER";
  let template = preview?.kind === "TEMPLATE" ? preview : activeConfig(rows, settings?.template_code);
  if (!template) {
    template = activeConfig(rows, manages ? "M2M_MGR" : "M2M_IC") ?? activeConfig(rows, "M2M_IC")!;
    defaulted.push("template");
  }
  let profile = preview?.kind === "ROLE_PROFILE" ? preview : activeConfig(rows, settings?.role_profile_code);
  if (!profile && !settings?.role_profile_code && (template.config as TemplateConfig).kind === "INDIVIDUAL") {
    profile = activeConfig(rows, person.role === "TECHNICIAN" ? "TECHNICAL" : "OPS_ADMIN");
    if (profile) defaulted.push("role profile");
  }
  const t = template.config as TemplateConfig;
  const p = profile?.config as RoleProfileConfig | undefined;
  const config: ReviewConfig = {
    ...t,
    templateCode: template.code,
    templateName: template.name,
    templateVersion: template.version,
    roleProfileCode: profile?.code ?? null,
    roleProfileName: profile?.name ?? null,
    roleProfileVersion: profile?.version ?? null,
    roleFunction: settings?.role_function ?? null,
    objectives: p?.metrics?.length ? p.metrics : t.defaultObjectives,
    calculationVersion: CALCULATION_VERSION,
  };
  return { config, template, profile, defaulted };
}

// ---- Live projection ----------------------------------------------------------------------------

export interface SyncWarning {
  code: string;
  message: string;
  count: number;
}

export interface LiveResult {
  subject: PersonLite;
  period: { from: string; to: string };
  config: {
    templateCode: string;
    templateName: string;
    templateVersion: number;
    roleProfileCode: string | null;
    roleProfileName: string | null;
    roleProfileVersion: number | null;
    roleFunction: string | null;
    defaulted: string[];
    calculationVersion: string;
  };
  teamSize: number;
  /** Definitions of the KPI metrics used (for showing targets, thresholds and definitions). */
  metricDefs: MetricDef[];
  kpi: KpiValues;
  facts: PerformanceFact[];
  score: ScoreResult;
  computedAt: string;
  /** Latest recorded work event in this dataset: how fresh the source history is. */
  dataAsOf: string | null;
  warnings: SyncWarning[];
}

const DAY = 86_400_000;

/** Calculates the live objective projection for one person over a period. */
export async function liveProjection(
  db: Db,
  subject: PersonLite,
  people: PersonLite[],
  from: string,
  to: string,
  /** Calculate with this (draft) template or role profile instead, for previews. */
  preview?: ConfigRow | null,
  /** Use this frozen review configuration as-is (cut-off snapshots of a review). */
  frozen?: ReviewConfig | null,
): Promise<LiveResult> {
  const isDemo = subject.is_demo;
  const now = Date.now();
  const endIso = new Date(Date.parse(`${to}T23:59:59Z`)).toISOString();
  const startIso = new Date(Date.parse(`${from}T00:00:00Z`) - 120 * DAY).toISOString();
  const team = reportsOf(people, subject.id).filter((p) => p.reports_to_id === subject.id);

  const [configs, settingsRes, tasksRes, ticketsRes, jobsRes, inspRes, exclRes, freshRes] = await Promise.all([
    loadConfigs(db),
    db.from("perf_employee_settings").select("profile_id, template_code, role_profile_code, role_function").eq("profile_id", subject.id).maybeSingle(),
    db.from("tasks").select("id, title, status, priority, due_date, original_due_date, completed_at, submitted_at, acceptance_required, assignee_id, parent_id, blocker_type, blocked_since, created_at")
      .eq("is_demo", isDemo).lte("created_at", endIso),
    db.from("tickets").select("id, ticket_number, subject, status, priority, assigned_to_id, created_at, resolved_at, first_response_at, first_resolved_at, sla_ack_due_at, sla_resolve_due_at, sla_paused_seconds, reopened_count, last_reopened_at, merged_into_id")
      .eq("is_demo", isDemo).lte("created_at", endIso).gte("created_at", startIso),
    db.from("job_cards").select("id, job_number, title, status, technician_id, scheduled_date, completed_at").eq("is_demo", isDemo),
    db.from("vehicle_inspections").select("id, status, created_by_id, created_at").eq("is_demo", isDemo).gte("created_at", startIso).lte("created_at", endIso),
    db.from("perf_exclusions").select("source_type, source_id, reason_code").eq("is_demo", isDemo).is("revoked_at", null),
    db.from("work_events").select("recorded_at").eq("is_demo", isDemo).order("recorded_at", { ascending: false }).limit(1),
  ]);
  for (const r of [tasksRes, ticketsRes, jobsRes, inspRes]) if (r.error) throw new Error(r.error.message);

  const tickets = ticketsRes.data ?? [];
  const tasks = tasksRes.data ?? [];
  const ticketIds = tickets.map((t) => t.id);
  const taskIds = tasks.map((t) => t.id);

  // Comments (first-touch) and the work-event history for the loaded items.
  const chunk = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
  const comments: { ticket_id: string; author_id: string | null; is_internal: boolean; created_at: string }[] = [];
  const staffIds = new Set(people.map((p) => p.id));
  for (const ids of chunk(ticketIds)) {
    const { data } = await db.from("ticket_comments").select("ticket_id, author_id, is_internal, created_at").in("ticket_id", ids);
    // Only replies by staff count as touches (customer replies don't).
    for (const c of data ?? []) if (c.author_id && staffIds.has(c.author_id)) comments.push(c);
  }
  const events: { id: string; source_type: string; source_id: string; event_type: string; occurred_at: string; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> | null }[] = [];
  for (const [type, ids] of [["task", taskIds], ["ticket", ticketIds]] as const) {
    for (const part of chunk(ids)) {
      const { data, error } = await db.from("work_events")
        .select("id, source_type, source_id, event_type, occurred_at, old_value, new_value")
        .eq("source_type", type).in("source_id", part).eq("is_demo", isDemo)
        .in("event_type", ["ASSIGNED", "DUE_DATE_CHANGED", "BLOCKED", "UNBLOCKED", "SUBMITTED", "ACCEPTED", "REWORK_REQUESTED", "COMPLETED", "REOPENED", "CANCELLED", "STATUS_CHANGED", "RESOLVED"]);
      if (error) throw new Error(error.message);
      events.push(...(data ?? []));
    }
  }

  const resolved = frozen
    ? { config: frozen, defaulted: [] as string[] }
    : resolveConfig(subject, (settingsRes.data as EmployeeSettings | null) ?? null, configs, team.length > 0, preview);
  const { values, facts } = computeMetrics({
    periodStart: from,
    cutoff: to,
    asOf: now,
    employeeId: subject.id,
    teamIds: team.map((p) => p.id),
    tasks,
    tickets,
    comments,
    jobs: jobsRes.data ?? [],
    inspections: inspRes.data ?? [],
    events,
    exclusions: (exclRes.data ?? []).map((e) => ({ entity: e.source_type, entity_id: e.source_id, reason_code: e.reason_code })),
    sla: resolved.config.sla,
    taskEffortPoints: resolved.config.taskEffortPoints,
  });
  const score = scoreReview({ config: resolved.config, kpi: values, responses: [], goals: [], fallbacks: [] });

  // Reconciliation: source records whose history is missing or inconsistent.
  const evByItem = new Map<string, Set<string>>();
  for (const e of events) {
    const k = `${e.source_type}:${e.source_id}`;
    if (!evByItem.has(k)) evByItem.set(k, new Set());
    evByItem.get(k)!.add(e.event_type);
  }
  const warnings: SyncWarning[] = [];
  const doneNoEvent = tasks.filter((t) => t.status === "DONE" && !["COMPLETED", "ACCEPTED"].some((x) => evByItem.get(`task:${t.id}`)?.has(x))).length;
  if (doneNoEvent) warnings.push({ code: "TASK_DONE_NO_EVENT", count: doneNoEvent, message: "Done tasks without a recorded completion event (completion time is taken from the task record)." });
  const noBaseline = tasks.filter((t) => t.due_date && !t.original_due_date).length;
  if (noBaseline) warnings.push({ code: "TASK_NO_BASELINE", count: noBaseline, message: "Tasks with a due date but no baseline deadline." });
  const noSla = tickets.filter((t) => !t.sla_resolve_due_at).length;
  if (noSla) warnings.push({ code: "TICKET_NO_SLA", count: noSla, message: "Tickets without SLA targets (the template's default hours are used)." });
  const resolvedNoEvent = tickets.filter((t) => t.first_resolved_at && !evByItem.get(`ticket:${t.id}`)?.has("RESOLVED")).length;
  if (resolvedNoEvent) warnings.push({ code: "TICKET_RESOLVED_NO_EVENT", count: resolvedNoEvent, message: "Resolved tickets without a recorded resolution event." });

  const c = resolved.config;
  return {
    subject,
    period: { from, to },
    config: {
      templateCode: c.templateCode, templateName: c.templateName, templateVersion: c.templateVersion,
      roleProfileCode: c.roleProfileCode, roleProfileName: c.roleProfileName, roleProfileVersion: c.roleProfileVersion,
      roleFunction: c.roleFunction, defaulted: resolved.defaulted, calculationVersion: c.calculationVersion,
    },
    teamSize: team.length,
    metricDefs: c.objectives,
    kpi: values,
    facts,
    score,
    computedAt: new Date(now).toISOString(),
    dataAsOf: freshRes.data?.[0]?.recorded_at ?? null,
    warnings,
  };
}

export async function audit(db: Db, viewer: Viewer, action: string, entityType: string, entityId: string | null, before: unknown, after: unknown, reason?: string | null) {
  await db.from("perf_audit_log").insert({
    actor_id: viewer.id, action, entity_type: entityType, entity_id: entityId,
    before: before ?? null, after: after ?? null, reason: reason ?? null, is_demo: viewer.isDemo,
  });
}
