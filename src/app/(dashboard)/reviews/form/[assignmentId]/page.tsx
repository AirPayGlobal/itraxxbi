"use client";

import { use, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, ShieldCheck } from "lucide-react";
import { useReviewForm, useSaveReviewForm, ApiError, type ReviewForm } from "@/lib/hooks/use-reviews";
import { REL_LABEL, btn, card, input } from "@/components/performance/review-ui";
import type { RatingEntry } from "@/lib/performance/types";

export default function ReviewFormPage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const { assignmentId } = use(params);
  const q = useReviewForm(assignmentId);
  if (q.isLoading) return <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>;
  if (q.error || !q.data) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(q.error as Error)?.message ?? "Not found."}</p>;
  // Keyed so the draft state initialises from the saved response once.
  return <FormBody key={q.data.assignment.id + q.data.assignment.status} id={assignmentId} f={q.data} />;
}

function FormBody({ id, f }: { id: string; f: ReviewForm }) {
  const save = useSaveReviewForm(id);
  const [ratings, setRatings] = useState<Record<string, RatingEntry>>(f.assignment.ratings ?? {});
  const [objective, setObjective] = useState<Record<string, RatingEntry>>(f.assignment.objective_ratings ?? {});
  const [answers, setAnswers] = useState<Record<string, string>>(f.assignment.answers ?? {});
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const rel = f.assignment.relationship;
  const ro = !f.editable;
  const isSelf = rel === "SELF";
  const subject = isSelf ? "you" : f.review.employeeName;

  const submit = (final: boolean) => {
    if (final && !window.confirm("Submit your response? You can't change it afterwards.")) return;
    setErrors([]);
    save.mutate({ submit: final, ratings, objectiveRatings: objective, answers }, {
      onSuccess: (r) => { setWarnings(r.warnings ?? []); setSaved(final ? "Submitted. Thank you." : "Draft saved."); },
      onError: (e) => { setErrors((e instanceof ApiError && Array.isArray(e.body.errors) ? e.body.errors : [e.message]) as string[]); setSaved(null); },
    });
  };

  const ratingRow = (key: string, entry: RatingEntry | undefined, set: (e: RatingEntry) => void, anchors?: string[], allowNA = true) => (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={ro} title={anchors?.[n - 1] ?? f.ratingMeanings[n]}
            onClick={() => set({ ...entry, rating: n })}
            className={`rounded-lg border px-3 py-1.5 text-sm ${entry?.rating === n ? "border-indigo-600 bg-indigo-600 text-white" : "border-gray-200 hover:bg-gray-50"} disabled:cursor-not-allowed`}>
            {n}
          </button>
        ))}
        {allowNA && (
          <button type="button" disabled={ro} onClick={() => set({ ...entry, rating: null })}
            className={`rounded-lg border px-3 py-1.5 text-sm ${entry && entry.rating === null ? "border-gray-700 bg-gray-700 text-white" : "border-gray-200 hover:bg-gray-50"}`}>
            N/A
          </button>
        )}
        {entry?.rating ? <span className="self-center text-xs text-gray-500">{f.ratingLabels[entry.rating]}</span> : null}
      </div>
      {entry?.rating && anchors ? <p className="text-xs italic text-gray-500">{anchors[entry.rating - 1]}</p> : null}
      <textarea className={input} rows={2} disabled={ro} id={`c-${key}`}
        placeholder={entry?.rating && f.evidenceRequiredRatings.includes(entry.rating) ? "Required: a specific example of what you observed" : "Example or comment (observable behaviour or outcomes)"}
        value={entry?.comment ?? ""} onChange={(e) => set({ rating: entry?.rating ?? null, comment: e.target.value })} />
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/reviews" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="h-4 w-4" /> Reviews</Link>
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{isSelf ? "Your self-reflection" : `${REL_LABEL[rel]}: ${f.review.employeeName}`}</h1>
        <p className="mt-1 text-sm text-gray-500">{f.cycle?.name} · {f.review.period.from} – {f.review.period.to}{f.cycle?.due_date ? ` · due ${f.cycle.due_date}` : ""}</p>
      </div>

      {f.anonymous && (
        <p className="flex gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800"><ShieldCheck className="h-5 w-5 shrink-0" />
          Your answers are anonymous. They are combined with others and shown only when at least {f.anonymityThreshold} people respond. Your name is never shown next to your answers. Avoid details that would identify you.
        </p>
      )}
      {isSelf && <p className="rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-800">Your self-reflection prepares the review conversation. It is shared with your manager and isn&apos;t part of your score.</p>}
      {rel === "MANAGER" && <p className="rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-800">Your assessment is identified and counts for 25% of the score. Base each rating on the whole period, not recent events, and give examples for ratings of {f.evidenceRequiredRatings.join(" or ")}.</p>}
      {ro && <p className="rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-700">{f.assignment.status === "SUBMITTED" ? `Submitted ${f.assignment.submitted_at?.slice(0, 10) ?? ""}. Responses can't be changed after submission.` : "This review isn't accepting responses right now."}</p>}

      <section className={`${card} space-y-5 p-4`}>
        <h2 className="font-semibold text-gray-900">How did {subject} do?</h2>
        <p className="text-xs text-gray-500">1 Does not meet · 2 Partially meets · 3 Meets · 4 Exceeds · 5 Exceptional. Hover a number for what it means. Use N/A when you didn&apos;t see enough to judge.</p>
        {f.competencies.map((c) => (
          <div key={c.key} className="space-y-1 border-t border-gray-100 pt-4 first:border-0 first:pt-0">
            <p className="font-medium text-gray-900">{c.name}</p>
            <p className="text-sm text-gray-500">{c.definition}</p>
            {ratingRow(c.key, ratings[c.key], (e) => setRatings({ ...ratings, [c.key]: e }), c.anchors)}
          </div>
        ))}
      </section>

      {f.objectiveItems.length > 0 && (
        <section className={`${card} space-y-4 p-4`}>
          <h2 className="font-semibold text-gray-900">Objective measures you rate</h2>
          <p className="text-xs text-gray-500">These measures aren&apos;t tracked in the platform. Rate them from evidence and say where the evidence is.</p>
          {f.objectiveItems.map((o) => (
            <div key={o.key} className="space-y-1">
              <p className="font-medium text-gray-900">{o.name}</p>
              <p className="text-sm text-gray-500">{o.definition}</p>
              {ratingRow(o.key, objective[o.key], (e) => setObjective({ ...objective, [o.key]: e }), undefined, false)}
            </div>
          ))}
        </section>
      )}

      {(f.questions.length > 0 || f.pipQuestion) && (
        <section className={`${card} space-y-4 p-4`}>
          <h2 className="font-semibold text-gray-900">Questions</h2>
          {f.questions.map((qq) => (
            <label key={qq.key} className="block text-sm">
              <span className="font-medium text-gray-800">{qq.text}</span>
              <textarea className={`${input} mt-1`} rows={3} disabled={ro} value={answers[qq.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [qq.key]: e.target.value })} />
            </label>
          ))}
          {f.pipQuestion && (
            <div className="text-sm">
              <p className="font-medium text-gray-800">Should a performance-improvement plan be considered?</p>
              <div className="mt-1 flex gap-4">
                {["no", "yes"].map((v) => (
                  <label key={v} className="flex items-center gap-1.5"><input type="radio" disabled={ro} checked={answers.pip === v} onChange={() => setAnswers({ ...answers, pip: v })} /> {v === "yes" ? "Yes" : "No"}</label>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {errors.length > 0 && <ul className="list-disc space-y-1 rounded-lg border border-red-200 bg-red-50 py-2 pl-8 pr-3 text-sm text-red-700">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      {warnings.length > 0 && <ul className="list-disc space-y-1 rounded-lg border border-amber-200 bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-800">{warnings.map((e) => <li key={e}>{e}</li>)}</ul>}
      {saved && <p className="text-sm text-green-700">{saved}</p>}

      {!ro && (
        <div className="flex gap-2 pb-10">
          <button type="button" disabled={save.isPending} onClick={() => submit(false)} className={`${btn} border border-gray-200 bg-white`}>Save draft</button>
          <button type="button" disabled={save.isPending} onClick={() => submit(true)} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Submit</button>
        </div>
      )}
    </div>
  );
}
