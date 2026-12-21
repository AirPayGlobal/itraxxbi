"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { RequisitionInput } from "@/lib/hooks/use-requisitions";
import { CATEGORY_LABEL, METHOD_LABEL } from "@/lib/requisitions";
import type { RequisitionCategory, RequisitionPaymentMethod } from "@/lib/supabase/database.types";
import { btn, input } from "@/components/performance/review-ui";

export const EMPTY_REQUISITION: RequisitionInput = {
  title: "",
  purpose: "",
  category: "OTHER",
  department: "",
  payee_name: "",
  payee_bank_name: "",
  payee_account_number: "",
  payee_branch_code: "",
  payee_reference: "",
  payment_method: "EFT",
  needed_by: null,
};

const label = "block text-xs font-medium text-gray-600";

/** The header fields of a requisition: what it is for and who gets paid. Items are added afterwards. */
export function RequisitionForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: RequisitionInput;
  submitLabel: string;
  busy: boolean;
  onSubmit: (v: RequisitionInput) => void;
  onCancel?: () => void;
}) {
  const [v, setV] = useState<RequisitionInput>(initial);
  const set = <K extends keyof RequisitionInput>(k: K, val: RequisitionInput[K]) => setV((p) => ({ ...p, [k]: val }));
  const text = (k: keyof RequisitionInput) => ({
    value: (v[k] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, e.target.value as never),
  });
  const valid = v.title.trim() !== "" && v.payee_name.trim() !== "";

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const clean = Object.fromEntries(
          Object.entries(v).map(([k, val]) => [k, typeof val === "string" ? val.trim() || null : val])
        ) as RequisitionInput;
        onSubmit({ ...clean, title: v.title.trim(), payee_name: v.payee_name.trim() });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="sm:col-span-2">
          <span className={label}>What is the payment for? *</span>
          <input className={input} placeholder="e.g. Replacement tyres for N 1234 W" required {...text("title")} />
        </label>
        <label>
          <span className={label}>Category</span>
          <select className={input} value={v.category} onChange={(e) => set("category", e.target.value as RequisitionCategory)}>
            {Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label>
          <span className={label}>Department / cost centre</span>
          <input className={input} placeholder="e.g. Operations" {...text("department")} />
        </label>
        <label className="sm:col-span-2">
          <span className={label}>Motivation</span>
          <textarea className={input} rows={3} placeholder="Why is this needed? Any quotes compared?" {...text("purpose")} />
        </label>
        <label>
          <span className={label}>Needed by</span>
          <input type="date" className={input} value={v.needed_by ?? ""} onChange={(e) => set("needed_by", e.target.value || null)} />
        </label>
        <label>
          <span className={label}>Payment method</span>
          <select className={input} value={v.payment_method} onChange={(e) => set("payment_method", e.target.value as RequisitionPaymentMethod)}>
            {Object.entries(METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="rounded-lg border border-gray-200 p-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Pay to</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className={label}>Payee (supplier or person) *</span>
            <input className={input} required {...text("payee_name")} />
          </label>
          <label>
            <span className={label}>Bank</span>
            <input className={input} placeholder="e.g. FNB Namibia" {...text("payee_bank_name")} />
          </label>
          <label>
            <span className={label}>Account number</span>
            <input className={input} inputMode="numeric" {...text("payee_account_number")} />
          </label>
          <label>
            <span className={label}>Branch code</span>
            <input className={input} {...text("payee_branch_code")} />
          </label>
          <label>
            <span className={label}>Invoice / payment reference</span>
            <input className={input} placeholder="e.g. INV-2291" {...text("payee_reference")} />
          </label>
        </div>
      </fieldset>

      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={!valid || busy} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {submitLabel}
        </button>
      </div>
    </form>
  );
}
