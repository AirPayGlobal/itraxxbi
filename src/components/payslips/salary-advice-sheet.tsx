"use client";

// The printed "Salary Advice" (company payslip template), A4.

import { useMemo } from "react";
import { formatPeriod, lastDayOfPeriod, type AmountMap } from "@/lib/payroll";
import {
  buildSalaryAdvice,
  formatAccounting,
  formatAdviceDate,
  formatAppointmentDate,
} from "@/lib/salary-advice";
import type {
  CompanySettingsRow,
  EmployeeRow,
  PayslipMeta,
  PayslipRow,
} from "@/lib/supabase/database.types";

export type SalaryAdviceSheetData = {
  payslip: PayslipRow;
  name: string;
  /** Occupation (job title), required on the remuneration statement. */
  jobTitle?: string | null;
  employee: EmployeeRow | null;
  company: CompanySettingsRow | null;
};

const cell = "px-1 py-0 text-right tabular-nums";

export function SalaryAdviceSheet({ data }: { data: SalaryAdviceSheetData }) {
  const { payslip, employee, company, name, jobTitle } = data;
  const advice = useMemo(
    () =>
      buildSalaryAdvice({
        basic_salary: Number(payslip.basic_salary) || 0,
        allowances: (payslip.allowances ?? {}) as AmountMap,
        deductions: (payslip.deductions ?? {}) as AmountMap,
        meta: (payslip.meta ?? {}) as PayslipMeta,
      }),
    [payslip]
  );
  const postal = (company?.payslip_postal_address ?? "").split("\n").filter(Boolean);
  const logo = company?.payslip_logo_url || "/brand/m2m-logo.png";
  const hrs = (n: number) => (n ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "");

  return (
    <div
      className="mx-auto my-6 box-border w-[210mm] min-h-[297mm] bg-white px-[16mm] py-[10mm] text-[9.5pt] leading-tight print:min-h-0 text-black shadow-lg print:my-0 print:shadow-none"
      style={{ fontFamily: '"Times New Roman", Times, serif' }}
    >
      <style>{`@page { size: A4; margin: 0; } @media print { html, body { background: #fff; } }`}</style>

      {/* Letterhead */}
      <div className="flex items-start">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt={company?.payslip_employer_name ?? "Company logo"} className="h-[15mm] w-auto object-contain" />
      </div>
      <div className="mt-2 text-center text-[7.5pt] leading-tight" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
        {company?.payslip_employer_name && <p className="font-bold">{company.payslip_employer_name}</p>}
        {company?.payslip_reg_number && <p>Reg. No. {company.payslip_reg_number}</p>}
        {postal.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-[3fr_2fr] gap-x-4 px-[6mm] text-[7.5pt] leading-tight" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
        <p>{company?.payslip_phone && `Office No: ${company.payslip_phone}`}</p>
        <p>{company?.payslip_fax && `Email2Fax: ${company.payslip_fax}`}</p>
        <p>{company?.payslip_physical_address}</p>
        <p>{company?.payslip_email && `Email: ${company.payslip_email}`}</p>
      </div>
      <div className="mt-2 border-b-2 border-black" />

      {/* Advice header */}
      <div className="mt-3 flex items-start justify-between">
        <div>
          <p>SALARY ADVICE</p>
          <p>{formatAdviceDate(payslip.pay_date ?? lastDayOfPeriod(payslip.period))}</p>
        </div>
        <p className="pr-[2mm]">
          COST CODE<span className="ml-6">{employee?.cost_code ?? ""}</span>
        </p>
      </div>
      <p className="mt-4">Date of appointment: {formatAppointmentDate(employee?.start_date)}</p>
      <p className="mt-3 font-bold">{name}</p>
      <div className="grid grid-cols-[1fr_1fr]">
        <p>{employee?.id_number ? `ID: ${employee.id_number}` : ""}</p>
        <p>
          Method of payment:<span className="ml-8">{employee?.payment_method || "EFT"}</span>
        </p>
        <p>{employee?.employee_number ? `Employee No: ${employee.employee_number}` : ""}</p>
        <p>
          Pay period:<span className="ml-[4.6rem]">{formatPeriod(payslip.period)}</span>
        </p>
        {jobTitle && <p className="col-span-2">Occupation: {jobTitle}</p>}
      </div>

      {/* Earnings */}
      <table className="mt-3 w-full border-collapse">
        <colgroup>
          <col />
          <col className="w-[22mm]" />
          <col className="w-[22mm]" />
          <col className="w-[24mm]" />
          <col className="w-[24mm]" />
        </colgroup>
        <thead>
          <tr className="border-b border-black font-bold">
            <th className="px-1 text-left italic">Earnings</th>
            <th className="px-1 text-center">OT Hours</th>
            <th className="px-1 text-right">Taxable</th>
            <th className="px-1 text-right">Non-Taxable</th>
            <th className="px-1 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          <tr><td className="h-2" colSpan={5} /></tr>
          {advice.earnings.map((l) => (
            <tr key={l.key}>
              <td className="px-1 py-0">{l.label}</td>
              <td className={`${cell} text-center`}>{hrs(l.hours)}</td>
              <td className={cell}>{formatAccounting(l.taxable)}</td>
              <td className={cell}>{formatAccounting(l.nonTaxable)}</td>
              <td className={cell}>{formatAccounting(l.total)}</td>
            </tr>
          ))}
          <tr><td className="h-3" colSpan={5} /></tr>
          <tr className="border-t border-black">
            <td className="px-1 py-[2px]">GROSS REMUNERATION</td>
            <td className={`${cell} text-center`}>{hrs(advice.gross.hours) || "-"}</td>
            <td className={cell}>{formatAccounting(advice.gross.taxable)}</td>
            <td className={cell}>{formatAccounting(advice.gross.nonTaxable)}</td>
            <td className={cell}>{formatAccounting(advice.gross.total)}</td>
          </tr>
        </tbody>
      </table>

      {/* Deductions */}
      <table className="mt-4 w-full border-collapse">
        <colgroup>
          <col />
          <col className="w-[24mm]" />
        </colgroup>
        <tbody>
          <tr>
            <td className="px-1 font-bold italic">Deductions</td>
            <td className={cell}>{formatAccounting(advice.totalDeductions)}</td>
          </tr>
          {advice.deductions.map((l, i) => (
            <tr key={l.key}>
              <td className="px-1 py-0">{l.label}</td>
              <td className={`${cell} border-x border-black ${i === 0 ? "border-t" : ""}`}>{formatAccounting(l.amount)}</td>
            </tr>
          ))}
          <tr>
            <td className="px-1 py-0">Loan Balance Due:</td>
            <td className={`${cell} border-x border-b border-black`}>{formatAccounting(advice.loanBalance)}</td>
          </tr>
          {advice.otherDeductions.map((l) => (
            <tr key={l.key}>
              <td className="px-1 py-0">{l.label}</td>
              <td className={cell}>{formatAccounting(l.amount)}</td>
            </tr>
          ))}
          <tr><td className="h-3" colSpan={2} /></tr>
          <tr className="font-bold">
            <td className="px-1">NET PAY</td>
            <td className={`${cell} border-b-[3px] border-double border-black`}>{formatAccounting(advice.netPay)}</td>
          </tr>
        </tbody>
      </table>
      {advice.loanBalance !== 0 && !advice.loanRepaidHere && (
        <p className="mt-1 px-1 text-[8pt] italic text-slate-600">Loan balance due is shown for information and is not deducted.</p>
      )}
      {advice.loanRepaidHere && (
        <p className="mt-1 px-1 text-[8pt] italic text-slate-600">
          Loan balance due is after this month&rsquo;s staff loan repayment.
          {advice.loanBenefit > 0 &&
            ` PAYE includes a taxable fringe benefit of N$${formatAccounting(advice.loanBenefit)} on the interest-free staff loan (not paid out).`}
        </p>
      )}

      {/* Cost to company */}
      <table className="mt-3 w-full border-collapse border-2 border-black">
        <colgroup>
          <col />
          <col className="w-[24mm]" />
        </colgroup>
        <tbody>
          <tr>
            <td className="px-1 font-bold" colSpan={2}>Cost to Company</td>
          </tr>
          {advice.costToCompany.map((l) => (
            <tr key={l.key}>
              <td className="px-1 py-0">{l.label}</td>
              <td className={cell}>{formatAccounting(l.amount)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className="px-1">Total</td>
            <td className={cell}>{formatAccounting(advice.costToCompanyTotal)}</td>
          </tr>
        </tbody>
      </table>

      <p className="mt-6 text-center text-[7.5pt] text-slate-500" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
        {payslip.payslip_number} · {formatPeriod(payslip.period)} · Amounts in N$ · Computer-generated salary advice; no signature required.
      </p>
    </div>
  );
}
