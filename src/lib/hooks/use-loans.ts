"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type {
  CompanySettingsRow,
  EmployeeRow,
  PayslipStatus,
  StaffLoanEventRow,
  StaffLoanPurpose,
  StaffLoanRepaymentRow,
  StaffLoanRow,
  StaffLoanStatus,
} from "@/lib/supabase/database.types";

// Staff loans. The database enforces the workflow and keeps each loan's balance in step with the
// payslips that repay it.
const supabase = createClient();
const LIST_KEY = ["staff-loans"] as const;
const itemKey = (id: string) => ["staff-loan", id] as const;

export type StaffLoan = StaffLoanRow;
export type LoanRepayment = StaffLoanRepaymentRow & { payslip_status: PayslipStatus | null };

const nums = (l: StaffLoanRow): StaffLoan => ({
  ...l,
  amount_requested: Number(l.amount_requested) || 0,
  principal: l.principal == null ? null : Number(l.principal),
  instalment: l.instalment == null ? null : Number(l.instalment),
  repaid: Number(l.repaid) || 0,
  balance: Number(l.balance) || 0,
});

async function namesFor(ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (unique.length === 0) return {};
  const { data } = await supabase.from("profiles").select("id, name").in("id", unique);
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.name]));
}

async function salaries(ids: string[]): Promise<Record<string, number>> {
  if (ids.length === 0) return {};
  const { data } = await supabase.from("employees").select("user_id, salary").in("user_id", [...new Set(ids)]);
  return Object.fromEntries((data ?? []).map((e) => [e.user_id, Number(e.salary) || 0]));
}

export function useStaffLoans() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: async (): Promise<{ rows: StaffLoan[]; names: Record<string, string> }> => {
      const { data, error } = await supabase.from("staff_loans").select("*").order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      const rows = (data ?? []).map(nums);
      return { rows, names: await namesFor(rows.map((r) => r.employee_id)) };
    },
  });
}

/** The signed-in person's monthly basic salary (for the affordability guide on the form). */
export function useMySalary(profileId: string | null | undefined) {
  return useQuery({
    queryKey: ["my-salary", profileId],
    enabled: !!profileId,
    queryFn: async () => (await salaries([profileId!]))[profileId!] ?? 0,
  });
}

export type LoanDetail = {
  loan: StaffLoan;
  repayments: LoanRepayment[];
  events: StaffLoanEventRow[];
  names: Record<string, string>;
  employee: Pick<EmployeeRow, "employee_number" | "id_number" | "salary" | "bank_name" | "bank_account"> | null;
  jobTitle: string | null;
  department: string | null;
  company: CompanySettingsRow | null;
};

export async function loadLoan(id: string): Promise<LoanDetail | null> {
  const { data, error } = await supabase.from("staff_loans").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const loan = nums(data);
  const [reps, events, employee, profile, company] = await Promise.all([
    supabase.from("staff_loan_repayments").select("*").eq("loan_id", id).order("period").order("created_at"),
    supabase.from("staff_loan_events").select("*").eq("loan_id", id).order("created_at"),
    supabase.from("employees").select("employee_number, id_number, salary, bank_name, bank_account").eq("user_id", loan.employee_id).maybeSingle(),
    supabase.from("profiles").select("job_title, department").eq("id", loan.employee_id).maybeSingle(),
    supabase.from("company_settings").select("*").eq("id", "default").maybeSingle(),
  ]);
  if (reps.error) throw reps.error;
  if (events.error) throw events.error;
  const repRows = reps.data ?? [];
  const slipIds = repRows.map((r) => r.payslip_id).filter((x): x is string => !!x);
  const statusOf = new Map<string, PayslipStatus>();
  if (slipIds.length) {
    const { data: slips } = await supabase.from("payslips").select("id, status").in("id", slipIds);
    for (const s of slips ?? []) statusOf.set(s.id, s.status);
  }
  const ev = events.data ?? [];
  return {
    loan,
    repayments: repRows.map((r) => ({ ...r, amount: Number(r.amount) || 0, payslip_status: r.payslip_id ? statusOf.get(r.payslip_id) ?? null : null })),
    events: ev,
    names: await namesFor([loan.employee_id, loan.decided_by_id, ...ev.map((e) => e.actor_id), ...repRows.map((r) => r.recorded_by_id)]),
    employee: employee.data ? { ...employee.data, salary: Number(employee.data.salary) || 0 } : null,
    jobTitle: profile.data?.job_title ?? null,
    department: profile.data?.department ?? null,
    company: company.data ?? null,
  };
}

export function useStaffLoan(id: string) {
  return useQuery({ queryKey: itemKey(id), queryFn: () => loadLoan(id) });
}

function useInvalidate() {
  const qc = useQueryClient();
  return (id?: string) => {
    qc.invalidateQueries({ queryKey: LIST_KEY });
    if (id) qc.invalidateQueries({ queryKey: itemKey(id) });
  };
}

export type LoanApplication = {
  amount_requested: number;
  months_requested: number;
  purpose_type: StaffLoanPurpose;
  reason: string | null;
  consent_name: string;
};

export function useApplyForLoan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (a: LoanApplication): Promise<StaffLoan> => {
      const { data, error } = await supabase
        .from("staff_loans")
        .insert({ ...a, consent_at: new Date().toISOString() })
        .select()
        .single();
      if (error) throw error;
      return nums(data);
    },
    onSuccess: () => {
      invalidate();
      toast.success("Loan application submitted");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type LoanUpdate = Partial<Pick<StaffLoan,
  "status" | "principal" | "months" | "instalment" | "first_period" | "decision_note" | "disbursed_on" | "disbursement_reference">>;

export function useUpdateLoan(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ patch }: { patch: LoanUpdate; done: string }) => {
      const { data, error } = await supabase.from("staff_loans").update(patch).eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("You don't have permission to do that.");
    },
    onSuccess: (_, { done }) => {
      invalidate(id);
      toast.success(done);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useManualRepayment(loanId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (r: { period: string; amount: number; note: string | null }) => {
      const { error } = await supabase.from("staff_loan_repayments").insert({ loan_id: loanId, source: "MANUAL", ...r });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate(loanId);
      toast.success("Repayment recorded");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteRepayment(loanId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("staff_loan_repayments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate(loanId);
      toast.success("Repayment removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export const LOAN_STATUSES: StaffLoanStatus[] = ["PENDING", "ACTIVE", "SETTLED", "REJECTED", "CANCELLED"];
