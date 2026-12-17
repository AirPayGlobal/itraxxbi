"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  CheckCircle2,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { useTask, useUpdateTask, useDeleteTask, useProjectsLite, type Task } from "@/lib/hooks/use-tasks";
import { useStaff } from "@/lib/hooks/use-work";
import { useAuth } from "@/components/providers/session-provider";
import { DEADLINE_COLORS, DEADLINE_LABELS, deadlineState, taskStatusColor, taskStatusLabel } from "@/lib/work";
import type { TaskStatus, WorkItemType } from "@/lib/supabase/database.types";
import { LinkedWorkPanel } from "./linked-work-panel";
import { ActivityTimeline } from "./activity-timeline";

const input =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";

type Prompt =
  | { kind: "block" }
  | { kind: "cancel" }
  | { kind: "deadline" }
  | null;

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-gray-50 p-3">
      <p className="mb-0.5 text-xs font-medium text-gray-500">{label}</p>
      <div className="text-sm font-medium text-gray-800">{children}</div>
    </div>
  );
}

/** Task drawer with lifecycle actions, linked tickets/tasks and the full activity history. */
export function TaskDetail({
  taskId,
  onClose,
  onEdit,
  onOpen,
}: {
  taskId: string;
  onClose: () => void;
  onEdit?: (task: Task) => void;
  onOpen?: (type: WorkItemType, id: string) => void;
}) {
  const { data: task, isLoading } = useTask(taskId);
  const { profile: me } = useAuth();
  const { data: staff = [] } = useStaff();
  const { data: projects = [] } = useProjectsLite();
  const update = useUpdateTask();
  const del = useDeleteTask();
  const [prompt, setPrompt] = useState<Prompt>(null);
  const [reason, setReason] = useState("");
  const [blockerType, setBlockerType] = useState<"INTERNAL" | "EXTERNAL">("INTERNAL");
  const [newDue, setNewDue] = useState("");

  const name = (id: string | null | undefined) => (id ? staff.find((s) => s.id === id)?.name ?? "—" : "Unassigned");

  if (isLoading || !task) {
    return (
      <Shell onClose={onClose}>
        <div className="flex justify-center p-10">
          {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-blue-500" /> : <p className="text-sm text-gray-500">This task no longer exists or you can&apos;t see it.</p>}
        </div>
      </Shell>
    );
  }

  const isManager = me?.role === "ADMIN" || me?.role === "MANAGER";
  const isAssignee = !!me && me.id === task.assignee_id;
  const isAssigner = !!me && me.id === task.created_by_id;
  const canAccept = isAssigner || isManager;
  const st = deadlineState(task);
  const baselineMoved = task.original_due_date && task.due_date && task.original_due_date.slice(0, 10) !== task.due_date.slice(0, 10);

  const set = async (status: TaskStatus, extra: Record<string, unknown> = {}) => {
    await update.mutateAsync({ id: task.id, status, ...extra });
    setPrompt(null);
    setReason("");
  };

  const actions: { key: string; label: string; icon: React.ElementType; onClick: () => void; tone?: "primary" | "green" | "danger" }[] = [];
  const s = task.status;
  if (s === "BACKLOG" || s === "TODO" || s === "REOPENED") actions.push({ key: "start", label: "Start", icon: Play, onClick: () => set("IN_PROGRESS") });
  if (s === "BACKLOG") actions.push({ key: "commit", label: "Commit (Ready)", icon: CheckCircle2, onClick: () => set("TODO") });
  if (!["DONE", "CANCELLED", "BLOCKED"].includes(s)) actions.push({ key: "block", label: "Blocked", icon: AlertTriangle, onClick: () => setPrompt({ kind: "block" }) });
  if (s === "BLOCKED") actions.push({ key: "unblock", label: "Unblock", icon: Play, onClick: () => set("IN_PROGRESS", { blocked_reason: null, blocker_type: null }) });
  if (["TODO", "IN_PROGRESS", "REOPENED"].includes(s)) {
    if (task.acceptance_required && !(canAccept && !isAssignee)) {
      actions.push({ key: "submit", label: "Submit for acceptance", icon: Send, onClick: () => set("REVIEW"), tone: "primary" });
    } else {
      actions.push({ key: "done", label: "Mark done", icon: CheckCircle2, onClick: () => set("DONE"), tone: "green" });
    }
  }
  if (s === "REVIEW" && canAccept) {
    actions.push({ key: "accept", label: "Accept", icon: ShieldCheck, onClick: () => set("DONE"), tone: "green" });
    actions.push({ key: "rework", label: "Return for rework", icon: Undo2, onClick: () => set("IN_PROGRESS") });
  }
  if (s === "DONE" || s === "CANCELLED") actions.push({ key: "reopen", label: "Reopen", icon: RotateCcw, onClick: () => set("REOPENED") });
  if (!["DONE", "CANCELLED"].includes(s)) actions.push({ key: "cancel", label: "Cancel task", icon: Ban, onClick: () => setPrompt({ kind: "cancel" }), tone: "danger" });

  return (
    <Shell onClose={onClose}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-200 bg-white px-6 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", taskStatusColor(task.status))}>{taskStatusLabel(task.status)}</span>
          <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">{task.priority.charAt(0) + task.priority.slice(1).toLowerCase()} priority</span>
          <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", DEADLINE_COLORS[st])}>{DEADLINE_LABELS[st]}</span>
          {task.acceptance_required && <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">Needs acceptance</span>}
          {(task.reopened_count ?? 0) > 0 && <span className="rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-medium text-purple-700">Reopened ×{task.reopened_count}</span>}
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-5 px-6 py-5">
        <div>
          <h2 className="text-lg font-bold text-gray-900">{task.title}</h2>
          <p className="mt-1 whitespace-pre-wrap text-sm text-gray-600">{task.description || "No description provided."}</p>
        </div>

        {task.status === "BLOCKED" && task.blocked_reason && (
          <div className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-800">
            <p className="font-medium">Blocked by an {task.blocker_type === "EXTERNAL" ? "external" : "internal"} dependency{task.blocked_since ? ` since ${formatDate(task.blocked_since)}` : ""}</p>
            <p className="mt-0.5">{task.blocked_reason}</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Info label="Owner">{name(task.assignee_id)}</Info>
          <Info label="Assigned by">{name(task.created_by_id)}</Info>
          <Info label="Project">{task.project_id ? projects.find((p) => p.id === task.project_id)?.name ?? "—" : "No project"}</Info>
          <Info label="Due">
            {task.due_date ? formatDate(task.due_date) : "—"}
            {baselineMoved && <span className="block text-xs font-normal text-gray-500">Originally {formatDate(task.original_due_date!)}</span>}
          </Info>
          {task.estimated_hours != null && <Info label="Estimate">{task.estimated_hours} h</Info>}
          {task.complexity != null && <Info label="Complexity">{task.complexity} / 5</Info>}
          {task.submitted_at && <Info label="Submitted">{formatDateTime(task.submitted_at)}</Info>}
          {task.completed_at && <Info label={task.acceptance_required ? "Accepted" : "Completed"}>{formatDateTime(task.accepted_at ?? task.completed_at)}{task.accepted_by_id && <span className="block text-xs font-normal text-gray-500">by {name(task.accepted_by_id)}</span>}</Info>}
          {task.status === "CANCELLED" && task.cancel_reason && <Info label="Cancelled because">{task.cancel_reason}</Info>}
        </div>

        {task.acceptance_criteria && (
          <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 px-4 py-3">
            <p className="text-xs font-medium text-indigo-700">Acceptance criteria</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-gray-700">{task.acceptance_criteria}</p>
          </div>
        )}

        {/* Lifecycle actions */}
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              disabled={update.isPending}
              onClick={a.onClick}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium shadow-sm disabled:opacity-50",
                a.tone === "primary" && "bg-blue-600 text-white hover:bg-blue-700",
                a.tone === "green" && "bg-green-600 text-white hover:bg-green-700",
                a.tone === "danger" && "border border-red-200 bg-white text-red-600 hover:bg-red-50",
                !a.tone && "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50",
              )}
            >
              <a.icon className="h-3.5 w-3.5" />
              {a.label}
            </button>
          ))}
          {!["DONE", "CANCELLED"].includes(s) && (
            <button type="button" onClick={() => { setNewDue(task.due_date?.slice(0, 10) ?? ""); setPrompt({ kind: "deadline" }); }} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50">
              <CalendarClock className="h-3.5 w-3.5" /> Change deadline
            </button>
          )}
        </div>

        {prompt && (
          <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
            {prompt.kind === "block" && (
              <>
                <p className="text-sm font-medium text-gray-800">What is blocking this task?</p>
                <select className={input} value={blockerType} onChange={(e) => setBlockerType(e.target.value as "INTERNAL" | "EXTERNAL")}>
                  <option value="INTERNAL">Internal dependency (colleague, another team, approval)</option>
                  <option value="EXTERNAL">External dependency (customer, supplier, third party)</option>
                </select>
              </>
            )}
            {prompt.kind === "cancel" && <p className="text-sm font-medium text-gray-800">Why is this task no longer required?</p>}
            {prompt.kind === "deadline" && (
              <>
                <p className="text-sm font-medium text-gray-800">New deadline</p>
                <input type="date" className={input} value={newDue} onChange={(e) => setNewDue(e.target.value)} />
                {isAssignee && !isManager && !isAssigner && (
                  <p className="text-xs text-amber-700">Deadlines you move on your own tasks are recorded as not approved; the original deadline still applies to performance measures.</p>
                )}
              </>
            )}
            <textarea className={input} rows={2} placeholder="Reason (recorded in the history)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setPrompt(null); setReason(""); }} className="rounded-lg px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-100">Cancel</button>
              <button
                type="button"
                disabled={!reason.trim() || update.isPending || (prompt.kind === "deadline" && !newDue)}
                onClick={async () => {
                  if (prompt.kind === "block") await set("BLOCKED", { blocked_reason: reason.trim(), blocker_type: blockerType });
                  else if (prompt.kind === "cancel") await set("CANCELLED", { cancel_reason: reason.trim() });
                  else {
                    await update.mutateAsync({ id: task.id, due_date: newDue, due_date_change_reason: reason.trim() });
                    setPrompt(null);
                    setReason("");
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {update.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
                Save
              </button>
            </div>
          </div>
        )}

        <LinkedWorkPanel type="task" id={task.id} onOpen={onOpen} />
        <ActivityTimeline type="task" id={task.id} />
      </div>

      <div className="flex items-center justify-end gap-3 border-t border-gray-200 px-6 py-4">
        <button
          onClick={async () => {
            if (!window.confirm(`Delete "${task.title}"? This cannot be undone (the history is kept).`)) return;
            await del.mutateAsync(task.id);
            onClose();
          }}
          className="mr-auto inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete
        </button>
        {onEdit && (
          <button onClick={() => onEdit(task)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            <Pencil className="h-3.5 w-3.5" /> Edit task
          </button>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative mx-4 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">{children}</div>
    </div>
  );
}
