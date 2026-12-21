"use client";

import { use, useEffect } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Printer } from "lucide-react";
import { loadLoan, type LoanDetail } from "@/lib/hooks/use-loans";
import { LOAN_STATUS_LABEL, PURPOSE_LABEL, consentText } from "@/lib/loans";
import { formatPeriod, staffLoanSchedule } from "@/lib/payroll";
import { formatDate, formatDateTime, formatMoney } from "@/lib/requisitions";

export default function LoanAgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ["staff-loan", id], queryFn: () => loadLoan(id) });
  const d = q.data;

  useEffect(() => {
    if (d) document.title = `${d.loan.number} - Staff loan agreement`;
  }, [d]);

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-[210mm] items-center justify-between gap-3 px-4 py-3">
          <Link href={`/loans/${id}`} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900">
            <ArrowLeft className="h-4 w-4" /> Back
          </Link>
          {d && (
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">Choose &ldquo;Save as PDF&rdquo; in the print dialog to download.</span>
              <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
                <Printer className="h-4 w-4" /> Print / Save PDF
              </button>
            </div>
          )}
        </div>
      </div>
      {q.isLoading && (
        <div className="flex items-center justify-center py-24 text-slate-500"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading…</div>
      )}
      {q.isError && <p className="py-24 text-center text-sm text-red-600">Couldn&rsquo;t load this loan: {(q.error as Error).message}</p>}
      {q.isSuccess && !d && <p className="py-24 text-center text-sm text-slate-600">Loan not found, or you don&rsquo;t have access to it.</p>}
      {d && <Agreement d={d} />}
    </div>
  );
}

function Agreement({ d }: { d: LoanDetail }) {
  const { loan: l, company, names, employee } = d;
  const logo = company?.payslip_logo_url || "/brand/m2m-logo.png";
  const employer = company?.payslip_employer_name || company?.company_name || "the Employer";
  const postal = (company?.payslip_postal_address ?? "").split("\n").filter(Boolean);
  const amount = l.principal ?? l.amount_requested;
  const plan = l.instalment && l.first_period ? staffLoanSchedule(amount, l.instalment, l.first_period) : [];
  const approver = l.decided_by_id ? names[l.decided_by_id] : null;
  const approvedOrLater = l.principal != null;
  const row = "grid grid-cols-[48mm_1fr] gap-2";

  return (
    <div className="mx-auto my-6 box-border w-[210mm] min-h-[297mm] bg-white px-[18mm] py-[12mm] text-[10pt] leading-snug text-black shadow-lg print:my-0 print:min-h-0 print:shadow-none"
      style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
      <style>{`@page { size: A4; margin: 0; } @media print { html, body { background: #fff; } }`}</style>

      <div className="flex items-start justify-between gap-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt={employer} className="h-[15mm] w-auto object-contain" />
        <div className="text-right text-[7.5pt] leading-tight">
          <p className="font-bold">{employer}</p>
          {company?.payslip_reg_number && <p>Reg. No. {company.payslip_reg_number}</p>}
          {postal.map((p) => <p key={p}>{p}</p>)}
        </div>
      </div>
      <div className="mt-3 border-b-2 border-black" />

      <div className="mt-4 flex items-start justify-between">
        <h1 className="text-[14pt] font-bold">STAFF LOAN AGREEMENT<br /><span className="text-[10pt] font-normal">Acknowledgement of debt and authority to deduct from remuneration</span></h1>
        <div className="text-right text-[9pt]">
          <p className="font-mono font-bold">{l.number}</p>
          <p>Status: {LOAN_STATUS_LABEL[l.status]}</p>
        </div>
      </div>

      <section className="mt-5 space-y-1">
        <p className="text-[8pt] font-bold uppercase">1. Employee</p>
        <div className={row}><span>Name</span><span>{names[l.employee_id] ?? "—"}</span></div>
        <div className={row}><span>Employee number</span><span>{employee?.employee_number ?? "—"}</span></div>
        <div className={row}><span>ID number</span><span>{employee?.id_number ?? "—"}</span></div>
        <div className={row}><span>Occupation / department</span><span>{[d.jobTitle, d.department].filter(Boolean).join(", ") || "—"}</span></div>
      </section>

      <section className="mt-4 space-y-1">
        <p className="text-[8pt] font-bold uppercase">2. Loan</p>
        <div className={row}><span>Purpose</span><span>{PURPOSE_LABEL[l.purpose_type]}{l.reason ? ` – ${l.reason}` : ""}</span></div>
        <div className={row}><span>Amount applied for</span><span>{formatMoney(l.amount_requested)} over {l.months_requested} months</span></div>
        <div className={row}><span>Amount approved</span><span className="font-semibold">{approvedOrLater ? formatMoney(amount) : "Pending approval"}</span></div>
        <div className={row}><span>Interest</span><span>None (interest-free)</span></div>
        <div className={row}><span>Monthly instalment</span><span>{l.instalment ? formatMoney(l.instalment) : "—"}</span></div>
        <div className={row}><span>First deduction</span><span>{l.first_period ? formatPeriod(l.first_period) : "—"}{plan.length ? `, last ${formatPeriod(plan.at(-1)!.period)} (${plan.length} instalments)` : ""}</span></div>
        {l.disbursed_on && <div className={row}><span>Paid to employee</span><span>{formatDate(l.disbursed_on)}{l.disbursement_reference ? `, ref ${l.disbursement_reference}` : ""}</span></div>}
      </section>

      <section className="mt-4">
        <p className="text-[8pt] font-bold uppercase">3. Acknowledgement and authority to deduct</p>
        <p className="mt-1">
          I, {names[l.employee_id] ?? "the employee"}, {consentText(formatMoney(amount), l.months ?? l.months_requested).replace(/^I /, "")}
        </p>
        <p className="mt-2">
          I understand that the loan is interest-free; where the law treats an interest-free loan as a taxable fringe benefit, the
          benefit will be included in my taxable remuneration for PAYE. Deductions will be shown on my payslip as &ldquo;Staff Loan Repayment&rdquo;
          together with the balance still owing. I may repay the balance early at any time.
        </p>
        {l.consent_at && (
          <p className="mt-2 text-[9pt] italic">Signed electronically by &ldquo;{l.consent_name}&rdquo; on {formatDateTime(l.consent_at)} when applying through iTraxx BI.</p>
        )}
      </section>

      {plan.length > 0 && (
        <section className="mt-4">
          <p className="text-[8pt] font-bold uppercase">4. Repayment schedule</p>
          <table className="mt-1 w-full border-collapse text-[9pt]">
            <thead>
              <tr>
                <th className="border border-black px-2 py-0.5 text-left">Payroll month</th>
                <th className="border border-black px-2 py-0.5 text-right">Instalment</th>
                <th className="border border-black px-2 py-0.5 text-right">Balance after</th>
              </tr>
            </thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.period}>
                  <td className="border border-black px-2 py-0.5">{formatPeriod(p.period)}</td>
                  <td className="border border-black px-2 py-0.5 text-right tabular-nums">{formatMoney(p.amount, "")}</td>
                  <td className="border border-black px-2 py-0.5 text-right tabular-nums">{formatMoney(p.balance, "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="mt-10 grid grid-cols-2 gap-10 text-[9pt]">
        <div>
          <div className="h-10 border-b border-black" />
          <p className="mt-1 font-semibold">Employee</p>
          <p>Name: {names[l.employee_id] ?? "______________________"}</p>
          <p>Date: ______________</p>
        </div>
        <div>
          <div className="h-10 border-b border-black" />
          <p className="mt-1 font-semibold">For the employer</p>
          <p>Name: {approver ?? "______________________"}</p>
          <p>Date: {l.decided_at ? formatDate(l.decided_at) : "______________"}</p>
        </div>
      </div>
      <p className="mt-8 text-center text-[7pt] text-gray-500">Generated by iTraxx BI. The current balance and repayment history are kept on record {l.number}.</p>
    </div>
  );
}
