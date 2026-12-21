"use client";

import { use, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, Ban, Check, CheckCircle2, Download, Loader2, Paperclip, Pencil, Plus, Printer, Send, Trash2, Undo2, Wallet, X,
} from "lucide-react";
import { useAuth } from "@/components/providers/session-provider";
import {
  useDeleteRequisition, useLineActions, useRequisition, useTransitionRequisition, useUpdateRequisition,
  type RequisitionDetail, type RequisitionLine,
} from "@/lib/hooks/use-requisitions";
import { openRecordFile, useDeleteRecordFile, useRecordFiles, useUploadRecordFile } from "@/lib/hooks/use-record-files";
import {
  CATEGORY_LABEL, EVENT_LABEL, METHOD_LABEL, STATUS_LABEL, STATUS_TONE, formatDate, formatDateTime, formatMoney,
} from "@/lib/requisitions";
import { RequisitionForm } from "@/components/requisitions/requisition-form";
import { StatusPill, btn, card, input } from "@/components/performance/review-ui";

export default function RequisitionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useRequisition(id);

  return (
    <div className="space-y-5">
      <Link href="/requisitions" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> All requisitions
      </Link>
      {q.isLoading ? (
        <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : q.error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(q.error as Error).message}</p>
      ) : !q.data ? (
        <p className={`${card} p-8 text-center text-sm text-gray-500`}>Requisition not found, or you don&apos;t have access to it.</p>
      ) : (
        <Detail d={q.data} />
      )}
    </div>
  );
}

function Detail({ d }: { d: RequisitionDetail }) {
  const { profile } = useAuth();
  const r = d.requisition;
  const owner = profile?.id === r.requested_by_id;
  const isAdmin = profile?.role === "ADMIN";
  const draft = r.status === "DRAFT";
  const editable = owner && draft;
  const [editing, setEditing] = useState(false);
  const update = useUpdateRequisition(r.id);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs text-gray-500">{r.number}</p>
          <h1 className="text-2xl font-bold text-gray-900">{r.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-500">
            <StatusPill s={STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} />
            <span>Requested by {d.names[r.requested_by_id] ?? "—"}</span>
            <span>·</span>
            <span>{formatDate(r.created_at)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-2 text-right">
            <span className="block text-xs uppercase tracking-wide text-gray-500">Total</span>
            <span className="text-2xl font-semibold tabular-nums text-gray-900">{formatMoney(r.amount, r.currency)}</span>
          </p>
          <Link href={`/requisition-print/${r.id}`} target="_blank" className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
            <Printer className="h-4 w-4" /> Print / PDF
          </Link>
        </div>
      </div>

      {r.status === "REJECTED" && r.decision_note && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <strong>Rejected:</strong> {r.decision_note}
        </p>
      )}
      {r.status === "SUBMITTED" && owner && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Waiting for approval. You can still add supporting documents; to change the items, withdraw it to draft.
        </p>
      )}

      <Actions d={d} owner={owner} isAdmin={isAdmin} />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <section className={`${card} p-5`}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold text-gray-900">Details</h2>
              {editable && !editing && (
                <button onClick={() => setEditing(true)} className={`${btn} text-indigo-700 hover:bg-indigo-50`}>
                  <Pencil className="h-4 w-4" /> Edit
                </button>
              )}
            </div>
            {editing ? (
              <RequisitionForm
                initial={{
                  title: r.title, purpose: r.purpose, category: r.category, department: r.department, payee_name: r.payee_name,
                  payee_bank_name: r.payee_bank_name, payee_account_number: r.payee_account_number,
                  payee_branch_code: r.payee_branch_code, payee_reference: r.payee_reference,
                  payment_method: r.payment_method, needed_by: r.needed_by,
                }}
                submitLabel="Save changes"
                busy={update.isPending}
                onCancel={() => setEditing(false)}
                onSubmit={(v) => update.mutate(v, { onSuccess: () => setEditing(false) })}
              />
            ) : (
              <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <Field k="Category" v={CATEGORY_LABEL[r.category]} />
                <Field k="Department / cost centre" v={r.department} />
                <Field k="Needed by" v={r.needed_by ? formatDate(r.needed_by) : null} />
                <Field k="Payment method" v={METHOD_LABEL[r.payment_method]} />
                <div className="sm:col-span-2"><Field k="Motivation" v={r.purpose} /></div>
                <div className="sm:col-span-2 border-t border-gray-100 pt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Pay to</div>
                <Field k="Payee" v={r.payee_name} />
                <Field k="Bank" v={r.payee_bank_name} />
                <Field k="Account number" v={r.payee_account_number} />
                <Field k="Branch code" v={r.payee_branch_code} />
                <Field k="Reference" v={r.payee_reference} />
              </dl>
            )}
          </section>

          <Lines d={d} editable={editable} />
        </div>

        <div className="space-y-5">
          <Attachments d={d} canAttach={(owner && (draft || r.status === "SUBMITTED")) || (isAdmin && r.status !== "CANCELLED")} />
          <History d={d} />
        </div>
      </div>
    </>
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

function Actions({ d, owner, isAdmin }: { d: RequisitionDetail; owner: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const r = d.requisition;
  const t = useTransitionRequisition(r.id);
  const del = useDeleteRequisition();
  const [mode, setMode] = useState<null | "approve" | "reject" | "pay" | "cancel">(null);
  const [note, setNote] = useState("");
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payRef, setPayRef] = useState("");
  const busy = t.isPending || del.isPending;
  const go = (status: Parameters<typeof t.mutate>[0]) => t.mutate(status, { onSuccess: () => { setMode(null); setNote(""); } });

  const ownerButtons = owner && (r.status === "DRAFT" || r.status === "SUBMITTED");
  const adminButtons = isAdmin && (r.status === "SUBMITTED" || r.status === "APPROVED");
  if (!ownerButtons && !adminButtons) return null;

  return (
    <div className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap gap-2">
        {owner && r.status === "DRAFT" && (
          <>
            <button disabled={busy || d.lines.length === 0} onClick={() => go({ status: "SUBMITTED" })} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}
              title={d.lines.length === 0 ? "Add at least one item first" : undefined}>
              <Send className="h-4 w-4" /> Submit for approval
            </button>
            <button disabled={busy} onClick={() => { if (confirm("Delete this draft requisition?")) del.mutate(r.id, { onSuccess: () => router.push("/requisitions") }); }}
              className={`${btn} border border-gray-200 text-red-600 hover:bg-red-50`}>
              <Trash2 className="h-4 w-4" /> Delete draft
            </button>
          </>
        )}
        {owner && r.status === "SUBMITTED" && (
          <>
            <button disabled={busy} onClick={() => go({ status: "DRAFT" })} className={`${btn} border border-gray-200 text-gray-700 hover:bg-gray-50`}>
              <Undo2 className="h-4 w-4" /> Withdraw to draft
            </button>
            <button disabled={busy} onClick={() => { if (confirm("Cancel this requisition?")) go({ status: "CANCELLED" }); }}
              className={`${btn} border border-gray-200 text-red-600 hover:bg-red-50`}>
              <Ban className="h-4 w-4" /> Cancel request
            </button>
          </>
        )}
        {isAdmin && r.status === "SUBMITTED" && (
          <>
            <button disabled={busy} onClick={() => setMode("approve")} className={`${btn} bg-green-600 text-white hover:bg-green-700`}>
              <Check className="h-4 w-4" /> Approve
            </button>
            <button disabled={busy} onClick={() => setMode("reject")} className={`${btn} border border-red-200 text-red-700 hover:bg-red-50`}>
              <X className="h-4 w-4" /> Reject
            </button>
          </>
        )}
        {isAdmin && r.status === "APPROVED" && (
          <>
            <button disabled={busy} onClick={() => setMode("pay")} className={`${btn} bg-green-600 text-white hover:bg-green-700`}>
              <Wallet className="h-4 w-4" /> Mark as paid
            </button>
            <button disabled={busy} onClick={() => setMode("cancel")} className={`${btn} border border-gray-200 text-red-600 hover:bg-red-50`}>
              <Ban className="h-4 w-4" /> Cancel
            </button>
          </>
        )}
      </div>

      {(mode === "approve" || mode === "reject" || mode === "cancel") && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <label className="block text-xs font-medium text-gray-600">
            {mode === "approve" ? "Note (optional)" : mode === "reject" ? "Reason for rejecting *" : "Reason for cancelling *"}
          </label>
          <textarea className={input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          <div className="flex justify-end gap-2">
            <button onClick={() => setMode(null)} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button
              disabled={busy || (mode !== "approve" && !note.trim())}
              onClick={() => go({ status: mode === "approve" ? "APPROVED" : mode === "reject" ? "REJECTED" : "CANCELLED", decision_note: note.trim() || null })}
              className={`${btn} ${mode === "approve" ? "bg-green-600 hover:bg-green-700" : "bg-red-600 hover:bg-red-700"} text-white`}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "approve" ? `Approve ${formatMoney(r.amount, r.currency)}` : mode === "reject" ? "Reject requisition" : "Cancel requisition"}
            </button>
          </div>
        </div>
      )}

      {mode === "pay" && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs font-medium text-gray-600">Payment date *
              <input type="date" className={input} value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </label>
            <label className="block text-xs font-medium text-gray-600">Payment reference *
              <input className={input} placeholder="e.g. bank transaction ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
            </label>
          </div>
          <p className="text-xs text-gray-500">Attach the proof of payment under Attachments.</p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setMode(null)} className={`${btn} text-gray-600 hover:bg-gray-100`}>Back</button>
            <button disabled={busy || !payDate || !payRef.trim()}
              onClick={() => go({ status: "PAID", payment_date: payDate, payment_reference: payRef.trim() })}
              className={`${btn} bg-green-600 text-white hover:bg-green-700`}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Confirm payment
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Lines({ d, editable }: { d: RequisitionDetail; editable: boolean }) {
  const r = d.requisition;
  const { add, update, remove } = useLineActions(r.id);
  const [desc, setDesc] = useState("");
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("");
  const canAdd = desc.trim() !== "" && Number(qty) > 0 && Number(price) >= 0 && price !== "";

  const submit = () => {
    if (!canAdd) return;
    add.mutate(
      { description: desc.trim(), quantity: Number(qty), unit_price: Number(price), position: d.lines.length },
      { onSuccess: () => { setDesc(""); setQty("1"); setPrice(""); } }
    );
  };

  return (
    <section className={`${card} p-5`}>
      <h2 className="mb-3 font-semibold text-gray-900">Items</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-gray-100 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="py-2 pr-2">Description</th>
              <th className="w-20 py-2 pr-2 text-right">Qty</th>
              <th className="w-32 py-2 pr-2 text-right">Unit price</th>
              <th className="w-32 py-2 text-right">Amount</th>
              {editable && <th className="w-8" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {d.lines.map((l) => editable ? (
              <EditableLine key={`${l.id}-${l.quantity}-${l.unit_price}-${l.description}`} line={l} currency={r.currency}
                onSave={(patch) => update.mutate({ id: l.id, ...patch })} onRemove={() => remove.mutate(l.id)} />
            ) : (
              <tr key={l.id}>
                <td className="py-2 pr-2">{l.description}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{l.quantity}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(l.unit_price, "")}</td>
                <td className="py-2 text-right tabular-nums">{formatMoney(l.amount, "")}</td>
              </tr>
            ))}
            {d.lines.length === 0 && !editable && (
              <tr><td colSpan={4} className="py-4 text-center text-gray-500">No items.</td></tr>
            )}
          </tbody>
          {editable && (
            <tbody>
              <tr className="border-t border-gray-200">
                <td className="py-2 pr-2"><input className={input} placeholder="Add an item…" value={desc} onChange={(e) => setDesc(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} /></td>
                <td className="py-2 pr-2"><input className={`${input} text-right`} type="number" min="0.01" step="any" value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} /></td>
                <td className="py-2 pr-2"><input className={`${input} text-right`} type="number" min="0" step="0.01" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} /></td>
                <td className="py-2 text-right tabular-nums text-gray-500">{canAdd ? formatMoney(Math.round(Number(qty) * Number(price) * 100) / 100, "") : ""}</td>
                <td className="py-2 pl-1">
                  <button disabled={!canAdd || add.isPending} onClick={submit} className="rounded p-1 text-indigo-600 hover:bg-indigo-50 disabled:opacity-40" title="Add item">
                    {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  </button>
                </td>
              </tr>
            </tbody>
          )}
          <tfoot>
            <tr className="border-t-2 border-gray-200 font-semibold">
              <td colSpan={3} className="py-2 pr-2 text-right">Total</td>
              <td className="py-2 text-right tabular-nums">{formatMoney(r.amount, r.currency)}</td>
              {editable && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function EditableLine({ line, currency, onSave, onRemove }: {
  line: RequisitionLine; currency: string;
  onSave: (p: { description?: string; quantity?: number; unit_price?: number }) => void; onRemove: () => void;
}) {
  const [desc, setDesc] = useState(line.description);
  const [qty, setQty] = useState(String(line.quantity));
  const [price, setPrice] = useState(String(line.unit_price));
  const commit = () => {
    const patch: { description?: string; quantity?: number; unit_price?: number } = {};
    if (desc.trim() && desc.trim() !== line.description) patch.description = desc.trim();
    if (Number(qty) > 0 && Number(qty) !== line.quantity) patch.quantity = Number(qty);
    if (price !== "" && Number(price) >= 0 && Number(price) !== line.unit_price) patch.unit_price = Number(price);
    if (Object.keys(patch).length) onSave(patch);
  };
  return (
    <tr>
      <td className="py-1.5 pr-2"><input className={input} value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={commit} /></td>
      <td className="py-1.5 pr-2"><input className={`${input} text-right`} type="number" min="0.01" step="any" value={qty} onChange={(e) => setQty(e.target.value)} onBlur={commit} /></td>
      <td className="py-1.5 pr-2"><input className={`${input} text-right`} type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} onBlur={commit} /></td>
      <td className="py-1.5 text-right tabular-nums">{formatMoney(line.amount, currency === "NAD" ? "" : currency)}</td>
      <td className="py-1.5 pl-1">
        <button onClick={onRemove} className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Remove item"><Trash2 className="h-4 w-4" /></button>
      </td>
    </tr>
  );
}

function Attachments({ d, canAttach }: { d: RequisitionDetail; canAttach: boolean }) {
  const id = d.requisition.id;
  const files = useRecordFiles("requisition", id);
  const upload = useUploadRecordFile("requisition", id);
  const remove = useDeleteRecordFile("requisition", id);
  const inputRef = useRef<HTMLInputElement>(null);
  const list = files.data ?? [];

  return (
    <section className={`${card} p-5`}>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold text-gray-900">Attachments</h2>
        {canAttach && (
          <>
            <button onClick={() => inputRef.current?.click()} disabled={upload.isPending} className={`${btn} text-indigo-700 hover:bg-indigo-50`}>
              {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />} Attach
            </button>
            <input ref={inputRef} type="file" multiple hidden accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv"
              onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) upload.mutate(f); }} />
          </>
        )}
      </div>
      <p className="mb-3 text-xs text-gray-500">Quotes, invoices, receipts and proof of payment. PDF or images, up to 20 MB each.</p>
      {files.isLoading ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : list.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-200 p-4 text-center text-sm text-gray-500">
          {canAttach ? "No proof attached yet." : "No attachments."}
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {list.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-2 text-sm">
              <Paperclip className="h-4 w-4 shrink-0 text-gray-400" />
              <button onClick={() => openRecordFile(f)} className="min-w-0 flex-1 truncate text-left text-indigo-700 hover:underline" title={f.file_name}>
                {f.file_name}
              </button>
              <span className="shrink-0 text-xs text-gray-400">{formatDate(f.created_at)}</span>
              <button onClick={() => openRecordFile(f)} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700" title="Download">
                <Download className="h-4 w-4" />
              </button>
              {canAttach && (
                <button onClick={() => { if (confirm(`Remove ${f.file_name}?`)) remove.mutate(f); }}
                  className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Remove">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function History({ d }: { d: RequisitionDetail }) {
  return (
    <section className={`${card} p-5`}>
      <h2 className="mb-3 font-semibold text-gray-900">History</h2>
      <ol className="space-y-3">
        {d.events.map((e) => (
          <li key={e.id} className="flex gap-2 text-sm">
            <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${e.action === "REJECTED" || e.action === "CANCELLED" ? "text-red-500" : e.action === "PAID" || e.action === "APPROVED" ? "text-green-600" : "text-gray-400"}`} />
            <div>
              <p className="text-gray-900">
                {EVENT_LABEL[e.action] ?? e.action}
                {e.actor_id && d.names[e.actor_id] ? <span className="text-gray-500"> by {d.names[e.actor_id]}</span> : null}
              </p>
              {e.note && <p className="text-gray-600">{e.note}</p>}
              <p className="text-xs text-gray-400">{formatDateTime(e.created_at)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
