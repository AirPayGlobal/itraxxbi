import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INDIVIDUAL_TEMPLATE,
  MANAGER_TEMPLATE,
  OPERATIONS_ADMIN_PROFILE,
  TECHNICAL_PROFILE,
  CALCULATION_VERSION,
} from "@/lib/performance/defaults";
import { bandFor, normalise, scoreReview, scoreGoal } from "@/lib/performance/scoring";
import { validateResponse, validateRoleProfile, validateTemplate } from "@/lib/performance/validation";
import type {
  ApprovedFallback,
  Competency,
  GoalScoreInput,
  MetricDef,
  ResponseInput,
  ReviewConfig,
  TemplateConfig,
} from "@/lib/performance/types";

const near = (a: number | null, b: number, msg?: string) => {
  assert.notEqual(a, null, msg);
  assert.ok(Math.abs((a as number) - b) < 1e-4, `${msg ?? ""} expected ${b}, got ${a}`);
};

const anchors = ["1", "2", "3", "4", "5"] as [string, string, string, string, string];
const comp = (key: string, weight: number, sources: Competency["sources"]): Competency => ({
  key, name: key, definition: key, weight, sources, anchors,
});
const manualMetric = (key: string, weight: number, extra: Partial<MetricDef> = {}): MetricDef => ({
  key, name: key, definition: key, weight, type: "MANUAL_RATING", source: "MANUAL", unit: "rating",
  direction: "HIGHER_IS_BETTER", minSample: 0, evidenceRequired: true, calculationVersion: 1, ...extra,
});

function review(template: TemplateConfig, overrides: Partial<ReviewConfig> = {}): ReviewConfig {
  return {
    ...template,
    templateCode: "T", templateName: "T", templateVersion: 1,
    roleProfileCode: null, roleProfileName: null, roleProfileVersion: null, roleFunction: null,
    objectives: [manualMetric("kpi", 50)],
    calculationVersion: CALCULATION_VERSION,
    ...overrides,
  };
}

// Two competencies (20 + 20 = the 40-point feedback block) keep the arithmetic readable.
const IC = review(INDIVIDUAL_TEMPLATE, {
  competencies: [comp("a", 20, ["MANAGER", "PEER", "SELF"]), comp("b", 20, ["MANAGER", "PEER", "SELF"])],
});

const r = (relationship: ResponseInput["relationship"], a: number | null, b: number | null, extra: Partial<ResponseInput> = {}): ResponseInput => ({
  relationship,
  ratings: { a: { rating: a, comment: "Specific example of observed behaviour" }, b: { rating: b, comment: "Specific example of observed behaviour" } },
  ...extra,
});
const managerWithKpi = (a: number | null, b: number | null, kpi = 4) =>
  r("MANAGER", a, b, { objectiveRatings: { kpi: { rating: kpi, comment: "Evidence: reports reviewed" } } });
const goals: GoalScoreInput[] = [
  { id: "g1", title: "Course", category: "learning", status: "ACHIEVED", verified: true, attainmentPct: 100 },
  { id: "g2", title: "Dev plan", category: "development_goals", status: "ACHIEVED", verified: true, attainmentPct: 100 },
];
const peers = [r("PEER", 4, 5), r("PEER", 4, 5), r("PEER", 5, 4)]; // a = 4.333, b = 4.667 -> 4.5
const self = r("SELF", 1, 1);

test("spec example: objective 4.0, manager 3.5, peer 4.5 -> 3.95 under 60/25/15", () => {
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, self], goals });
  const c = Object.fromEntries(res.components.map((x) => [x.code, x]));
  near(c.OBJECTIVE.score, 4.0, "objective");
  near(c.MANAGER.score, 3.5, "manager");
  near(c.PEER.score, 4.5, "peer");
  assert.equal(c.DIRECT_REPORT.status, "NOT_APPLICABLE");
  assert.equal(res.complete, true, res.blockers.join("; "));
  near(res.finalScore, 3.95, "final");
  near(res.achievedPoints, 79, "points (3.95 / 5 × 100)");
  assert.equal(res.band?.label, "Exceeds expectations");
});

test("objective = (KPI × 50 + verified goals × 10) ÷ 60", () => {
  const g = [{ ...goals[0], attainmentPct: 115 }, { ...goals[1], attainmentPct: 115 }]; // 5.0
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4, 2), ...peers, self], goals: g });
  near(res.objective.kpiScore, 2);
  near(res.objective.goalScore, 5);
  near(res.components[0].score, (2 * 50 + 5 * 10) / 60);
});

test("self-reflection is collected but never scored", () => {
  const a = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, r("SELF", 1, 1)], goals });
  const b = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, r("SELF", 5, 5)], goals });
  assert.equal(a.finalScore, b.finalScore);
});

test("missing self-reflection blocks finalising until waived, without changing the score", () => {
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers], goals });
  assert.equal(res.finalScore, null);
  assert.ok(res.blockers.some((b) => b.includes("self-reflection")));
  near(res.provisionalScore, 3.95);
  const waived = scoreReview({
    config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers], goals,
    fallbacks: [{ component: "SELF", reason: "On leave", by: "admin", at: "2026-12-01" }],
  });
  near(waived.finalScore, 3.95);
});

test("fewer than 3 peers: suppressed, never shown, no final score, live projection on available weight", () => {
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers.slice(0, 2), self], goals });
  const peer = res.components.find((c) => c.code === "PEER")!;
  assert.equal(peer.status, "SUPPRESSED");
  assert.equal(peer.score, null);
  assert.ok(peer.dimensions!.every((d) => d.score === null && d.count === null));
  assert.equal(res.finalScore, null);
  assert.equal(res.complete, false);
  near(res.availableWeight, 85);
  near(res.pendingWeight, 15);
  near(res.provisionalScore, (4 * 60 + 3.5 * 25) / 85);
  near(res.achievedPoints, (4 / 5) * 60 + (3.5 / 5) * 25);
  // No disagreement or comment leaks from a suppressed group.
  assert.ok(res.disagreements.every((d) => d.ratings.PEER === undefined));
});

test("approved peer fallback moves the weight visibly to the manager", () => {
  const fb: ApprovedFallback = { component: "PEER", reason: "Only two eligible peers", by: "admin", at: "2026-12-01", transferTo: { MANAGER: 1 } };
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers.slice(0, 2), self], goals, fallbacks: [fb] });
  const c = Object.fromEntries(res.components.map((x) => [x.code, x]));
  near(c.MANAGER.effectiveWeight, 40);
  assert.equal(c.PEER.effectiveWeight, 0);
  assert.equal(c.PEER.status, "SUPPRESSED");
  near(res.finalScore, (4 * 60 + 3.5 * 40) / 100);
  assert.ok(res.notes.some((n) => n.includes("Only two eligible peers")));
});

test("missing manager assessment is pending and blocks the final score", () => {
  const res = scoreReview({ config: IC, kpi: {}, responses: [...peers, self], goals });
  assert.equal(res.components.find((c) => c.code === "MANAGER")!.status, "PENDING");
  assert.equal(res.finalScore, null);
  assert.ok(res.blockers.some((b) => b.includes("manager")));
});

test("N/A is excluded and weights re-normalised; low coverage blocks finalising", () => {
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, null), ...peers, self], goals });
  const m = res.components.find((c) => c.code === "MANAGER")!;
  near(m.score, 3);
  near(m.coverage, 0.5);
  assert.equal(m.status, "PARTIAL");
  assert.equal(res.finalScore, null);
});

test("per-competency suppression when N/A leaves fewer than 3 peer ratings", () => {
  const p = [r("PEER", 4, null), r("PEER", 4, 5), r("PEER", 4, 5)];
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...p, self], goals });
  const peer = res.components.find((c) => c.code === "PEER")!;
  const b = peer.dimensions!.find((d) => d.key === "b")!;
  assert.equal(b.score, null);
  assert.equal(b.suppressed, true);
  near(peer.score, 4);
  near(peer.coverage, 0.5);
});

test("unverified goals don't score; objective falls back to KPI with coverage shown", () => {
  const g = goals.map((x) => ({ ...x, verified: false }));
  const res = scoreReview({ config: IC, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, self], goals: g });
  assert.equal(res.objective.goalScore, null);
  near(res.components[0].score, 4);
  near(res.components[0].coverage, 50 / 60);
  assert.equal(res.components[0].status, "SCORED"); // 83% >= 80% minimum
  assert.equal(scoreGoal(g[0], IC.goalAttainmentThresholds).status, "UNVERIFIED");
});

test("missing objective data is insufficient, never zero", () => {
  const config = { ...IC, objectives: [{ ...manualMetric("kpi", 50), source: "PLATFORM" as const, platformKey: "task_on_time_rate" as const, thresholds: [60, 75, 85, 92, 97] as [number, number, number, number, number], minSample: 5 }] };
  const res = scoreReview({ config, kpi: { task_on_time_rate: { value: 100, sample: 2 } }, responses: [r("MANAGER", 3, 4), ...peers, self], goals: [] });
  assert.equal(res.objective.metrics[0].status, "INSUFFICIENT_DATA");
  assert.equal(res.components[0].status, "INSUFFICIENT");
  assert.equal(res.components[0].score, null);
  assert.equal(res.finalScore, null);
  near(res.availableWeight, 40);
});

test("quality gate caps the objective score below Exceptional", () => {
  const config = { ...IC, objectives: [manualMetric("volume", 40), manualMetric("quality", 10, { isQuality: true })] };
  const mgr = r("MANAGER", 3, 4, {
    objectiveRatings: { volume: { rating: 5, comment: "e" }, quality: { rating: 2, comment: "e" } },
  });
  const g = goals.map((x) => ({ ...x, attainmentPct: 200 }));
  const res = scoreReview({ config, kpi: {}, responses: [mgr, ...peers, self], goals: g });
  near(res.objective.uncappedScore, (((5 * 40 + 2 * 10) / 50) * 50 + 5 * 10) / 60);
  assert.equal(res.objective.capped, true);
  near(res.components[0].score, 4.49);
});

test("people manager: peer 6% + direct reports 9%; sub-threshold reports are suppressed, not merged", () => {
  const config = review(MANAGER_TEMPLATE, {
    competencies: [comp("a", 20, ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"]), comp("b", 20, ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"])],
  });
  const g = [
    { ...goals[0], category: "team_capability" },
    { ...goals[1], category: "leadership_development" },
  ];
  const reports = [r("DIRECT_REPORT", 2, 2), r("DIRECT_REPORT", 3, 3), r("DIRECT_REPORT", 4, 4)];
  const full = scoreReview({ config, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, ...reports, self], goals: g });
  near(full.finalScore, (4 * 60 + 3.5 * 25 + 4.5 * 6 + 3 * 9) / 100);

  const res = scoreReview({ config, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, ...reports.slice(0, 2), self], goals: g });
  const c = Object.fromEntries(res.components.map((x) => [x.code, x]));
  assert.equal(c.DIRECT_REPORT.status, "SUPPRESSED");
  near(c.PEER.score, 4.5, "peers unaffected: no merged group");
  assert.equal(res.finalScore, null);

  const fb: ApprovedFallback = {
    component: "DIRECT_REPORT", reason: "Two reports only", by: "admin", at: "2026-12-01",
    transferTo: config.fallback.directReportInsufficient,
  };
  const ok = scoreReview({ config, kpi: {}, responses: [managerWithKpi(3, 4), ...peers, ...reports.slice(0, 2), self], goals: g, fallbacks: [fb] });
  const c2 = Object.fromEntries(ok.components.map((x) => [x.code, x]));
  near(c2.MANAGER.effectiveWeight, 25 + (9 * 25) / 31);
  near(c2.PEER.effectiveWeight, 6 + (9 * 6) / 31);
  near(ok.finalScore, (4 * 60 + 3.5 * c2.MANAGER.effectiveWeight + 4.5 * c2.PEER.effectiveWeight) / 100);
});

test("outlier trimming with 5+ raters is optional and disclosed", () => {
  const p = [r("PEER", 1, 3), r("PEER", 3, 3), r("PEER", 3, 3), r("PEER", 3, 3), r("PEER", 5, 3)];
  const config = { ...IC, trimOutliers: true };
  const res = scoreReview({ config, kpi: {}, responses: [managerWithKpi(3, 4), ...p, self], goals });
  const peer = res.components.find((c) => c.code === "PEER")!;
  assert.equal(peer.dimensions!.find((d) => d.key === "a")!.count, 3);
  assert.ok(res.notes.some((n) => n.includes("highest and one lowest")));
});

test("bands follow configured thresholds", () => {
  const b = INDIVIDUAL_TEMPLATE.bands;
  assert.equal(bandFor(4.5, b)?.label, "Outstanding");
  assert.equal(bandFor(4.4999, b)?.label, "Exceeds expectations");
  assert.equal(bandFor(3.75, b)?.label, "Exceeds expectations");
  assert.equal(bandFor(3.7499, b)?.label, "Meets expectations");
  assert.equal(bandFor(2.99, b)?.label, "Improvement required");
  assert.equal(bandFor(1, b)?.label, "Does not meet expectations");
});

test("normalisation interpolates in both directions", () => {
  near(normalise(85, [60, 75, 85, 92, 97]), 3);
  near(normalise(88.5, [60, 75, 85, 92, 97]), 3.5);
  near(normalise(8, [25, 15, 8, 4, 1]), 3);
  near(normalise(30, [25, 15, 8, 4, 1]), 1);
  near(normalise(0, [25, 15, 8, 4, 1]), 5);
});

test("default templates and role profiles total correctly", () => {
  for (const t of [INDIVIDUAL_TEMPLATE, MANAGER_TEMPLATE]) {
    const v = validateTemplate(t);
    assert.deepEqual(v.errors, [], `${t.kind}: ${v.errors.join("; ")}`);
  }
  for (const p of [OPERATIONS_ADMIN_PROFILE, TECHNICAL_PROFILE]) {
    assert.deepEqual(validateRoleProfile(p).errors, []);
  }
  const bad = validateTemplate({ ...INDIVIDUAL_TEMPLATE, componentWeights: { OBJECTIVE: 60, MANAGER: 25, PEER: 10, DIRECT_REPORT: 0 } });
  assert.ok(bad.errors.some((e) => e.includes("total 100")));
});

test("ratings 1, 2 and 5 need a written example", () => {
  const res = validateResponse(IC, { relationship: "PEER", ratings: { a: { rating: 5 }, b: { rating: 3 } } }, true);
  assert.ok(res.errors.some((e) => e.includes("rating of 5")));
  const ok = validateResponse(IC, { relationship: "PEER", ratings: { a: { rating: 5, comment: "Fixed the outage at the depot overnight" }, b: { rating: null } } }, true);
  assert.deepEqual(ok.errors, []);
});
