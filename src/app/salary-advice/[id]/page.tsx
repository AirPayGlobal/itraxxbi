"use client";

import { use, useEffect, useRef } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Printer } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useMarkPayslipViewed } from "@/lib/hooks/use-payslips";
import { formatPeriod } from "@/lib/payroll";
import { SalaryAdviceSheet, type SalaryAdviceSheetData } from "@/components/payslips/salary-advice-sheet";

const supabase = createClient();

type AdviceData = SalaryAdviceSheetData & {
  viewerId: string | null;
  viewerRole: string | null;
};

async function loadAdvice(id: string): Promise<AdviceData | null> {
  const { data: payslip, error } = await supabase.from("payslips").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!payslip) return null;
  const { data: viewerId } = await supabase.rpc("current_profile_id");
  const [profileRes, employeeRes, companyRes, viewerRes] = await Promise.all([
    supabase.from("profiles").select("name, job_title").eq("id", payslip.user_id).maybeSingle(),
    supabase.from("employees").select("*").eq("user_id", payslip.user_id).maybeSingle(),
    supabase.from("company_settings").select("*").eq("id", "default").maybeSingle(),
    viewerId
      ? supabase.from("profiles").select("role").eq("id", viewerId as string).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return {
    payslip,
    name: profileRes.data?.name ?? "Unknown employee",
    jobTitle: profileRes.data?.job_title ?? null,
    employee: employeeRes.data ?? null,
    company: companyRes.data ?? null,
    viewerId: (viewerId as string | null) ?? null,
    viewerRole: (viewerRes.data as { role?: string } | null)?.role ?? null,
  };
}

export default function SalaryAdvicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ["salary_advice", id], queryFn: () => loadAdvice(id) });
  const markViewed = useMarkPayslipViewed();
  const marked = useRef(false);

  const d = q.data;
  const isManager = d?.viewerRole === "ADMIN" || d?.viewerRole === "MANAGER";
  const isOwner = !!d && d.viewerId === d.payslip.user_id;
  // Employees only see payslips once they've been released (same rule as My Portal).
  const released = d ? d.payslip.status === "SENT" || d.payslip.status === "VIEWED" : false;
  const hidden = !!d && !isManager && !released;

  useEffect(() => {
    if (!d) return;
    document.title = `Salary Advice - ${d.name} - ${formatPeriod(d.payslip.period)}`;
    if (isOwner && d.payslip.status === "SENT" && !marked.current) {
      marked.current = true;
      markViewed.mutate(d.payslip.id);
    }
  }, [d, isOwner, markViewed]);

  const backHref = isManager ? "/payslips" : "/my-portal";

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-[210mm] items-center justify-between gap-3 px-4 py-3">
          <Link href={backHref} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900">
            <ArrowLeft className="h-4 w-4" /> Back
          </Link>
          {d && !hidden && (
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">Choose &ldquo;Save as PDF&rdquo; in the print dialog to download.</span>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Printer className="h-4 w-4" /> Print / Save PDF
              </button>
            </div>
          )}
        </div>
      </div>

      {q.isLoading && (
        <div className="flex items-center justify-center py-24 text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading salary advice…
        </div>
      )}
      {q.isError && (
        <p className="py-24 text-center text-sm text-red-600">Couldn&rsquo;t load this payslip: {(q.error as Error).message}</p>
      )}
      {q.isSuccess && (!d || hidden) && (
        <p className="py-24 text-center text-sm text-slate-600">
          {d ? "This payslip hasn’t been released yet." : "Payslip not found, or you don’t have access to it."}
        </p>
      )}
      {d && !hidden && <SalaryAdviceSheet data={d} />}
    </div>
  );
}
