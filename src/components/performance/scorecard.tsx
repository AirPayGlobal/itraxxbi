"use client";

import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Clock, Info, Lock, ShieldCheck } from "lucide-react";
import { cn, formatDateTime } from "@/lib/utils";
import { display2 } from "@/lib/performance/scoring";
import type { ComponentResult, MetricResult } from "@/lib/performance/scoring";
import type { PerformanceFact } from "@/lib/performance/metrics";
import type { LiveResult } from "@/lib/performance/server";
import type { MetricDef, PlatformMetricKey } from "@/lib/performance/types";
import { EXCLUSION_REASONS, PLATFORM_METRICS, RATING_LABELS } from "@/lib/performance/defaults";

const STATUS_TEXT: Record<string, { label: string; tone: string }> = {
  SCORED: { label: "Scored", tone: "bg-emerald-50 text-emerald-700" },
  PARTIAL: { label: "Partial data", tone: "bg-amber-50 text-amber-700" },
  PENDING: { label: "Pending", tone: "bg-gray-100 text-gray-600" },
  SUPPRESSED: { label: "Protected", tone: "bg-gray-100 text-gray-600" },
  INSUFFICIENT: { label: "Insufficient data", tone: "bg-amber-50 text-amber-700" },
  NOT_APPLICABLE: { label: "Not used", tone: "bg-gray-50 text-gray-400" },
  MANAGER_VALIDATED: { label: "Manager-validated", tone: "bg-indigo-50 text-indigo-700" },
  INSUFFICIENT_DATA: { label: "Insufficient data", tone: "bg-amber-50 text-amber-700" },
  MISSING_RATING: { label: "Needs evidence-based rating", tone: "bg-gray-100 text-gray-600" },
};

const OUTCOME: Record<string, { label: string; tone: string }> = {
  ON_TIME: { label: "On time", tone: "bg-emerald-50 text-emerald-700" },
  MET: { label: "Met", tone: "bg-emerald-50 text-emerald-700" },
  FIRST_PASS: { label: "First pass", tone: "bg-emerald-50 text-emerald-700" },
  NOT_REOPENED: { label: "Stayed resolved", tone: "bg-emerald-50 text-emerald-700" },
  LATE: { label: "Late", tone: "bg-amber-50 text-amber-700" },
  MISSED: { label: "Missed", tone: "bg-red-50 text-red-700" },
  OVERDUE: { label: "Overdue", tone: "bg-red-50 text-red-700" },
  REWORKED: { label: "Reworked", tone: "bg-amber-50 text-amber-700" },
  REOPENED: { label: "Reopened", tone: "bg-amber-50 text-amber-700" },
  OPEN_OVERDUE: { label: "Open past target", tone: "bg-red-50 text-red-700" },
  EXCLUDED: { label: "Excluded", tone: "bg-gray-100 text-gray-600" },
};

function Pill({ status, map = STATUS_TEXT }: { status: string; map?: Record<string, { label: string; tone: string }> }) {
  const s = map[status] ?? { label: status, tone: "bg-gray-100 text-gray-600" };
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", s.tone)}>{s.label}</span>;
}

function fmtValue(v: number | null | undefined, unit: string) {
  if (v === null || v === undefined) return "–";
  if (unit === "%") return `${Math.round(v * 10) / 10}%`;
  if (unit === "rating") return v.toFixed(2);
  if (unit === "× target") return `${v.toFixed(2)}×`;
  return `${Math.round(v * 100) / 100} ${unit}`;
}

function metricKeys(def: MetricDef | undefined): PlatformMetricKey[] {
  if (!def) return [];
  const keys: PlatformMetricKey[] = [];
  if (def.platformKey) keys.push(def.platformKey);
  for (const s of def.subMetrics ?? []) if (s.platformKey) keys.push(s.platformKey);
  if (def.formula) for (const k of Object.keys(PLATFORM_METRICS)) if (def.formula.includes(k)) keys.push(k as PlatformMetricKey);
  return [...new Set(keys)];
}

export interface FactActions {
  canExclude: boolean;
  onExclude: (fact: PerformanceFact) => void;
  onRevoke: (fact: PerformanceFact) => void;
  onOpen: (fact: PerformanceFact) => void;
}

function FactList({ facts, actions }: { facts: PerformanceFact[]; actions?: FactActions }) {
  const [all, setAll] = useState(false);
  if (!facts.length) return <p className="px-3 py-2 text-xs text-gray-500">No items counted in this period.</p>;
  const sorted = [...facts].sort((a, b) => (a.outcome === "EXCLUDED" ? 1 : 0) - (b.outcome === "EXCLUDED" ? 1 : 0) || (b.deadline ?? "").localeCompare(a.deadline ?? ""));
  const shown = all ? sorted : sorted.slice(0, 12);
  return (
    <div className="divide-y divide-gray-100">
      {shown.map((f, i) => (
        <div key={`${f.metric}-${f.sourceId}-${i}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
          <Pill status={f.outcome} map={OUTCOME} />
          <button type="button" onClick={() => actions?.onOpen(f)} className="min-w-0 flex-1 truncate text-left font-medium text-gray-800 hover:text-indigo-600">
            {f.label}
          </button>
          {f.value !== undefined && <span className="text-gray-500">{f.value.toFixed(2)}× target</span>}
          {f.deadline && <span className="text-gray-500">due {formatDateTime(f.deadline)}</span>}
          {f.exclusion && <span className="text-gray-500">{EXCLUSION_REASONS[f.exclusion] ?? f.exclusion}</span>}
          {f.note && <span className="w-full pl-1 text-[11px] text-gray-500">{f.note}</span>}
          {actions?.canExclude && f.sourceType !== "inspection" && (
            f.outcome === "EXCLUDED" && !f.exclusion?.startsWith("BLOCKED") && f.exclusion !== "CANCELLED" && f.exclusion !== "ASSIGNED_AFTER_CUTOFF" && f.exclusion !== "DUPLICATE" ? (
              <button type="button" className="text-[11px] text-gray-500 underline hover:text-gray-800" onClick={() => actions.onRevoke(f)}>Revoke exclusion</button>
            ) : f.outcome !== "EXCLUDED" ? (
              <button type="button" className="text-[11px] text-gray-500 underline hover:text-gray-800" onClick={() => actions.onExclude(f)}>Exclude…</button>
            ) : null
          )}
        </div>
      ))}
      {sorted.length > 12 && (
        <button type="button" onClick={() => setAll(!all)} className="w-full px-3 py-2 text-left text-xs text-indigo-600 hover:underline">
          {all ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
    </div>
  );
}

function MetricRow({ m, def, kpi, facts, actions }: { m: MetricResult; def?: MetricDef; kpi: LiveResult["kpi"]; facts: PerformanceFact[]; actions?: FactActions }) {
  const [open, setOpen] = useState(false);
  const keys = metricKeys(def);
  const mine = facts.filter((f) => keys.includes(f.metric));
  return (
    <div className="rounded-lg border border-gray-200">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
        {open ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-gray-900">{m.name}</p>
          <p className="text-xs text-gray-500">{m.weight}% of final score</p>
        </div>
        <Pill status={m.status} />
        <span className="w-12 text-right text-sm font-semibold tabular-nums text-gray-900">{display2(m.rating)}</span>
      </button>
      {open && (
        <div className="border-t border-gray-100 bg-gray-50/60">
          {def?.definition && <p className="px-3 pt-2 text-xs text-gray-600">{def.definition}</p>}
          <div className="space-y-1 px-3 py-2">
            {(m.subResults?.length ? m.subResults : [m]).map((s) => {
              const sub = def?.subMetrics?.find((x) => x.key === s.key);
              const pk = sub?.platformKey ?? (s.key === m.key ? def?.platformKey : undefined);
              const v = pk ? kpi[pk] : undefined;
              const unit = pk ? PLATFORM_METRICS[pk]?.unit ?? "" : s.unit;
              const th = sub?.thresholds ?? (s.key === m.key ? def?.thresholds : undefined);
              return (
                <div key={s.key} className="rounded-md bg-white px-3 py-2 text-xs shadow-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-gray-800">{s.name}</span>
                    {m.subResults?.length ? <span className="text-gray-400">{s.weight}% of this metric</span> : null}
                    <span className="ml-auto flex items-center gap-2">
                      <span className="text-gray-600">{fmtValue(v?.value ?? s.value, unit)}</span>
                      <Pill status={s.status} />
                      <span className="w-10 text-right font-semibold tabular-nums">{display2(s.rating)}</span>
                    </span>
                  </div>
                  {v?.detail && <p className="mt-1 text-gray-500">{v.detail}</p>}
                  {th && (
                    <p className="mt-1 text-gray-400">
                      Targets: {th.map((x, i) => `${i + 1} = ${fmtValue(x, unit)}`).join(" · ")}
                      {(sub?.minSample ?? def?.minSample) ? ` · minimum sample ${sub?.minSample ?? def?.minSample}` : ""}
                    </p>
                  )}
                  {s.evidence && <p className="mt-1 text-gray-500">Evidence: {s.evidence}</p>}
                </div>
              );
            })}
          </div>
          {keys.length > 0 && (
            <div className="mx-3 mb-3 rounded-md border border-gray-200 bg-white">
              <p className="border-b border-gray-100 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Items behind this metric</p>
              <FactList facts={mine} actions={actions} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ComponentTile({ c }: { c: ComponentResult }) {
  if (c.status === "NOT_APPLICABLE") return null;
  const waiting = c.code !== "OBJECTIVE" && (c.status === "PENDING" || c.status === "SUPPRESSED");
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-gray-500">{c.name}</p>
        <span className="text-xs text-gray-400">{Math.round(c.effectiveWeight * 100) / 100}%</span>
      </div>
      <p className="mt-1 text-xl font-bold tabular-nums text-gray-900">{waiting ? <Lock className="h-5 w-5 text-gray-300" /> : display2(c.score)}</p>
      <p className="mt-0.5 text-[11px] text-gray-500">
        {c.code === "OBJECTIVE"
          ? `${Math.round(c.coverage * 100)}% of inputs have data`
          : c.status === "SUPPRESSED"
            ? "Hidden until at least 3 reviewers respond"
            : waiting
              ? "Collected in the review cycle"
              : `${Math.round(c.coverage * 100)}% coverage`}
      </p>
    </div>
  );
}

/** The live scorecard: components, KPI metrics with drill-down, growth goals, notes and data freshness. */
export function Scorecard({ result, actions }: { result: LiveResult; actions?: FactActions }) {
  const { score, kpi, facts } = result;
  const obj = score.components.find((c) => c.code === "OBJECTIVE")!;
  const defs = new Map<string, MetricDef>(result.metricDefs.map((d) => [d.key, d]));
  const warnings = result.warnings;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Live objective score</p>
          <p className="mt-2 text-4xl font-bold tabular-nums text-gray-900">
            {display2(obj.score)}
            <span className="text-lg font-medium text-gray-400"> / 5</span>
          </p>
          <p className="mt-1 text-xs text-gray-500">
            Provisional · {Math.round(obj.coverage * 100)}% of objective inputs have data
            {score.objective.capped ? " · capped by the quality gate" : ""}
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.min(100, ((obj.score ?? 0) / 5) * 100)}%` }} />
          </div>
          <p className="mt-3 text-xs text-gray-500">
            {obj.score !== null ? `${(Math.round((obj.achievedPoints ?? 0) * 100) / 100).toFixed(2)} of ${obj.effectiveWeight} points on the objective component.` : "No objective data yet."}
            {" "}Manager and peer feedback are added in the review cycle; there&apos;s no final score until every component is in.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          {score.components.map((c) => <ComponentTile key={c.code} c={c} />)}
          <div className="col-span-2 rounded-lg border border-dashed border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
            <p className="font-medium text-gray-700">How the final score is calculated</p>
            <p className="mt-1">
              Objective × {obj.nominalWeight}% + Manager × {score.components.find((c) => c.code === "MANAGER")?.nominalWeight}%
              {score.components.filter((c) => (c.code === "PEER" || c.code === "DIRECT_REPORT") && c.nominalWeight > 0).map((c) => ` + ${c.name.replace(" feedback", "")} × ${c.nominalWeight}%`).join("")}.
              {" "}Objective = (operational KPIs × 50 + verified goals × 10) ÷ 60. Self-reflection isn&apos;t scored.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-gray-900">Operational KPIs</h3>
          <span className="text-xs text-gray-500">
            KPI score {display2(score.objective.kpiScore)} · {Math.round(score.objective.kpiCoverage * 100)}% coverage
          </span>
        </div>
        <div className="space-y-2">
          {score.objective.metrics.map((m) => (
            <MetricRow key={m.key} m={m} def={defs.get(m.key)} kpi={kpi} facts={facts} actions={actions} />
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-gray-900">Verified growth goals</h3>
          <span className="text-xs text-gray-500">Goal score {display2(score.objective.goalScore)}</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {score.objective.growth.map((g) => (
            <div key={g.key} className="rounded-lg border border-gray-200 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-gray-900">{g.name}</p>
                <span className="text-xs text-gray-400">{g.weight}%</span>
              </div>
              <p className="mt-1 text-xs text-gray-500">
                {g.goals.length ? `${g.goals.filter((x) => x.rating !== null).length} of ${g.goals.length} goals verified` : "Goals are agreed and verified in the review cycle. Only verified evidence counts, never a rating."}
              </p>
            </div>
          ))}
        </div>
      </div>

      {(score.notes.length > 0 || warnings.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {score.notes.length > 0 && (
            <div className="rounded-xl border border-gray-200 bg-white p-4 text-xs text-gray-600 shadow-sm">
              <p className="mb-2 flex items-center gap-1.5 font-semibold text-gray-800"><Info className="h-4 w-4" /> Notes</p>
              <ul className="list-disc space-y-1 pl-5">{score.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
          {warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 shadow-sm">
              <p className="mb-2 flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4" /> Data checks</p>
              <ul className="list-disc space-y-1 pl-5">{warnings.map((w) => <li key={w.code}>{w.count} × {w.message}</li>)}</ul>
            </div>
          )}
        </div>
      )}

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-400">
        <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> Calculated {formatDateTime(result.computedAt)}</span>
        {result.dataAsOf && <span>Latest work activity {formatDateTime(result.dataAsOf)}</span>}
        <span className="flex items-center gap-1"><ShieldCheck className="h-3 w-3" /> {result.config.templateName} v{result.config.templateVersion}
          {result.config.roleProfileName ? ` · ${result.config.roleProfileName} v${result.config.roleProfileVersion}` : ""}
          {result.config.roleFunction ? ` · ${result.config.roleFunction}` : ""} · {result.config.calculationVersion}</span>
        <span>Ratings: {Object.entries(RATING_LABELS).map(([k, v]) => `${k} ${v}`).join(" · ")}</span>
      </p>
    </div>
  );
}
