"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, PiggyBank, Plus } from "lucide-react";
import { useAuth } from "@/components/providers/session-provider";
import { useApplyForLoan, useMySalary, useStaffLoans, type StaffLoan } from "@/lib/hooks/use-loans";
import { LOAN_STATUS_LABEL, LOAN_STATUS_TONE, MAX_TERM_MONTHS, PURPOSE_LABEL, consentText } from "@/lib/loans";
import { formatPeriod, staffLoanInstalment } from "@/lib/payroll";
import { formatDate, formatMoney } from "@/lib/requisitions";
import type { StaffLoanPurpose } from "@/lib/supabase/database.types";
import { StatusPill, btn, card, input } from "@/components/performance/review-ui";

type Tab = "mine" | "pending" | "active" | "all";

export default function LoansPage() {
  const router = useRouter();
  const { profile } = useAuth();
  const q = useStaffLoans();
  const [applying, setApplying] = useState(false);
  const [picked, setTab] = useState<Tab | null>(null);

  const role = profile?.role;
  const isAdmin = role === "ADMIN";
  const seesOthers = isAdmin || role === "MANAGER" || role === "VIEWER";
  const canApply = !!role && role !== "VIEWER" && role !== "CLIENT";
  const rows = q.data?.rows ?? [];
  const names = q.data?.names ?? {};
  const mine = rows.filter((r) => r.employee_id === profile?.id);
  const open = mine.find((r) => r.status === "PENDING" || r.status === "ACTIVE");
  const groups: Record<Tab, StaffLoan[]> = {
    mine,
    pending: rows.filter((r) => r.status === "PENDING"),
    active: rows.filter((r) => r.status === "ACTIVE"),
    all: rows,
  };
  const tabs: { key: Tab; label: string; show: boolean; count?: number }[] = [
    { key: "pending", label: "Applications", show: seesOthers, count: groups.pending.length },
    { key: "active", label: "Active loans", show: seesOthers },
    { key: "mine", label: "My loans", show: canApply },
    { key: "all", label: "All loans", show: seesOthers },
  ];
  const tab: Tab = picked ?? (isAdmin && groups.pending.length > 0 ? "pending" : canApply ? "mine" : "all");
  const book = groups.active.reduce((s, r) => s + r.balance, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <PiggyBank className="h-6 w-6 text-indigo-600" /> Staff Loans
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Apply for an interest-free staff loan. Once approved, the instalment is deducted from your salary on each payslip until it&apos;s repaid.
          </p>
        </div>
        {canApply && !applying && !open && (
          <button onClick={() => setApplying(true)} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>
            <Plus className="h-4 w-4" /> Apply for a loan
          </button>
        )}
      </div>

      {role === "VIEWER" && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Read-only view.</p>}

      {open && canApply && tab === "mine" && (
        <Link href={`/loans/${open.id}`} className={`${card} block p-4 hover:border-indigo-200`}>
          <p className="text-xs uppercase tracking-wide text-gray-500">Your current loan · {open.number}</p>
          {open.status === "PENDING" ? (
            <p className="mt-1 text-sm text-gray-700">{formatMoney(open.amount_requested)} requested, awaiting approval.</p>
          ) : (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <p><span className="text-xl font-semibold text-gray-900">{formatMoney(open.balance)}</span> <span className="text-sm text-gray-500">outstanding</span></p>
              <p className="text-sm text-gray-600">{formatMoney(open.instalment ?? 0)} a month from {open.first_period ? formatPeriod(open.first_period) : "—"}</p>
            </div>
          )}
          {open.status === "ACTIVE" && open.principal ? (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
              <div className="h-full bg-green-500" style={{ width: `${Math.min(100, (open.repaid / open.principal) * 100)}%` }} />
            </div>
          ) : null}
        </Link>
      )}

      {applying && <ApplyForm onDone={(id) => (id ? router.push(`/loans/${id}`) : setApplying(false))} />}

      {seesOthers && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Applications to review" value={String(groups.pending.length)} />
          <Stat label="Active loans" value={String(groups.active.length)} />
          <Stat label="Outstanding loan book" value={formatMoney(book)} />
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-gray-200">
        {tabs.filter((t) => t.show).map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
            {t.label}{t.count ? <span className="ml-1.5 rounded-full bg-indigo-600 px-1.5 text-xs text-white">{t.count}</span> : null}
          </button>
        ))}
      </div>

      {q.isLoading ? (
        <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : q.error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(q.error as Error).message}</p>
      ) : groups[tab].length === 0 ? (
        <p className={`${card} p-8 text-center text-sm text-gray-500`}>
          {tab === "pending" ? "No applications waiting." : tab === "active" ? "No active loans." : "No loans yet."}
        </p>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2">Number</th>
                {tab !== "mine" && <th className="px-4 py-2">Employee</th>}
                <th className="px-4 py-2">Purpose</th>
                <th className="px-4 py-2">Applied</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2 text-right">Instalment</th>
                <th className="px-4 py-2 text-right">Balance</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {groups[tab].map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-gray-50" onClick={() => router.push(`/loans/${r.id}`)}>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                    <Link href={`/loans/${r.id}`} className="text-indigo-700 hover:underline" onClick={(e) => e.stopPropagation()}>{r.number}</Link>
                  </td>
                  {tab !== "mine" && <td className="px-4 py-2 text-gray-900">{names[r.employee_id] ?? "—"}</td>}
                  <td className="px-4 py-2 text-gray-700">{PURPOSE_LABEL[r.purpose_type]}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-gray-600">{formatDate(r.created_at)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatMoney(r.principal ?? r.amount_requested)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{r.instalment ? formatMoney(r.instalment) : `${r.months_requested} mo`}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums font-medium">{r.status === "ACTIVE" || r.status === "SETTLED" ? formatMoney(r.balance) : "—"}</td>
                  <td className="px-4 py-2"><StatusPill s={LOAN_STATUS_LABEL[r.status]} tone={LOAN_STATUS_TONE[r.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function ApplyForm({ onDone }: { onDone: (id?: string) => void }) {
  const { profile } = useAuth();
  const salary = useMySalary(profile?.id);
  const apply = useApplyForLoan();
  const [amount, setAmount] = useState("");
  const [months, setMonths] = useState("6");
  const [purpose, setPurpose] = useState<StaffLoanPurpose>("PERSONAL");
  const [reason, setReason] = useState("");
  const [signature, setSignature] = useState("");
  const [agree, setAgree] = useState(false);

  const amt = Number(amount) || 0;
  const term = Math.min(MAX_TERM_MONTHS, Math.max(1, Math.floor(Number(months) || 1)));
  const instalment = amt > 0 ? staffLoanInstalment(amt, term) : 0;
  const basic = salary.data ?? 0;
  const third = basic / 3;
  const valid = amt > 0 && term >= 1 && agree && signature.trim().length >= 3;
  const label = "block text-xs font-medium text-gray-600";

  return (
    <div className={`${card} p-5`}>
      <h2 className="mb-1 font-semibold text-gray-900">Apply for a staff loan</h2>
      <p className="mb-4 text-sm text-gray-500">Loans are interest-free and repaid through payroll. You can have one loan at a time.</p>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          apply.mutate(
            { amount_requested: Math.round(amt * 100) / 100, months_requested: term, purpose_type: purpose, reason: reason.trim() || null, consent_name: signature.trim() },
            { onSuccess: (l) => onDone(l.id) }
          );
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label>
            <span className={label}>Amount (N$) *</span>
            <input className={input} type="number" min="1" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>
            <span className={label}>Repay over (months) *</span>
            <input className={input} type="number" min="1" max={MAX_TERM_MONTHS} step="1" required value={months} onChange={(e) => setMonths(e.target.value)} />
          </label>
          <label>
            <span className={label}>Purpose</span>
            <select className={input} value={purpose} onChange={(e) => setPurpose(e.target.value as StaffLoanPurpose)}>
              {Object.entries(PURPOSE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="sm:col-span-3">
            <span className={label}>Reason (optional)</span>
            <textarea className={input} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        </div>

        {amt > 0 && (
          <div className={`rounded-lg px-3 py-2 text-sm ${basic > 0 && instalment > third ? "bg-amber-50 text-amber-800" : "bg-indigo-50 text-indigo-800"}`}>
            About <strong>{formatMoney(instalment)}</strong> a month for {term} month{term === 1 ? "" : "s"}.
            {basic > 0 && instalment > third && " That is more than a third of your basic salary; deductions above that limit usually aren't allowed, so expect a smaller amount or a longer term."}
            {basic > 0 && instalment <= third && ` (${Math.round((instalment / basic) * 100)}% of your basic salary.)`}
          </div>
        )}

        <fieldset className="rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Deduction authorisation</legend>
          <p className="text-sm text-gray-700">{consentText(amt > 0 ? formatMoney(amt) : "the amount applied for", term)}</p>
          <label className="mt-3 flex items-start gap-2 text-sm text-gray-700">
            <input type="checkbox" className="mt-0.5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            I agree to the above.
          </label>
          <label className="mt-2 block">
            <span className={label}>Type your full name to sign *</span>
            <input className={`${input} sm:w-80`} value={signature} onChange={(e) => setSignature(e.target.value)} placeholder={profile?.name ?? ""} />
          </label>
        </fieldset>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => onDone()} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>Cancel</button>
          <button type="submit" disabled={!valid || apply.isPending} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>
            {apply.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Submit application
          </button>
        </div>
      </form>
    </div>
  );
}
