// Builds the "Salary Advice" (the company's payslip template) from a payslip.
// Pure: no I/O, so it can be unit-tested and rendered anywhere.
//
// Layout follows the M2M Global Technologies salary advice spreadsheet:
// earnings with OT hours / taxable / non-taxable / total columns, gross
// remuneration, deductions, net pay and cost to company.
//
// Where the spreadsheet differed from Namibian law, the law wins:
// * employer pension / medical aid contributions are paid to the funds, not to
//   the employee, and aren't taxable in the employee's hands, so they appear
//   under cost to company rather than in earnings;
// * the employer's Social Security contribution is a cost on top of the basic
//   salary, not carved out of it;
// * a travel / motor vehicle allowance is non-taxable only for the business
//   share the employee can prove (entered per payslip), not a fixed 30%.

import {
  DEDUCTION_KEYS,
  EARNING_KEYS,
  amountLabel,
  nonTaxablePortion,
  round2,
  STAFF_LOAN_KEY,
  type AmountMap,
} from "@/lib/payroll";
import type { PayslipMeta } from "@/lib/supabase/database.types";

/** Wording used on the printed salary advice, where it differs from the app's labels. */
const ADVICE_LABELS: Record<string, string> = {
  paye: "P.A.Y.E.",
  social_security: "Social Security - Employee Contribution",
  pension: "Pension fund - Employee Contribution",
  medical_aid: "Medical aid - Employee Contribution",
  pension_employer: "Pension fund - Employer Cntrbtn",
  medical_employer: "Medical aid - Employer Cntrbtn",
};

export function adviceLabel(key: string): string {
  return ADVICE_LABELS[key] ?? amountLabel(key);
}

export type EarningLine = {
  key: string;
  label: string;
  hours: number;
  taxable: number;
  nonTaxable: number;
  total: number;
};

export type AmountLine = { key: string; label: string; amount: number };

export type SalaryAdvice = {
  earnings: EarningLine[];
  gross: { hours: number; taxable: number; nonTaxable: number; total: number };
  deductions: AmountLine[];
  /** Custom deductions, printed as "Other: <label>". */
  otherDeductions: AmountLine[];
  totalDeductions: number;
  /** Outstanding loan balance (after this payslip's staff loan repayment, if any). */
  loanBalance: number;
  /** True when the balance belongs to a staff loan repaid through this payslip. */
  loanRepaidHere: boolean;
  /** Taxable non-cash benefit of an interest-free staff loan (in PAYE, not paid). */
  loanBenefit: number;
  netPay: number;
  costToCompany: AmountLine[];
  costToCompanyTotal: number;
};

export function buildSalaryAdvice(input: {
  basic_salary: number;
  allowances: AmountMap | null | undefined;
  deductions: AmountMap | null | undefined;
  meta?: PayslipMeta | null;
}): SalaryAdvice {
  const basic = round2(input.basic_salary);
  const allowances = input.allowances ?? {};
  const deductionsMap = input.deductions ?? {};
  const hours = input.meta?.hours ?? {};
  const travelPct = Number(input.meta?.travel_business_pct) || 0;

  const earningLine = (key: string, amount: number, label = adviceLabel(key)): EarningLine => {
    const total = round2(amount);
    const nonTaxable = nonTaxablePortion(key, total, travelPct);
    return { key, label, hours: Number(hours[key]) || 0, taxable: round2(total - nonTaxable), nonTaxable, total };
  };

  // Template rows always print (zeros show as "-"); anything else follows them.
  const extraEarningKeys = Object.keys(allowances).filter(
    (k) => !(EARNING_KEYS as readonly string[]).includes(k)
  );
  const earnings: EarningLine[] = [
    earningLine("basic", basic, "Basic Salary"),
    ...EARNING_KEYS.map((k) => earningLine(k, Number(allowances[k]) || 0)),
    ...extraEarningKeys.map((k) => earningLine(k, Number(allowances[k]) || 0)),
  ];
  const gross = {
    hours: round2(earnings.reduce((a, l) => a + l.hours, 0)),
    taxable: round2(earnings.reduce((a, l) => a + l.taxable, 0)),
    nonTaxable: round2(earnings.reduce((a, l) => a + l.nonTaxable, 0)),
    total: round2(earnings.reduce((a, l) => a + l.total, 0)),
  };

  const deductions: AmountLine[] = DEDUCTION_KEYS.map((k) => ({
    key: k,
    label: adviceLabel(k),
    amount: round2(Number(deductionsMap[k]) || 0),
  }));
  const otherDeductions: AmountLine[] = Object.keys(deductionsMap)
    .filter((k) => !(DEDUCTION_KEYS as readonly string[]).includes(k))
    .map((k) => ({
      key: k,
      label: k === STAFF_LOAN_KEY ? amountLabel(k) : `Other: ${amountLabel(k)}`,
      amount: round2(Number(deductionsMap[k]) || 0),
    }));
  const totalDeductions = round2(
    [...deductions, ...otherDeductions].reduce((a, l) => a + l.amount, 0)
  );

  // Cost to company: everything paid to the employee, plus what the employer
  // pays on top (its matching Social Security share and fund contributions).
  const employerSsc = round2(Number(deductionsMap.social_security) || 0);
  const employerFunds = input.meta?.employer_contributions ?? {};
  const costToCompany: AmountLine[] = [
    ...earnings.filter((l) => l.total !== 0 || l.key === "basic").map((l) => ({ key: l.key, label: l.label, amount: l.total })),
    { key: "pension_employer", label: adviceLabel("pension_employer"), amount: round2(Number(employerFunds.pension) || 0) },
    { key: "medical_employer", label: adviceLabel("medical_employer"), amount: round2(Number(employerFunds.medical) || 0) },
    { key: "social_security_employer", label: "Social Security - Employer Contribution", amount: employerSsc },
  ];
  const costToCompanyTotal = round2(costToCompany.reduce((a, l) => a + l.amount, 0));

  return {
    earnings,
    gross,
    deductions,
    otherDeductions,
    totalDeductions,
    loanBalance: round2(Number(input.meta?.loan_balance) || 0),
    loanRepaidHere: (Number(deductionsMap[STAFF_LOAN_KEY]) || 0) > 0,
    loanBenefit: round2(Number(input.meta?.fringe_benefits?.staff_loan) || 0),
    netPay: round2(gross.total - totalDeductions),
    costToCompany,
    costToCompanyTotal,
  };
}

/** Accounting style used on the template: 3,500.00, zero as "-", negatives in brackets. */
export function formatAccounting(n: number): string {
  const v = round2(n);
  if (v === 0) return "-";
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `(${s})` : s;
}

/** "Wednesday, April 30, 2025" (the template's date style). Accepts "YYYY-MM-DD" or ISO. */
export function formatAdviceDate(value: string | null | undefined): string {
  if (!value) return "";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "2-digit",
    year: "numeric",
  }).format(new Date(y, m - 1, d));
}

/** "01 March 2023" for the date of appointment. */
export function formatAppointmentDate(value: string | null | undefined): string {
  if (!value) return "";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "long", year: "numeric" }).format(
    new Date(y, m - 1, d)
  );
}
