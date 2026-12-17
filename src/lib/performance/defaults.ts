// Default M2M review templates and role profiles (M2M 360 Performance Review spec v2.0).
// These seed the database; afterwards administrators edit copies in the app without code changes.

import type {
  Band,
  Competency,
  GrowthItem,
  MetricDef,
  PlatformMetricKey,
  Question,
  RoleProfileConfig,
  TemplateConfig,
  Thresholds,
} from "./types";

export const CALCULATION_VERSION = "perf-calc-2";

/** Catalogue of values the platform can measure; shown in the metric builder. */
export const PLATFORM_METRICS: Record<
  PlatformMetricKey,
  { label: string; unit: string; direction: "HIGHER_IS_BETTER" | "LOWER_IS_BETTER"; description: string }
> = {
  task_on_time_rate: {
    label: "Weighted on-time task completion",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description:
      "Leaf tasks due in the period that were delivered (submitted for acceptance, or completed) by the agreed deadline, weighted by effort points (urgent 5, high 3, normal 1). The deadline is the baseline or an approved revision. Overdue open tasks count; tasks not due yet, cancelled, or blocked at the deadline with a documented reason don't.",
  },
  task_high_priority_completion: {
    label: "Committed high-priority tasks completed",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "High and urgent commitments due in the period that were delivered by the agreed deadline.",
  },
  task_overdue_burden: {
    label: "Overdue-task burden",
    unit: "%",
    direction: "LOWER_IS_BETTER",
    description: "Share of weighted task effort due in the period that is still open past its deadline.",
  },
  task_first_pass_rate: {
    label: "Task first-pass acceptance",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "Tasks that needed sign-off and were accepted on first submission, rather than returned for rework.",
  },
  ticket_sla_ack_rate: {
    label: "SLA acknowledgement rate",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description:
      "Cases whose first qualifying staff response (a customer-facing reply) came within the acknowledgement target. Counted once the response happened or its target passed.",
  },
  ticket_sla_resolution_rate: {
    label: "SLA resolution rate",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description:
      "Cases resolved within the resolution target, which already allows for documented waiting-on-customer time. Open cases count only once their target has passed; merged duplicates don't count.",
  },
  ticket_resolution_time_ratio: {
    label: "Resolution time versus target",
    unit: "× target",
    direction: "LOWER_IS_BETTER",
    description: "Median active resolution time (excluding documented pauses) divided by the target. 1.0 means exactly on target.",
  },
  ticket_first_touch_rate: {
    label: "First-touch resolution",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "Resolved cases closed with at most one customer-facing staff reply and never reopened.",
  },
  ticket_reopen_rate: {
    label: "Reopened-ticket rate",
    unit: "%",
    direction: "LOWER_IS_BETTER",
    description: "Resolved cases reopened within 14 days, counted once that observation window has passed.",
  },
  ticket_aged_backlog: {
    label: "Aged backlog",
    unit: "tickets",
    direction: "LOWER_IS_BETTER",
    description: "Open cases (not waiting on the customer) past their resolution target at the end of the period.",
  },
  job_on_time_rate: {
    label: "Job cards completed on schedule",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "Job cards scheduled in the period that were completed by the end of their scheduled day.",
  },
  inspection_first_pass_rate: {
    label: "Inspection first-pass acceptance",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "Vehicle inspections reviewed in the period that were approved rather than rejected.",
  },
  team_task_on_time_rate: {
    label: "Team weighted on-time task completion",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "As on-time task completion, for the manager and their direct reports together.",
  },
  team_task_high_priority_completion: {
    label: "Team high-priority commitments completed",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "High and urgent tasks completed by the manager and their direct reports.",
  },
  team_task_overdue_burden: {
    label: "Team overdue-task burden",
    unit: "%",
    direction: "LOWER_IS_BETTER",
    description: "Share of the team's weighted task effort that was overdue at the cut-off.",
  },
  team_ticket_sla_resolution_rate: {
    label: "Team SLA resolution rate",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    description: "Tickets assigned to the team that were resolved within target.",
  },
  team_ticket_reopen_rate: {
    label: "Team reopened-ticket rate",
    unit: "%",
    direction: "LOWER_IS_BETTER",
    description: "Team tickets currently reopened.",
  },
  team_ticket_aged_backlog: {
    label: "Team aged backlog",
    unit: "tickets",
    direction: "LOWER_IS_BETTER",
    description: "Team tickets open at the cut-off for longer than twice their target.",
  },
};

export const EXCLUSION_REASONS: Record<string, string> = {
  CANCELLED: "Cancelled or no longer required",
  DUPLICATE: "Duplicate",
  ASSIGNED_AFTER_CUTOFF: "Assigned after the review cut-off",
  BLOCKED_INTERNAL: "Blocked by an internal dependency",
  BLOCKED_EXTERNAL: "Blocked by an external dependency",
  WAITING_ON_CUSTOMER: "Waiting on the customer",
  REASSIGNED: "Reassigned to someone else",
  AUTHORISED_EXCEPTION: "Authorised exception",
  OTHER: "Other (explained in the note)",
};

// Thresholds (ratings 1..5)
const PCT_HIGH: Thresholds = [60, 75, 85, 92, 97];
const PCT_SLA: Thresholds = [70, 80, 90, 95, 98];
const PCT_LOW_BAD: Thresholds = [25, 15, 8, 4, 1]; // overdue / reopen: lower is better
const RATIO_LOW: Thresholds = [2, 1.5, 1, 0.75, 0.5];
const BACKLOG: Thresholds = [8, 5, 3, 1, 0];

const DEFAULT_BANDS: Band[] = [
  { min: 4.5, label: "Outstanding", followUp: "Recognition, stretch goals, succession or expanded responsibility discussion" },
  { min: 3.75, label: "Exceeds expectations", followUp: "Recognition and targeted growth goals" },
  { min: 3.0, label: "Meets expectations", followUp: "Maintain performance and agree normal development actions" },
  { min: 2.0, label: "Improvement required", followUp: "Documented support plan with measurable milestones and review date" },
  { min: 1.0, label: "Does not meet expectations", followUp: "Formal management review and, where appropriate, a properly governed performance-improvement process" },
];

export const RATING_LABELS: Record<number, string> = {
  1: "Does not meet expectations",
  2: "Partially meets expectations",
  3: "Meets expectations",
  4: "Exceeds expectations",
  5: "Exceptional",
};

export const RATING_MEANINGS: Record<number, string> = {
  1: "Materially below the role requirement; repeated intervention is required",
  2: "Some requirements met, but inconsistent or with important gaps",
  3: "Reliably performs the role at the required standard",
  4: "Frequently delivers beyond the role requirement and adds measurable value",
  5: "Sustained, role-model performance with clear and significant organisational impact",
};

function anchors(low: string, partial: string, meets: string, exceeds: string, exceptional: string) {
  return [low, partial, meets, exceeds, exceptional] as [string, string, string, string, string];
}

// SELF is asked for private reflection only; it has no score weight.
const ALL = ["MANAGER", "PEER", "SELF"] as const;

const IC_COMPETENCIES: Competency[] = [
  {
    key: "ownership",
    name: "Ownership and accountability",
    definition: "Takes responsibility, follows through, raises risks early and closes commitments.",
    weight: 8,
    sources: [...ALL],
    anchors: anchors(
      "Commitments are regularly missed or left for others; problems are hidden or blamed on others.",
      "Follows through on some commitments; risks are often raised late.",
      "Owns assigned work, keeps commitments and raises risks in good time.",
      "Takes ownership beyond their own tasks and closes loops without being chased.",
      "Is relied on for the hardest commitments and consistently anticipates and removes risks for the team.",
    ),
  },
  {
    key: "communication",
    name: "Communication",
    definition: "Communicates clearly, promptly, respectfully and to the right stakeholders.",
    weight: 7,
    sources: [...ALL],
    anchors: anchors(
      "Messages are unclear, late or missing; stakeholders are regularly surprised.",
      "Communicates adequately but sometimes late, unclear or to the wrong people.",
      "Communicates clearly and on time with the people who need to know.",
      "Anticipates information needs and adapts the message to the audience.",
      "Sets the standard for clear, timely communication; prevents misunderstandings across teams.",
    ),
  },
  {
    key: "teamwork",
    name: "Teamwork and collaboration",
    definition: "Supports colleagues, shares information, works across functions and resolves conflict constructively.",
    weight: 7,
    sources: [...ALL],
    anchors: anchors(
      "Works in isolation, withholds information or creates friction.",
      "Cooperates when asked but rarely offers help or shares knowledge.",
      "Supports colleagues, shares information and works well across functions.",
      "Actively helps others succeed and resolves conflict constructively.",
      "Builds collaboration across the company; others seek them out to unblock joint work.",
    ),
  },
  {
    key: "initiative",
    name: "Problem-solving and initiative",
    definition: "Diagnoses causes, proposes workable solutions, acts proactively and escalates appropriately.",
    weight: 7,
    sources: [...ALL],
    anchors: anchors(
      "Waits to be told; problems recur because causes aren't addressed.",
      "Solves straightforward problems; needs prompting to act or escalate.",
      "Finds causes, proposes workable solutions and escalates at the right time.",
      "Acts proactively and introduces useful improvements.",
      "Delivers innovations that measurably improve how the company works.",
    ),
  },
  {
    key: "customer_service",
    name: "Customer and stakeholder service",
    definition: "Understands needs, manages expectations and delivers a professional service.",
    weight: 6,
    sources: [...ALL],
    anchors: anchors(
      "Customers or colleagues receive poor or unprofessional service; complaints are common.",
      "Service is acceptable but expectations are not always managed.",
      "Understands needs, sets realistic expectations and delivers professionally.",
      "Regularly exceeds expectations and is praised by customers or colleagues.",
      "Role model for service; strengthens key customer and stakeholder relationships.",
    ),
  },
  {
    key: "process_discipline",
    name: "Reliability and process discipline",
    definition:
      "Follows agreed processes, documents work, protects information, keeps records current and acts with honesty and integrity.",
    weight: 5,
    sources: [...ALL],
    anchors: anchors(
      "Processes and records are often ignored; trust or security concerns have arisen.",
      "Follows processes inconsistently; records are sometimes incomplete.",
      "Follows agreed processes, keeps records current and protects information.",
      "Consistently exemplary records; suggests process improvements.",
      "Trusted guardian of process, security and integrity; others learn the standard from them.",
    ),
  },
];

// Growth is scored only from verified goal evidence (10 points), never from ratings.
const IC_GROWTH: GrowthItem[] = [
  {
    key: "learning",
    name: "Learning and adaptability",
    definition: "Agreed learning and application milestones, each with acceptance criteria and evidence.",
    weight: 5,
  },
  {
    key: "development_goals",
    name: "Development-goal progress",
    definition: "Progress against agreed development actions and role-specific goals, verified against evidence.",
    weight: 5,
  },
];

const MANAGER_COMPETENCIES: Competency[] = [
  {
    key: "business_ownership",
    name: "Accountability and business ownership",
    definition: "Owns outcomes and acts in the organisation's best interest.",
    weight: 5,
    sources: ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"],
    anchors: anchors(
      "Avoids responsibility for team outcomes.",
      "Owns some outcomes; occasionally puts team interest above the company's.",
      "Owns team outcomes and acts in the company's interest.",
      "Takes ownership of cross-team outcomes and business results.",
      "Shapes company results; consistently puts the organisation first.",
    ),
  },
  {
    key: "transparency",
    name: "Communication and transparency",
    definition: "Sets clear expectations and communicates decisions and changes promptly.",
    weight: 5,
    sources: ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"],
    anchors: anchors(
      "Expectations are unclear; decisions and changes are not communicated.",
      "Communicates, but often late or incompletely.",
      "Sets clear expectations and explains decisions and changes promptly.",
      "Proactively keeps everyone informed and invites questions.",
      "Creates exceptional clarity; teams always know priorities and why.",
    ),
  },
  {
    key: "cross_team",
    name: "Collaboration across teams",
    definition: "Works constructively across functions and avoids silos.",
    weight: 5,
    sources: ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"],
    anchors: anchors(
      "Creates silos or conflict with other teams.",
      "Collaborates when necessary but rarely proactively.",
      "Works constructively with other teams.",
      "Builds strong cross-functional working relationships.",
      "Breaks down silos and leads company-wide collaboration.",
    ),
  },
  {
    key: "decisions",
    name: "Decision-making and problem-solving",
    definition: "Makes timely, evidence-based decisions and handles escalations effectively.",
    weight: 5,
    sources: ["MANAGER", "PEER", "DIRECT_REPORT", "SELF"],
    anchors: anchors(
      "Decisions are delayed, avoided or poorly founded.",
      "Makes decisions but often late or without enough evidence.",
      "Makes timely, evidence-based decisions and handles escalations well.",
      "Makes sound decisions under pressure and resolves complex issues.",
      "Exemplary judgement that others rely on for the hardest calls.",
    ),
  },
  {
    key: "coaching",
    name: "Coaching and staff development",
    definition: "Gives useful feedback, develops staff and supports performance improvement.",
    weight: 8,
    sources: ["DIRECT_REPORT", "MANAGER", "SELF"],
    anchors: anchors(
      "Rarely gives feedback; staff development is neglected.",
      "Gives occasional feedback; development is inconsistent.",
      "Gives regular, useful feedback and supports development.",
      "Actively grows people; team members progress visibly.",
      "Develops future leaders; known for building strong people.",
    ),
  },
  {
    key: "delegation",
    name: "Delegation and follow-through",
    definition: "Assigns clear ownership and appropriate authority, and follows through without micromanagement.",
    weight: 4,
    sources: ["DIRECT_REPORT", "MANAGER", "SELF"],
    anchors: anchors(
      "Ownership is unclear, or work is micromanaged.",
      "Delegates, but authority or follow-up is inconsistent.",
      "Assigns clear ownership and follows through appropriately.",
      "Delegates for growth and gives the right level of autonomy.",
      "Builds a highly autonomous, accountable team.",
    ),
  },
  {
    key: "fairness",
    name: "Fairness, trust and team climate",
    definition: "Treats people consistently, listens and creates a safe environment for concerns.",
    weight: 4,
    sources: ["DIRECT_REPORT", "PEER", "MANAGER", "SELF"],
    anchors: anchors(
      "Treats people inconsistently; concerns are dismissed.",
      "Generally fair, but people don't always feel safe raising concerns.",
      "Treats people consistently, listens and welcomes concerns.",
      "Builds strong trust; the team openly raises issues.",
      "Creates an exceptional climate of trust and psychological safety.",
    ),
  },
  {
    key: "commercial",
    name: "Customer and commercial focus",
    definition: "Connects team activity to customer value and business priorities.",
    weight: 4,
    sources: ["MANAGER", "PEER", "SELF"],
    anchors: anchors(
      "Team activity is disconnected from customer and business needs.",
      "Some link to priorities, but customer value is not always considered.",
      "Connects team work to customer value and business priorities.",
      "Drives measurable customer and commercial improvements.",
      "Shapes commercial strategy through the team's work.",
    ),
  },
];

const MANAGER_GROWTH: GrowthItem[] = [
  {
    key: "team_capability",
    name: "Team capability development",
    definition: "Improves team capability, succession coverage and knowledge sharing, verified against agreed goals.",
    weight: 5,
  },
  {
    key: "leadership_development",
    name: "Personal leadership development",
    definition: "Progress on agreed leadership-development goals, verified against evidence.",
    weight: 5,
  },
];

// ---- Objective metrics --------------------------------------------------------------------------

function metric(m: Partial<MetricDef> & Pick<MetricDef, "key" | "name" | "definition" | "weight">): MetricDef {
  return {
    type: "API_OR_PLATFORM_FIELD",
    source: "PLATFORM",
    unit: "%",
    direction: "HIGHER_IS_BETTER",
    minSample: 5,
    calculationVersion: 1,
    ...m,
  };
}

function manual(key: string, name: string, definition: string, weight: number, extra: Partial<MetricDef> = {}): MetricDef {
  return metric({
    key, name, definition, weight,
    type: "MANUAL_RATING", source: "MANUAL", unit: "rating", minSample: 0, evidenceRequired: true, ...extra,
  });
}

const TASK_DELIVERY = (weight: number, team = false): MetricDef =>
  metric({
    key: team ? "team_delivery" : "task_delivery",
    name: team ? "Team delivery against goals and commitments" : "Task delivery and execution",
    definition: team
      ? "Delivery of the team's tasks and priority commitments: on-time completion, high-priority completion and overdue work."
      : "Weighted on-time completion, completion of committed high-priority tasks, and overdue work.",
    weight,
    type: "CALCULATED_FORMULA",
    source: "COMPOSITE",
    unit: "rating",
    subMetrics: [
      { key: "on_time", name: "Weighted on-time completion", weight: 50, source: "PLATFORM", platformKey: team ? "team_task_on_time_rate" : "task_on_time_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_HIGH, minSample: 5 },
      { key: "high_priority", name: "High-priority commitments completed", weight: 30, source: "PLATFORM", platformKey: team ? "team_task_high_priority_completion" : "task_high_priority_completion", direction: "HIGHER_IS_BETTER", thresholds: PCT_HIGH, minSample: 2 },
      { key: "overdue", name: "Overdue-task burden", weight: 20, source: "PLATFORM", platformKey: team ? "team_task_overdue_burden" : "task_overdue_burden", direction: "LOWER_IS_BETTER", thresholds: PCT_LOW_BAD, minSample: 5 },
    ],
  });

const TICKET_SERVICE = (weight: number): MetricDef =>
  metric({
    key: "ticket_service",
    name: "Ticket and service effectiveness",
    definition:
      "SLA acknowledgement and resolution, resolution time against target, first-touch resolution, reopened tickets and aged backlog.",
    weight,
    type: "CALCULATED_FORMULA",
    source: "COMPOSITE",
    unit: "rating",
    subMetrics: [
      { key: "ack", name: "SLA acknowledgement rate", weight: 15, source: "PLATFORM", platformKey: "ticket_sla_ack_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
      { key: "resolution", name: "SLA resolution rate", weight: 25, source: "PLATFORM", platformKey: "ticket_sla_resolution_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
      { key: "time", name: "Resolution time versus target", weight: 20, source: "PLATFORM", platformKey: "ticket_resolution_time_ratio", direction: "LOWER_IS_BETTER", thresholds: RATIO_LOW, minSample: 5 },
      { key: "first_touch", name: "First-touch resolution", weight: 15, source: "PLATFORM", platformKey: "ticket_first_touch_rate", direction: "HIGHER_IS_BETTER", thresholds: [40, 55, 70, 80, 90], minSample: 5 },
      { key: "reopen", name: "Reopened-ticket rate", weight: 15, source: "PLATFORM", platformKey: "ticket_reopen_rate", direction: "LOWER_IS_BETTER", thresholds: PCT_LOW_BAD, minSample: 5 },
      { key: "backlog", name: "Aged backlog", weight: 10, source: "PLATFORM", platformKey: "ticket_aged_backlog", direction: "LOWER_IS_BETTER", thresholds: BACKLOG, minSample: 0 },
    ],
  });

const QUALITY = (weight: number): MetricDef =>
  metric({
    key: "quality",
    name: "Quality and accuracy",
    definition: "First-pass acceptance, rework, and avoidable defects or escalations.",
    weight,
    type: "CALCULATED_FORMULA",
    source: "COMPOSITE",
    unit: "rating",
    isQuality: true,
    subMetrics: [
      { key: "task_first_pass", name: "First-pass acceptance (tasks)", weight: 20, source: "PLATFORM", platformKey: "task_first_pass_rate", direction: "HIGHER_IS_BETTER", thresholds: [60, 75, 85, 92, 97], minSample: 3 },
      { key: "first_pass", name: "First-pass acceptance (inspections)", weight: 20, source: "PLATFORM", platformKey: "inspection_first_pass_rate", direction: "HIGHER_IS_BETTER", thresholds: [70, 80, 90, 95, 99], minSample: 3 },
      { key: "rework", name: "Rework (reopened tickets)", weight: 30, source: "PLATFORM", platformKey: "ticket_reopen_rate", direction: "LOWER_IS_BETTER", thresholds: PCT_LOW_BAD, minSample: 5 },
      { key: "defects", name: "Avoidable defects or escalations (manager-validated)", weight: 30, source: "MANUAL", direction: "HIGHER_IS_BETTER" },
    ],
  });

export const OPERATIONS_ADMIN_PROFILE: RoleProfileConfig = {
  functions: [
    "Finance administration", "Customer support", "Sales administration", "Fleet administration",
    "Procurement", "Collections", "Onboarding", "General operations",
  ],
  metrics: [
    { ...TASK_DELIVERY(12), key: "task_completion", name: "Assigned task and priority completion" },
    metric({
      key: "request_sla",
      name: "Internal request and ticket service levels",
      definition: "Acknowledgement and resolution against the configured SLA.",
      weight: 8,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      subMetrics: [
        { key: "ack", name: "SLA acknowledgement rate", weight: 40, source: "PLATFORM", platformKey: "ticket_sla_ack_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
        { key: "resolution", name: "SLA resolution rate", weight: 60, source: "PLATFORM", platformKey: "ticket_sla_resolution_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
      ],
    }),
    manual("data_accuracy", "Data capture and record accuracy", "Error rate, completeness, duplicate rate and correction/rework rate, validated by the manager with evidence.", 8, { isQuality: true }),
    manual("reporting", "Reporting accuracy and timeliness", "Reports submitted by deadline, validation errors and completeness.", 6),
    manual("process_compliance", "Process and document compliance", "Required records, checklists, approvals and audit exceptions.", 5, { isQuality: true }),
    metric({
      key: "turnaround",
      name: "Customer and internal stakeholder turnaround",
      definition: "Average ticket resolution time compared with the target for its priority.",
      weight: 4,
      platformKey: "ticket_resolution_time_ratio",
      unit: "× target",
      direction: "LOWER_IS_BETTER",
      thresholds: RATIO_LOW,
      target: 1,
    }),
    manual("coordination", "Scheduling, coordination and follow-through", "Missed handovers, scheduling errors, confirmed completion and dependency management.", 4),
    manual("custom_target", "Role-specific or temporary custom metric", "A configured campaign, project, reconciliation, collection, onboarding or operational target agreed for the cycle.", 3),
  ],
};

export const TECHNICAL_PROFILE: RoleProfileConfig = {
  functions: [
    "Field technician", "Tracking installer", "CCTV technician", "Support technician", "Software support",
    "Developer", "QA", "Network/infrastructure", "Technical team lead",
  ],
  metrics: [
    metric({
      key: "ticket_sla",
      name: "Ticket acknowledgement and SLA compliance",
      definition: "Priority-adjusted acknowledgement and resolution rates.",
      weight: 10,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      subMetrics: [
        { key: "ack", name: "SLA acknowledgement rate", weight: 40, source: "PLATFORM", platformKey: "ticket_sla_ack_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
        { key: "resolution", name: "SLA resolution rate", weight: 60, source: "PLATFORM", platformKey: "ticket_sla_resolution_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
      ],
    }),
    metric({
      key: "resolution_efficiency",
      name: "Resolution efficiency",
      definition: "Resolution time against target and aged backlog.",
      weight: 10,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      subMetrics: [
        { key: "time", name: "Resolution time versus target", weight: 60, source: "PLATFORM", platformKey: "ticket_resolution_time_ratio", direction: "LOWER_IS_BETTER", thresholds: RATIO_LOW, minSample: 5 },
        { key: "backlog", name: "Aged backlog", weight: 40, source: "PLATFORM", platformKey: "ticket_aged_backlog", direction: "LOWER_IS_BETTER", thresholds: BACKLOG, minSample: 0 },
      ],
    }),
    metric({
      key: "first_time_fix",
      name: "First-time fix and reopen rate",
      definition: "First-time resolution and the inverse of the reopened-ticket rate.",
      weight: 8,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      isQuality: true,
      subMetrics: [
        { key: "first_touch", name: "First-touch resolution", weight: 50, source: "PLATFORM", platformKey: "ticket_first_touch_rate", direction: "HIGHER_IS_BETTER", thresholds: [40, 55, 70, 80, 90], minSample: 5 },
        { key: "reopen", name: "Reopened-ticket rate", weight: 50, source: "PLATFORM", platformKey: "ticket_reopen_rate", direction: "LOWER_IS_BETTER", thresholds: PCT_LOW_BAD, minSample: 5 },
      ],
    }),
    metric({
      key: "diagnosis_quality",
      name: "Technical diagnosis and quality",
      definition: "Inspection first-pass acceptance plus manager-validated root-cause accuracy, defects and avoidable repeat visits.",
      weight: 8,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      isQuality: true,
      subMetrics: [
        { key: "first_pass", name: "Inspection first-pass acceptance", weight: 60, source: "PLATFORM", platformKey: "inspection_first_pass_rate", direction: "HIGHER_IS_BETTER", thresholds: [70, 80, 90, 95, 99], minSample: 3 },
        { key: "root_cause", name: "Root cause, defects and repeat visits (manager-validated)", weight: 40, source: "MANUAL", direction: "HIGHER_IS_BETTER" },
      ],
    }),
    metric({
      key: "technical_delivery",
      name: "Technical task or project delivery",
      definition: "Job cards completed on schedule and weighted on-time task completion.",
      weight: 6,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      subMetrics: [
        { key: "jobs", name: "Job cards completed on schedule", weight: 50, source: "PLATFORM", platformKey: "job_on_time_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_HIGH, minSample: 3 },
        { key: "tasks", name: "Weighted on-time task completion", weight: 50, source: "PLATFORM", platformKey: "task_on_time_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_HIGH, minSample: 5 },
      ],
    }),
    manual("documentation", "Documentation and handover quality", "Complete job cards, notes, configuration records, code documentation and customer handover.", 4, { isQuality: true }),
    manual("safety_compliance", "Safety, security and company-process compliance", "Checklists, safe working, access control, data security, stock/tools accountability and audit exceptions.", 4, { isQuality: true }),
  ],
};

const COMMON_QUESTIONS: Question[] = [
  { key: "strength", text: "What is this employee's strongest contribution during the review period?", for: ["MANAGER", "PEER", "DIRECT_REPORT"] },
  { key: "improve", text: "What is one behaviour or capability that would most improve the employee's impact?", for: ["MANAGER", "PEER", "DIRECT_REPORT"] },
  { key: "example", text: "Give one specific example supporting your assessment.", for: ["MANAGER", "PEER", "DIRECT_REPORT"] },
  { key: "support", text: "What support, resource, training or decision would help this employee perform better?", for: ["MANAGER", "PEER", "DIRECT_REPORT"] },
  { key: "self_strength", text: "What was your strongest contribution during the review period?", for: ["SELF"] },
  { key: "self_improve", text: "What one behaviour or capability would most improve your impact?", for: ["SELF"] },
  { key: "self_support", text: "What support, resource, training or decision would help you perform better?", for: ["SELF"] },
  { key: "achievements", text: "What were your three most important achievements?", for: ["SELF"] },
  { key: "missed", text: "Which commitments were not achieved, and why?", for: ["SELF"] },
  { key: "blockers", text: "Which blockers were outside your control, and how did you respond?", for: ["SELF"] },
  { key: "differently", text: "What would you do differently in the next cycle?", for: ["SELF"] },
  { key: "proposed_goal", text: "Which development goal do you propose for the next cycle?", for: ["SELF"] },
  { key: "pattern", text: "What performance pattern is visible across tasks, tickets, quality and feedback?", for: ["MANAGER"] },
  { key: "clarify", text: "Which expectations must be made clearer for the next cycle?", for: ["MANAGER"] },
  { key: "dev_actions", text: "Which one or two development actions should be agreed?", for: ["MANAGER"] },
];

const SHARED: Omit<TemplateConfig, "kind" | "componentWeights" | "competencies" | "growth" | "defaultObjectives" | "fallback"> = {
  objectiveSplit: { kpi: 50, goals: 10 },
  anonymityThreshold: 3,
  evidenceRequiredRatings: [1, 2, 5],
  trimOutliers: false,
  minCoverage: { objective: 0.8, feedback: 0.75 },
  // % of the goal target achieved -> rating 1..5 (100% of target = 4.0, 115% or more = 5.0)
  goalAttainmentThresholds: [50, 75, 90, 100, 115],
  // A quality metric below "meets expectations" stops the objective score from reaching Exceptional.
  qualityGate: { minRating: 3, cap: 4.49 },
  bands: DEFAULT_BANDS,
  selfRequired: true,
  sla: {
    ackHours: { URGENT: 1, HIGH: 4, MEDIUM: 8, LOW: 24 },
    resolveHours: { URGENT: 8, HIGH: 24, MEDIUM: 72, LOW: 120 },
  },
  taskEffortPoints: { URGENT: 5, HIGH: 3, MEDIUM: 1, LOW: 1 },
  questions: COMMON_QUESTIONS,
  requiresExecutiveApproval: false,
};

export const INDIVIDUAL_TEMPLATE: TemplateConfig = {
  ...SHARED,
  kind: "INDIVIDUAL",
  componentWeights: { OBJECTIVE: 60, MANAGER: 25, PEER: 15, DIRECT_REPORT: 0 },
  competencies: IC_COMPETENCIES,
  growth: IC_GROWTH,
  defaultObjectives: [TASK_DELIVERY(20), TICKET_SERVICE(20), QUALITY(10)],
  fallback: { peerInsufficient: { MANAGER: 1 }, directReportInsufficient: {} },
};

export const MANAGER_TEMPLATE: TemplateConfig = {
  ...SHARED,
  kind: "MANAGER",
  // The 15% feedback component is 6% peers + 9% direct reports (40/60).
  componentWeights: { OBJECTIVE: 60, MANAGER: 25, PEER: 6, DIRECT_REPORT: 9 },
  competencies: MANAGER_COMPETENCIES,
  growth: MANAGER_GROWTH,
  fallback: {
    peerInsufficient: { MANAGER: 1 },
    // Direct-report weight goes to the CEO/manager and peer aggregate in proportion to their weights.
    directReportInsufficient: { MANAGER: 25 / 31, PEER: 6 / 31 },
  },
  defaultObjectives: [
    TASK_DELIVERY(20, true),
    metric({
      key: "team_service",
      name: "Service, ticket and SLA performance",
      definition: "Team SLA performance, ticket ageing and reopened tickets.",
      weight: 15,
      type: "CALCULATED_FORMULA",
      source: "COMPOSITE",
      unit: "rating",
      subMetrics: [
        { key: "resolution", name: "Team SLA resolution rate", weight: 50, source: "PLATFORM", platformKey: "team_ticket_sla_resolution_rate", direction: "HIGHER_IS_BETTER", thresholds: PCT_SLA, minSample: 5 },
        { key: "backlog", name: "Team aged backlog", weight: 25, source: "PLATFORM", platformKey: "team_ticket_aged_backlog", direction: "LOWER_IS_BETTER", thresholds: BACKLOG, minSample: 0 },
        { key: "reopen", name: "Team reopened-ticket rate", weight: 25, source: "PLATFORM", platformKey: "team_ticket_reopen_rate", direction: "LOWER_IS_BETTER", thresholds: PCT_LOW_BAD, minSample: 5 },
      ],
    }),
    manual("quality_control", "Quality and process control", "Rework, recurring defects, process adherence, documentation and risk management, validated with evidence.", 10, { isQuality: true }),
    manual("resource_management", "Resource and workload management", "Work allocation, capacity planning, budget or resource use and bottleneck removal.", 5),
  ],
};

export const DEFAULT_TEMPLATES = [
  { code: "M2M_IC", name: "M2M Individual Contributor Review", kind: "INDIVIDUAL" as const, config: INDIVIDUAL_TEMPLATE },
  { code: "M2M_MGR", name: "M2M People Manager Review", kind: "MANAGER" as const, config: MANAGER_TEMPLATE },
];

export const DEFAULT_ROLE_PROFILES = [
  {
    code: "OPS_ADMIN",
    name: "Operations Administrator",
    description: "Default objective profile for operations administrators.",
    config: OPERATIONS_ADMIN_PROFILE,
  },
  {
    code: "TECHNICAL",
    name: "Technical",
    description: "Default objective profile for technical employees. Choose a sub-function for each person.",
    config: TECHNICAL_PROFILE,
  },
];

/** The 20 characteristics on the previous M2M spreadsheet, in their original order. */
export const LEGACY_CHARACTERISTICS = [
  "Works to Full Potential", "Quality of Work", "Work Consistency", "Communication", "Independent Work",
  "Takes Initiative", "Group Work", "Productivity", "Creativity", "Honesty", "Integrity", "Coworker Relations",
  "Client Relations", "Technical Skills", "Dependability", "Punctuality", "Attendance", "Managing Deadlines",
  "On-time Execution of Instructions", "Adhering to Company Processes",
];

export const LEGACY_SCALE: Record<string, number> = {
  Unsatisfactory: 25,
  Satisfactory: 50,
  Good: 75,
  Excellent: 100,
};

export const ACKNOWLEDGEMENT_TEXT =
  "I confirm that I received and discussed this review. My acknowledgement does not necessarily mean that I agree with every rating or comment.";
