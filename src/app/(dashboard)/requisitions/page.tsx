"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Loader2, Plus, Search } from "lucide-react";
import { useAuth } from "@/components/providers/session-provider";
import { useCreateRequisition, useRequisitions, type Requisition } from "@/lib/hooks/use-requisitions";
import { CATEGORY_LABEL, STATUS_LABEL, STATUS_TONE, formatDate, formatMoney } from "@/lib/requisitions";
import { EMPTY_REQUISITION, RequisitionForm } from "@/components/requisitions/requisition-form";
import { StatusPill, btn, card, input } from "@/components/performance/review-ui";

type Tab = "mine" | "approve" | "pay" | "all";

export default function RequisitionsPage() {
  const router = useRouter();
  const { profile } = useAuth();
  const q = useRequisitions();
  const create = useCreateRequisition();
  const [creating, setCreating] = useState(false);
  const [picked, setTab] = useState<Tab | null>(null);
  const [search, setSearch] = useState("");

  const role = profile?.role;
  const isAdmin = role === "ADMIN";
  const seesOthers = isAdmin || role === "MANAGER" || role === "VIEWER";
  const canRequest = !!role && role !== "VIEWER" && role !== "CLIENT";
  const rows = q.data?.rows ?? [];
  const names = q.data?.names ?? {};

  const groups: Record<Tab, Requisition[]> = {
    mine: rows.filter((r) => r.requested_by_id === profile?.id),
    approve: rows.filter((r) => r.status === "SUBMITTED"),
    pay: rows.filter((r) => r.status === "APPROVED"),
    all: rows,
  };

  const tabs: { key: Tab; label: string; show: boolean; count?: number }[] = [
    { key: "approve", label: "Awaiting approval", show: isAdmin, count: groups.approve.length },
    { key: "pay", label: "Approved – to pay", show: isAdmin, count: groups.pay.length },
    { key: "mine", label: "My requisitions", show: canRequest },
    { key: "all", label: "All requisitions", show: seesOthers },
  ];
  const defaultTab: Tab = isAdmin && groups.approve.length > 0 ? "approve" : canRequest ? "mine" : "all";
  const tab: Tab = picked ?? defaultTab;

  const needle = search.trim().toLowerCase();
  const shown = groups[tab].filter(
    (r) =>
      !needle ||
      [r.number, r.title, r.payee_name, r.department ?? "", names[r.requested_by_id] ?? ""].some((s) => s.toLowerCase().includes(needle))
  );

  const totals = {
    awaiting: groups.approve.reduce((s, r) => s + r.amount, 0),
    toPay: groups.pay.reduce((s, r) => s + r.amount, 0),
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <FileText className="h-6 w-6 text-indigo-600" /> Payment Requisitions
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Request a payment, attach the quote or invoice, and track it through approval to payment. Every requisition can be printed or saved as PDF.
          </p>
        </div>
        {canRequest && !creating && (
          <button onClick={() => setCreating(true)} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>
            <Plus className="h-4 w-4" /> New requisition
          </button>
        )}
      </div>

      {role === "VIEWER" && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Read-only view.</p>
      )}

      {creating && (
        <div className={`${card} p-5`}>
          <h2 className="mb-1 font-semibold text-gray-900">New payment requisition</h2>
          <p className="mb-4 text-sm text-gray-500">Save it as a draft first; you&apos;ll then add the items and attach proof before submitting it for approval.</p>
          <RequisitionForm
            initial={EMPTY_REQUISITION}
            submitLabel="Save draft & add items"
            busy={create.isPending}
            onCancel={() => setCreating(false)}
            onSubmit={(v) => create.mutate(v, { onSuccess: (r) => router.push(`/requisitions/${r.id}`) })}
          />
        </div>
      )}

      {isAdmin && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className={`${card} p-4`}>
            <p className="text-xs uppercase tracking-wide text-gray-500">Awaiting your approval</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">{formatMoney(totals.awaiting)}</p>
            <p className="text-xs text-gray-500">{groups.approve.length} requisition{groups.approve.length === 1 ? "" : "s"}</p>
          </div>
          <div className={`${card} p-4`}>
            <p className="text-xs uppercase tracking-wide text-gray-500">Approved, not yet paid</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">{formatMoney(totals.toPay)}</p>
            <p className="text-xs text-gray-500">{groups.pay.length} requisition{groups.pay.length === 1 ? "" : "s"}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200">
        <div className="flex flex-wrap gap-1">
          {tabs.filter((t) => t.show).map((t) => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
              {t.label}{t.count ? <span className="ml-1.5 rounded-full bg-indigo-600 px-1.5 text-xs text-white">{t.count}</span> : null}
            </button>
          ))}
        </div>
        <label className="relative mb-2 w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-gray-400" />
          <input className={`${input} pl-8`} placeholder="Search number, payee, requester" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>

      {q.isLoading ? (
        <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : q.error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(q.error as Error).message}</p>
      ) : shown.length === 0 ? (
        <p className={`${card} p-8 text-center text-sm text-gray-500`}>
          {tab === "approve" ? "Nothing is waiting for approval." : tab === "pay" ? "No approved requisitions are waiting for payment." : "No requisitions yet."}
        </p>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2">Number</th>
                <th className="px-4 py-2">For</th>
                <th className="px-4 py-2">Payee</th>
                {tab !== "mine" && <th className="px-4 py-2">Requested by</th>}
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-gray-50" onClick={() => router.push(`/requisitions/${r.id}`)}>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                    <Link href={`/requisitions/${r.id}`} className="text-indigo-700 hover:underline" onClick={(e) => e.stopPropagation()}>{r.number}</Link>
                  </td>
                  <td className="px-4 py-2">
                    <p className="font-medium text-gray-900">{r.title}</p>
                    <p className="text-xs text-gray-500">{CATEGORY_LABEL[r.category]}</p>
                  </td>
                  <td className="px-4 py-2 text-gray-700">{r.payee_name}</td>
                  {tab !== "mine" && <td className="px-4 py-2 text-gray-700">{names[r.requested_by_id] ?? "—"}</td>}
                  <td className="whitespace-nowrap px-4 py-2 text-gray-600">{formatDate(r.submitted_at ?? r.created_at)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums font-medium">{formatMoney(r.amount, r.currency)}</td>
                  <td className="px-4 py-2"><StatusPill s={STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
