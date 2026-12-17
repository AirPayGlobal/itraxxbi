// Review scoring (spec v2): KPI normalisation, verified goals, per-source feedback aggregation with
// anonymity protection, N/A re-normalisation, approved fallbacks, quality gate, bands, and a live
// projection that shows achieved points on available weight instead of a false composite.
// Everything is reproducible from the stored inputs (config snapshot, KPI facts, responses, goals).

import { evaluateFormula } from "./formula";
import type {
  ApprovedFallback,
  Band,
  Competency,
  ComponentCode,
  GoalScoreInput,
  KpiValues,
  MetricDef,
  RaterSource,
  RatingEntry,
  ResponseInput,
  ReviewConfig,
  SubMetric,
  Thresholds,
} from "./types";
import { COMPONENT_CODES, COMPONENT_NAMES } from "./types";

/** Rounds for storage (4 dp). Calculations stay unrounded until the end. */
export const round4 = (n: number) => Math.round(n * 10000) / 10000;
export const display2 = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n.toFixed(2));
const clamp = (n: number) => Math.min(5, Math.max(1, n));

// ---- KPI normalisation ---------------------------------------------------------------------------

/**
 * Maps a measured value onto 1.00–5.00 using the five thresholds, interpolating linearly between
 * them. Works for both directions: thresholds ascend when higher is better and descend when
 * lower is better.
 */
export function normalise(value: number, thresholds: Thresholds): number {
  const asc = thresholds[4] >= thresholds[0];
  const v = asc ? value : -value;
  const th = asc ? thresholds : (thresholds.map((x) => -x) as unknown as Thresholds);
  if (v <= th[0]) return 1;
  if (v >= th[4]) return 5;
  for (let i = 0; i < 4; i++) {
    if (v >= th[i] && v < th[i + 1]) {
      const span = th[i + 1] - th[i];
      return round4(i + 1 + (span === 0 ? 1 : (v - th[i]) / span));
    }
  }
  return 5;
}

export interface MetricResult {
  key: string;
  name: string;
  weight: number;
  rating: number | null;
  status: "SCORED" | "MANAGER_VALIDATED" | "INSUFFICIENT_DATA" | "MISSING_RATING";
  value: number | null;
  sample: number | null;
  unit: string;
  detail?: string;
  evidence?: string;
  isQuality?: boolean;
  subResults?: MetricResult[];
}

function manualKey(metric: MetricDef, sub?: SubMetric) {
  return sub ? `${metric.key}.${sub.key}` : metric.key;
}

function scoreSub(
  metric: MetricDef,
  sub: SubMetric,
  kpi: KpiValues,
  manual: Record<string, RatingEntry>,
): MetricResult {
  const base = { key: sub.key, name: sub.name, weight: sub.weight, unit: "", isQuality: metric.isQuality };
  if (sub.source === "MANUAL") {
    const m = manual[manualKey(metric, sub)];
    return m && m.rating !== null && m.rating !== undefined
      ? { ...base, rating: clamp(m.rating), status: "SCORED", value: m.rating, sample: null, unit: "rating", evidence: m.comment }
      : { ...base, rating: null, status: "MISSING_RATING", value: null, sample: null, unit: "rating" };
  }
  const v = sub.platformKey ? kpi[sub.platformKey] : undefined;
  const enough = v && v.value !== null && v.sample >= (sub.minSample ?? 0);
  if (!enough || !sub.thresholds) {
    const m = manual[manualKey(metric, sub)];
    if (m && m.rating !== null && m.rating !== undefined) {
      return { ...base, rating: clamp(m.rating), status: "MANAGER_VALIDATED", value: v?.value ?? null, sample: v?.sample ?? 0, detail: v?.detail, evidence: m.comment };
    }
    return { ...base, rating: null, status: "INSUFFICIENT_DATA", value: v?.value ?? null, sample: v?.sample ?? 0, detail: v?.detail };
  }
  return { ...base, rating: normalise(v!.value!, sub.thresholds), status: "SCORED", value: v!.value, sample: v!.sample, detail: v!.detail };
}

/** Scores one objective metric from the KPI snapshot and the manager's manual / validated ratings. */
export function scoreMetric(metric: MetricDef, kpi: KpiValues, manual: Record<string, RatingEntry>): MetricResult {
  const base = { key: metric.key, name: metric.name, weight: metric.weight, unit: metric.unit, isQuality: metric.isQuality };
  const manualEntry = manual[metric.key];
  const validated = (value: number | null, sample: number | null, detail?: string): MetricResult =>
    manualEntry && manualEntry.rating !== null && manualEntry.rating !== undefined
      ? { ...base, rating: clamp(manualEntry.rating), status: "MANAGER_VALIDATED", value, sample, detail, evidence: manualEntry.comment }
      : { ...base, rating: null, status: "INSUFFICIENT_DATA", value, sample, detail };

  if (metric.source === "MANUAL") {
    return manualEntry && manualEntry.rating !== null && manualEntry.rating !== undefined
      ? { ...base, rating: clamp(manualEntry.rating), status: "SCORED", value: manualEntry.rating, sample: null, evidence: manualEntry.comment }
      : { ...base, rating: null, status: "MISSING_RATING", value: null, sample: null };
  }

  if (metric.source === "COMPOSITE") {
    const subs = (metric.subMetrics ?? []).map((s) => scoreSub(metric, s, kpi, manual));
    const scored = subs.filter((s) => s.rating !== null);
    const w = scored.reduce((a, s) => a + s.weight, 0);
    if (!scored.length || w <= 0) {
      const res = validated(null, null);
      return { ...res, subResults: subs };
    }
    const rating = round4(scored.reduce((a, s) => a + s.rating! * s.weight, 0) / w);
    return { ...base, rating, status: "SCORED", value: rating, sample: null, subResults: subs };
  }

  if (metric.source === "FORMULA") {
    const values: Record<string, number | null> = {};
    let sample = Infinity;
    for (const [k, v] of Object.entries(kpi)) values[k] = v?.value ?? null;
    let result;
    try {
      result = evaluateFormula(metric.formula ?? "", values);
    } catch {
      return validated(null, null, "Formula could not be evaluated");
    }
    for (const ref of result.refs) sample = Math.min(sample, kpi[ref as keyof KpiValues]?.sample ?? 0);
    if (sample === Infinity) sample = 0;
    if (result.value === null || sample < metric.minSample || !metric.thresholds) {
      return validated(result.value, sample);
    }
    return { ...base, rating: normalise(result.value, metric.thresholds), status: "SCORED", value: round4(result.value), sample };
  }

  // PLATFORM
  const v = metric.platformKey ? kpi[metric.platformKey] : undefined;
  if (!v || v.value === null || v.sample < metric.minSample || !metric.thresholds) {
    return validated(v?.value ?? null, v?.sample ?? 0, v?.detail);
  }
  return { ...base, rating: normalise(v.value, metric.thresholds), status: "SCORED", value: v.value, sample: v.sample, detail: v.detail };
}

// ---- Verified goals ------------------------------------------------------------------------------

export interface GoalResult {
  id: string;
  title: string;
  weight: number;
  rating: number | null;
  status: "SCORED" | "UNVERIFIED" | "CANCELLED" | "NO_RESULT";
}

export interface GrowthItemResult {
  key: string;
  name: string;
  weight: number;
  score: number | null;
  goals: GoalResult[];
}

/** A goal's 1–5 rating from its verified attainment (or verified rating). Unverified goals don't score. */
export function scoreGoal(goal: GoalScoreInput, thresholds: Thresholds): GoalResult {
  const base = { id: goal.id, title: goal.title, weight: goal.weight && goal.weight > 0 ? goal.weight : 1 };
  if (goal.status === "CANCELLED") return { ...base, rating: null, status: "CANCELLED" };
  if (!goal.verified) return { ...base, rating: null, status: "UNVERIFIED" };
  if (goal.attainmentPct !== null && goal.attainmentPct !== undefined && isFinite(goal.attainmentPct)) {
    return { ...base, rating: normalise(goal.attainmentPct, thresholds), status: "SCORED" };
  }
  if (goal.rating !== null && goal.rating !== undefined) return { ...base, rating: clamp(goal.rating), status: "SCORED" };
  return { ...base, rating: null, status: "NO_RESULT" };
}

export function scoreGrowth(config: ReviewConfig, goals: GoalScoreInput[]): GrowthItemResult[] {
  return config.growth.map((item) => {
    const results = goals.filter((g) => g.category === item.key).map((g) => scoreGoal(g, config.goalAttainmentThresholds));
    const scored = results.filter((r) => r.rating !== null);
    const w = scored.reduce((a, r) => a + r.weight, 0);
    return {
      key: item.key,
      name: item.name,
      weight: item.weight,
      score: w > 0 ? scored.reduce((a, r) => a + r.rating! * r.weight, 0) / w : null,
      goals: results,
    };
  });
}

// ---- Rater aggregation --------------------------------------------------------------------------

export type ScoredSource = "MANAGER" | "PEER" | "DIRECT_REPORT";
const SCORED_SOURCES: ScoredSource[] = ["MANAGER", "PEER", "DIRECT_REPORT"];
const ANONYMOUS = ["PEER", "DIRECT_REPORT"] as const;

export interface SourceAggregate {
  /** Mean rating, or null when suppressed / no data. */
  mean: number | null;
  /** Number of ratings used; null when hidden to protect anonymity. */
  count: number | null;
  /** Standard deviation (diagnostic only, never a penalty); null when hidden. */
  spread: number | null;
  suppressed: boolean;
  trimmed: boolean;
}

export interface GroupStatus {
  submitted: number;
  /** Enough submissions to use and show this group. */
  sufficient: boolean;
}

export interface Aggregation {
  /** dimension key -> source -> aggregate (SELF is included for private reflection, never scored) */
  dimensions: Record<string, Partial<Record<RaterSource, SourceAggregate>>>;
  groups: Record<RaterSource, GroupStatus>;
  /** Anonymous comments, only from groups that meet the threshold, in a fixed non-chronological order. */
  anonymousComments: { group: "PEER" | "DIRECT_REPORT"; dimension: string; text: string }[];
  anonymousAnswers: { group: "PEER" | "DIRECT_REPORT"; question: string; text: string }[];
}

function stats(values: number[], trim: boolean) {
  let vals = [...values].sort((a, b) => a - b);
  let trimmed = false;
  if (trim && vals.length >= 5) {
    vals = vals.slice(1, -1);
    trimmed = true;
  }
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const spread = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  return { mean, spread: round4(spread), count: vals.length, trimmed };
}

/** Deterministic shuffle so comment order says nothing about who wrote what or when. */
function stableShuffle<T extends { text: string }>(items: T[]): T[] {
  const h = (s: string) => {
    let x = 2166136261;
    for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
    return x >>> 0;
  };
  return [...items].sort((a, b) => h(a.text) - h(b.text));
}

/**
 * Aggregates submitted responses per competency and source. Peer and direct-report groups are
 * suppressed below the anonymity threshold, both as a whole and per competency (when N/A answers
 * leave too few ratings). A sub-threshold group is never merged into another group.
 */
export function aggregateResponses(config: ReviewConfig, responses: ResponseInput[]): Aggregation {
  const threshold = Math.max(1, config.anonymityThreshold);
  const count = (s: RaterSource) => responses.filter((r) => r.relationship === s).length;
  const groups: Record<RaterSource, GroupStatus> = {
    SELF: { submitted: count("SELF"), sufficient: count("SELF") >= 1 },
    MANAGER: { submitted: count("MANAGER"), sufficient: count("MANAGER") >= 1 },
    PEER: { submitted: count("PEER"), sufficient: count("PEER") >= threshold },
    DIRECT_REPORT: { submitted: count("DIRECT_REPORT"), sufficient: count("DIRECT_REPORT") >= threshold },
  };

  const dimensions: Aggregation["dimensions"] = {};
  const anonymousComments: Aggregation["anonymousComments"] = [];
  const anonymousAnswers: Aggregation["anonymousAnswers"] = [];

  const collect = (dim: Competency, source: RaterSource) => {
    const vals: number[] = [];
    const comments: string[] = [];
    for (const r of responses) {
      if (r.relationship !== source) continue;
      const e = r.ratings[dim.key];
      if (e && e.rating !== null && e.rating !== undefined) vals.push(clamp(e.rating));
      if (e?.comment?.trim()) comments.push(e.comment.trim());
    }
    return { vals, comments };
  };

  for (const dim of config.competencies) {
    const out: Aggregation["dimensions"][string] = {};
    for (const s of ["SELF", "MANAGER"] as RaterSource[]) {
      if (!dim.sources.includes(s)) continue;
      const { vals } = collect(dim, s);
      if (vals.length) out[s] = { ...stats(vals, false), suppressed: false };
    }
    for (const g of ANONYMOUS) {
      if (!dim.sources.includes(g)) continue;
      const { vals, comments } = collect(dim, g);
      if (!groups[g].sufficient || vals.length < threshold) {
        out[g] = { mean: null, count: null, spread: null, suppressed: groups[g].submitted > 0, trimmed: false };
        continue;
      }
      out[g] = { ...stats(vals, config.trimOutliers), suppressed: false };
      for (const text of comments) anonymousComments.push({ group: g, dimension: dim.key, text });
    }
    dimensions[dim.key] = out;
  }

  for (const g of ANONYMOUS) {
    if (!groups[g].sufficient) continue;
    for (const r of responses) {
      if (r.relationship !== g) continue;
      for (const [q, text] of Object.entries(r.answers ?? {})) {
        if (text?.trim()) anonymousAnswers.push({ group: g, question: q, text: text.trim() });
      }
    }
  }

  return {
    dimensions,
    groups,
    anonymousComments: stableShuffle(anonymousComments),
    anonymousAnswers: stableShuffle(anonymousAnswers),
  };
}

// ---- Review score -------------------------------------------------------------------------------

export type ComponentStatus =
  /** Has a score and enough coverage. */
  | "SCORED"
  /** Has a provisional score, but coverage is below the minimum for finalising. */
  | "PARTIAL"
  /** Not submitted yet. */
  | "PENDING"
  /** Too few anonymous responses: hidden to protect reviewers. */
  | "SUPPRESSED"
  /** No usable data. */
  | "INSUFFICIENT"
  /** Not part of this template (weight 0). */
  | "NOT_APPLICABLE";

export interface FeedbackDimensionResult {
  key: string;
  name: string;
  /** Nominal weight in the feedback block (e.g. 8 of 40). */
  weight: number;
  score: number | null;
  /** Share of this source's score after N/A re-normalisation (0–1). */
  effectiveShare: number;
  count: number | null;
  suppressed: boolean;
  trimmed: boolean;
}

export interface ComponentResult {
  code: ComponentCode;
  name: string;
  status: ComponentStatus;
  /** Weight in the template (percent of the final score). */
  nominalWeight: number;
  /** Weight after approved fallbacks. */
  effectiveWeight: number;
  /** 1–5, unrounded. */
  score: number | null;
  /** Share of the component's own inputs that have data (0–1). */
  coverage: number;
  /** Points achieved: score ÷ 5 × effective weight (only when the score counts). */
  achievedPoints: number | null;
  fallback?: ApprovedFallback;
  dimensions?: FeedbackDimensionResult[];
  submitted?: number;
}

export interface ObjectiveBreakdown {
  kpiScore: number | null;
  kpiCoverage: number;
  goalScore: number | null;
  goalCoverage: number;
  metrics: MetricResult[];
  growth: GrowthItemResult[];
  /** Objective score before the quality gate. */
  uncappedScore: number | null;
  capped: boolean;
}

export interface ScoreResult {
  calculationVersion: string;
  components: ComponentResult[];
  objective: ObjectiveBreakdown;
  /** Sum of achieved points across components that currently have a score. */
  achievedPoints: number;
  /** Total effective weight of components that currently have a score (0–100). */
  availableWeight: number;
  /** Weight still waiting for data, submissions or an approved fallback (0–100). */
  pendingWeight: number;
  /** Normalised score over available weight. Always labelled provisional. */
  provisionalScore: number | null;
  /** Set only when every component is scored (or covered by an approved fallback) and nothing blocks. */
  finalScore: number | null;
  band: Band | null;
  complete: boolean;
  /** Issues that stop the review from being finalised until resolved or an approved fallback is recorded. */
  blockers: string[];
  /** Information worth showing (fallbacks applied, insufficient data, trimming, quality gate). */
  notes: string[];
  /** Differences of a full point or more between sources (diagnostic only, never a penalty). */
  disagreements: { key: string; name: string; spread: number; ratings: Partial<Record<RaterSource, number>> }[];
}

export function bandFor(score: number | null, bands: Band[]): Band | null {
  if (score === null) return null;
  const sorted = [...bands].sort((a, b) => b.min - a.min);
  return sorted.find((b) => score >= b.min - 1e-9) ?? sorted[sorted.length - 1] ?? null;
}

/** Scores one rater source over the competencies it rates, re-normalising weights over N/A. */
function scoreSource(config: ReviewConfig, agg: Aggregation, source: ScoredSource) {
  const applicable = config.competencies.filter((c) => c.sources.includes(source));
  const totalW = applicable.reduce((a, c) => a + c.weight, 0);
  const dims: FeedbackDimensionResult[] = applicable.map((c) => {
    const a = agg.dimensions[c.key]?.[source];
    return {
      key: c.key,
      name: c.name,
      weight: c.weight,
      score: a?.mean ?? null,
      effectiveShare: 0,
      count: a?.count ?? null,
      suppressed: a?.suppressed ?? false,
      trimmed: a?.trimmed ?? false,
    };
  });
  const scored = dims.filter((d) => d.score !== null);
  const scoredW = scored.reduce((a, d) => a + d.weight, 0);
  for (const d of scored) d.effectiveShare = d.weight / scoredW;
  const score = scoredW > 0 ? scored.reduce((a, d) => a + d.score! * d.effectiveShare, 0) : null;
  return { dims, score, coverage: totalW > 0 ? scoredW / totalW : 0 };
}

export interface ScoreInputs {
  config: ReviewConfig;
  /** Operational KPI values (live facts or the frozen cut-off snapshot). */
  kpi: KpiValues | null;
  responses: ResponseInput[];
  goals?: GoalScoreInput[];
  fallbacks?: ApprovedFallback[];
}

/**
 * Calculates the live/provisional score with a full breakdown, and the final score once every
 * component is available or covered by an approved fallback.
 */
export function scoreReview({ config, kpi, responses, goals = [], fallbacks = [] }: ScoreInputs): ScoreResult {
  const notes: string[] = [];
  const blockers: string[] = [];
  const agg = aggregateResponses(config, responses);
  const manager = responses.find((r) => r.relationship === "MANAGER");
  const manual = manager?.objectiveRatings ?? {};
  const fallbackFor = (c: ComponentCode | "SELF") => fallbacks.find((f) => f.component === c);

  // ---- Objective: operational KPIs + verified goals ----
  const metricResults = config.objectives.map((m) => scoreMetric(m, kpi ?? {}, manual));
  const kpiTotal = metricResults.reduce((a, r) => a + r.weight, 0);
  const kpiScored = metricResults.filter((r) => r.rating !== null);
  const kpiScoredW = kpiScored.reduce((a, r) => a + r.weight, 0);
  const kpiScore = kpiScoredW > 0 ? kpiScored.reduce((a, r) => a + r.rating! * r.weight, 0) / kpiScoredW : null;
  for (const r of metricResults) {
    if (r.status === "INSUFFICIENT_DATA") notes.push(`${r.name}: insufficient data. It's left out rather than scored as zero.`);
    if (r.status === "MISSING_RATING") notes.push(`${r.name}: waiting for an evidence-based rating.`);
  }

  const growth = scoreGrowth(config, goals);
  const goalTotal = growth.reduce((a, g) => a + g.weight, 0);
  const goalScored = growth.filter((g) => g.score !== null);
  const goalScoredW = goalScored.reduce((a, g) => a + g.weight, 0);
  const goalScore = goalScoredW > 0 ? goalScored.reduce((a, g) => a + g.score! * g.weight, 0) / goalScoredW : null;
  for (const g of growth) if (g.score === null) notes.push(`${g.name}: no verified goal evidence yet.`);

  // Objective = (KPI × kpi points + Goals × goal points) ÷ available points; nominally (KPI×50 + Goals×10) ÷ 60.
  const kpiPts = config.objectiveSplit.kpi;
  const goalPts = config.objectiveSplit.goals;
  const parts: [number, number][] = [];
  if (kpiScore !== null) parts.push([kpiScore, kpiPts]);
  if (goalScore !== null) parts.push([goalScore, goalPts]);
  const partW = parts.reduce((a, [, w]) => a + w, 0);
  const uncapped = partW > 0 ? parts.reduce((a, [s, w]) => a + s * w, 0) / partW : null;
  const kpiCoverage = kpiTotal > 0 ? kpiScoredW / kpiTotal : 0;
  const goalCoverage = goalTotal > 0 ? goalScoredW / goalTotal : 0;
  const objCoverage = kpiPts + goalPts > 0 ? (kpiCoverage * kpiPts + goalCoverage * goalPts) / (kpiPts + goalPts) : 0;

  let objectiveScore = uncapped;
  let capped = false;
  const gateHit = metricResults.some((r) => r.isQuality && r.rating !== null && r.rating < config.qualityGate.minRating);
  if (gateHit && objectiveScore !== null && objectiveScore > config.qualityGate.cap) {
    objectiveScore = config.qualityGate.cap;
    capped = true;
    notes.push(
      `Quality gate: a quality measure is below ${config.qualityGate.minRating.toFixed(2)}, so the objective score is capped at ${config.qualityGate.cap.toFixed(2)}.`,
    );
  }

  // ---- Components ----
  const components: ComponentResult[] = COMPONENT_CODES.map((code) => ({
    code,
    name: COMPONENT_NAMES[code],
    status: "NOT_APPLICABLE" as ComponentStatus,
    nominalWeight: config.componentWeights[code] ?? 0,
    effectiveWeight: config.componentWeights[code] ?? 0,
    score: null,
    coverage: 0,
    achievedPoints: null,
  }));
  const comp = (c: ComponentCode) => components.find((x) => x.code === c)!;

  const obj = comp("OBJECTIVE");
  if (obj.nominalWeight > 0) {
    obj.score = objectiveScore;
    obj.coverage = objCoverage;
    if (objectiveScore === null) obj.status = "INSUFFICIENT";
    else obj.status = objCoverage + 1e-9 >= config.minCoverage.objective ? "SCORED" : "PARTIAL";
  }

  for (const source of SCORED_SOURCES) {
    const c = comp(source);
    if (c.nominalWeight <= 0) continue;
    const group = agg.groups[source];
    c.submitted = source === "MANAGER" ? group.submitted : undefined;
    const res = scoreSource(config, agg, source);
    c.dimensions = res.dims;
    if (source !== "MANAGER" && !group.sufficient) {
      c.status = group.submitted > 0 ? "SUPPRESSED" : "PENDING";
      c.dimensions = res.dims.map((d) => ({ ...d, score: null, count: null, effectiveShare: 0 }));
      continue;
    }
    if (source === "MANAGER" && !group.sufficient) {
      c.status = "PENDING";
      continue;
    }
    c.score = res.score;
    c.coverage = res.coverage;
    if (res.score === null) c.status = "INSUFFICIENT";
    else c.status = res.coverage + 1e-9 >= config.minCoverage.feedback ? "SCORED" : "PARTIAL";
    if (res.dims.some((d) => d.trimmed)) notes.push(`${c.name}: one highest and one lowest rating were removed per competency (5+ raters).`);
  }

  // ---- Approved fallbacks (visible, with reason and effective weights) ----
  for (const c of components) {
    if (c.status === "SCORED" || c.status === "NOT_APPLICABLE") continue;
    const fb = fallbackFor(c.code);
    if (!fb) continue;
    c.fallback = fb;
    if (c.code === "OBJECTIVE") {
      if (c.score !== null) {
        c.status = "SCORED";
        notes.push(`Objective data coverage is ${Math.round(c.coverage * 100)}%; approved to finalise on available data: ${fb.reason}`);
      }
      continue;
    }
    if (c.status === "PARTIAL") {
      c.status = "SCORED";
      notes.push(`${c.name}: coverage ${Math.round(c.coverage * 100)}% accepted by approved fallback: ${fb.reason}`);
      continue;
    }
    const shares = Object.entries(fb.transferTo ?? {}).filter(([k, v]) => k !== c.code && (v ?? 0) > 0) as [ComponentCode, number][];
    const shareTotal = shares.reduce((a, [, v]) => a + v, 0);
    if (!shareTotal) continue;
    for (const [target, share] of shares) comp(target).effectiveWeight += (c.effectiveWeight * share) / shareTotal;
    const moved = shares.map(([t, v]) => `${COMPONENT_NAMES[t].toLowerCase()} ${round4((c.effectiveWeight * v) / shareTotal)}%`).join(", ");
    notes.push(`${c.name}: weight moved to ${moved} by approved fallback: ${fb.reason}`);
    c.effectiveWeight = 0;
  }

  // ---- Blockers ----
  for (const c of components) {
    if (c.effectiveWeight <= 0 || c.status === "SCORED") continue;
    if (c.status === "PENDING") {
      blockers.push(
        c.code === "MANAGER"
          ? "The manager's assessment hasn't been submitted."
          : `${c.name}: no responses yet (at least ${config.anonymityThreshold} are needed).`,
      );
    } else if (c.status === "SUPPRESSED") {
      blockers.push(
        `${c.name}: fewer than ${config.anonymityThreshold} responses, so it is hidden to protect reviewers. Add reviewers, or an administrator can approve a fallback.`,
      );
    } else if (c.status === "PARTIAL") {
      const min = c.code === "OBJECTIVE" ? config.minCoverage.objective : config.minCoverage.feedback;
      blockers.push(`${c.name}: only ${Math.round(c.coverage * 100)}% of its inputs have data; ${Math.round(min * 100)}% is required.`);
    } else if (c.status === "INSUFFICIENT") {
      blockers.push(`${c.name}: no usable data yet.`);
    }
  }
  if (config.selfRequired && !agg.groups.SELF.sufficient && !fallbackFor("SELF")) {
    blockers.push("The self-reflection hasn't been submitted (it isn't scored, but the review needs it or a recorded waiver).");
  }

  // ---- Projection ----
  let achieved = 0;
  let available = 0;
  let weighted = 0;
  for (const c of components) {
    if (c.score === null || c.effectiveWeight <= 0 || c.status === "SUPPRESSED" || c.status === "PENDING") continue;
    c.achievedPoints = (c.score / 5) * c.effectiveWeight;
    achieved += c.achievedPoints;
    available += c.effectiveWeight;
    weighted += c.score * c.effectiveWeight;
  }
  const totalWeight = components.reduce((a, c) => a + c.effectiveWeight, 0);
  const provisional = available > 0 ? weighted / available : null;
  const complete = blockers.length === 0 && components.every((c) => c.effectiveWeight <= 0 || c.status === "SCORED");
  const finalScore = complete && provisional !== null ? round4(provisional) : null;

  // ---- Disagreements (diagnostic) ----
  const disagreements: ScoreResult["disagreements"] = [];
  for (const c of config.competencies) {
    const a = agg.dimensions[c.key] ?? {};
    const ratings: Partial<Record<RaterSource, number>> = {};
    for (const [src, v] of Object.entries(a)) if (v && v.mean !== null) ratings[src as RaterSource] = round4(v.mean);
    const vals = Object.values(ratings) as number[];
    if (vals.length >= 2) {
      const spread = round4(Math.max(...vals) - Math.min(...vals));
      if (spread >= 1) disagreements.push({ key: c.key, name: c.name, spread, ratings });
    }
  }

  return {
    calculationVersion: config.calculationVersion,
    components,
    objective: {
      kpiScore,
      kpiCoverage,
      goalScore,
      goalCoverage,
      metrics: metricResults,
      growth,
      uncappedScore: uncapped,
      capped,
    },
    achievedPoints: achieved,
    availableWeight: available,
    pendingWeight: Math.max(0, totalWeight - available),
    provisionalScore: provisional,
    finalScore,
    band: bandFor(finalScore ?? provisional, config.bands),
    complete,
    blockers,
    notes,
    disagreements,
  };
}

/** The score that counts: the calibrated score when there is one, otherwise the calculated final score. */
export function finalScore(calculated: number | null, calibrated: number | null | undefined): number | null {
  return calibrated !== null && calibrated !== undefined ? round4(calibrated) : calculated;
}
