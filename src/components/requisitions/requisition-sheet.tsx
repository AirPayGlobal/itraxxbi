"use client";

// The printed payment requisition, A4.

import type { RequisitionDetail } from "@/lib/hooks/use-requisitions";
import { useRecordFiles } from "@/lib/hooks/use-record-files";
import { CATEGORY_LABEL, METHOD_LABEL, STATUS_LABEL, formatDate, formatDateTime, formatMoney } from "@/lib/requisitions";

const th = "border border-black px-2 py-1 text-left font-semibold";
const td = "border border-black px-2 py-1 align-top";

export function RequisitionSheet({ d }: { d: RequisitionDetail }) {
  const { requisition: r, lines, names, company } = d;
  const files = useRecordFiles("requisition", r.id);
  const logo = company?.payslip_logo_url || "/brand/m2m-logo.png";
  const employer = company?.payslip_employer_name || company?.company_name;
  const postal = (company?.payslip_postal_address ?? "").split("\n").filter(Boolean);
  const money = (n: number) => formatMoney(n, "");
  const decided = r.decided_by_id ? names[r.decided_by_id] : null;
  const watermark = r.status === "DRAFT" || r.status === "REJECTED" || r.status === "CANCELLED" ? STATUS_LABEL[r.status].toUpperCase() : null;

  return (
    <div
      className="relative mx-auto my-6 box-border w-[210mm] min-h-[297mm] overflow-hidden bg-white px-[16mm] py-[12mm] text-[9.5pt] leading-snug text-black shadow-lg print:my-0 print:min-h-0 print:shadow-none"
      style={{ fontFamily: "Arial, Helvetica, sans-serif" }}
    >
      <style>{`@page { size: A4; margin: 0; } @media print { html, body { background: #fff; } }`}</style>
      {watermark && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-[30deg] text-[64pt] font-bold tracking-widest text-black/[0.07]">{watermark}</span>
        </div>
      )}

      {/* Letterhead */}
      <div className="flex items-start justify-between gap-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt={employer ?? "Company logo"} className="h-[15mm] w-auto object-contain" />
        <div className="text-right text-[7.5pt] leading-tight">
          {employer && <p className="font-bold">{employer}</p>}
          {company?.payslip_reg_number && <p>Reg. No. {company.payslip_reg_number}</p>}
          {postal.map((l) => <p key={l}>{l}</p>)}
          {company?.payslip_phone && <p>Tel: {company.payslip_phone}</p>}
          {company?.payslip_email && <p>{company.payslip_email}</p>}
        </div>
      </div>
      <div className="mt-3 border-b-2 border-black" />

      <div className="mt-4 flex items-start justify-between">
        <div>
          <h1 className="text-[15pt] font-bold tracking-wide">PAYMENT REQUISITION</h1>
          <p className="mt-0.5">{r.title}</p>
        </div>
        <table className="text-[9pt]">
          <tbody>
            <tr><td className="pr-3 text-gray-600">Number</td><td className="font-mono font-bold">{r.number}</td></tr>
            <tr><td className="pr-3 text-gray-600">Date</td><td>{formatDate(r.submitted_at ?? r.created_at)}</td></tr>
            <tr><td className="pr-3 text-gray-600">Status</td><td className="font-semibold">{STATUS_LABEL[r.status]}</td></tr>
            {r.needed_by && <tr><td className="pr-3 text-gray-600">Needed by</td><td>{formatDate(r.needed_by)}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <div className="border border-black p-2">
          <p className="mb-1 text-[8pt] font-bold uppercase">Requested by</p>
          <p>{names[r.requested_by_id] ?? "—"}</p>
          {r.department && <p>Department: {r.department}</p>}
          <p>Category: {CATEGORY_LABEL[r.category]}</p>
        </div>
        <div className="border border-black p-2">
          <p className="mb-1 text-[8pt] font-bold uppercase">Pay to</p>
          <p className="font-semibold">{r.payee_name}</p>
          {r.payee_bank_name && <p>Bank: {r.payee_bank_name}</p>}
          {r.payee_account_number && <p>Account: {r.payee_account_number}</p>}
          {r.payee_branch_code && <p>Branch code: {r.payee_branch_code}</p>}
          {r.payee_reference && <p>Reference: {r.payee_reference}</p>}
          <p>Method: {METHOD_LABEL[r.payment_method]}</p>
        </div>
      </div>

      {r.purpose && (
        <div className="mt-4">
          <p className="text-[8pt] font-bold uppercase">Motivation</p>
          <p className="whitespace-pre-wrap">{r.purpose}</p>
        </div>
      )}

      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="bg-gray-100 print:bg-gray-100">
            <th className={`${th} w-8`}>#</th>
            <th className={th}>Description</th>
            <th className={`${th} w-16 text-right`}>Qty</th>
            <th className={`${th} w-28 text-right`}>Unit price</th>
            <th className={`${th} w-28 text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.id}>
              <td className={td}>{i + 1}</td>
              <td className={td}>{l.description}</td>
              <td className={`${td} text-right tabular-nums`}>{l.quantity}</td>
              <td className={`${td} text-right tabular-nums`}>{money(l.unit_price)}</td>
              <td className={`${td} text-right tabular-nums`}>{money(l.amount)}</td>
            </tr>
          ))}
          {lines.length === 0 && (
            <tr><td className={td} colSpan={5}>No items.</td></tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4} className={`${td} text-right font-bold`}>TOTAL ({r.currency})</td>
            <td className={`${td} text-right font-bold tabular-nums`}>{money(r.amount)}</td>
          </tr>
        </tfoot>
      </table>

      <div className="mt-4">
        <p className="text-[8pt] font-bold uppercase">Supporting documents</p>
        {(files.data ?? []).length === 0 ? (
          <p className="text-gray-700">None attached.</p>
        ) : (
          <ul className="list-disc pl-5">
            {(files.data ?? []).map((f) => <li key={f.id}>{f.file_name}</li>)}
          </ul>
        )}
      </div>

      <div className="mt-4 border border-black p-2">
        <p className="mb-1 text-[8pt] font-bold uppercase">Approval & payment</p>
        <table className="w-full text-[9pt]">
          <tbody>
            <tr><td className="w-36 text-gray-600">Submitted</td><td>{r.submitted_at ? formatDateTime(r.submitted_at) : "—"}</td></tr>
            <tr>
              <td className="text-gray-600">{r.status === "REJECTED" ? "Rejected" : "Approved"}</td>
              <td>{r.decided_at ? `${decided ?? "—"}, ${formatDateTime(r.decided_at)}` : "—"}</td>
            </tr>
            {r.decision_note && <tr><td className="text-gray-600">Note</td><td>{r.decision_note}</td></tr>}
            <tr>
              <td className="text-gray-600">Paid</td>
              <td>{r.payment_date ? `${formatDate(r.payment_date)}, ref ${r.payment_reference}${r.paid_by_id && names[r.paid_by_id] ? ` (recorded by ${names[r.paid_by_id]})` : ""}` : "—"}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-10 grid grid-cols-3 gap-6 text-[8.5pt]">
        {[
          { role: "Requested by", name: names[r.requested_by_id] },
          { role: "Approved by", name: r.status !== "REJECTED" ? decided : null },
          { role: "Paid by", name: r.paid_by_id ? names[r.paid_by_id] : null },
        ].map((s) => (
          <div key={s.role}>
            <div className="h-10 border-b border-black" />
            <p className="mt-1 font-semibold">{s.role}</p>
            <p>Name: {s.name ?? "______________________"}</p>
            <p>Date: ______________</p>
          </div>
        ))}
      </div>

      <p className="mt-8 text-center text-[7pt] text-gray-500">
        Generated by iTraxx BI on {formatDateTime(new Date().toISOString())}. Approval history is kept on the system record {r.number}.
      </p>
    </div>
  );
}
