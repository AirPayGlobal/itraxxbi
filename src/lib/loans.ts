import type { StaffLoanPurpose, StaffLoanStatus } from "@/lib/supabase/database.types";

export const PURPOSE_LABEL: Record<StaffLoanPurpose, string> = {
  PERSONAL: "Personal",
  EMERGENCY: "Emergency",
  MEDICAL: "Medical",
  STUDY: "Study / training",
  OTHER: "Other",
};

export const LOAN_STATUS_LABEL: Record<StaffLoanStatus, string> = {
  PENDING: "Awaiting approval",
  ACTIVE: "Repaying",
  SETTLED: "Settled",
  REJECTED: "Declined",
  CANCELLED: "Cancelled",
};

export const LOAN_STATUS_TONE: Record<StaffLoanStatus, "indigo" | "green" | "amber" | "gray" | "red"> = {
  PENDING: "amber",
  ACTIVE: "indigo",
  SETTLED: "green",
  REJECTED: "red",
  CANCELLED: "gray",
};

export const LOAN_EVENT_LABEL: Record<string, string> = {
  APPLIED: "Applied",
  ACTIVE: "Approved",
  REJECTED: "Declined",
  CANCELLED: "Cancelled",
  SETTLED: "Settled",
  REOPENED: "Reopened",
  RESCHEDULED: "Rescheduled",
  REPAYMENT: "Repayment received",
};

/** Longest repayment term an employee can ask for (administrators can set up to 60 months). */
export const MAX_TERM_MONTHS = 36;

/** The deduction authorisation the employee signs when applying. */
export function consentText(amount: string, months: number): string {
  return (
    `I acknowledge that I will owe my employer the loan amount approved (up to ${amount}). ` +
    `I authorise my employer to deduct the agreed monthly instalment from my remuneration over about ${months} month${months === 1 ? "" : "s"} ` +
    "until the loan is repaid in full, and to recover any balance still owing from my final remuneration if my employment ends."
  );
}

/** Next payroll month ("YYYY-MM") after today. */
export function nextPeriod(from = new Date()): string {
  const y = from.getFullYear();
  const m = from.getMonth() + 2;
  return m > 12 ? `${y + 1}-01` : `${y}-${String(m).padStart(2, "0")}`;
}
