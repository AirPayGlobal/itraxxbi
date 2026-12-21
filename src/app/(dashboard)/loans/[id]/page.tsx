"use client";

import { use, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, Check, CheckCircle2, Loader2, Printer, Receipt, Trash2, X } from "lucide-react";
import { useAuth } from "@/components/providers/session-provider";
import {
  useDeleteRepayment, useManualRepayment, useStaffLoan, useUpdateLoan, type LoanDetail,
} from "@/lib/hooks/use-loans";
import { LOAN_EVENT_LABEL, LOAN_STATUS_LABEL, LOAN_STATUS_TONE, PURPOSE_LABEL, nextPeriod } from "@/lib/loans";
import { formatPeriod, staffLoanFringeBenefit, staffLoanInstalment, staffLoanSchedule, toPeriod } from "@/lib/payroll";
import { formatDate, formatDateTime, formatMoney } from "@/lib/requisitions";
import { StatusPill, btn, card, input } from "@/components/performance/review-ui";

export default function LoanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useStaffLoan(id);
  return (
    <div className="space-y-5">
      <Link href="/loans" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> All loans
      </Link>
      {q.isLoading ? (
        <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : q.error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(q.error as Error).message}</p>
      ) : !q.data ? (
        <p className={`${card} p-8 text-center text-sm text-gray-500`}>Loan not found, or you don&apos;t have access to it.</p>
      ) : (
        <Detail d={q.data} />
      )}
    </div>
  );
}

function Detail({ d }: { d: LoanDetail }) {
  const { profile } = useAuth();
  const l = d.loan;
  const owner = profile?.id === l.employee_id;
  const isAdmin = profile?.role === "ADMIN";
  const update = useUpdateLoan(l.id);
  const approved = l.status === "ACTIVE" || l.status === "SETTLED" || (l.status === "CANCELLED" && l.principal != null);
  const lastPaid = d.repayments.reduce<string | null>((m, r) => (!m || r.period > m ? r.period : m), null);
  const nextDue = l.first_period && (!lastPaid || lastPaid < l.first_period) ? l.first_period : lastPaid ? addMonth(lastPaid) : null;
  const remaining = l.status === "ACTIVE" && l.instalment && nextDue ? staffLoanSchedule(l.balance, l.instalment, nextDue) : [];
  const benefit = l.status === "ACTIVE" && l.principal ? staffLoanFringeBenefit({ principal: l.principal, balanceBefore: l.balance, purpose: l.purpose_type }) : 0;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs text-gray-500">{l.number}</p>
          <h1 className="text-2xl font-bold text-gray-900">Staff loan{owner ? "" : ` – ${d.names[l.employee_id] ?? ""}`}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-500">
            <StatusPill s={LOAN_STATUS_LABEL[l.status]} tone={LOAN_STATUS_TONE[l.status]} />
            <span>{PURPOSE_LABEL[l.purpose_type]}</span>
            <span>·</span>
            <span>Applied {formatDate(l.created_at)}</span>
          </div>
        </div>
        <Link href={`/loan-agreement/${l.id}`} target="_blank" className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
          <Printer className="h-4 w-4" /> Loan agreement / PDF
        </Link>
      </div>

      {l.status === "REJECTED" && l.decision_note && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"><strong>Declined:</strong> {l.decision_note}</p>
      )}
      {l.status === "CANCELLED" && l.decision_note && (
        <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700"><strong>Cancelled:</strong> {l.decision_note}</p>
      )}

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label={approved ? "Loan amount" : "Requested"} value={formatMoney(l.principal ?? l.amount_requested)}
          sub={approved && l.principal !== l.amount_requested ? `Requested ${formatMoney(l.amount_requested)}` : undefined} />
        <Stat label="Monthly instalment" value={l.instalment ? formatMoney(l.instalment) : "—"}
          sub={l.first_period ? `From ${formatPeriod(l.first_period)}` : `${l.months_requested} months requested`} />
        <Stat label="Repaid" value={formatMoney(l.repaid)} sub={`${d.repayments.length} payment${d.repayments.length === 1 ? "" : "s"}`} />
        <Stat label="Balance" value={formatMoney(l.balance)} sub={remaining.length ? `Clears ${formatPeriod(remaining.at(-1)!.period)}` : undefined} />
      </div>
      {approved && l.principal ? (
        <div className="h-2 overflow-hidden rounded-full bg-gray-100">
          <div className="h-full bg-green-500" style={{ width: `${Math.min(100, (l.repaid / l.principal) * 100)}%` }} />
        </div>
      ) : null}

      {owner && l.status === "PENDING" && (
        <div className={`${card} flex flex-wrap items-center justify-between gap-3 p-4`}>
          <p className="text-sm text-gray-600">Your application is waiting for approval.</p>
          <button disabled={update.isPending} onClick={() => { if (confirm("Withdraw this loan application?")) update.mutate({ patch: { status: "CANCELLED" }, done: "Application withdrawn" }); }}
            className={`${btn} border border-gray-200 text-red-600 hover:bg-red-50`}><Ban className="h-4 w-4" /> Withdraw application</button>
        </div>
      )}
      {isAdmin && l.status === "PENDING" && <ApproveBox d={d} />}
      {isAdmin && l.status === "ACTIVE" && <ManageBox d={d} />}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <section className={`${card} p-5`}>
            <h2 className="mb-3 font-semibold text-gray-900">Application</h2>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Field k="Employee" v={d.names[l.employee_id]} />
              <Field k="Employee number" v={d.employee?.employee_number} />
              <Field k="Purpose" v={PURPOSE_LABEL[l.purpose_type]} />
              <Field k="Term requested" v={`${l.months_requested} months`} />
              <div className="sm:col-span-2"><Field k="Reason" v={l.reason} /></div>
              <Field k="Deduction authorisation" v={l.consent_at ? `Signed by "${l.consent_name}" on ${formatDateTime(l.consent_at)}` : null} />
              <Field k="Paid out" v={l.disbursed_on ? `${formatDate(l.disbursed_on)}${l.disbursement_reference ? `, ref ${l.disbursement_reference}` : ""}` : null} />
            </dl>
            {benefit > 0 && (
              <p className="mt-4 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
                Interest-free loans above N$3,000 (other than study loans) are a taxable fringe benefit: 1% of the balance a month
                (about {formatMoney(benefit)} this month) is added to taxable pay on the payslip. It isn&apos;t paid out; it only affects PAYE.
              </p>
            )}
          </section>

          {approved && (
            <section className={`${card} p-5`}>
              <h2 className="mb-3 font-semibold text-gray-900">Repayments</h2>
              <Repayments d={d} isAdmin={isAdmin} />
              {remaining.length > 0 && (
                <>
                  <h3 className="mb-2 mt-5 text-sm font-semibold text-gray-700">Still to come</h3>
                  <div className="flex flex-wrap gap-2">
                    {remaining.map((r) => (
                      <span key={r.period} className="rounded-lg border border-dashed border-gray-200 px-2 py-1 text-xs text-gray-600">
                        {formatPeriod(r.period)} · {formatMoney(r.amount)}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-gray-500">Deducted automatically when payroll generates each month&apos;s payslips.</p>
                </>
              )}
            </section>
          )}
        </div>

        <section className={`${card} h-fit p-5`}>
          <h2 className="mb-3 font-semibold text-gray-900">History</h2>
          <ol className="space-y-3">
            {d.events.map((e) => (
              <li key={e.id} className="flex gap-2 text-sm">
                <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${e.action === "REJECTED" || e.action === "CANCELLED" ? "text-red-500" : e.action === "SETTLED" || e.action === "ACTIVE" ? "text-green-600" : "text-gray-400"}`} />
                <div>
                  <p className="text-gray-900">
                    {LOAN_EVENT_LABEL[e.action] ?? e.action}
                    {e.actor_id && d.names[e.actor_id] ? <span className="text-gray-500"> by {d.names[e.actor_id]}</span> : null}
                  </p>
                  {e.note && <p className="text-gray-600">{e.note}</p>}
                  <p className="text-xs text-gray-400">{formatDateTime(e.created_at)}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}

function addMonth(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-gray-900">{value}</p>
      {sub && <p className="text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

function Field({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-gray-500">{k}</dt>
      <dd className="whitespace-pre-wrap text-gray-900">{v || "—"}</dd>
    </div>
  );
}

function Affordability({ instalment, salary }: { instalment: number; salary: number }) {
  if (!salary) return <p className="text-xs text-gray-500">No basic salary on the employee record, so affordability can&apos;t be checked.</p>;
  const third = salary / 3;
  const over = instalment > third;
  return (
    <p className={`text-xs ${over ? "text-amber-700" : "text-gray-500"}`}>
      {formatMoney(instalment)} is {Math.round((instalment / salary) * 100)}% of the basic salary ({formatMoney(salary)}).
      {over && ` Above one third (${formatMoney(third)}): together with other non-statutory deductions this breaks the Labour Act limit, so consider a longer term or smaller amount.`}
    </p>
  );
}

function ApproveBox({ d }: { d: LoanDetail }) {
  const l = d.loan;
  const update = useUpdateLoan(l.id);
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [amount, setAmount] = useState(String(l.amount_requested));
  const [months, setMonths] = useState(String(l.months_requested));
  const [first, setFirst] = useState(nextPeriod());
  const [note, setNote] = useState("");
  const principal = Math.round((Number(amount) || 0) * 100) / 100;
  const term = Math.max(1, Math.floor(Number(months) || 1));
  const instalment = principal > 0 ? staffLoanInstalment(principal, term) : 0;
  const label = "block text-xs font-medium text-gray-600";

  return (
    <div className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setMode("approve")} className={`${btn} bg-green-600 text-white hover:bg-green-700`}><Check className="h-4 w-4" /> Approve</button>
        <button onClick={() => setMode("reject")} className={`${btn} border border-red-200 text-red-700 hover:bg-red-50`}><X className="h-4 w-4" /> Decline</button>
      </div>
      {mode === "approve" && (
        <div className="space-y-3 rounded-lg bg-gray-50 p-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className={label}>Approved amount (N$)</span>
              <input className={input} type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label><span className={label}>Term (months)</span>
              <input className={input} type="number" min="1" max="60" value={months} onChange={(e) => setMonths(e.target.value)} /></label>
            <label><span className={label}>First deduction (payroll month)</span>
              <input className={input} type="month" min={toPeriod()} value={first} onChange={(e) => setFirst(e.target.value)} /></label>
          </div>
          <p className="text-sm text-gray-700">Instalment: <strong>{formatMoney(instalment)}</strong> a month</p>
          <Affordability instalment={instalment} salary={d.employee?.salary ?? 0} />
          <label className="block"><span className={label}>Note (optional)</span>
            <input className={input} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex justify-end gap-2">
            <button onClick={() => setMode(null)} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button disabled={update.isPending || principal <= 0 || !first}
              onClick={() => update.mutate({ patch: { status: "ACTIVE", principal, months: term, instalment, first_period: first, decision_note: note.trim() || null }, done: "Loan approved" })}
              className={`${btn} bg-green-600 text-white hover:bg-green-700`}>
              {update.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Approve {formatMoney(principal)}
            </button>
          </div>
        </div>
      )}
      {mode === "reject" && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <label className="block"><span className={label}>Reason for declining *</span>
            <textarea className={input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></label>
          <div className="flex justify-end gap-2">
            <button onClick={() => setMode(null)} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button disabled={update.isPending || !note.trim()}
              onClick={() => update.mutate({ patch: { status: "REJECTED", decision_note: note.trim() }, done: "Loan declined" })}
              className={`${btn} bg-red-600 text-white hover:bg-red-700`}>Decline loan</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ManageBox({ d }: { d: LoanDetail }) {
  const l = d.loan;
  const update = useUpdateLoan(l.id);
  const manual = useManualRepayment(l.id);
  const [mode, setMode] = useState<"disburse" | "reschedule" | "repay" | "cancel" | null>(null);
  const [date, setDate] = useState(l.disbursed_on ?? new Date().toISOString().slice(0, 10));
  const [ref, setRef] = useState(l.disbursement_reference ?? "");
  const [instalment, setInstalment] = useState(String(l.instalment ?? ""));
  const [first, setFirst] = useState(l.first_period ?? nextPeriod());
  const [amount, setAmount] = useState("");
  const [period, setPeriod] = useState(toPeriod());
  const [note, setNote] = useState("");
  const label = "block text-xs font-medium text-gray-600";
  const busy = update.isPending || manual.isPending;
  const close = () => { setMode(null); setNote(""); };

  return (
    <div className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setMode("disburse")} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
          {l.disbursed_on ? "Edit payout" : "Record payout"}
        </button>
        <button onClick={() => setMode("reschedule")} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>Change instalment</button>
        <button onClick={() => setMode("repay")} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
          <Receipt className="h-4 w-4" /> Record cash repayment
        </button>
        <button onClick={() => setMode("cancel")} className={`${btn} border border-gray-200 text-red-600 hover:bg-red-50`}><Ban className="h-4 w-4" /> Write off</button>
      </div>
      {mode === "disburse" && (
        <div className="grid gap-3 rounded-lg bg-gray-50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label><span className={label}>Paid out on</span><input type="date" className={input} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label><span className={label}>Payment reference</span><input className={input} value={ref} onChange={(e) => setRef(e.target.value)} /></label>
          <button disabled={busy || !date} onClick={() => update.mutate({ patch: { months: l.months, first_period: l.first_period, disbursed_on: date, disbursement_reference: ref.trim() || null }, done: "Payout recorded" }, { onSuccess: close })}
            className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>Save</button>
          {d.employee?.bank_account && (
            <p className="text-xs text-gray-500 sm:col-span-3">Employee bank: {d.employee.bank_name ?? ""} {d.employee.bank_account}</p>
          )}
        </div>
      )}
      {mode === "reschedule" && (
        <div className="space-y-3 rounded-lg bg-gray-50 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className={label}>Monthly instalment (N$)</span><input type="number" min="1" step="0.01" className={input} value={instalment} onChange={(e) => setInstalment(e.target.value)} /></label>
            <label><span className={label}>Deductions start (payroll month)</span><input type="month" className={input} value={first} onChange={(e) => setFirst(e.target.value)} /></label>
          </div>
          <Affordability instalment={Number(instalment) || 0} salary={d.employee?.salary ?? 0} />
          <p className="text-xs text-gray-500">Applies to payslips generated from now on. Already generated payslips can be edited on the Payslips page.</p>
          <div className="flex justify-end gap-2">
            <button onClick={close} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button disabled={busy || !(Number(instalment) > 0) || !first}
              onClick={() => {
                const inst = Math.round(Number(instalment) * 100) / 100;
                update.mutate({ patch: { instalment: inst, first_period: first, months: Math.max(1, Math.ceil((l.principal ?? 0) / inst)) }, done: "Instalment updated" }, { onSuccess: close });
              }}
              className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>Save</button>
          </div>
        </div>
      )}
      {mode === "repay" && (
        <div className="space-y-3 rounded-lg bg-gray-50 p-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className={label}>Amount (N$)</span><input type="number" min="0.01" max={l.balance} step="0.01" className={input} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label><span className={label}>Month</span><input type="month" className={input} value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
            <label><span className={label}>Note</span><input className={input} placeholder="e.g. EFT ref" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={close} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button disabled={busy || !(Number(amount) > 0) || Number(amount) > l.balance || !period}
              onClick={() => manual.mutate({ amount: Math.round(Number(amount) * 100) / 100, period, note: note.trim() || null }, { onSuccess: () => { close(); setAmount(""); } })}
              className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>Record {Number(amount) > 0 ? formatMoney(Number(amount)) : ""}</button>
          </div>
        </div>
      )}
      {mode === "cancel" && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <p className="text-sm text-gray-700">Stops further deductions and writes off the outstanding {formatMoney(l.balance)}.</p>
          <label className="block"><span className={label}>Reason *</span>
            <textarea className={input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex justify-end gap-2">
            <button onClick={close} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button disabled={busy || !note.trim()} onClick={() => update.mutate({ patch: { status: "CANCELLED", decision_note: note.trim() }, done: "Loan written off" }, { onSuccess: close })}
              className={`${btn} bg-red-600 text-white hover:bg-red-700`}>Write off loan</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Repayments({ d, isAdmin }: { d: LoanDetail; isAdmin: boolean }) {
  const remove = useDeleteRepayment(d.loan.id);
  if (d.repayments.length === 0) {
    return <p className="rounded-lg border border-dashed border-gray-200 p-4 text-center text-sm text-gray-500">No repayments yet.</p>;
  }
  const balances = d.repayments.reduce<number[]>((acc, r) => {
    const prev = acc.length ? acc[acc.length - 1] : d.loan.principal ?? 0;
    return [...acc, Math.round((prev - r.amount) * 100) / 100];
  }, []);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-gray-100 text-left text-xs uppercase tracking-wide text-gray-500">
          <tr>
            <th className="py-2 pr-2">Month</th>
            <th className="py-2 pr-2">Via</th>
            <th className="py-2 pr-2 text-right">Amount</th>
            <th className="py-2 text-right">Balance</th>
            {isAdmin && <th className="w-8" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {d.repayments.map((r, i) => {
            return (
              <tr key={r.id}>
                <td className="py-2 pr-2">{formatPeriod(r.period)}</td>
                <td className="py-2 pr-2 text-gray-600">
                  {r.source === "PAYSLIP" ? (
                    <Link href={`/salary-advice/${r.payslip_id}`} className="text-indigo-700 hover:underline">
                      Payslip{r.payslip_status === "DRAFT" || r.payslip_status === "GENERATED" ? " (not yet released)" : ""}
                    </Link>
                  ) : (
                    <>Cash / EFT{r.note ? ` – ${r.note}` : ""}</>
                  )}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(r.amount)}</td>
                <td className="py-2 text-right tabular-nums">{formatMoney(balances[i])}</td>
                {isAdmin && (
                  <td className="py-2 pl-1">
                    {r.source === "MANUAL" && (
                      <button onClick={() => { if (confirm("Remove this repayment?")) remove.mutate(r.id); }} className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Remove">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
