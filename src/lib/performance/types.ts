// Shared types for the 360-degree performance review module.
// Weights are expressed as percentages of the FINAL score (a template's weights total 100).
// Ratings and scores use the 1.00–5.00 scale; calculations keep 4 decimals, display uses 2.

export type RaterSource = "SELF" | "MANAGER" | "PEER" | "DIRECT_REPORT";
export const RATER_SOURCES: RaterSource[] = ["SELF", "MANAGER", "PEER", "DIRECT_REPORT"];
export const ANONYMOUS_SOURCES: RaterSource[] = ["PEER", "DIRECT_REPORT"];

export type TemplateKind = "INDIVIDUAL" | "MANAGER";

/**
 * The scored components of the final score (spec v2, section 4.1 / 5.1):
 *   Final = Objective × 60% + Manager × 25% + Peer × 15%            (individual contributors)
 *   Final = Objective × 60% + Manager × 25% + Peer × 6% + Reports × 9%  (people managers)
 * Self-reflection is collected but has no score weight.
 */
export type ComponentCode = "OBJECTIVE" | "MANAGER" | "PEER" | "DIRECT_REPORT";
export const COMPONENT_CODES: ComponentCode[] = ["OBJECTIVE", "MANAGER", "PEER", "DIRECT_REPORT"];
export const COMPONENT_NAMES: Record<ComponentCode, string> = {
  OBJECTIVE: "Objective performance",
  MANAGER: "Manager assessment",
  PEER: "Peer feedback",
  DIRECT_REPORT: "Direct-report feedback",
};

export type Direction = "HIGHER_IS_BETTER" | "LOWER_IS_BETTER";

export type MetricType =
  | "PERCENTAGE"
  | "COUNT"
  | "CURRENCY"
  | "DURATION"
  | "RATIO"
  | "YES_NO"
  | "MILESTONE"
  | "MANUAL_RATING"
  | "CALCULATED_FORMULA"
  | "API_OR_PLATFORM_FIELD";

export const METRIC_TYPES: MetricType[] = [
  "PERCENTAGE", "COUNT", "CURRENCY", "DURATION", "RATIO", "YES_NO", "MILESTONE",
  "MANUAL_RATING", "CALCULATED_FORMULA", "API_OR_PLATFORM_FIELD",
];

/** Where a metric's value comes from. */
export type MetricSource = "PLATFORM" | "MANUAL" | "FORMULA" | "COMPOSITE";

/** Values measured from tasks, tickets, job cards and inspections. See metrics.ts. */
export type PlatformMetricKey =
  | "task_on_time_rate"
  | "task_high_priority_completion"
  | "task_overdue_burden"
  | "task_first_pass_rate"
  | "ticket_sla_ack_rate"
  | "ticket_sla_resolution_rate"
  | "ticket_resolution_time_ratio"
  | "ticket_first_touch_rate"
  | "ticket_reopen_rate"
  | "ticket_aged_backlog"
  | "job_on_time_rate"
  | "inspection_first_pass_rate"
  | "team_task_on_time_rate"
  | "team_task_high_priority_completion"
  | "team_task_overdue_burden"
  | "team_ticket_sla_resolution_rate"
  | "team_ticket_reopen_rate"
  | "team_ticket_aged_backlog";

/** Thresholds for ratings 1..5. Higher-is-better: ascending; lower-is-better: descending. */
export type Thresholds = [number, number, number, number, number];

export interface SubMetric {
  key: string;
  name: string;
  /** Share inside the parent metric (percent; sub-metrics total 100). */
  weight: number;
  source: "PLATFORM" | "MANUAL";
  platformKey?: PlatformMetricKey;
  direction: Direction;
  thresholds?: Thresholds;
  minSample?: number;
}

export interface MetricDef {
  key: string;
  name: string;
  /** Plain-language definition shown to the employee. */
  definition: string;
  type: MetricType;
  source: MetricSource;
  platformKey?: PlatformMetricKey;
  /** For FORMULA: an expression over platform keys, e.g. "(task_on_time_rate + job_on_time_rate) / 2". */
  formula?: string;
  subMetrics?: SubMetric[];
  unit: string;
  direction: Direction;
  target?: number | null;
  thresholds?: Thresholds;
  /** Percent of the final score. */
  weight: number;
  minSample: number;
  /** Counts towards the quality gate (no "exceptional" objective score with poor quality). */
  isQuality?: boolean;
  evidenceRequired?: boolean;
  owner?: string;
  approver?: string;
  allowedExclusions?: string[];
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  calculationVersion: number;
}

export interface Competency {
  key: string;
  name: string;
  definition: string;
  /**
   * Dimension weight in the 40% feedback block. Each rater source (manager, peers, direct
   * reports) is scored separately over the competencies it rates, normalising these weights.
   */
  weight: number;
  /** Who is asked about this competency. SELF answers are private reflection and never scored. */
  sources: RaterSource[];
  /** Behavioural anchors for ratings 1..5. */
  anchors: [string, string, string, string, string];
}

export interface Band {
  min: number;
  label: string;
  followUp: string;
}

export interface Question {
  key: string;
  text: string;
  /** Relationships that are asked this question. */
  for: RaterSource[];
}

/** A growth item in the 10% verified-goal block. Scored only from verified goal evidence. */
export interface GrowthItem {
  key: string;
  name: string;
  definition: string;
  /** Points of the final score (growth items total the template's objectiveSplit.goals). */
  weight: number;
}

export interface SlaHours {
  URGENT: number;
  HIGH: number;
  MEDIUM: number;
  LOW: number;
}

export interface FallbackDefaults {
  /**
   * How an anonymous group's weight is moved when it has too few responses. Applied only once an
   * administrator approves it (with a reason); until then the component is pending/suppressed.
   * Shares total 1.
   */
  peerInsufficient: Partial<Record<ComponentCode, number>>;
  directReportInsufficient: Partial<Record<ComponentCode, number>>;
}

export interface TemplateConfig {
  kind: TemplateKind;
  /** Percent of the final score per component; totals 100. */
  componentWeights: Record<ComponentCode, number>;
  /** How the objective component's points are split: operational KPIs vs verified goals (50 / 10). */
  objectiveSplit: { kpi: number; goals: number };
  /** Feedback competencies; weights total 40 (manager + feedback component points). */
  competencies: Competency[];
  growth: GrowthItem[];
  /** Operational KPI metrics used when no role profile is chosen; weights total objectiveSplit.kpi. */
  defaultObjectives: MetricDef[];
  anonymityThreshold: number;
  evidenceRequiredRatings: number[];
  /** With 5+ raters in a group, drop one highest and one lowest rating per competency (disclosed). */
  trimOutliers: boolean;
  /** Share of each component's nominal weight that must have data before finalising (0–1). */
  minCoverage: { objective: number; feedback: number };
  /** Goal attainment (% of target achieved) thresholds for ratings 1..5. */
  goalAttainmentThresholds: Thresholds;
  qualityGate: { minRating: number; cap: number };
  bands: Band[];
  fallback: FallbackDefaults;
  /** A self-reflection must be submitted (or waived) before the review can finish. Never scored. */
  selfRequired: boolean;
  sla: { ackHours: SlaHours; resolveHours: SlaHours };
  taskEffortPoints: { URGENT: number; HIGH: number; MEDIUM: number; LOW: number };
  questions: Question[];
  /** CEO/HR approval needed after the manager approves. */
  requiresExecutiveApproval: boolean;
}

export interface RoleProfileConfig {
  functions: string[];
  /** Operational KPI metrics; their weights total the template's objectiveSplit.kpi (50). */
  metrics: MetricDef[];
}

/** The scoring configuration frozen onto each review when it is created. */
export interface ReviewConfig extends TemplateConfig {
  templateCode: string;
  templateName: string;
  templateVersion: number;
  roleProfileCode: string | null;
  roleProfileName: string | null;
  roleProfileVersion: number | null;
  roleFunction: string | null;
  objectives: MetricDef[];
  calculationVersion: string;
}

export type ReviewStatus =
  | "DRAFT"
  | "CONFIGURED"
  | "OPEN"
  | "IN_PROGRESS"
  | "AWAITING_MANAGER"
  | "AWAITING_CALIBRATION"
  | "AWAITING_MEETING"
  | "AWAITING_ACKNOWLEDGEMENT"
  | "FINALISED"
  | "LOCKED"
  | "REOPENED";

/** One rating on one competency, growth item or manual metric. null rating = N/A. */
export interface RatingEntry {
  rating: number | null;
  comment?: string;
}

export interface ResponseInput {
  relationship: RaterSource;
  /** competency / growth key -> rating */
  ratings: Record<string, RatingEntry>;
  /** manual objective metric key (or "metric.sub") -> rating; manager only */
  objectiveRatings?: Record<string, RatingEntry>;
  answers?: Record<string, string>;
}

export interface PlatformValue {
  value: number | null;
  sample: number;
  detail?: string;
}

export type KpiValues = Partial<Record<PlatformMetricKey, PlatformValue>>;

/**
 * An approved, visible fallback for a component that can't be scored normally.
 * - PEER / DIRECT_REPORT / MANAGER: the component's weight moves to `transferTo` (shares total 1).
 * - OBJECTIVE: finalise with the objective data that is available (coverage below the minimum).
 * - SELF: the self-reflection requirement is waived.
 */
export interface ApprovedFallback {
  component: ComponentCode | "SELF";
  reason: string;
  by: string;
  at: string;
  transferTo?: Partial<Record<ComponentCode, number>>;
}

export type GoalStatus = "DRAFT" | "APPROVED" | "IN_PROGRESS" | "ACHIEVED" | "PARTIALLY_ACHIEVED" | "NOT_ACHIEVED" | "CANCELLED";

/** A goal as the scoring engine sees it. Only verified goals contribute. */
export interface GoalScoreInput {
  id: string;
  title: string;
  /** Growth item key this goal counts towards. */
  category: string;
  /** Relative weight inside its growth item (defaults to 1). */
  weight?: number | null;
  status: GoalStatus;
  /** Evidence was checked and the result confirmed by the manager or approver. */
  verified: boolean;
  /** Achieved share of the target in percent (100 = target met). */
  attainmentPct?: number | null;
  /** Or a verified 1–5 rating when attainment can't be expressed as a percentage. */
  rating?: number | null;
  evidence?: string | null;
}
