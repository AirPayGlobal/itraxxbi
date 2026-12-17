// Validation for templates, role profiles, custom metrics, reviewer responses, goals and legacy imports.

import { PLATFORM_METRICS, LEGACY_SCALE } from "./defaults";
import { parseFormula } from "./formula";
import type {
  Competency,
  GrowthItem,
  MetricDef,
  PlatformMetricKey,
  Question,
  RaterSource,
  ResponseInput,
  ReviewConfig,
  RoleProfileConfig,
  TemplateConfig,
} from "./types";
import { COMPONENT_CODES } from "./types";

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function checkThresholds(name: string, th: number[] | undefined, direction: string, errors: string[]) {
  if (!th || th.length !== 5 || th.some((x) => typeof x !== "number" || !isFinite(x))) {
    errors.push(`${name}: needs five numeric thresholds (ratings 1 to 5).`);
    return;
  }
  for (let i = 0; i < 4; i++) {
    const ok = direction === "LOWER_IS_BETTER" ? th[i] >= th[i + 1] : th[i] <= th[i + 1];
    if (!ok) {
      errors.push(
        `${name}: thresholds must ${direction === "LOWER_IS_BETTER" ? "go down" : "go up"} from rating 1 to rating 5 (${direction === "LOWER_IS_BETTER" ? "lower" : "higher"} is better).`,
      );
      return;
    }
  }
}

/** Validates operational KPI metrics; `expectedTotal` is the KPI share of the objective component (50). */
export function validateMetrics(metrics: MetricDef[], expectedTotal: number | null): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const keys = new Set<string>();
  const platformKeys = Object.keys(PLATFORM_METRICS);
  const outcomeUse = new Map<string, string[]>();

  for (const m of metrics) {
    const label = m.name || m.key || "Unnamed metric";
    if (!m.key || !/^[a-z][a-z0-9_]*$/.test(m.key)) errors.push(`${label}: the key must be lower-case letters, digits and underscores.`);
    if (keys.has(m.key)) errors.push(`${label}: the key "${m.key}" is used twice.`);
    keys.add(m.key);
    if (!m.name?.trim()) errors.push(`${m.key}: needs a name.`);
    if (!m.definition?.trim()) errors.push(`${label}: needs a plain-language definition for employees.`);
    if (!(m.weight > 0)) errors.push(`${label}: weight must be more than 0.`);
    const note = (k: string) => outcomeUse.set(k, [...(outcomeUse.get(k) ?? []), label]);

    if (m.source === "PLATFORM") {
      if (!m.platformKey || !platformKeys.includes(m.platformKey)) errors.push(`${label}: choose a platform data source.`);
      else note(m.platformKey);
      checkThresholds(label, m.thresholds, m.direction, errors);
    } else if (m.source === "FORMULA") {
      try {
        const refs = parseFormula(m.formula ?? "", platformKeys);
        refs.forEach(note);
      } catch (e) {
        errors.push(`${label}: formula error — ${(e as Error).message}.`);
      }
      checkThresholds(label, m.thresholds, m.direction, errors);
    } else if (m.source === "COMPOSITE") {
      const subs = m.subMetrics ?? [];
      if (!subs.length) errors.push(`${label}: add at least one sub-measure.`);
      if (subs.length && !near(sum(subs.map((s) => s.weight)), 100)) {
        errors.push(`${label}: sub-measure weights total ${sum(subs.map((s) => s.weight))}%, they must total 100%.`);
      }
      for (const s of subs) {
        if (s.source === "PLATFORM") {
          if (!s.platformKey || !platformKeys.includes(s.platformKey)) errors.push(`${label} › ${s.name}: choose a platform data source.`);
          else note(s.platformKey);
          checkThresholds(`${label} › ${s.name}`, s.thresholds, s.direction, errors);
        }
      }
    } else if (m.source === "MANUAL") {
      if (!m.evidenceRequired) warnings.push(`${label}: manual ratings should require evidence.`);
    } else {
      errors.push(`${label}: unknown source.`);
    }
    if (m.minSample < 0) errors.push(`${label}: minimum sample size can't be negative.`);
    if (m.effectiveFrom && m.effectiveTo && m.effectiveTo < m.effectiveFrom) errors.push(`${label}: effective-to is before effective-from.`);
  }

  for (const [k, users] of outcomeUse) {
    if (users.length > 1) {
      const label = PLATFORM_METRICS[k as PlatformMetricKey]?.label ?? k;
      warnings.push(`"${label}" is measured by more than one metric (${[...new Set(users)].join(", ")}), so it counts twice.`);
    }
  }

  if (expectedTotal !== null) {
    const total = sum(metrics.map((m) => m.weight));
    if (!near(total, expectedTotal)) {
      errors.push(`Objective metric weights total ${round(total)}%, they must total ${expectedTotal}% (the operational KPI block).`);
    }
  }
  return { errors, warnings };
}

const round = (n: number) => Math.round(n * 100) / 100;

function validateCompetencies(items: Competency[], expected: number, kind: TemplateConfig["kind"], errors: string[], warnings: string[]) {
  const keys = new Set<string>();
  for (const c of items) {
    const name = c.name || c.key;
    if (!c.key || !/^[a-z][a-z0-9_]*$/.test(c.key)) errors.push(`${name}: the key must be lower-case letters, digits and underscores.`);
    if (keys.has(c.key)) errors.push(`${name}: the key "${c.key}" is used twice.`);
    keys.add(c.key);
    if (!c.name?.trim() || !c.definition?.trim()) errors.push("Feedback competencies: every item needs a name and a definition.");
    if (!c.sources?.some((s) => s !== "SELF")) errors.push(`${name}: choose at least one scored rater group (manager, peers or direct reports).`);
    if (!c.anchors || c.anchors.length !== 5 || c.anchors.some((a) => !a?.trim())) errors.push(`${name}: needs an anchor for each rating 1 to 5.`);
    if (!(c.weight > 0)) errors.push(`${name}: weight must be more than 0.`);
    if (kind === "INDIVIDUAL" && c.sources?.includes("DIRECT_REPORT")) warnings.push(`${name}: individual contributors normally have no direct reports.`);
  }
  const total = sum(items.map((c) => c.weight));
  if (!near(total, expected)) errors.push(`Feedback competency weights total ${round(total)}%, they must total ${expected}%.`);
}

function validateGrowth(items: GrowthItem[], expected: number, errors: string[]) {
  const keys = new Set<string>();
  for (const g of items) {
    const name = g.name || g.key;
    if (!g.key || !/^[a-z][a-z0-9_]*$/.test(g.key)) errors.push(`${name}: the key must be lower-case letters, digits and underscores.`);
    if (keys.has(g.key)) errors.push(`${name}: the key "${g.key}" is used twice.`);
    keys.add(g.key);
    if (!g.name?.trim() || !g.definition?.trim()) errors.push("Growth goals: every item needs a name and a definition.");
    if (!(g.weight > 0)) errors.push(`${name}: weight must be more than 0.`);
  }
  const total = sum(items.map((g) => g.weight));
  if (!near(total, expected)) errors.push(`Growth goal weights total ${round(total)}%, they must total ${expected}%.`);
}

/** Validates a template; operational KPIs come from the template defaults or a role profile. */
export function validateTemplate(config: TemplateConfig): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const w = config.componentWeights;
  for (const code of COMPONENT_CODES) if (!(w[code] >= 0)) errors.push(`Component ${code} needs a weight (0 or more).`);
  const total = sum(COMPONENT_CODES.map((c) => w[c] ?? 0));
  if (!near(total, 100)) errors.push(`Component weights total ${round(total)}%, they must total 100%.`);
  const split = config.objectiveSplit;
  if (!near(split.kpi + split.goals, w.OBJECTIVE)) {
    errors.push(`Operational KPIs (${split.kpi}%) and verified goals (${split.goals}%) must add up to the objective weight (${w.OBJECTIVE}%).`);
  }
  if (config.kind === "INDIVIDUAL" && w.DIRECT_REPORT > 0) warnings.push("Individual-contributor templates normally don't use direct-report feedback.");
  if (config.kind === "MANAGER" && !(w.DIRECT_REPORT > 0)) warnings.push("People-manager templates normally include protected direct-report feedback.");

  validateCompetencies(config.competencies, w.MANAGER + w.PEER + w.DIRECT_REPORT, config.kind, errors, warnings);
  validateGrowth(config.growth, split.goals, errors);
  const objectives = validateMetrics(config.defaultObjectives, split.kpi);
  errors.push(...objectives.errors.map((e) => `Default operational KPIs — ${e}`));
  warnings.push(...objectives.warnings);

  for (const [label, shares] of [
    ["Peer fallback", config.fallback.peerInsufficient],
    ["Direct-report fallback", config.fallback.directReportInsufficient],
  ] as const) {
    const vals = Object.values(shares ?? {}).filter((v) => (v ?? 0) > 0) as number[];
    if (vals.length && !near(sum(vals), 1)) errors.push(`${label}: transfer shares must total 100%.`);
  }
  if (w.PEER > 0 && !Object.keys(config.fallback.peerInsufficient ?? {}).length) warnings.push("No default peer fallback is set; administrators must choose one when approving.");

  if (!(config.anonymityThreshold >= 3)) errors.push("The anonymity threshold must be at least 3.");
  for (const [k, v] of Object.entries(config.minCoverage)) {
    if (!(v > 0 && v <= 1)) errors.push(`Minimum ${k} coverage must be between 1% and 100%.`);
  }
  checkThresholds("Goal attainment", config.goalAttainmentThresholds, "HIGHER_IS_BETTER", errors);
  if (!config.bands?.length) errors.push("Add at least one performance band.");
  const bandMins = (config.bands ?? []).map((b) => b.min);
  if (new Set(bandMins).size !== bandMins.length) errors.push("Two performance bands start at the same score.");
  if (!bandMins.some((m) => m <= 1)) errors.push("The lowest band must start at 1.00.");
  if (!(config.qualityGate.minRating >= 1 && config.qualityGate.minRating <= 5)) errors.push("Quality gate minimum rating must be between 1 and 5.");
  return { errors, warnings };
}

export function validateRoleProfile(profile: RoleProfileConfig, objectiveWeight = 50): ValidationResult {
  const res = validateMetrics(profile.metrics, objectiveWeight);
  if (!profile.functions.length) res.warnings.push("No functions (sub-roles) are listed.");
  return res;
}

// ---- Responses ----------------------------------------------------------------------------------

const GENERIC = [
  "good worker", "hard worker", "great job", "good job", "poor attitude", "bad attitude", "nice person",
  "good", "bad", "ok", "okay", "fine", "excellent", "great", "poor", "lazy", "n/a", "na", "none", "nothing",
];

/** Generic comments like "good worker" or "poor attitude" are flagged as low-quality feedback. */
export function isLowQualityComment(text: string | undefined | null): boolean {
  if (!text) return false;
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (!t) return false;
  if (GENERIC.includes(t)) return true;
  return t.split(/\s+/).length < 4;
}

/** Competencies a relationship is asked about (growth is scored from verified goals, not ratings). */
export function itemsFor(config: Pick<ReviewConfig, "competencies">, relationship: RaterSource) {
  return { competencies: config.competencies.filter((c) => c.sources.includes(relationship)) };
}

export function questionsFor(questions: Question[], relationship: RaterSource) {
  return questions.filter((q) => q.for.includes(relationship));
}

/** Manual objective ratings the manager gives (manual metrics and manual sub-measures). */
export function manualObjectiveItems(config: Pick<ReviewConfig, "objectives">) {
  const out: { key: string; name: string; definition: string; required: boolean }[] = [];
  for (const m of config.objectives) {
    if (m.source === "MANUAL") out.push({ key: m.key, name: m.name, definition: m.definition, required: true });
    for (const s of m.subMetrics ?? []) {
      if (s.source === "MANUAL") out.push({ key: `${m.key}.${s.key}`, name: `${m.name} › ${s.name}`, definition: m.definition, required: true });
    }
  }
  return out;
}

/** Checks a response before submission. Errors block submission; warnings are shown. */
export function validateResponse(config: ReviewConfig, response: ResponseInput, submitting: boolean): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { competencies } = itemsFor(config, response.relationship);
  const evidence = new Set(config.evidenceRequiredRatings);
  const allowedKeys = new Set(competencies.map((c) => c.key));

  for (const key of Object.keys(response.ratings)) {
    if (!allowedKeys.has(key)) errors.push(`"${key}" isn't part of this form.`);
  }

  for (const c of competencies) {
    const e = response.ratings[c.key];
    if (!e || (e.rating === undefined && submitting)) {
      if (submitting) errors.push(`${c.name}: choose a rating or N/A.`);
      continue;
    }
    if (e.rating !== null && e.rating !== undefined) {
      if (!Number.isInteger(e.rating) || e.rating < 1 || e.rating > 5) errors.push(`${c.name}: rating must be 1 to 5.`);
      else if (evidence.has(e.rating) && !e.comment?.trim()) errors.push(`${c.name}: a rating of ${e.rating} needs a specific written example.`);
    }
    if (isLowQualityComment(e.comment)) warnings.push(`${c.name}: describe observable behaviour or outcomes, not a general impression.`);
  }

  if (response.relationship === "MANAGER") {
    for (const item of manualObjectiveItems(config)) {
      const e = response.objectiveRatings?.[item.key];
      if (!e || e.rating === null || e.rating === undefined) {
        if (submitting && item.required) errors.push(`${item.name}: give an evidence-based rating.`);
        continue;
      }
      if (!Number.isInteger(e.rating) || e.rating < 1 || e.rating > 5) errors.push(`${item.name}: rating must be 1 to 5.`);
      else if (!e.comment?.trim()) errors.push(`${item.name}: manual metrics need evidence.`);
    }
    // Ratings given for metrics without enough platform data (manager-validated fallback) also need evidence.
    for (const [k, e] of Object.entries(response.objectiveRatings ?? {})) {
      if (e && e.rating !== null && e.rating !== undefined && !e.comment?.trim()) {
        if (!errors.some((x) => x.includes(k))) errors.push(`A validated rating for "${k}" needs evidence.`);
      }
    }
  } else if (response.objectiveRatings && Object.keys(response.objectiveRatings).length) {
    errors.push("Only the manager rates objective metrics.");
  }

  if (submitting) {
    const rated = competencies.filter((c) => {
      const r = response.ratings[c.key]?.rating;
      return r !== null && r !== undefined;
    });
    if (competencies.length && !rated.length) errors.push("Rate at least one item; N/A on everything gives no feedback.");
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

// ---- Goals --------------------------------------------------------------------------------------

export interface GoalInput {
  title?: string | null;
  business_purpose?: string | null;
  measure?: string | null;
  baseline?: string | null;
  target?: string | null;
  weight?: number | null;
  owner_id?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  evidence_source?: string | null;
}

/** SMART check; a goal can't be approved without a measure, target, owner, due date and evidence source. */
export function validateGoal(goal: GoalInput, forApproval: boolean, reviewEnd?: string | null): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!goal.title?.trim()) errors.push("Give the goal a title.");
  if (forApproval) {
    if (!goal.measure?.trim()) errors.push("Measurable: say how progress will be measured.");
    if (!goal.target?.trim()) errors.push("Measurable: set a target.");
    if (!goal.owner_id) errors.push("Choose an owner.");
    if (!goal.due_date) errors.push("Time-bound: set a due date.");
    if (!goal.evidence_source?.trim()) errors.push("Say where the evidence will come from.");
  }
  if (!goal.business_purpose?.trim()) warnings.push("Relevant: explain the business purpose.");
  if (goal.start_date && goal.due_date && goal.due_date < goal.start_date) errors.push("The due date is before the start date.");
  if (goal.due_date && reviewEnd && goal.due_date <= reviewEnd) warnings.push("The due date falls inside the period being reviewed.");
  if (goal.weight !== null && goal.weight !== undefined && (goal.weight < 0 || goal.weight > 100)) errors.push("Weight must be between 0 and 100%.");
  if (goal.measure && goal.target && !/\d|%|yes|no|complete|deliver|launch|achiev/i.test(`${goal.measure} ${goal.target}`)) {
    warnings.push("Specific: a qualitative goal needs explicit acceptance criteria and evidence.");
  }
  return { errors, warnings };
}

// ---- Legacy reviews -----------------------------------------------------------------------------

export interface LegacyItem {
  characteristic: string;
  label: string;
}

/** Legacy % = actual points ÷ potential points × 100 (the old 25/50/75/100 scale). Never mapped to 1–5. */
export function legacyResult(items: LegacyItem[]) {
  const rated = items.filter((i) => i.label && LEGACY_SCALE[i.label] !== undefined);
  const actual = rated.reduce((s, i) => s + LEGACY_SCALE[i.label], 0);
  const potential = rated.length * 100;
  const unrounded = potential > 0 ? Math.round((actual / potential) * 100 * 10000) / 10000 : null;
  return {
    actualPoints: actual,
    potentialPoints: potential,
    unroundedPercentage: unrounded,
    displayedPercentage: unrounded === null ? null : Math.round(unrounded),
    items: rated.map((i, idx) => ({ characteristic: i.characteristic, label: i.label, points: LEGACY_SCALE[i.label], order: idx + 1 })),
  };
}
