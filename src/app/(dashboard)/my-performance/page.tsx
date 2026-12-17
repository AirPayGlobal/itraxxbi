"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Gauge, Loader2, Settings2, Users } from "lucide-react";
import { useExclusion, useLivePerformance, usePerfPeople } from "@/lib/hooks/use-performance";
import { Scorecard, type FactActions } from "@/components/performance/scorecard";
import { TaskDetail } from "@/components/work/task-detail";
import { EXCLUSION_REASONS } from "@/lib/performance/defaults";
import { ORG_UTC_OFFSET_MS } from "@/lib/work";
import type { PerformanceFact } from "@/lib/performance/metrics";

/** Today's date in the organisation's time zone (Africa/Windhoek). */
function orgToday(): Date {
  const d = new Date(Date.now() + ORG_UTC_OFFSET_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
const ymd = (d: Date) => d.toISOString().slice(0, 10);

function presets() {
  const today = orgToday();
  const y = today.getUTCFullYear();
  const q = Math.floor(today.getUTCMonth() / 3);
  const qStart = new Date(Date.UTC(y, q * 3, 1));
  const qEnd = new Date(Date.UTC(y, q * 3 + 3, 0));
  const pqStart = new Date(Date.UTC(y, q * 3 - 3, 1));
  const pqEnd = new Date(Date.UTC(y, q * 3, 0));
  const last12 = new Date(Date.UTC(y - 1, today.getUTCMonth(), today.getUTCDate() + 1));
  return [
    { key: "quarter", label: "This quarter", from: ymd(qStart), to: ymd(qEnd) },
    { key: "last_quarter", label: "Last quarter", from: ymd(pqStart), to: ymd(pqEnd) },
    { key: "ytd", label: "Year to date", from: `${y}-01-01`, to: ymd(today) },
    { key: "12m", label: "Last 12 months", from: ymd(last12), to: ymd(today) },
  ];
}

export default function MyPerformancePage() {
  const router = useRouter();
  const [periods] = useState(presets);
  const [periodKey, setPeriodKey] = useState("quarter");
  const [custom, setCustom] = useState({ from: periods[0].from, to: periods[0].to });
  const period = periodKey === "custom" ? custom : periods.find((p) => p.key === periodKey)!;
  const [personId, setPersonId] = useState<string | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);

  const peopleQ = usePerfPeople();
  const me = peopleQ.data?.viewer;
  const people = peopleQ.data?.people ?? [];
  const subjectId = personId ?? me?.id ?? null;
  const live = useLivePerformance(subjectId, period.from, period.to);
  const exclusion = useExclusion();
  const isManager = me?.role === "ADMIN" || me?.role === "MANAGER";
  const viewingOther = !!me && subjectId !== me.id;

  const actions: FactActions = {
    // Managers approve exclusions for their reports' items, never their own.
    canExclude: isManager && viewingOther,
    onOpen: (f: PerformanceFact) => {
      if (f.sourceType === "task") setOpenTaskId(f.sourceId);
      else if (f.sourceType === "ticket") router.push(`/tickets?ticket=${f.sourceId}`);
      else if (f.sourceType === "job") router.push("/jobcards");
      else router.push("/inspections");
    },
    onExclude: (f) => {
      const codes = Object.entries(EXCLUSION_REASONS);
      const pick = window.prompt(
        `Exclude "${f.label}" from KPI calculations.\n\nReason (enter the number):\n${codes.map(([, v], i) => `${i + 1}. ${v}`).join("\n")}`,
      );
      const idx = Number(pick) - 1;
      if (!pick || !codes[idx]) return;
      const note = window.prompt("Explain why this item shouldn't count (kept on record):");
      if (!note?.trim()) return;
      exclusion.mutate(
        { sourceType: f.sourceType, sourceId: f.sourceId, reasonCode: codes[idx][0], note },
        { onError: (e) => window.alert((e as Error).message) },
      );
    },
    onRevoke: (f) => {
      const reason = window.prompt(`Revoke the exclusion of "${f.label}"? Give a reason:`);
      if (!reason?.trim()) return;
      exclusion.mutate({ revoke: true, sourceType: f.sourceType, sourceId: f.sourceId, reason }, { onError: (e) => window.alert((e as Error).message) });
    },
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Gauge className="h-6 w-6 text-indigo-600" /> My Performance</h1>
          <p className="mt-1 text-sm text-gray-500">
            A live view of your objective performance, calculated from your tasks, tickets and jobs. It isn&apos;t a ranking and doesn&apos;t replace your review conversation.
          </p>
        </div>
        {me?.role === "ADMIN" && (
          <Link href="/performance-settings" className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
            <Settings2 className="h-4 w-4" /> Templates and people
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        {people.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-gray-600">
            <Users className="h-4 w-4" />
            <select
              className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm"
              value={subjectId ?? ""}
              onChange={(e) => setPersonId(e.target.value)}
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>{p.id === me?.id ? `${p.name} (me)` : p.name}</option>
              ))}
            </select>
          </label>
        )}
        <div className="flex flex-wrap gap-1">
          {[...periods, { key: "custom", label: "Custom" }].map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPeriodKey(p.key)}
              className={`rounded-lg px-3 py-1.5 text-sm ${periodKey === p.key ? "bg-indigo-600 text-white" : "text-gray-600 hover:bg-gray-100"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {periodKey === "custom" && (
          <span className="flex items-center gap-1 text-sm">
            <input type="date" className="rounded-lg border border-gray-200 px-2 py-1" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <span className="text-gray-400">to</span>
            <input type="date" className="rounded-lg border border-gray-200 px-2 py-1" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </span>
        )}
        <span className="ml-auto text-xs text-gray-400">{period.from} – {period.to} · Africa/Windhoek</span>
      </div>

      {peopleQ.error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(peopleQ.error as Error).message}</p>
      ) : live.isLoading || peopleQ.isLoading ? (
        <div className="flex items-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Calculating…</div>
      ) : live.error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{(live.error as Error).message}</p>
      ) : live.data ? (
        <>
          {viewingOther && (
            <p className="rounded-lg bg-indigo-50 px-3 py-2 text-xs text-indigo-800">
              You&apos;re viewing {live.data.subject.name}&apos;s live data as their manager. Use it for coaching and to spot blockers, not to compare people.
            </p>
          )}
          {live.data.config.defaulted.length > 0 && me?.role === "ADMIN" && (
            <p className="rounded-lg bg-gray-100 px-3 py-2 text-xs text-gray-600">
              Using the default {live.data.config.defaulted.join(" and ")} for this person. Set it under Templates and people.
            </p>
          )}
          <Scorecard result={live.data} actions={actions} />
        </>
      ) : null}

      {openTaskId && (
        <TaskDetail taskId={openTaskId} onClose={() => setOpenTaskId(null)} onEdit={() => router.push("/tasks")} onOpen={(type, id) => type === "ticket" ? router.push(`/tickets?ticket=${id}`) : setOpenTaskId(id)} />
      )}
    </div>
  );
}
