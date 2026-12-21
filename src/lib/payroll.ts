// Pure payroll helpers: Namibian statutory deductions, payslip totals and
// payslip numbering. No I/O; safe to use on the client or the server.

/** A named amount map as stored in payslips.allowances / payslips.deductions. */
export type AmountMap = Record<string, number>;

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function sumAmounts(map: AmountMap | null | undefined): number {
  if (!map) return 0;
  return round2(
    Object.values(map).reduce((acc, v) => acc + (Number(v) || 0), 0)
  );
}

// ---------------------------------------------------------------------------
// Namibian income tax (PAYE)
// ---------------------------------------------------------------------------

export type TaxBracket = {
  /** Lower bound of taxable annual income for this bracket (exclusive of the previous bracket's top). */
  from: number;
  /** Upper bound, or null for the top bracket. */
  to: number | null;
  /** Fixed tax due on income up to `from`. */
  base: number;
  /** Marginal rate applied to income above `from`. */
  rate: number;
};

/**
 * Namibian individual income tax table for the 2025/26 and 2026/27 years of
 * assessment (tax-free threshold N$100,000 since 1 March 2025; inflation
 * adjustments were postponed, so the same table applies to 2026/27). A
 * two-year bracket revision was announced in the 2026/27 budget but not yet
 * enacted when this was written. Update this data (not the calculation) when
 * NamRA publishes a new table.
 */
export const NAMIBIA_TAX_BRACKETS: readonly TaxBracket[] = [
  { from: 0, to: 100_000, base: 0, rate: 0 },
  { from: 100_000, to: 150_000, base: 0, rate: 0.18 },
  { from: 150_000, to: 350_000, base: 9_000, rate: 0.25 },
  { from: 350_000, to: 550_000, base: 59_000, rate: 0.28 },
  { from: 550_000, to: 850_000, base: 115_000, rate: 0.3 },
  { from: 850_000, to: 1_550_000, base: 205_000, rate: 0.32 },
  { from: 1_550_000, to: null, base: 429_000, rate: 0.37 },
];

/** Annual income tax on a taxable annual income, using the Namibian table above. */
export function calculateNamibiaAnnualIncomeTax(
  annualTaxableIncome: number,
  brackets: readonly TaxBracket[] = NAMIBIA_TAX_BRACKETS
): number {
  const income = Math.max(0, Number(annualTaxableIncome) || 0);
  for (let i = brackets.length - 1; i >= 0; i--) {
    const b = brackets[i];
    if (income > b.from) return round2(b.base + (income - b.from) * b.rate);
  }
  return 0;
}

/**
 * Monthly PAYE for a monthly gross: annualise (x12), apply the Namibian
 * brackets, divide by 12.
 */
export function calculateNamibiaMonthlyPaye(monthlyGross: number): number {
  return round2(calculateNamibiaAnnualIncomeTax((Number(monthlyGross) || 0) * 12) / 12);
}

// ---------------------------------------------------------------------------
// Social Security (Namibia SSC, Social Security Act 34 of 1994)
// ---------------------------------------------------------------------------

/** Employee share; the employer pays the same again (1.8% in total). */
export const SOCIAL_SECURITY_RATE = 0.009;
/** Contributions are worked out on at least this basic wage. */
export const SOCIAL_SECURITY_MIN_BASIC = 500;

/**
 * Basic-wage ceiling by the month it took effect ("YYYY-MM"), per the
 * Social Security Commission's gazetted increases: N$9,000 until Feb 2025,
 * N$11,000 from Mar 2025 (Government Notice 8461), N$12,500 from Sep 2026
 * (deferred from Mar 2026, not retrospective), then N$14,000 / N$15,000 /
 * N$16,000 from March 2027 / 2028 / 2029. Add rows here when it changes.
 */
export const SOCIAL_SECURITY_CEILINGS: readonly { from: string; ceiling: number }[] = [
  { from: "0000-01", ceiling: 9_000 },
  { from: "2025-03", ceiling: 11_000 },
  { from: "2026-09", ceiling: 12_500 },
  { from: "2027-03", ceiling: 14_000 },
  { from: "2028-03", ceiling: 15_000 },
  { from: "2029-03", ceiling: 16_000 },
];

/** Basic-wage ceiling in force for a pay period ("YYYY-MM"; defaults to this month). */
export function socialSecurityCeiling(period: string = toPeriod()): number {
  let ceiling = SOCIAL_SECURITY_CEILINGS[0].ceiling;
  for (const row of SOCIAL_SECURITY_CEILINGS) if (period >= row.from) ceiling = row.ceiling;
  return ceiling;
}

/** Largest monthly contribution (each of employee and employer) for a period. */
export function socialSecurityMaxContribution(period?: string): number {
  return round2(socialSecurityCeiling(period) * SOCIAL_SECURITY_RATE);
}

/** Employee (and matching employer) Social Security contribution: 0.9% of basic, within the minimum and ceiling. */
export function calculateSocialSecurity(basicSalary: number, period?: string): number {
  const basic = Math.max(0, Number(basicSalary) || 0);
  if (basic === 0) return 0;
  const base = Math.min(Math.max(basic, SOCIAL_SECURITY_MIN_BASIC), socialSecurityCeiling(period));
  return round2(base * SOCIAL_SECURITY_RATE);
}

// ---------------------------------------------------------------------------
// Taxable vs non-taxable earnings
// ---------------------------------------------------------------------------

/**
 * Earnings that are paid occasionally rather than every month. PAYE on these
 * uses the marginal method (tax on annual regular pay + this payment, less tax
 * on annual regular pay) instead of multiplying them by 12.
 */
export const IRREGULAR_EARNING_KEYS: readonly string[] = [
  "commission", "overtime", "overtime_15", "overtime_20", "thanksgiving", "bonus", "accrued_leave",
];

/**
 * Non-taxable part of an allowance. A travel / motor vehicle allowance is
 * taxable except to the extent it is spent on business travel, which the
 * employee must be able to prove (logbook). The business share is entered per
 * payslip; it defaults to 0 (fully taxable).
 */
export function nonTaxablePortion(key: string, amount: number, travelBusinessPct = 0): number {
  if (key !== "motor_vehicle" && key !== "travel") return 0;
  const pct = Math.min(Math.max(Number(travelBusinessPct) || 0, 0), 100);
  return round2((Number(amount) || 0) * (pct / 100));
}

/** Taxable monthly earnings: basic plus allowances, less their non-taxable parts. */
export function taxableEarnings(basicSalary: number, allowances: AmountMap = {}, travelBusinessPct = 0): number {
  let total = Number(basicSalary) || 0;
  for (const [k, v] of Object.entries(allowances)) {
    total += (Number(v) || 0) - nonTaxablePortion(k, Number(v), travelBusinessPct);
  }
  return round2(total);
}

/** Annual cap on deductible retirement fund (pension / provident / RA) and education policy contributions. */
export const RETIREMENT_DEDUCTION_ANNUAL_CAP = 150_000;

export type PayeOptions = {
  /** Pay period "YYYY-MM" (Social Security ceiling); defaults to this month. */
  period?: string;
  /** Deductions on the payslip; the employee's pension contribution reduces taxable pay. */
  deductions?: AmountMap;
  /** Business share (%) of travel / motor vehicle allowances, supported by a logbook. */
  travelBusinessPct?: number;
  /** Taxable non-cash fringe benefits for the month (e.g. an interest-free staff loan). Taxed, not paid. */
  taxableBenefits?: number;
};

/**
 * Monthly PAYE. Regular taxable pay (basic + regular allowances, less the
 * deductible pension contribution) is annualised and taxed on the Namibian
 * table; irregular earnings are taxed at the marginal rate on top of that.
 */
export function calculateMonthlyPaye(
  basicSalary: number,
  allowances: AmountMap = {},
  opts: PayeOptions = {}
): number {
  const pct = opts.travelBusinessPct ?? 0;
  let regular = (Number(basicSalary) || 0) + Math.max(0, Number(opts.taxableBenefits) || 0);
  let irregular = 0;
  for (const [k, v] of Object.entries(allowances)) {
    const taxable = (Number(v) || 0) - nonTaxablePortion(k, Number(v), pct);
    if (IRREGULAR_EARNING_KEYS.includes(k)) irregular += taxable;
    else regular += taxable;
  }
  const pension = Math.min(
    Math.max(0, Number(opts.deductions?.pension) || 0),
    RETIREMENT_DEDUCTION_ANNUAL_CAP / 12
  );
  const annualRegular = Math.max(0, (regular - pension) * 12);
  const taxRegular = calculateNamibiaAnnualIncomeTax(annualRegular);
  const taxWithIrregular = calculateNamibiaAnnualIncomeTax(annualRegular + Math.max(0, irregular));
  return round2(taxRegular / 12 + (taxWithIrregular - taxRegular));
}

/** Statutory deductions for a month: PAYE and the employee's Social Security contribution. */
export function calculateStatutoryDeductions(
  basicSalary: number,
  allowances: AmountMap = {},
  opts: PayeOptions = {}
): { paye: number; social_security: number } {
  return {
    paye: calculateMonthlyPaye(basicSalary, allowances, opts),
    social_security: calculateSocialSecurity(basicSalary, opts.period),
  };
}

// ---------------------------------------------------------------------------
// Staff loans
// ---------------------------------------------------------------------------

/**
 * Official interest rate for employee loans. An interest-free loan from the employer is a taxable
 * fringe benefit: interest at this rate on the outstanding balance, less interest the employee pays
 * (our loans charge none), i.e. 1% of the balance a month.
 */
export const LOAN_BENEFIT_RATE_PA = 0.12;
/** Casual loans up to this amount, and study loans, are exempt from the loan fringe benefit. */
export const LOAN_BENEFIT_EXEMPT_MAX = 3000;
/** Staff loan repayment line on payslips. */
export const STAFF_LOAN_KEY = "staff_loan_repayment";

/** Monthly taxable benefit of an interest-free staff loan, on the balance before this month's repayment. */
export function staffLoanFringeBenefit(input: { principal: number; balanceBefore: number; purpose?: string | null }): number {
  const principal = Number(input.principal) || 0;
  if (input.purpose === "STUDY" || principal <= LOAN_BENEFIT_EXEMPT_MAX) return 0;
  return round2(Math.max(0, Number(input.balanceBefore) || 0) * (LOAN_BENEFIT_RATE_PA / 12));
}

/** This month's deduction: the instalment, but never more than what is still owed. */
export function staffLoanDeduction(instalment: number, balance: number): number {
  return round2(Math.max(0, Math.min(Number(instalment) || 0, Number(balance) || 0)));
}

/** Monthly instalment for a loan: the amount split evenly, rounded up to the cent (the last one is smaller). */
export function staffLoanInstalment(principal: number, months: number): number {
  const m = Math.max(1, Math.floor(Number(months) || 1));
  return Math.ceil(((Number(principal) || 0) * 100) / m) / 100;
}

/** Repayment plan: one row per payroll month from `firstPeriod` until the balance is cleared. */
export function staffLoanSchedule(principal: number, instalment: number, firstPeriod: string): { period: string; amount: number; balance: number }[] {
  const out: { period: string; amount: number; balance: number }[] = [];
  let balance = round2(Number(principal) || 0);
  let [y, m] = firstPeriod.split("-").map(Number);
  if (!y || !m || !(instalment > 0)) return out;
  while (balance > 0 && out.length < 120) {
    const amount = staffLoanDeduction(instalment, balance);
    balance = round2(balance - amount);
    out.push({ period: `${y}-${String(m).padStart(2, "0")}`, amount, balance });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Labour Act checks
// ---------------------------------------------------------------------------

/** Ordinary hours per week if not set otherwise (Labour Act maximum: 45). */
export const DEFAULT_ORDINARY_HOURS_PER_WEEK = 45;
export const WEEKS_PER_MONTH = 52 / 12;
/** Overtime may not exceed 10 hours a week (and 3 a day); about 43 hours a month. */
export const MAX_OVERTIME_HOURS_PER_WEEK = 10;

/** Hourly basic wage for a monthly-paid employee: monthly basic / (weekly ordinary hours x 52/12). */
export function hourlyBasicWage(monthlyBasic: number, ordinaryHoursPerWeek = DEFAULT_ORDINARY_HOURS_PER_WEEK): number {
  const hours = Number(ordinaryHoursPerWeek) > 0 ? Number(ordinaryHoursPerWeek) : DEFAULT_ORDINARY_HOURS_PER_WEEK;
  return (Number(monthlyBasic) || 0) / (hours * WEEKS_PER_MONTH);
}

/** Overtime pay: 1.5x the hourly basic wage on ordinary days, 2x on Sundays / public holidays. */
export function overtimePay(
  monthlyBasic: number,
  hours: { normal?: number; sundayHoliday?: number },
  ordinaryHoursPerWeek?: number
): { overtime_15: number; overtime_20: number } {
  const rate = hourlyBasicWage(monthlyBasic, ordinaryHoursPerWeek);
  return {
    overtime_15: round2(rate * 1.5 * (Number(hours.normal) || 0)),
    overtime_20: round2(rate * 2 * (Number(hours.sundayHoliday) || 0)),
  };
}

/** Statutory deductions (required by law) that don't count towards the one-third limit. */
const STATUTORY_DEDUCTION_KEYS = ["paye", "social_security"];

/**
 * Labour Act s 12: deductions the employee authorises may not together exceed
 * one third of their remuneration. Returns warnings for a payslip.
 */
export function payslipComplianceWarnings(input: {
  basic_salary: number;
  allowances: AmountMap;
  deductions: AmountMap;
  overtimeHours?: number;
}): string[] {
  const warnings: string[] = [];
  const gross = (Number(input.basic_salary) || 0) + sumAmounts(input.allowances);
  const voluntary = Object.entries(input.deductions)
    .filter(([k]) => !STATUTORY_DEDUCTION_KEYS.includes(k))
    .reduce((a, [, v]) => a + (Number(v) || 0), 0);
  if (gross > 0 && voluntary > gross / 3) {
    warnings.push(
      `Non-statutory deductions (N$${round2(voluntary).toFixed(2)}) exceed one third of remuneration (N$${round2(gross / 3).toFixed(2)}), which the Labour Act (s 12) doesn't allow.`
    );
  }
  const maxMonthlyOt = MAX_OVERTIME_HOURS_PER_WEEK * WEEKS_PER_MONTH;
  if ((input.overtimeHours ?? 0) > maxMonthlyOt) {
    warnings.push(
      `${input.overtimeHours} overtime hours is more than the Labour Act limit of 10 hours a week (about ${Math.round(maxMonthlyOt)} a month).`
    );
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export type PayslipTotals = {
  total_allowances: number;
  total_deductions: number;
  gross_pay: number;
  net_pay: number;
};

export function computePayslipTotals(input: {
  basic_salary: number;
  allowances: AmountMap | null | undefined;
  deductions: AmountMap | null | undefined;
}): PayslipTotals {
  const total_allowances = sumAmounts(input.allowances);
  const total_deductions = sumAmounts(input.deductions);
  const gross_pay = round2((Number(input.basic_salary) || 0) + total_allowances);
  return {
    total_allowances,
    total_deductions,
    gross_pay,
    net_pay: round2(gross_pay - total_deductions),
  };
}

/** Drop empty keys and zero/invalid amounts, and round what's left. */
export function cleanAmounts(map: AmountMap): AmountMap {
  const out: AmountMap = {};
  for (const [k, v] of Object.entries(map)) {
    const key = k.trim();
    const n = round2(Number(v));
    if (key && Number.isFinite(n) && n !== 0) out[key] = n;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Periods and numbering
// ---------------------------------------------------------------------------

/** "YYYY-MM" for a date (local time). */
export function toPeriod(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** "2026-11" -> "November 2026". */
export function formatPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(
    new Date(y, m - 1, 1)
  );
}

/** Last calendar day of the period as "YYYY-MM-DD" (default pay date). */
export function lastDayOfPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const day = new Date(y, m, 0).getDate();
  return `${period}-${String(day).padStart(2, "0")}`;
}

/**
 * The next `count` payslip numbers for a period, of the form PS-YYYY-MM-0001,
 * continuing after the highest number already used for that period.
 */
export function nextPayslipNumbers(
  period: string,
  existingNumbers: string[],
  count: number
): string[] {
  const prefix = `PS-${period}-`;
  let max = 0;
  for (const n of existingNumbers) {
    if (!n.startsWith(prefix)) continue;
    const seq = Number(n.slice(prefix.length));
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  return Array.from(
    { length: count },
    (_, i) => `${prefix}${String(max + i + 1).padStart(4, "0")}`
  );
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

const KNOWN_LABELS: Record<string, string> = {
  paye: "PAYE (Income Tax)",
  social_security: "Social Security",
  pension: "Pension Fund",
  medical_aid: "Medical Aid",
  housing: "Housing Allowance",
  transport: "Transport Allowance",
  overtime: "Overtime",
  // Lines from the salary advice template (see src/lib/salary-advice.ts).
  accrued_leave: "Accrued Leave",
  overtime_15: "Overtime (1.5x)",
  overtime_20: "Overtime (2x)",
  commission: "Commission",
  thanksgiving: "Thanks Giving",
  cellphone: "Cellphone Allowance",
  travel: "Travel Allowance",
  entertainment: "Entertainment Allowance",
  motor_vehicle: "Motor Vehicle Allowance",
  pension_employer: "Pension Fund - Employer Contribution",
  medical_employer: "Medical Aid - Employer Contribution",
  loans: "Loans + Other",
  staff_loan_repayment: "Staff Loan Repayment",
  unpaid_leave: "Unpaid Leave",
};

/** Earnings lines offered when editing a payslip, in salary advice order. */
export const EARNING_KEYS = [
  "accrued_leave", "overtime_15", "overtime_20", "commission", "thanksgiving", "cellphone",
  "housing", "travel", "entertainment", "motor_vehicle",
] as const;

/** Deduction lines offered when editing a payslip, in salary advice order. */
export const DEDUCTION_KEYS = [
  "paye", "social_security", "pension", "medical_aid", "loans", "unpaid_leave",
] as const;

/** Human label for an allowance/deduction key ("social_security" -> "Social Security"). */
export function amountLabel(key: string): string {
  if (KNOWN_LABELS[key]) return KNOWN_LABELS[key];
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Storage key for a label typed by a user ("Car Allowance" -> "car_allowance"). */
export function amountKey(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}
