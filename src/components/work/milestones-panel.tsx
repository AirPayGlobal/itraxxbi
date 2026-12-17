"use client";

import { useState } from "react";
import { CheckCircle2, Flag, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { useDeleteMilestone, useMilestones, useSaveMilestone, useStaff } from "@/lib/hooks/use-work";
import { endOfDueDay } from "@/lib/work";
import { useNow } from "./sla-badge";
import type { MilestoneStatus, ProjectMilestoneRow } from "@/lib/supabase/database.types";

const STATUS: Record<MilestoneStatus, { label: string; color: string }> = {
  PLANNED: { label: "Planned", color: "bg-gray-100 text-gray-700" },
  IN_PROGRESS: { label: "In progress", color: "bg-blue-100 text-blue-700" },
  SUBMITTED: { label: "Submitted", color: "bg-yellow-100 text-yellow-800" },
  ACCEPTED: { label: "Accepted", color: "bg-green-100 text-green-700" },
  CANCELLED: { label: "Cancelled", color: "bg-red-100 text-red-700" },
};

const input =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";

type Draft = Partial<ProjectMilestoneRow> & { title: string };

function MilestoneForm({ projectId, initial, onDone }: { projectId: string; initial?: ProjectMilestoneRow; onDone: () => void }) {
  const save = useSaveMilestone();
  const { data: staff = [] } = useStaff();
  const [f, setF] = useState<Draft>(
    initial ?? { title: "", acceptance_criteria: "", owner_id: null, weight: 1, due_date: null, status: "PLANNED" },
  );
  return (
    <form
      className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!f.title.trim()) return;
        await save.mutateAsync({
          id: initial?.id,
          project_id: projectId,
          title: f.title.trim(),
          description: f.description ?? null,
          acceptance_criteria: f.acceptance_criteria?.trim() || null,
          owner_id: f.owner_id || null,
          weight: Number(f.weight) > 0 ? Number(f.weight) : 1,
          due_date: f.due_date || null,
          status: (f.status as MilestoneStatus) ?? "PLANNED",
        });
        onDone();
      }}
    >
      <input className={input} placeholder="Milestone / deliverable" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />
      <div className="grid grid-cols-3 gap-2">
        <select className={input} value={f.owner_id ?? ""} onChange={(e) => setF({ ...f, owner_id: e.target.value || null })}>
          <option value="">No owner</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <input type="date" className={input} value={f.due_date ?? ""} onChange={(e) => setF({ ...f, due_date: e.target.value || null })} />
        <input type="number" min="0.1" step="0.1" className={input} title="Weight in project progress" value={f.weight ?? 1} onChange={(e) => setF({ ...f, weight: Number(e.target.value) })} />
      </div>
      <textarea className={input} rows={2} placeholder="Acceptance criteria" value={f.acceptance_criteria ?? ""} onChange={(e) => setF({ ...f, acceptance_criteria: e.target.value })} />
      {initial?.original_due_date && initial.due_date && initial.original_due_date !== f.due_date && (
        <p className="text-xs text-gray-500">Baseline deadline: {formatDate(initial.original_due_date)} (kept in the history)</p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-lg px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-100">Cancel</button>
        <button type="submit" disabled={save.isPending || !f.title.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50">
          {save.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
          Save milestone
        </button>
      </div>
    </form>
  );
}

/** Milestones with acceptance criteria, baseline deadlines and weights; progress rolls up from accepted weight. */
export function MilestonesPanel({ projectId }: { projectId: string }) {
  const { data: milestones = [], isLoading } = useMilestones(projectId);
  const { data: staff = [] } = useStaff();
  const save = useSaveMilestone();
  const del = useDeleteMilestone();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const now = useNow();

  const setStatus = (m: ProjectMilestoneRow, status: MilestoneStatus) =>
    save.mutate({ id: m.id, project_id: m.project_id, title: m.title, status });

  return (
    <div className="mb-5">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
          <Flag className="h-4 w-4" /> Milestones
        </h4>
        {editing === null && (
          <button onClick={() => setEditing("new")} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
            <Plus className="h-3 w-3" /> Add milestone
          </button>
        )}
        {editing !== null && (
          <button onClick={() => setEditing(null)} className="rounded p-1 text-gray-400 hover:bg-gray-100"><X className="h-4 w-4" /></button>
        )}
      </div>
      {editing === "new" && <MilestoneForm projectId={projectId} onDone={() => setEditing(null)} />}
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
      ) : milestones.length === 0 ? (
        editing === null && <p className="text-xs text-gray-400">No milestones yet. Add deliverables with acceptance criteria to track weighted progress.</p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {milestones.map((m) =>
            editing === m.id ? (
              <li key={m.id} className="p-2"><MilestoneForm projectId={projectId} initial={m} onDone={() => setEditing(null)} /></li>
            ) : (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">{m.title}</p>
                  <p className="text-xs text-gray-500">
                    {m.owner_id ? staff.find((s) => s.id === m.owner_id)?.name ?? "—" : "No owner"}
                    {m.due_date && (
                      <span className={cn(m.status !== "ACCEPTED" && m.status !== "CANCELLED" && endOfDueDay(m.due_date) < now && "font-medium text-red-600")}>
                        {" · due "}{formatDate(m.due_date)}
                      </span>
                    )}
                    {m.original_due_date && m.due_date && m.original_due_date !== m.due_date && ` (originally ${formatDate(m.original_due_date)})`}
                    {` · weight ${m.weight}`}
                  </p>
                  {m.acceptance_criteria && <p className="mt-0.5 line-clamp-2 text-xs text-gray-500">Acceptance: {m.acceptance_criteria}</p>}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[m.status].color)}>{STATUS[m.status].label}</span>
                  {m.status === "PLANNED" && <button onClick={() => setStatus(m, "IN_PROGRESS")} className="rounded border border-gray-300 px-2 py-0.5 text-[11px] hover:bg-gray-50">Start</button>}
                  {m.status === "IN_PROGRESS" && <button onClick={() => setStatus(m, "SUBMITTED")} className="rounded border border-gray-300 px-2 py-0.5 text-[11px] hover:bg-gray-50">Submit</button>}
                  {m.status === "SUBMITTED" && (
                    <>
                      <button onClick={() => setStatus(m, "ACCEPTED")} className="inline-flex items-center gap-1 rounded bg-green-600 px-2 py-0.5 text-[11px] text-white hover:bg-green-700"><CheckCircle2 className="h-3 w-3" />Accept</button>
                      <button onClick={() => setStatus(m, "IN_PROGRESS")} className="rounded border border-gray-300 px-2 py-0.5 text-[11px] hover:bg-gray-50">Rework</button>
                    </>
                  )}
                  <button onClick={() => setEditing(m.id)} className="rounded p-1 text-gray-400 hover:bg-gray-100" aria-label="Edit milestone"><Pencil className="h-3.5 w-3.5" /></button>
                  <button onClick={() => window.confirm(`Delete milestone "${m.title}"?`) && del.mutate(m.id)} className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete milestone"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
