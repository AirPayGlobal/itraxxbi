"use client";

import { use, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Camera, Check, Loader2, Lock, RotateCcw, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { ApiError, useGoalActions, useReview, useReviewAction, type ReviewDetail } from "@/lib/hooks/use-reviews";
import { REL_LABEL, StatusPill, btn, card, input } from "@/components/performance/review-ui";
import { REVIEW_STEPS, type GoalRecord } from "@/lib/performance/workflow";
import { display2 } from "@/lib/performance/scoring";
import type { RaterSource } from "@/lib/performance/types";

const COMPONENT_TONE: Record<string, "green" | "amber" | "gray" | "red" | "indigo"> = {
  SCORED: "green", PARTIAL: "amber", PENDING: "gray", SUPPRESSED: "amber", INSUFFICIENT: "red", NOT_APPLICABLE: "gray",
};
const COMPONENT_STATUS: Record<string, string> = {
  SCORED: "Scored", PARTIAL: "Partial", PENDING: "Waiting", SUPPRESSED: "Hidden (fewer than 3)", INSUFFICIENT: "Not enough data", NOT_APPLICABLE: "Not used",
};
const SIGNOFF_LABEL: Record<string, string> = {
  EMPLOYEE_ACKNOWLEDGED: "Employee acknowledged", MANAGER_APPROVED: "Manager approved", CEO_OR_HR_APPROVED: "CEO / HR approved", LOCKED: "Locked", REOPENED: "Reopened",
};

export default function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useReview(id);
  if (q.isLoading) return <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>;
  if (q.error || !q.data) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(q.error as Error)?.message ?? "Not found."}</p>;
  return <ReviewBody id={id} d={q.data} />;
}

function ReviewBody({ id, d }: { id: string; d: ReviewDetail }) {
  const action = useReviewAction(id);
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const r = d.review;
  const a = d.access;
  const res = d.results;

  const run = (body: Record<string, unknown> & { action: string }, ok: string, after?: () => void) => {
    setMsg(null);
    action.mutate(body, {
      onSuccess: (x) => { setMsg({ text: x.warnings?.length ? `${ok} Note: ${x.warnings.join(" ")}` : ok, tone: "ok" }); after?.(); },
      onError: (e) => {
        if (e instanceof ApiError && e.body.needsConfirm && window.confirm(`${e.message}\n\nAdd anyway?`)) return run({ ...body, confirm: true }, ok, after);
        setMsg({ text: e.message, tone: "err" });
      },
    });
  };

  const stepIdx = REVIEW_STEPS.indexOf(r.status === "REOPENED" ? "AWAITING_MEETING" : r.status);

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-12">
      <Link href="/reviews" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="h-4 w-4" /> Reviews</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{r.employee_name}</h1>
          <p className="text-sm text-gray-500">
            {[r.position, r.department, r.company].filter(Boolean).join(" · ")}
          </p>
          <p className="text-sm text-gray-500">
            {d.cycle?.name} · {r.period_start} – {r.period_end} · Reviewer: {r.reviewer_name ?? "not set"}{r.reviewer_title ? ` (${r.reviewer_title})` : ""}
          </p>
          <p className="text-xs text-gray-400">{r.templateName}{r.roleProfileName ? ` · ${r.roleProfileName}` : ""} · v{r.template_version} · {r.calculation_version}{r.first_review ? " · first review" : r.last_review_date ? ` · last review ${r.last_review_date}` : ""}</p>
        </div>
        <StatusPill s={d.statusLabel} tone={r.status === "FINALISED" || r.status === "LOCKED" ? "green" : "indigo"} />
      </div>

      {r.status === "REOPENED" && r.reopened_reason && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Reopened (version {r.version}): {r.reopened_reason}</p>}

      <ol className="flex flex-wrap gap-1 text-xs">
        {REVIEW_STEPS.map((s, i) => (
          <li key={s} className={`rounded-full px-2.5 py-1 ${i < stepIdx ? "bg-indigo-100 text-indigo-700" : i === stepIdx ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-500"}`}>
            {i + 1}. {stepLabel(s)}
          </li>
        ))}
      </ol>

      {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.tone === "ok" ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>{msg.text}</p>}

      {a.isEmployee && !a.canSeeResults && (
        <p className="flex gap-2 rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-800"><ShieldCheck className="h-5 w-5 shrink-0" />
          Your results are shared with you after your review meeting. Until then you can complete your self-reflection and suggest peers who worked closely with you.
        </p>
      )}

      <ReviewersPanel d={d} run={run} />
      {res && renderResults(d, run)}
      {res && (a.canApproveFallback || d.fallbacks.length > 0) && <FallbackPanel d={d} run={run} />}
      {(a.canCalibrate || d.calibrations.length > 0) && res && <CalibrationPanel d={d} run={run} />}
      {(a.canRecordMeeting || r.meeting_date) && <MeetingPanel d={d} run={run} />}
      <GoalsPanel d={d} reviewId={id} onMsg={setMsg} />
      <SignoffPanel d={d} run={run} />
    </div>
  );
}

type Run = (body: Record<string, unknown> & { action: string }, ok: string, after?: () => void) => void;

function stepLabel(s: string) {
  return ({ OPEN: "Open", IN_PROGRESS: "Feedback", AWAITING_MANAGER: "Manager", AWAITING_CALIBRATION: "Calibration", AWAITING_MEETING: "Meeting", AWAITING_ACKNOWLEDGEMENT: "Acknowledge", FINALISED: "Finalised", LOCKED: "Locked" } as Record<string, string>)[s] ?? s;
}

function ReviewersPanel({ d, run }: { d: ReviewDetail; run: Run }) {
  const [pick, setPick] = useState("");
  const [rel, setRel] = useState<RaterSource>("PEER");
  const a = d.access;
  const canAdd = a.canManageReviewers || d.canSuggestPeers;
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="font-semibold text-gray-900">Reviewers</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {d.reviewers.map((g) => (
          <div key={g.relationship} className="rounded-lg border border-gray-100 p-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">{REL_LABEL[g.relationship]}</span>
              <span className={g.relationship === "PEER" && g.assigned < 3 ? "text-amber-600" : "text-gray-500"}>{g.submitted}/{g.assigned} submitted</span>
            </div>
            {g.relationship === "PEER" && g.assigned < 3 && <p className="mt-1 text-xs text-amber-600">At least 3 peers are needed for peer feedback to count.</p>}
            {g.people && (
              <ul className="mt-2 space-y-1">
                {g.people.map((p) => (
                  <li key={p.assignmentId} className="flex items-center gap-2 text-sm">
                    <span className="flex-1">{p.name}{p.suggested && <span className="ml-1 text-xs text-gray-400">(suggested by employee)</span>}</span>
                    <StatusPill s={p.status === "SUBMITTED" ? "Submitted" : p.status === "IN_PROGRESS" ? "Started" : "Pending"} tone={p.status === "SUBMITTED" ? "green" : "gray"} />
                    {a.canManageReviewers && g.relationship !== "SELF" && (
                      <button type="button" title="Remove" className="text-gray-400 hover:text-red-600" onClick={() => {
                        const reason = window.prompt(`Remove ${p.name} as a reviewer? Give a reason:`);
                        if (reason?.trim()) run({ action: "remove_reviewer", assignmentId: p.assignmentId, reason }, "Reviewer removed.");
                      }}><Trash2 className="h-4 w-4" /></button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {!d.access.canSeeReviewerNames && <p className="text-xs text-gray-500">Reviewer names aren&apos;t shown to protect anonymity.</p>}
      {canAdd && d.candidates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <UserPlus className="h-4 w-4 text-gray-400" />
          <select className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{d.canSuggestPeers && !a.canManageReviewers ? "Suggest a peer…" : "Choose a person…"}</option>
            {d.candidates.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isReport ? " (direct report)" : ""}</option>)}
          </select>
          {a.canManageReviewers && (
            <select className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm" value={rel} onChange={(e) => setRel(e.target.value as RaterSource)}>
              <option value="PEER">Peer</option><option value="DIRECT_REPORT">Direct report</option><option value="MANAGER">Manager</option>
            </select>
          )}
          <button type="button" disabled={!pick} className={`${btn} bg-indigo-600 text-white`}
            onClick={() => run({ action: "add_reviewer", reviewerId: pick, relationship: a.canManageReviewers ? rel : "PEER" }, d.canSuggestPeers && !a.canManageReviewers ? "Suggestion sent to your manager." : "Reviewer added.", () => setPick(""))}>
            {d.canSuggestPeers && !a.canManageReviewers ? "Suggest" : "Add"}
          </button>
        </div>
      )}
    </section>
  );
}

function renderResults(d: ReviewDetail, run: Run) {
  const res = d.results!;
  const s = res.score;
  const a = d.access;
  const rels: RaterSource[] = ["SELF", "MANAGER", "PEER", "DIRECT_REPORT"];
  const usedRels = rels.filter((x) => res.comparison.some((c) => x in c.ratings));
  const closed = d.review.status === "FINALISED" || d.review.status === "LOCKED";
  return (
    <section className={`${card} space-y-4 p-4`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold text-gray-900">Results</h2>
          <p className="text-xs text-gray-500">
            {res.usingLiveKpi ? "KPIs are live until the cut-off snapshot is captured." : `KPI snapshot captured ${res.snapshotAt?.slice(0, 16).replace("T", " ")}.`}
          </p>
        </div>
        <div className="text-right">
          {res.final !== null ? (
            <>
              <p className="text-3xl font-bold text-gray-900">{display2(res.final)}</p>
              <p className="text-sm text-gray-600">{closed ? d.review.final_band ?? "" : d.review.calibrated_score === null ? s.band?.label ?? "" : ""}{d.review.calibrated_score !== null ? ` · calibrated (calculated ${display2(res.calculated)})` : ""}</p>
            </>
          ) : (
            <>
              <p className="text-2xl font-semibold text-gray-500">{display2(s.provisionalScore)} <span className="text-sm font-normal">provisional</span></p>
              <p className="text-xs text-gray-500">{Math.round(s.availableWeight)}% of the weight has data; {Math.round(s.pendingWeight)}% pending</p>
            </>
          )}
        </div>
      </div>
      {a.canCaptureSnapshot && res.usingLiveKpi && (
        <button type="button" className={`${btn} border border-gray-200`} onClick={() => window.confirm(`Capture the KPI snapshot now (to ${d.cycle?.cutoff_date ?? d.review.period_end})? It can't be changed afterwards.`) && run({ action: "capture_snapshot" }, "KPI snapshot captured.")}>
          <Camera className="h-4 w-4" /> Capture cut-off snapshot
        </button>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-gray-500"><tr><th className="py-1">Component</th><th>Status</th><th className="text-right">Weight</th><th className="text-right">Score</th><th className="text-right">Points</th></tr></thead>
          <tbody className="divide-y divide-gray-100">
            {s.components.filter((c) => c.status !== "NOT_APPLICABLE").map((c) => (
              <tr key={c.code}>
                <td className="py-1.5">{c.name}{c.submitted !== undefined ? <span className="text-xs text-gray-400"> ({c.submitted} responses)</span> : null}</td>
                <td><StatusPill s={COMPONENT_STATUS[c.status]} tone={COMPONENT_TONE[c.status]} /></td>
                <td className="text-right">{c.effectiveWeight !== c.nominalWeight ? <><s className="text-gray-400">{c.nominalWeight}%</s> {round1(c.effectiveWeight)}%</> : `${c.nominalWeight}%`}</td>
                <td className="text-right">{display2(c.score)}</td>
                <td className="text-right">{c.achievedPoints !== null ? round1(c.achievedPoints) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="rounded-lg bg-gray-50 p-3 text-sm">
        <summary className="cursor-pointer font-medium text-gray-700">Objective detail: KPIs {display2(s.objective.kpiScore)} · verified goals {display2(s.objective.goalScore)}{s.objective.capped ? " · quality gate applied" : ""}</summary>
        <div className="mt-2 space-y-1">
          {s.objective.metrics.map((m) => (
            <div key={m.key} className="flex justify-between gap-2"><span>{m.name} <span className="text-xs text-gray-400">({m.weight})</span></span><span className="text-gray-600">{m.status === "INSUFFICIENT_DATA" ? "not enough data" : m.status === "MISSING_RATING" ? "needs manager rating" : `${display2(m.rating)}${m.value !== null ? ` · ${round1(m.value)}${m.unit}` : ""}`}</span></div>
          ))}
          {s.objective.growth.map((g) => (
            <div key={g.key} className="flex justify-between gap-2"><span>{g.name} <span className="text-xs text-gray-400">(goals, {g.weight})</span></span><span className="text-gray-600">{g.score !== null ? display2(g.score) : `${g.goals.length} goal(s), none verified`}</span></div>
          ))}
        </div>
      </details>

      {s.blockers.length > 0 && <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{s.blockers.map((b) => <li key={b} className="flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{b}</li>)}</ul>}
      {s.notes.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-gray-500">{s.notes.map((n) => <li key={n}>{n}</li>)}</ul>}

      <div>
        <h3 className="mb-1 text-sm font-semibold text-gray-800">Self, manager and others</h3>
        <p className="mb-2 text-xs text-gray-500">Self-ratings are for the conversation and aren&apos;t scored. Group averages appear only with at least 3 responses.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-gray-500"><tr><th className="py-1">Competency</th>{usedRels.map((x) => <th key={x} className="text-right">{x === "SELF" ? "Self" : x === "MANAGER" ? "Manager" : x === "PEER" ? "Peers" : "Reports"}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-100">
              {res.comparison.map((c) => (
                <tr key={c.key}>
                  <td className="py-1.5">{c.name}</td>
                  {usedRels.map((x) => <td key={x} className="text-right">{!(x in c.ratings) ? "" : c.suppressed[x] ? <span className="text-xs text-gray-400">hidden</span> : display2(c.ratings[x] ?? null)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {s.disagreements.length > 0 && <p className="mt-2 text-xs text-gray-500">Worth discussing (a point or more apart): {s.disagreements.map((x) => x.name).join(", ")}.</p>}
      </div>

      {(res.comments.length > 0 || res.answers.length > 0) && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-gray-800">Anonymous feedback</h3>
          <ul className="space-y-1.5 text-sm">
            {res.comments.map((c, i) => <li key={`c${i}`} className="rounded-lg bg-gray-50 px-3 py-2"><span className="text-xs text-gray-400">{c.group} · {c.dimension}</span><br />{c.text}</li>)}
            {res.answers.map((c, i) => <li key={`a${i}`} className="rounded-lg bg-gray-50 px-3 py-2"><span className="text-xs text-gray-400">{c.group} · {c.question}</span><br />{c.text}</li>)}
          </ul>
        </div>
      )}
      {renderAnswers("Self-reflection", res.selfAnswers)}
      {renderAnswers("Manager's answers", res.managerAnswers)}
    </section>
  );
}

function renderAnswers(title: string, answers: Record<string, string> | null) {
  if (!answers || !Object.keys(answers).length) return null;
  return (
    <details className="rounded-lg bg-gray-50 p-3 text-sm">
      <summary className="cursor-pointer font-medium text-gray-700">{title}</summary>
      <dl className="mt-2 space-y-2">
        {Object.entries(answers).map(([k, v]) => <div key={k}><dt className="text-xs text-gray-500">{k === "pip" ? "Performance-improvement plan to be considered" : k.replace(/_/g, " ")}</dt><dd className="whitespace-pre-wrap">{v}</dd></div>)}
      </dl>
    </details>
  );
}

const round1 = (n: number) => (Math.round(n * 10) / 10).toString();

function FallbackPanel({ d, run }: { d: ReviewDetail; run: Run }) {
  const [component, setComponent] = useState("PEER");
  const [reason, setReason] = useState("");
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="font-semibold text-gray-900">Approved fallbacks</h2>
      {d.fallbacks.length === 0 ? <p className="text-sm text-gray-500">None. Fallbacks are only used when a component can&apos;t be scored normally, and they&apos;re always shown on the review.</p> : (
        <ul className="space-y-1 text-sm">{d.fallbacks.map((f) => <li key={f.component}><b>{f.component}</b>: {f.reason} <span className="text-xs text-gray-400">({f.by}, {f.at.slice(0, 10)}{f.transferTo ? `; weight to ${Object.entries(f.transferTo).map(([k, v]) => `${k} ${Math.round((v ?? 0) * 100)}%`).join(", ")}` : ""})</span></li>)}</ul>
      )}
      {d.access.canApproveFallback && (
        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <select className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm" value={component} onChange={(e) => setComponent(e.target.value)}>
            <option value="PEER">Peers: too few responses</option>
            <option value="DIRECT_REPORT">Direct reports: too few responses</option>
            <option value="OBJECTIVE">Objectives: accept lower coverage</option>
            <option value="SELF">Waive self-reflection</option>
          </select>
          <input className="min-w-[16rem] flex-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm" placeholder="Reason (shown on the review)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" disabled={!reason.trim()} className={`${btn} bg-indigo-600 text-white`} onClick={() => window.confirm("Approve this fallback? It's recorded and shown on the review.") && run({ action: "approve_fallback", component, reason }, "Fallback approved.", () => setReason(""))}>Approve</button>
        </div>
      )}
    </section>
  );
}

function CalibrationPanel({ d, run }: { d: ReviewDetail; run: Run }) {
  const [score, setScore] = useState("");
  const [reason, setReason] = useState("");
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="font-semibold text-gray-900">Calibration</h2>
      <p className="text-xs text-gray-500">Calibration checks consistency across reviews. The calculated score is always kept; any adjustment needs a reason.</p>
      {d.calibrations.length > 0 && (
        <ul className="space-y-1 text-sm">{d.calibrations.map((c) => <li key={c.id}>{c.authorised_at.slice(0, 10)} · {c.by}: {display2(c.prior_score)} → <b>{display2(c.adjusted_score)}</b> · {c.reason}</li>)}</ul>
      )}
      {d.access.canCalibrate && (
        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <input type="number" min={1} max={5} step={0.01} className="w-32 rounded-lg border border-gray-200 px-2 py-1.5 text-sm" placeholder="Adjusted score" value={score} onChange={(e) => setScore(e.target.value)} />
          <input className="min-w-[16rem] flex-1 rounded-lg border border-gray-200 px-2 py-1.5 text-sm" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" disabled={!reason.trim()} className={`${btn} border border-gray-200`} onClick={() => run({ action: "calibrate", adjustedScore: null, reason }, "Recorded: no change.", () => setReason(""))}>No change</button>
          <button type="button" disabled={!reason.trim() || !score} className={`${btn} bg-indigo-600 text-white`} onClick={() => run({ action: "calibrate", adjustedScore: Number(score), reason }, "Calibrated score recorded.", () => { setReason(""); setScore(""); })}>Adjust</button>
        </div>
      )}
    </section>
  );
}

function MeetingPanel({ d, run }: { d: ReviewDetail; run: Run }) {
  const r = d.review;
  const [f, setF] = useState({ meetingDate: r.meeting_date ?? "", managerComments: r.manager_comments ?? "", agreedActions: r.agreed_actions ?? "", disagreements: r.disagreements ?? "", pip: r.pip_required === null ? "" : r.pip_required ? "yes" : "no" });
  const edit = d.access.canRecordMeeting;
  if (!edit) {
    return (
      <section className={`${card} space-y-2 p-4 text-sm`}>
        <h2 className="font-semibold text-gray-900">Review meeting</h2>
        <p className="text-gray-600">Held {r.meeting_date}{r.pip_required ? " · performance-improvement plan to be put in place" : ""}</p>
        {r.manager_comments && <p className="whitespace-pre-wrap"><b>Manager:</b> {r.manager_comments}</p>}
        {r.agreed_actions && <p className="whitespace-pre-wrap"><b>Agreed actions:</b> {r.agreed_actions}</p>}
        {r.disagreements && <p className="whitespace-pre-wrap"><b>Disagreements:</b> {r.disagreements}</p>}
      </section>
    );
  }
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="font-semibold text-gray-900">Record the review meeting</h2>
      <p className="text-xs text-gray-500">Recording the meeting releases the results to the employee for acknowledgement.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Meeting date<input type="date" className={input} value={f.meetingDate} onChange={(e) => setF({ ...f, meetingDate: e.target.value })} /></label>
        <div className="text-sm">Performance-improvement plan needed?
          <div className="mt-1 flex gap-4">{["no", "yes"].map((v) => <label key={v} className="flex items-center gap-1.5"><input type="radio" checked={f.pip === v} onChange={() => setF({ ...f, pip: v })} />{v === "yes" ? "Yes" : "No"}</label>)}</div>
        </div>
        <label className="text-sm sm:col-span-2">Manager comments<textarea className={input} rows={3} value={f.managerComments} onChange={(e) => setF({ ...f, managerComments: e.target.value })} /></label>
        <label className="text-sm">Agreed actions<textarea className={input} rows={3} value={f.agreedActions} onChange={(e) => setF({ ...f, agreedActions: e.target.value })} /></label>
        <label className="text-sm">Points of disagreement<textarea className={input} rows={3} value={f.disagreements} onChange={(e) => setF({ ...f, disagreements: e.target.value })} /></label>
      </div>
      <button type="button" className={`${btn} bg-indigo-600 text-white`} onClick={() => run({ action: "record_meeting", meetingDate: f.meetingDate, managerComments: f.managerComments, agreedActions: f.agreedActions, disagreements: f.disagreements, pipRequired: f.pip === "" ? undefined : f.pip === "yes" }, "Meeting recorded. The employee has been asked to acknowledge the review.")}>
        Record meeting and release
      </button>
    </section>
  );
}

const EMPTY_GOAL = { title: "", category: "", business_purpose: "", measure: "", baseline: "", target: "", weight: "", start_date: "", due_date: "", evidence_source: "", support_required: "" };

function GoalsPanel({ d, reviewId, onMsg }: { d: ReviewDetail; reviewId: string; onMsg: (m: { text: string; tone: "ok" | "err" }) => void }) {
  const { create, act } = useGoalActions();
  const [g, setG] = useState(EMPTY_GOAL);
  const [show, setShow] = useState(false);
  const a = d.access;
  const managerish = a.isManager || a.isAdmin;
  const closed = d.review.status === "FINALISED" || d.review.status === "LOCKED";
  const err = (e: Error) => onMsg({ text: e instanceof ApiError && Array.isArray(e.body.errors) ? (e.body.errors as string[]).join(" ") : e.message, tone: "err" });
  const ok = (text: string) => (x: { warnings?: string[] }) => onMsg({ text: x.warnings?.length ? `${text} ${x.warnings.join(" ")}` : text, tone: "ok" });

  const verify = (goal: GoalRecord) => {
    const outcome = window.prompt("Outcome: ACHIEVED, PARTIALLY_ACHIEVED, NOT_ACHIEVED or CANCELLED", goal.status === "IN_PROGRESS" || goal.status === "APPROVED" ? "ACHIEVED" : goal.status);
    if (!outcome) return;
    const pct = outcome.toUpperCase() === "CANCELLED" ? null : window.prompt("Share of the target achieved (%)", goal.completion_percentage?.toString() ?? "100");
    const evidence = outcome.toUpperCase() === "CANCELLED" ? "" : window.prompt("Evidence reference (where the result can be checked)", goal.evidence_reference ?? "") ?? "";
    const variance = pct !== null && Number(pct) < 100 ? window.prompt("Reason for the variance from target", goal.variance_reason ?? "") ?? "" : goal.variance_reason ?? "";
    act.mutate({ id: goal.id, action: "verify", outcome: outcome.toUpperCase(), completionPercentage: pct, evidenceReference: evidence, varianceReason: variance }, { onSuccess: ok("Goal verified."), onError: err });
  };
  const result = (goal: GoalRecord) => {
    const actualResult = window.prompt("What was achieved?", goal.actual_result ?? "");
    if (actualResult === null) return;
    const evidenceReference = window.prompt("Evidence reference", goal.evidence_reference ?? "") ?? "";
    act.mutate({ id: goal.id, action: "result", actualResult, evidenceReference }, { onSuccess: ok("Result recorded."), onError: err });
  };

  const goalRow = (goal: GoalRecord, scored: boolean) => (
    <li key={goal.id} className="rounded-lg border border-gray-100 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 font-medium text-gray-900">{goal.title}</span>
        <StatusPill s={goal.status.replace(/_/g, " ").toLowerCase()} tone={goal.verified ? "green" : goal.status === "DRAFT" ? "gray" : "indigo"} />
        {scored && (goal.verified ? <span className="flex items-center gap-1 text-xs text-green-700"><Check className="h-3 w-3" /> verified {goal.completion_percentage !== null ? `${goal.completion_percentage}%` : ""}</span> : <span className="text-xs text-amber-600">not verified, doesn&apos;t score yet</span>)}
      </div>
      <p className="text-xs text-gray-500">{[goal.measure && `Measure: ${goal.measure}`, goal.target && `Target: ${goal.target}`, goal.due_date && `Due ${goal.due_date}`, goal.weight !== null && `Weight ${goal.weight}`].filter(Boolean).join(" · ")}</p>
      {goal.actual_result && <p className="text-xs text-gray-600">Result: {goal.actual_result}{goal.evidence_reference ? ` (evidence: ${goal.evidence_reference})` : ""}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {goal.status === "DRAFT" && managerish && !closed && <button type="button" className={`${btn} border border-gray-200 py-1 text-xs`} onClick={() => act.mutate({ id: goal.id, action: "approve" }, { onSuccess: ok("Goal approved."), onError: err })}>Approve</button>}
        {goal.status === "DRAFT" && !closed && <button type="button" className={`${btn} py-1 text-xs text-red-600`} onClick={() => window.confirm("Delete this draft goal?") && act.mutate({ id: goal.id, action: "delete" }, { onSuccess: ok("Deleted."), onError: err })}>Delete</button>}
        {scored && !goal.verified && goal.status !== "DRAFT" && (a.isEmployee || managerish) && <button type="button" className={`${btn} border border-gray-200 py-1 text-xs`} onClick={() => result(goal)}>Record result</button>}
        {scored && !goal.verified && goal.status !== "DRAFT" && managerish && !closed && <button type="button" className={`${btn} bg-indigo-600 py-1 text-xs text-white`} onClick={() => verify(goal)}>Verify</button>}
      </div>
    </li>
  );

  const growth = d.results?.score.objective.growth ?? [];
  return (
    <section className={`${card} space-y-4 p-4`}>
      <div>
        <h2 className="font-semibold text-gray-900">Goals this period</h2>
        <p className="text-xs text-gray-500">Goals due in this period. Only verified results count (10% of the score).</p>
        {d.goals.inScope.length ? <ul className="mt-2 space-y-2">{d.goals.inScope.map((x) => goalRow(x, true))}</ul> : <p className="mt-2 text-sm text-gray-500">No goals were due in this period.</p>}
      </div>
      <div className="border-t border-gray-100 pt-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-gray-900">Goals for the next period</h2>
          {!closed && (managerish || a.isEmployee) && <button type="button" className={`${btn} border border-gray-200`} onClick={() => setShow((v) => !v)}>Add goal</button>}
        </div>
        {show && (
          <div className="mt-3 grid gap-2 rounded-lg bg-gray-50 p-3 sm:grid-cols-2">
            <label className="text-sm sm:col-span-2">Goal<input className={input} value={g.title} onChange={(e) => setG({ ...g, title: e.target.value })} /></label>
            <label className="text-sm">Category<select className={input} value={g.category} onChange={(e) => setG({ ...g, category: e.target.value })}><option value="">Choose…</option>{growth.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select></label>
            <label className="text-sm">Weight (%)<input type="number" className={input} value={g.weight} onChange={(e) => setG({ ...g, weight: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Business purpose<input className={input} value={g.business_purpose} onChange={(e) => setG({ ...g, business_purpose: e.target.value })} /></label>
            <label className="text-sm">Measure<input className={input} value={g.measure} onChange={(e) => setG({ ...g, measure: e.target.value })} /></label>
            <label className="text-sm">Target<input className={input} value={g.target} onChange={(e) => setG({ ...g, target: e.target.value })} /></label>
            <label className="text-sm">Baseline<input className={input} value={g.baseline} onChange={(e) => setG({ ...g, baseline: e.target.value })} /></label>
            <label className="text-sm">Evidence source<input className={input} value={g.evidence_source} onChange={(e) => setG({ ...g, evidence_source: e.target.value })} /></label>
            <label className="text-sm">Start<input type="date" className={input} value={g.start_date} onChange={(e) => setG({ ...g, start_date: e.target.value })} /></label>
            <label className="text-sm">Due<input type="date" className={input} value={g.due_date} onChange={(e) => setG({ ...g, due_date: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Support required<input className={input} value={g.support_required} onChange={(e) => setG({ ...g, support_required: e.target.value })} /></label>
            <div className="sm:col-span-2"><button type="button" disabled={create.isPending} className={`${btn} bg-indigo-600 text-white`} onClick={() => create.mutate({ ...g, reviewId }, { onSuccess: (x) => { ok("Goal added as a draft for approval.")(x); setG(EMPTY_GOAL); setShow(false); }, onError: err })}>Save draft goal</button></div>
          </div>
        )}
        {d.goals.next.length ? <ul className="mt-2 space-y-2">{d.goals.next.map((x) => goalRow(x, false))}</ul> : !show && <p className="mt-2 text-sm text-gray-500">No goals agreed yet.</p>}
      </div>
    </section>
  );
}

function SignoffPanel({ d, run }: { d: ReviewDetail; run: Run }) {
  const r = d.review;
  const a = d.access;
  const [response, setResponse] = useState(r.employee_response ?? "");
  const [comments, setComments] = useState(r.employee_comments ?? "");
  const current = d.signoffs.filter((s) => s.review_version === r.version);
  const acknowledged = current.some((s) => s.action === "EMPLOYEE_ACKNOWLEDGED");
  const managerApproved = current.some((s) => s.action === "MANAGER_APPROVED");
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="font-semibold text-gray-900">Sign-off</h2>
      {d.signoffs.length > 0 ? (
        <ul className="space-y-1 text-sm">{d.signoffs.map((s) => <li key={s.id}>{s.created_at.slice(0, 10)} · <b>{SIGNOFF_LABEL[s.action]}</b> by {s.by} (v{s.review_version}){s.statement && s.action !== "EMPLOYEE_ACKNOWLEDGED" ? `: ${s.statement}` : ""}{s.response ? <span className="block pl-4 text-gray-600">Response: {s.response}</span> : null}</li>)}</ul>
      ) : <p className="text-sm text-gray-500">No sign-offs yet.</p>}

      {a.isEmployee && !["FINALISED", "LOCKED"].includes(r.status) && !a.canAcknowledge && (
        <div className="border-t border-gray-100 pt-3">
          <label className="text-sm">Your comments (shared with your manager)<textarea className={input} rows={2} value={comments} onChange={(e) => setComments(e.target.value)} /></label>
          <button type="button" className={`${btn} mt-2 border border-gray-200`} onClick={() => run({ action: "employee_comments", comments }, "Comments saved.")}>Save comments</button>
        </div>
      )}

      {a.canAcknowledge && !acknowledged && (
        <div className="space-y-2 border-t border-gray-100 pt-3">
          <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{d.acknowledgementText}</p>
          <label className="block text-sm">Your comments on the review (optional)<textarea className={input} rows={2} value={comments} onChange={(e) => setComments(e.target.value)} /></label>
          <label className="block text-sm">Your response, including anything you disagree with (optional)<textarea className={input} rows={3} value={response} onChange={(e) => setResponse(e.target.value)} /></label>
          <button type="button" className={`${btn} bg-indigo-600 text-white`} onClick={() => run({ action: "acknowledge", response, comments }, "Thank you. Your acknowledgement is recorded.")}>Acknowledge</button>
        </div>
      )}

      {a.canApprove && (a.isManager || a.isAdmin) && (!managerApproved || a.isAdmin) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          {!acknowledged && <p className="w-full text-xs text-amber-700">The employee hasn&apos;t acknowledged yet.{a.isAdmin ? " As an administrator you can approve with a reason." : ""}</p>}
          <button type="button" disabled={!acknowledged && !a.isAdmin} className={`${btn} bg-green-600 text-white`} onClick={() => {
            const reason = !acknowledged ? window.prompt("Reason for approving without the employee's acknowledgement:") : "";
            if (!acknowledged && !reason?.trim()) return;
            run({ action: "approve", reason: reason ?? "" }, managerApproved ? "Approved and finalised." : "Approved.");
          }}><Check className="h-4 w-4" /> {managerApproved ? "CEO / HR approve" : "Approve"}</button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {a.canLock && <button type="button" className={`${btn} border border-gray-200`} onClick={() => window.confirm("Lock this review? It can only be changed again by reopening it with a reason.") && run({ action: "lock" }, "Review locked.")}><Lock className="h-4 w-4" /> Lock</button>}
        {a.canReopen && <button type="button" className={`${btn} border border-gray-200`} onClick={() => { const reason = window.prompt("Reason for reopening (kept on record):"); if (reason?.trim()) run({ action: "reopen", reason }, "Review reopened as a new version."); }}><RotateCcw className="h-4 w-4" /> Reopen</button>}
      </div>
    </section>
  );
}
