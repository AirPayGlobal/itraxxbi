"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { validateConfigRow } from "@/lib/performance/config-validation";
import { COMPONENT_CODES, COMPONENT_NAMES } from "@/lib/performance/types";
import type {
  Competency,
  GrowthItem,
  MetricDef,
  PlatformMetricKey,
  RaterSource,
  RoleProfileConfig,
  SubMetric,
  TemplateConfig,
  Thresholds,
} from "@/lib/performance/types";
import type { ConfigWithValidation } from "@/lib/hooks/use-performance";

type Catalogue = Record<PlatformMetricKey, { label: string; unit: string; direction: string; description: string }>;

const input = "w-full rounded-md border border-gray-200 px-2 py-1 text-sm focus:border-indigo-400 focus:outline-none";
const num = (v: string) => (v === "" ? 0 : Number(v));
const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + (Number(b) || 0), 0) * 100) / 100;

function Total({ value, expected }: { value: number; expected: number }) {
  const ok = Math.abs(value - expected) < 0.001;
  return <span className={`text-xs font-medium ${ok ? "text-emerald-600" : "text-red-600"}`}>Total {value}% {ok ? "✓" : `(needs ${expected}%)`}</span>;
}

function ThresholdInputs({ value, onChange }: { value?: Thresholds; onChange: (t: Thresholds) => void }) {
  const th = value ?? ([0, 0, 0, 0, 0] as Thresholds);
  return (
    <div className="grid grid-cols-5 gap-1">
      {th.map((x, i) => (
        <label key={i} className="text-[10px] text-gray-500">
          {i + 1}
          <input className={input} type="number" step="any" value={x} onChange={(e) => {
            const next = [...th] as Thresholds;
            next[i] = num(e.target.value);
            onChange(next);
          }} />
        </label>
      ))}
    </div>
  );
}

function SubEditor({ sub, catalogue, onChange, onRemove }: { sub: SubMetric; catalogue: Catalogue; onChange: (s: SubMetric) => void; onRemove: () => void }) {
  return (
    <div className="grid gap-2 rounded-md border border-gray-100 bg-gray-50 p-2 md:grid-cols-12">
      <input className={`${input} md:col-span-3`} value={sub.name} onChange={(e) => onChange({ ...sub, name: e.target.value })} placeholder="Sub-measure" />
      <label className="text-[10px] text-gray-500 md:col-span-1">% <input className={input} type="number" value={sub.weight} onChange={(e) => onChange({ ...sub, weight: num(e.target.value) })} /></label>
      <select className={`${input} md:col-span-2`} value={sub.source} onChange={(e) => onChange({ ...sub, source: e.target.value as SubMetric["source"] })}>
        <option value="PLATFORM">Platform data</option>
        <option value="MANUAL">Manager-validated</option>
      </select>
      {sub.source === "PLATFORM" ? (
        <>
          <select className={`${input} md:col-span-3`} value={sub.platformKey ?? ""} onChange={(e) => {
            const k = e.target.value as PlatformMetricKey;
            onChange({ ...sub, platformKey: k, direction: (catalogue[k]?.direction as SubMetric["direction"]) ?? sub.direction });
          }}>
            <option value="">Choose data…</option>
            {Object.entries(catalogue).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <label className="text-[10px] text-gray-500 md:col-span-1">Min n <input className={input} type="number" value={sub.minSample ?? 0} onChange={(e) => onChange({ ...sub, minSample: num(e.target.value) })} /></label>
          <div className="md:col-span-11"><ThresholdInputs value={sub.thresholds} onChange={(t) => onChange({ ...sub, thresholds: t })} /></div>
        </>
      ) : <span className="text-xs text-gray-500 md:col-span-4">Rated by the manager with evidence.</span>}
      <button type="button" onClick={onRemove} className="text-gray-400 hover:text-red-600 md:col-span-1" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
    </div>
  );
}

function MetricEditor({ m, catalogue, onChange, onRemove }: { m: MetricDef; catalogue: Catalogue; onChange: (m: MetricDef) => void; onRemove: () => void }) {
  const setSource = (source: MetricDef["source"]) => {
    const base = { ...m, source };
    if (source === "MANUAL") onChange({ ...base, type: "MANUAL_RATING", unit: "rating", evidenceRequired: true, minSample: 0, subMetrics: undefined, platformKey: undefined });
    else if (source === "COMPOSITE") onChange({ ...base, type: "CALCULATED_FORMULA", unit: "rating", subMetrics: m.subMetrics?.length ? m.subMetrics : [{ key: "part_1", name: "Part 1", weight: 100, source: "PLATFORM", direction: "HIGHER_IS_BETTER", thresholds: [60, 75, 85, 92, 97], minSample: 5 }] });
    else if (source === "FORMULA") onChange({ ...base, type: "CALCULATED_FORMULA", formula: m.formula ?? "", thresholds: m.thresholds ?? [60, 75, 85, 92, 97] });
    else onChange({ ...base, type: "API_OR_PLATFORM_FIELD", thresholds: m.thresholds ?? [60, 75, 85, 92, 97] });
  };
  return (
    <div className="space-y-2 rounded-lg border border-gray-200 p-3">
      <div className="grid gap-2 md:grid-cols-12">
        <input className={`${input} md:col-span-4`} value={m.name} onChange={(e) => onChange({ ...m, name: e.target.value })} placeholder="Metric name" />
        <label className="text-[10px] text-gray-500 md:col-span-1">% of final <input className={input} type="number" step="any" value={m.weight} onChange={(e) => onChange({ ...m, weight: num(e.target.value) })} /></label>
        <select className={`${input} md:col-span-3`} value={m.source} onChange={(e) => setSource(e.target.value as MetricDef["source"])}>
          <option value="PLATFORM">Platform data</option>
          <option value="COMPOSITE">Composite (weighted sub-measures)</option>
          <option value="FORMULA">Formula over platform data</option>
          <option value="MANUAL">Manager-validated rating</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-gray-600 md:col-span-2">
          <input type="checkbox" checked={!!m.isQuality} onChange={(e) => onChange({ ...m, isQuality: e.target.checked })} /> Quality gate
        </label>
        <input className={`${input} md:col-span-1`} value={m.key} onChange={(e) => onChange({ ...m, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} title="Key" />
        <button type="button" onClick={onRemove} className="text-gray-400 hover:text-red-600 md:col-span-1" aria-label="Remove metric"><Trash2 className="h-4 w-4" /></button>
      </div>
      <textarea className={input} rows={2} value={m.definition} onChange={(e) => onChange({ ...m, definition: e.target.value })} placeholder="Plain-language definition shown to the employee" />
      {m.source === "PLATFORM" && (
        <div className="grid gap-2 md:grid-cols-12">
          <select className={`${input} md:col-span-5`} value={m.platformKey ?? ""} onChange={(e) => {
            const k = e.target.value as PlatformMetricKey;
            onChange({ ...m, platformKey: k, unit: catalogue[k]?.unit ?? m.unit, direction: (catalogue[k]?.direction as MetricDef["direction"]) ?? m.direction });
          }}>
            <option value="">Choose data…</option>
            {Object.entries(catalogue).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <label className="text-[10px] text-gray-500 md:col-span-1">Min n <input className={input} type="number" value={m.minSample} onChange={(e) => onChange({ ...m, minSample: num(e.target.value) })} /></label>
          <div className="md:col-span-6"><ThresholdInputs value={m.thresholds} onChange={(t) => onChange({ ...m, thresholds: t })} /></div>
          {m.platformKey && <p className="text-xs text-gray-500 md:col-span-12">{catalogue[m.platformKey]?.description} ({catalogue[m.platformKey]?.direction === "LOWER_IS_BETTER" ? "lower is better: thresholds go down" : "higher is better: thresholds go up"})</p>}
        </div>
      )}
      {m.source === "FORMULA" && (
        <div className="grid gap-2 md:grid-cols-12">
          <input className={`${input} font-mono md:col-span-6`} value={m.formula ?? ""} onChange={(e) => onChange({ ...m, formula: e.target.value })} placeholder="(task_on_time_rate + job_on_time_rate) / 2" />
          <select className={`${input} md:col-span-2`} value={m.direction} onChange={(e) => onChange({ ...m, direction: e.target.value as MetricDef["direction"] })}>
            <option value="HIGHER_IS_BETTER">Higher is better</option>
            <option value="LOWER_IS_BETTER">Lower is better</option>
          </select>
          <label className="text-[10px] text-gray-500 md:col-span-1">Min n <input className={input} type="number" value={m.minSample} onChange={(e) => onChange({ ...m, minSample: num(e.target.value) })} /></label>
          <div className="md:col-span-3"><ThresholdInputs value={m.thresholds} onChange={(t) => onChange({ ...m, thresholds: t })} /></div>
          <p className="text-xs text-gray-500 md:col-span-12">Allowed: platform data keys, numbers, + − × ÷, brackets, min, max, avg, abs, round. Nothing else is evaluated.</p>
        </div>
      )}
      {m.source === "COMPOSITE" && (
        <div className="space-y-1.5">
          {(m.subMetrics ?? []).map((s, i) => (
            <SubEditor key={i} sub={s} catalogue={catalogue}
              onChange={(next) => onChange({ ...m, subMetrics: m.subMetrics!.map((x, j) => (j === i ? next : x)) })}
              onRemove={() => onChange({ ...m, subMetrics: m.subMetrics!.filter((_, j) => j !== i) })} />
          ))}
          <div className="flex items-center justify-between">
            <button type="button" className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline"
              onClick={() => onChange({ ...m, subMetrics: [...(m.subMetrics ?? []), { key: `part_${(m.subMetrics?.length ?? 0) + 1}`, name: "New sub-measure", weight: 0, source: "PLATFORM", direction: "HIGHER_IS_BETTER", thresholds: [60, 75, 85, 92, 97], minSample: 5 }] })}>
              <Plus className="h-3 w-3" /> Add sub-measure
            </button>
            <Total value={sum((m.subMetrics ?? []).map((s) => s.weight))} expected={100} />
          </div>
        </div>
      )}
    </div>
  );
}

function MetricsList({ metrics, expected, catalogue, onChange }: { metrics: MetricDef[]; expected: number; catalogue: Catalogue; onChange: (m: MetricDef[]) => void }) {
  return (
    <div className="space-y-2">
      {metrics.map((m, i) => (
        <MetricEditor key={i} m={m} catalogue={catalogue} onChange={(next) => onChange(metrics.map((x, j) => (j === i ? next : x)))} onRemove={() => onChange(metrics.filter((_, j) => j !== i))} />
      ))}
      <div className="flex items-center justify-between">
        <button type="button" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline"
          onClick={() => onChange([...metrics, { key: `custom_${metrics.length + 1}`, name: "New metric", definition: "", weight: 0, type: "MANUAL_RATING", source: "MANUAL", unit: "rating", direction: "HIGHER_IS_BETTER", minSample: 0, evidenceRequired: true, calculationVersion: 1 }])}>
          <Plus className="h-4 w-4" /> Add metric
        </button>
        <Total value={sum(metrics.map((m) => m.weight))} expected={expected} />
      </div>
    </div>
  );
}

const SOURCES: RaterSource[] = ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"];
const SOURCE_LABEL: Record<RaterSource, string> = { MANAGER: "Manager", PEER: "Peers", DIRECT_REPORT: "Reports", SELF: "Self (unscored)" };

function TemplateEditor({ c, catalogue, onChange }: { c: TemplateConfig; catalogue: Catalogue; onChange: (c: TemplateConfig) => void }) {
  const feedback = (c.componentWeights.MANAGER ?? 0) + (c.componentWeights.PEER ?? 0) + (c.componentWeights.DIRECT_REPORT ?? 0);
  return (
    <div className="space-y-5">
      <section>
        <h4 className="mb-2 text-sm font-semibold text-gray-800">Score components</h4>
        <div className="grid gap-2 sm:grid-cols-4">
          {COMPONENT_CODES.map((k) => (
            <label key={k} className="text-xs text-gray-600">{COMPONENT_NAMES[k]} %
              <input className={input} type="number" step="any" value={c.componentWeights[k]} onChange={(e) => onChange({ ...c, componentWeights: { ...c.componentWeights, [k]: num(e.target.value) } })} />
            </label>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className="text-xs text-gray-600">Operational KPIs % <input className={`${input} w-24`} type="number" value={c.objectiveSplit.kpi} onChange={(e) => onChange({ ...c, objectiveSplit: { ...c.objectiveSplit, kpi: num(e.target.value) } })} /></label>
          <label className="text-xs text-gray-600">Verified goals % <input className={`${input} w-24`} type="number" value={c.objectiveSplit.goals} onChange={(e) => onChange({ ...c, objectiveSplit: { ...c.objectiveSplit, goals: num(e.target.value) } })} /></label>
          <Total value={sum(COMPONENT_CODES.map((k) => c.componentWeights[k]))} expected={100} />
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-gray-600">Anonymity threshold <input className={input} type="number" min={3} value={c.anonymityThreshold} onChange={(e) => onChange({ ...c, anonymityThreshold: num(e.target.value) })} /></label>
        <label className="text-xs text-gray-600">Min objective coverage % <input className={input} type="number" value={Math.round(c.minCoverage.objective * 100)} onChange={(e) => onChange({ ...c, minCoverage: { ...c.minCoverage, objective: num(e.target.value) / 100 } })} /></label>
        <label className="text-xs text-gray-600">Min feedback coverage % <input className={input} type="number" value={Math.round(c.minCoverage.feedback * 100)} onChange={(e) => onChange({ ...c, minCoverage: { ...c.minCoverage, feedback: num(e.target.value) / 100 } })} /></label>
        <label className="text-xs text-gray-600">Quality gate: below rating <input className={input} type="number" step="0.01" value={c.qualityGate.minRating} onChange={(e) => onChange({ ...c, qualityGate: { ...c.qualityGate, minRating: num(e.target.value) } })} /></label>
        <label className="text-xs text-gray-600">…caps objective at <input className={input} type="number" step="0.01" value={c.qualityGate.cap} onChange={(e) => onChange({ ...c, qualityGate: { ...c.qualityGate, cap: num(e.target.value) } })} /></label>
        <label className="flex items-end gap-2 pb-1 text-xs text-gray-600"><input type="checkbox" checked={c.trimOutliers} onChange={(e) => onChange({ ...c, trimOutliers: e.target.checked })} /> Trim highest/lowest with 5+ raters</label>
        <div className="sm:col-span-3">
          <p className="mb-1 text-xs text-gray-600">Goal attainment (% of target) for ratings 1–5</p>
          <ThresholdInputs value={c.goalAttainmentThresholds} onChange={(t) => onChange({ ...c, goalAttainmentThresholds: t })} />
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-gray-800">Feedback competencies</h4>
          <Total value={sum(c.competencies.map((x) => x.weight))} expected={feedback} />
        </div>
        <div className="space-y-1.5">
          {c.competencies.map((comp, i) => {
            const set = (next: Competency) => onChange({ ...c, competencies: c.competencies.map((x, j) => (j === i ? next : x)) });
            return (
              <div key={i} className="grid items-center gap-2 rounded-md border border-gray-100 p-2 md:grid-cols-12">
                <input className={`${input} md:col-span-4`} value={comp.name} onChange={(e) => set({ ...comp, name: e.target.value })} />
                <input className={`${input} md:col-span-1`} type="number" value={comp.weight} onChange={(e) => set({ ...comp, weight: num(e.target.value) })} />
                <div className="flex flex-wrap gap-2 md:col-span-6">
                  {SOURCES.map((s) => (
                    <label key={s} className="flex items-center gap-1 text-xs text-gray-600">
                      <input type="checkbox" checked={comp.sources.includes(s)} onChange={(e) => set({ ...comp, sources: e.target.checked ? [...comp.sources, s] : comp.sources.filter((x) => x !== s) })} />
                      {SOURCE_LABEL[s]}
                    </label>
                  ))}
                </div>
                <button type="button" className="text-gray-400 hover:text-red-600 md:col-span-1" onClick={() => onChange({ ...c, competencies: c.competencies.filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
              </div>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-gray-500">Each rater group is scored over the competencies it rates, normalising these weights. Behavioural anchors are kept from the version you copied.</p>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-gray-800">Verified growth goals</h4>
          <Total value={sum(c.growth.map((g) => g.weight))} expected={c.objectiveSplit.goals} />
        </div>
        {c.growth.map((g, i) => {
          const set = (next: GrowthItem) => onChange({ ...c, growth: c.growth.map((x, j) => (j === i ? next : x)) });
          return (
            <div key={i} className="mb-1.5 grid gap-2 md:grid-cols-12">
              <input className={`${input} md:col-span-4`} value={g.name} onChange={(e) => set({ ...g, name: e.target.value })} />
              <input className={`${input} md:col-span-1`} type="number" value={g.weight} onChange={(e) => set({ ...g, weight: num(e.target.value) })} />
              <input className={`${input} md:col-span-7`} value={g.definition} onChange={(e) => set({ ...g, definition: e.target.value })} />
            </div>
          );
        })}
      </section>

      <section>
        <h4 className="mb-2 text-sm font-semibold text-gray-800">Default operational KPIs <span className="font-normal text-gray-500">(used when no role profile applies)</span></h4>
        <MetricsList metrics={c.defaultObjectives} expected={c.objectiveSplit.kpi} catalogue={catalogue} onChange={(m) => onChange({ ...c, defaultObjectives: m })} />
      </section>

      <section>
        <h4 className="mb-2 text-sm font-semibold text-gray-800">Bands</h4>
        {c.bands.map((b, i) => (
          <div key={i} className="mb-1.5 grid gap-2 md:grid-cols-12">
            <input className={`${input} md:col-span-1`} type="number" step="0.01" value={b.min} onChange={(e) => onChange({ ...c, bands: c.bands.map((x, j) => (j === i ? { ...x, min: num(e.target.value) } : x)) })} />
            <input className={`${input} md:col-span-3`} value={b.label} onChange={(e) => onChange({ ...c, bands: c.bands.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <input className={`${input} md:col-span-8`} value={b.followUp} onChange={(e) => onChange({ ...c, bands: c.bands.map((x, j) => (j === i ? { ...x, followUp: e.target.value } : x)) })} />
          </div>
        ))}
      </section>
    </div>
  );
}

function ProfileEditor({ c, expected, catalogue, onChange }: { c: RoleProfileConfig; expected: number; catalogue: Catalogue; onChange: (c: RoleProfileConfig) => void }) {
  return (
    <div className="space-y-4">
      <label className="block text-xs text-gray-600">Functions (sub-roles), comma-separated
        <input className={input} value={c.functions.join(", ")} onChange={(e) => onChange({ ...c, functions: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
      </label>
      <MetricsList metrics={c.metrics} expected={expected} catalogue={catalogue} onChange={(m) => onChange({ ...c, metrics: m })} />
    </div>
  );
}

/** Structured editor for a draft version, with live validation and an advanced JSON view. */
export function ConfigEditor({
  row,
  all,
  catalogue,
  saving,
  onSave,
  onCancel,
}: {
  row: ConfigWithValidation;
  all: ConfigWithValidation[];
  catalogue: Catalogue;
  saving: boolean;
  onSave: (draft: { config: unknown; name: string; changeNote: string }) => void;
  onCancel: () => void;
}) {
  const [config, setConfig] = useState<unknown>(() => structuredClone(row.config));
  const [name, setName] = useState(row.name);
  const [note, setNote] = useState(row.change_note ?? "");
  const [json, setJson] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const validation = useMemo(() => validateConfigRow({ ...row, config }, all), [row, config, all]);
  const icKpi = (all.find((r) => r.kind === "TEMPLATE" && r.status === "ACTIVE" && (r.config as TemplateConfig).kind === "INDIVIDUAL")?.config as TemplateConfig | undefined)?.objectiveSplit?.kpi ?? 50;
  const v2 = row.kind === "TEMPLATE" ? !!(config as TemplateConfig)?.componentWeights : Array.isArray((config as RoleProfileConfig)?.metrics);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-gray-600">Name <input className={input} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-xs text-gray-600">What changed in this version <input className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Raised SLA thresholds for the pilot" /></label>
      </div>

      {json === null && v2 ? (
        row.kind === "TEMPLATE"
          ? <TemplateEditor c={config as TemplateConfig} catalogue={catalogue} onChange={setConfig} />
          : <ProfileEditor c={config as RoleProfileConfig} expected={icKpi} catalogue={catalogue} onChange={setConfig} />
      ) : (
        <div>
          <textarea className={`${input} h-96 font-mono text-xs`} value={json ?? JSON.stringify(config, null, 2)} onChange={(e) => {
            setJson(e.target.value);
            try {
              setConfig(JSON.parse(e.target.value));
              setJsonError(null);
            } catch (err) {
              setJsonError((err as Error).message);
            }
          }} />
          {jsonError && <p className="text-xs text-red-600">{jsonError}</p>}
        </div>
      )}
      <button type="button" className="text-xs text-gray-500 underline" onClick={() => setJson(json === null ? JSON.stringify(config, null, 2) : null)}>
        {json === null ? "Advanced: edit as JSON" : "Back to the form"}
      </button>

      <div className={`rounded-lg p-3 text-xs ${validation.errors.length ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>
        {validation.errors.length ? (
          <ul className="list-disc space-y-0.5 pl-4">{validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        ) : "Valid. Weights total correctly; this version can be activated."}
        {validation.warnings.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-4 text-amber-700">{validation.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">Close</button>
        <button type="button" disabled={saving || !!jsonError} onClick={() => onSave({ config, name, changeNote: note })} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm text-white hover:bg-indigo-700 disabled:opacity-50">
          {saving ? "Saving…" : "Save draft"}
        </button>
      </div>
    </div>
  );
}
