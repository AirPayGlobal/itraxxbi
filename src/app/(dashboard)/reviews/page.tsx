"use client";

import { useState } from "react";
import Link from "next/link";
import { ClipboardList, Loader2, Plus, Send, Lock, PlayCircle, UserPlus, History } from "lucide-react";
import { useCycleActions, useLegacyImport, useReviewsDashboard, type Cycle, type ReviewsDashboard } from "@/lib/hooks/use-reviews";
import { LEGACY_CHARACTERISTICS, LEGACY_SCALE } from "@/lib/performance/defaults";
import { display2 } from "@/lib/performance/scoring";
import { REL_LABEL, StatusPill, btn, card, input } from "@/components/performance/review-ui";


type Tab = "todo" | "mine" | "team" | "cycles" | "insights" | "history";

export default function ReviewsPage() {
  const q = useReviewsDashboard();
  const [picked, setTab] = useState<Tab | null>(null);
  const d = q.data;
  const isAdmin = d?.viewer.role === "ADMIN";
  const observer = !!d?.viewer.observer;
  const seesAll = isAdmin || observer;
  const tab: Tab = picked ?? (observer ? "team" : "todo");
  const tabs: { key: Tab; label: string; show: boolean; count?: number }[] = [
    { key: "todo", label: "To complete", show: !observer, count: d?.toComplete.filter((t) => t.status !== "SUBMITTED").length },
    { key: "mine", label: "My reviews", show: !observer },
    { key: "team", label: seesAll ? "All reviews" : "My team", show: !!d && (seesAll || d.team.length > 0) },
    { key: "cycles", label: "Cycles", show: isAdmin },
    { key: "insights", label: "Insights", show: !!d && (seesAll || d.team.length > 0) },
    { key: "history", label: "Previous reviews", show: !observer },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><ClipboardList className="h-6 w-6 text-indigo-600" /> Performance Reviews</h1>
        <p className="mt-1 text-sm text-gray-500">
          360° reviews: objectives (60%), your manager&apos;s assessment (25%) and protected peer feedback (15%). Peer and upward feedback is anonymous and only shown when at least three people respond.
        </p>
      </div>

      {observer && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Read-only demo view of a sample review cycle. Reviewer names are hidden here, as they are from employees.
        </p>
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
      ) : d ? (
        <>
          {tab === "todo" && renderTodo(d)}
          {tab === "mine" && renderMine(d)}
          {tab === "team" && renderTeam(d)}
          {tab === "cycles" && isAdmin && <CyclesPanel d={d} />}
          {tab === "insights" && renderInsights(d)}
          {tab === "history" && <HistoryPanel d={d} />}
        </>
      ) : null}
    </div>
  );
}

function empty(text: string) {
  return <p className={`${card} p-8 text-center text-sm text-gray-500`}>{text}</p>;
}

function renderTodo(d: ReviewsDashboard) {
  if (!d.toComplete.length) return empty("Nothing to complete right now. You'll be notified when a review is assigned to you.");
  const sorted = [...d.toComplete].sort((a, b) => Number(a.status === "SUBMITTED") - Number(b.status === "SUBMITTED") || (a.due_at ?? "").localeCompare(b.due_at ?? ""));
  return (
    <div className={`${card} divide-y divide-gray-100`}>
      {sorted.map((t) => (
        <Link key={t.id} href={`/reviews/form/${t.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-gray-900">{t.relationship === "SELF" ? "Your self-reflection" : t.employeeName}</p>
            <p className="text-xs text-gray-500">{REL_LABEL[t.relationship]} · {t.cycleName}</p>
          </div>
          {t.due_at && t.status !== "SUBMITTED" && <span className="text-xs text-gray-500">Due {t.due_at}</span>}
          <StatusPill s={t.status === "SUBMITTED" ? "Submitted" : t.status === "IN_PROGRESS" ? "Draft saved" : "To do"} tone={t.status === "SUBMITTED" ? "green" : "amber"} />
        </Link>
      ))}
    </div>
  );
}

function renderMine(d: ReviewsDashboard) {
  if (!d.myReviews.length) return empty("You don't have a review yet. Your previous spreadsheet reviews, if any, are under Previous reviews.");
  return (
    <div className={`${card} divide-y divide-gray-100`}>
      {d.myReviews.map((r) => (
        <Link key={r.id} href={`/reviews/${r.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-gray-900">{r.cycleName}</p>
            <p className="text-xs text-gray-500">{r.period_start} – {r.period_end}</p>
          </div>
          {r.released && r.final_score !== null ? (
            <span className="text-sm"><b>{display2(r.final_score)}</b> <span className="text-gray-500">{r.final_band}</span></span>
          ) : <span className="text-xs text-gray-400">Results are shared after your review meeting</span>}
          <StatusPill s={r.statusLabel} />
        </Link>
      ))}
    </div>
  );
}

function renderTeam(d: ReviewsDashboard) {
  if (!d.team.length) return empty("No reviews yet.");
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
          <tr><th className="px-3 py-2">Employee</th><th className="px-3 py-2">Cycle</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Responses</th><th className="px-3 py-2">Score</th></tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {d.team.map((r) => (
            <tr key={r.id} className="hover:bg-gray-50">
              <td className="px-3 py-2"><Link className="font-medium text-indigo-700 hover:underline" href={`/reviews/${r.id}`}>{r.employee_name}</Link><div className="text-xs text-gray-500">{r.manager_name ? `Manager: ${r.manager_name}` : "No manager set"}</div></td>
              <td className="px-3 py-2 text-gray-600">{r.cycleName}</td>
              <td className="px-3 py-2"><StatusPill s={r.statusLabel} /></td>
              <td className="px-3 py-2 text-gray-600">{r.submitted}/{r.assigned}{r.peers < 3 && !["FINALISED", "LOCKED"].includes(r.status) && <span className="ml-1 text-xs text-amber-600">({r.peers} peers)</span>}</td>
              <td className="px-3 py-2">{r.final_score !== null ? <><b>{display2(r.final_score)}</b> <span className="text-xs text-gray-500">{r.final_band}</span></> : r.provisional_score !== null ? <span className="text-gray-500">{display2(r.provisional_score)} calculated</span> : <span className="text-gray-400">–</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Completion and distribution only; deliberately no ranking or leaderboard (spec 15). */
function renderInsights(d: ReviewsDashboard) {
  const byCycle = new Map<string, typeof d.team>();
  for (const r of d.team) byCycle.set(r.cycleName, [...(byCycle.get(r.cycleName) ?? []), r]);
  if (!byCycle.size) return empty("No reviews yet.");
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">Completion and distribution for calibration conversations. People aren&apos;t ranked against each other.</p>
      {[...byCycle.entries()].map(([name, rows]) => {
        const assigned = rows.reduce((s, r) => s + r.assigned, 0);
        const submitted = rows.reduce((s, r) => s + r.submitted, 0);
        const finals = rows.filter((r) => r.final_band);
        const bands = new Map<string, number>();
        for (const r of finals) bands.set(r.final_band!, (bands.get(r.final_band!) ?? 0) + 1);
        const statuses = new Map<string, number>();
        for (const r of rows) statuses.set(r.statusLabel, (statuses.get(r.statusLabel) ?? 0) + 1);
        const pct = assigned ? Math.round((submitted / assigned) * 100) : 0;
        return (
          <div key={name} className={`${card} space-y-3 p-4`}>
            <div className="flex items-center justify-between"><h3 className="font-semibold text-gray-900">{name}</h3><span className="text-sm text-gray-500">{rows.length} reviews</span></div>
            <div>
              <div className="mb-1 flex justify-between text-xs text-gray-500"><span>Responses submitted</span><span>{submitted}/{assigned} ({pct}%)</span></div>
              <div className="h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full bg-indigo-600" style={{ width: `${pct}%` }} /></div>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">{[...statuses.entries()].map(([s, n]) => <span key={s} className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">{s}: {n}</span>)}</div>
            {finals.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-gray-600">Final bands</p>
                {[...bands.entries()].map(([b, n]) => (
                  <div key={b} className="flex items-center gap-2 text-xs">
                    <span className="w-48 truncate text-gray-700">{b}</span>
                    <div className="h-2 flex-1 rounded-full bg-gray-100"><div className="h-2 rounded-full bg-indigo-400" style={{ width: `${(n / finals.length) * 100}%` }} /></div>
                    <span className="w-6 text-right text-gray-500">{n}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CyclesPanel({ d }: { d: ReviewsDashboard }) {
  const { create, act } = useCycleActions();
  const [form, setForm] = useState({ name: "", periodStart: "", periodEnd: "", cutoffDate: "", dueDate: "", notes: "" });
  const [showNew, setShowNew] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const run = (id: string, action: "open" | "close" | "remind", confirmText: string) => {
    if (!window.confirm(confirmText)) return;
    act.mutate({ id, action }, {
      onSuccess: (r) => setMsg(action === "open" ? `Opened ${r.opened} review(s); reviewers were notified.` : action === "remind" ? `Sent ${r.reminded} reminder(s).` : "Cycle closed and finalised reviews locked."),
      onError: (e) => setMsg((e as Error).message),
    });
  };
  const cycleRows = (c: Cycle) => d.team.filter((r) => r.cycle_id === c.id);

  return (
    <div className="space-y-4">
      {msg && <p className="rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-800">{msg}</p>}
      <div className="flex justify-end"><button type="button" className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`} onClick={() => setShowNew((v) => !v)}><Plus className="h-4 w-4" /> New cycle</button></div>
      {showNew && (
        <div className={`${card} grid gap-3 p-4 sm:grid-cols-2`}>
          <label className="text-sm sm:col-span-2">Name<input className={input} placeholder="e.g. Q1 2027" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="text-sm">Period start<input type="date" className={input} value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} /></label>
          <label className="text-sm">Period end<input type="date" className={input} value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} /></label>
          <label className="text-sm">KPI cut-off<input type="date" className={input} value={form.cutoffDate} onChange={(e) => setForm({ ...form, cutoffDate: e.target.value })} /></label>
          <label className="text-sm">Responses due<input type="date" className={input} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></label>
          <label className="text-sm sm:col-span-2">Notes<textarea className={input} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          <div className="sm:col-span-2">
            <button type="button" disabled={create.isPending} className={`${btn} bg-indigo-600 text-white`} onClick={() => create.mutate(form, { onSuccess: () => { setShowNew(false); setMsg("Cycle created. Add people, then open it."); }, onError: (e) => setMsg((e as Error).message) })}>Create draft cycle</button>
          </div>
        </div>
      )}
      {!d.cycles.length && empty("No review cycles yet.")}
      {d.cycles.map((c) => {
        const rows = cycleRows(c);
        const inCycle = new Set(rows.map((r) => r.employee_id));
        return (
          <div key={c.id} className={`${card} space-y-3 p-4`}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold text-gray-900">{c.name}</h3>
              <StatusPill s={c.status === "DRAFT" ? "Draft" : c.status === "OPEN" ? "Open" : "Closed"} tone={c.status === "OPEN" ? "green" : "gray"} />
              <span className="text-xs text-gray-500">{c.period_start} – {c.period_end} · cut-off {c.cutoff_date} · due {c.due_date}</span>
              <div className="ml-auto flex flex-wrap gap-2">
                {c.status !== "CLOSED" && <button type="button" className={`${btn} border border-gray-200`} onClick={() => { setAdding(adding === c.id ? null : c.id); setPicked([]); }}><UserPlus className="h-4 w-4" /> Add people</button>}
                {c.status === "DRAFT" && <button type="button" className={`${btn} bg-green-600 text-white`} onClick={() => run(c.id, "open", `Open ${c.name}? Every reviewer will be notified.`)}><PlayCircle className="h-4 w-4" /> Open</button>}
                {c.status === "OPEN" && <button type="button" className={`${btn} border border-gray-200`} onClick={() => run(c.id, "remind", "Send reminders to everyone with an unsubmitted form?")}><Send className="h-4 w-4" /> Remind</button>}
                {c.status === "OPEN" && <button type="button" className={`${btn} border border-gray-200`} onClick={() => run(c.id, "close", `Close ${c.name}? All finalised reviews will be locked.`)}><Lock className="h-4 w-4" /> Close</button>}
              </div>
            </div>
            {adding === c.id && (
              <div className="rounded-lg bg-gray-50 p-3">
                <p className="mb-2 text-xs text-gray-600">Each person gets a self-reflection and a manager assessment (from their line manager). Managers also get upward feedback from their direct reports. Add peers on each review.</p>
                <div className="grid gap-1 sm:grid-cols-3">
                  {d.people.filter((p) => !inCycle.has(p.id)).map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
                      {p.name}{!p.reports_to_id && <span className="text-xs text-amber-600">(no manager)</span>}
                    </label>
                  ))}
                </div>
                <button type="button" disabled={!picked.length || act.isPending} className={`${btn} mt-3 bg-indigo-600 text-white`}
                  onClick={() => act.mutate({ id: c.id, action: "add", profileIds: picked }, {
                    onSuccess: (r) => { setAdding(null); setMsg(`Added ${r.created?.length ?? 0}.${r.skipped?.length ? ` Notes: ${r.skipped.map((s) => `${s.name}: ${s.reason}`).join("; ")}` : ""}`); },
                    onError: (e) => setMsg((e as Error).message),
                  })}>Add {picked.length || ""} to cycle</button>
              </div>
            )}
            {rows.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {rows.map((r) => <Link key={r.id} href={`/reviews/${r.id}`} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700 hover:bg-indigo-50">{r.employee_name} · {r.statusLabel}</Link>)}
              </div>
            ) : <p className="text-xs text-gray-400">Nobody added yet.</p>}
          </div>
        );
      })}
    </div>
  );
}

function HistoryPanel({ d }: { d: ReviewsDashboard }) {
  const isAdmin = d.viewer.role === "ADMIN";
  const imp = useLegacyImport();
  const [show, setShow] = useState(false);
  const [f, setF] = useState<{ employeeId: string; reviewDate: string; reviewerName: string; fileReference: string; labels: Record<string, string> }>({ employeeId: "", reviewDate: "", reviewerName: "", fileReference: "", labels: {} });
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">Results from the previous spreadsheet reviews (20 characteristics, 4-step scale). They&apos;re kept as they were and never converted into the new 1–5 scores.</p>
      {isAdmin && (
        <div>
          <button type="button" className={`${btn} border border-gray-200`} onClick={() => setShow((v) => !v)}><History className="h-4 w-4" /> Record a previous review</button>
          {show && (
            <div className={`${card} mt-3 space-y-3 p-4`}>
              {msg && <p className="text-sm text-indigo-700">{msg}</p>}
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="text-sm">Employee<select className={input} value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Choose…</option>{d.allPeople.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                <label className="text-sm">Review date<input type="date" className={input} value={f.reviewDate} onChange={(e) => setF({ ...f, reviewDate: e.target.value })} /></label>
                <label className="text-sm">Reviewer<input className={input} value={f.reviewerName} onChange={(e) => setF({ ...f, reviewerName: e.target.value })} /></label>
                <label className="text-sm">File reference<input className={input} value={f.fileReference} onChange={(e) => setF({ ...f, fileReference: e.target.value })} /></label>
              </div>
              <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                {LEGACY_CHARACTERISTICS.map((ch) => (
                  <label key={ch} className="flex items-center justify-between gap-2 text-sm">
                    <span>{ch}</span>
                    <select className="rounded border border-gray-200 px-1 py-0.5 text-sm" value={f.labels[ch] ?? ""} onChange={(e) => setF({ ...f, labels: { ...f.labels, [ch]: e.target.value } })}>
                      <option value="">–</option>{Object.keys(LEGACY_SCALE).map((l) => <option key={l}>{l}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <button type="button" disabled={imp.isPending} className={`${btn} bg-indigo-600 text-white`}
                onClick={() => imp.mutate({ employeeId: f.employeeId, reviewDate: f.reviewDate, reviewerName: f.reviewerName, fileReference: f.fileReference, items: Object.entries(f.labels).filter(([, l]) => l).map(([characteristic, label]) => ({ characteristic, label })) }, {
                  onSuccess: (r) => { setMsg(`Saved (${r.result.displayedPercentage}%).`); setF({ employeeId: "", reviewDate: "", reviewerName: "", fileReference: "", labels: {} }); },
                  onError: (e) => setMsg((e as Error).message),
                })}>Save</button>
            </div>
          )}
        </div>
      )}
      {!d.legacy.length ? empty("No previous reviews on record for you.") : d.legacy.map((l) => (
        <details key={l.id} className={`${card} p-4`}>
          <summary className="cursor-pointer text-sm"><b>{l.review_date}</b> · {l.displayed_percentage}% ({l.actual_points}/{l.potential_points} points){l.reviewer_name ? ` · ${l.reviewer_name}` : ""}</summary>
          <div className="mt-2 grid gap-1 text-sm sm:grid-cols-2">{l.items.map((i) => <div key={i.characteristic} className="flex justify-between"><span className="text-gray-600">{i.characteristic}</span><span>{i.label}</span></div>)}</div>
        </details>
      ))}
    </div>
  );
}
