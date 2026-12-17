"use client";

import { useState } from "react";
import { Link2, Loader2, Plus, Search, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  useCreateLink,
  useCreateLinkedTask,
  useDeleteLink,
  useStaff,
  useUpdateLink,
  useWorkLinks,
  useWorkSearch,
  type ResolvedLink,
} from "@/lib/hooks/use-work";
import { LINK_TYPES, deadlineState, DEADLINE_COLORS, DEADLINE_LABELS, taskStatusColor, taskStatusLabel, TICKET_STATUS_LABELS } from "@/lib/work";
import type { Priority, TicketStatus, WorkItemType, WorkLinkType } from "@/lib/supabase/database.types";
import { SlaBadge } from "./sla-badge";

const input =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-600 dark:bg-slate-800 dark:text-white";

function LinkRow({ r, canEdit, onOpen }: { r: ResolvedLink; canEdit: boolean; onOpen?: (type: WorkItemType, id: string) => void }) {
  const del = useDeleteLink();
  const upd = useUpdateLink();
  const { data: staff = [] } = useStaff();
  const verb = r.direction === "out" ? LINK_TYPES[r.link.link_type].out : LINK_TYPES[r.link.link_type].in;
  const owner = (id: string | null | undefined) => (id ? staff.find((s) => s.id === id)?.name ?? "—" : "Unassigned");
  const canRequire = r.link.link_type === "RESOLVES" && r.link.source_type === "task" && r.link.target_type === "ticket";

  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{verb}</p>
        {r.task && (
          <>
            <button
              type="button"
              onClick={() => onOpen?.("task", r.task!.id)}
              className="block truncate text-left text-sm font-medium text-slate-900 hover:text-blue-600 dark:text-white"
            >
              {r.task.title}
            </button>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", taskStatusColor(r.task.status))}>{taskStatusLabel(r.task.status)}</span>
              {(() => {
                const st = deadlineState(r.task);
                return st !== "NO_DEADLINE" ? (
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", DEADLINE_COLORS[st])}>{DEADLINE_LABELS[st]}</span>
                ) : null;
              })()}
              <span className="text-[11px] text-slate-500">{owner(r.task.assignee_id)}</span>
              {r.task.due_date && <span className="text-[11px] text-slate-500">due {new Date(r.task.due_date).toLocaleDateString("en-GB")}</span>}
            </div>
          </>
        )}
        {r.ticket && (
          <>
            <button
              type="button"
              onClick={() => onOpen?.("ticket", r.ticket!.id)}
              className="block truncate text-left text-sm font-medium text-slate-900 hover:text-blue-600 dark:text-white"
            >
              {r.ticket.ticket_number} · {r.ticket.subject}
            </button>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                {TICKET_STATUS_LABELS[r.ticket.status as TicketStatus] ?? r.ticket.status}
              </span>
              <SlaBadge ticket={r.ticket} />
              <span className="text-[11px] text-slate-500">{owner(r.ticket.assigned_to_id)}</span>
            </div>
          </>
        )}
        {canRequire && (
          <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-600">
            <input
              type="checkbox"
              disabled={!canEdit || upd.isPending}
              checked={r.link.required_for_resolution}
              onChange={(e) => upd.mutate({ id: r.link.id, required_for_resolution: e.target.checked })}
            />
            Required before the ticket can be resolved
          </label>
        )}
      </div>
      {canEdit && (
        <button
          type="button"
          title="Remove link"
          onClick={() => {
            if (window.confirm("Remove this link? Both items stay; only the link is removed.")) del.mutate(r.link.id);
          }}
          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}

function AddLink({ type, id, onDone }: { type: WorkItemType; id: string; onDone: () => void }) {
  const [otherType, setOtherType] = useState<WorkItemType>(type === "ticket" ? "task" : "ticket");
  const [linkType, setLinkType] = useState<WorkLinkType>("RESOLVES");
  const [direction, setDirection] = useState<"out" | "in">(type === "ticket" ? "in" : "out");
  const [q, setQ] = useState("");
  const [required, setRequired] = useState(true);
  const { data: results = [], isFetching } = useWorkSearch(otherType, q);
  const create = useCreateLink();

  async function link(otherId: string) {
    const source = direction === "out" ? { t: type, i: id } : { t: otherType, i: otherId };
    const target = direction === "out" ? { t: otherType, i: otherId } : { t: type, i: id };
    const canRequire = linkType === "RESOLVES" && source.t === "task" && target.t === "ticket";
    await create.mutateAsync({
      source_type: source.t,
      source_id: source.i,
      target_type: target.t,
      target_id: target.i,
      link_type: linkType,
      required_for_resolution: canRequire && required,
    });
    onDone();
  }

  // Sentences that read naturally for each choice.
  const options: { key: string; label: string; lt: WorkLinkType; dir: "out" | "in" }[] = [
    { key: "RESOLVES-out", label: `This ${type} resolves…`, lt: "RESOLVES", dir: "out" },
    { key: "RESOLVES-in", label: `This ${type} is resolved by…`, lt: "RESOLVES", dir: "in" },
    { key: "BLOCKS-out", label: `This ${type} blocks…`, lt: "BLOCKS", dir: "out" },
    { key: "BLOCKS-in", label: `This ${type} is blocked by…`, lt: "BLOCKS", dir: "in" },
    { key: "RELATES_TO-out", label: "Relates to…", lt: "RELATES_TO", dir: "out" },
    { key: "FOLLOW_UP-out", label: `This ${type} is a follow-up of…`, lt: "FOLLOW_UP", dir: "out" },
    { key: "DUPLICATE_OF-out", label: `This ${type} duplicates…`, lt: "DUPLICATE_OF", dir: "out" },
  ];

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
      <div className="grid grid-cols-2 gap-2">
        <select
          className={input}
          value={`${linkType}-${direction}`}
          onChange={(e) => {
            const o = options.find((x) => x.key === e.target.value)!;
            setLinkType(o.lt);
            setDirection(o.dir);
          }}
        >
          {options.map((o) => (
            <option key={o.key} value={o.key}>{o.label}</option>
          ))}
        </select>
        <select className={input} value={otherType} onChange={(e) => setOtherType(e.target.value as WorkItemType)}>
          <option value="task">a task</option>
          <option value="ticket">a ticket</option>
        </select>
      </div>
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
        <input className={cn(input, "pl-8")} placeholder={otherType === "task" ? "Search tasks by title…" : "Search tickets by number or subject…"} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {linkType === "RESOLVES" && ((direction === "out" && type === "task" && otherType === "ticket") || (direction === "in" && type === "ticket" && otherType === "task")) && (
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          Required before the ticket can be resolved
        </label>
      )}
      {q.trim().length >= 2 && (
        <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          {isFetching && <li className="p-2 text-xs text-slate-400">Searching…</li>}
          {!isFetching && results.filter((r) => r.id !== id).length === 0 && <li className="p-2 text-xs text-slate-400">Nothing found.</li>}
          {results
            .filter((r) => r.id !== id)
            .map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={create.isPending}
                  onClick={() => link(r.id)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-blue-50 disabled:opacity-50 dark:hover:bg-slate-800"
                >
                  <span className="truncate">{r.label}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">{r.sub.replace(/_/g, " ").toLowerCase()}</span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function NewLinkedTask({ ticketId, onDone }: { ticketId: string; onDone: () => void }) {
  const { data: staff = [] } = useStaff();
  const create = useCreateLinkedTask();
  const [f, setF] = useState({
    title: "",
    assignee_id: "",
    due_date: "",
    priority: "MEDIUM" as Priority,
    acceptance_required: true,
    acceptance_criteria: "",
    required: true,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.title.trim()) return;
    await create.mutateAsync({
      ticketId,
      title: f.title.trim(),
      assignee_id: f.assignee_id || null,
      due_date: f.due_date || null,
      priority: f.priority,
      acceptance_required: f.acceptance_required,
      acceptance_criteria: f.acceptance_criteria.trim() || null,
      required: f.required,
    });
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
      <input className={input} placeholder="Task title (e.g. Replace faulty tracker unit)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />
      <div className="grid grid-cols-2 gap-2">
        <select className={input} value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: e.target.value })}>
          <option value="">Unassigned</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <input type="date" className={input} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} />
      </div>
      <select className={input} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Priority })}>
        {(["LOW", "MEDIUM", "HIGH", "URGENT"] as Priority[]).map((p) => (
          <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()} priority</option>
        ))}
      </select>
      <label className="flex items-center gap-1.5 text-xs text-slate-600">
        <input type="checkbox" checked={f.acceptance_required} onChange={(e) => setF({ ...f, acceptance_required: e.target.checked })} />
        Needs acceptance before it counts as done
      </label>
      {f.acceptance_required && (
        <textarea className={input} rows={2} placeholder="Acceptance criteria" value={f.acceptance_criteria} onChange={(e) => setF({ ...f, acceptance_criteria: e.target.value })} />
      )}
      <label className="flex items-center gap-1.5 text-xs text-slate-600">
        <input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} />
        Required before the ticket can be resolved
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100">Cancel</button>
        <button type="submit" disabled={create.isPending || !f.title.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50">
          {create.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
          Create linked task
        </button>
      </div>
    </form>
  );
}

/**
 * Linked tasks and tickets for one work item, with add/remove and (for tickets) one-click task creation.
 * Each linked item shows only what the viewer may see; customer details and internal notes stay on their own record.
 */
export function LinkedWorkPanel({
  type,
  id,
  canEdit = true,
  onOpen,
}: {
  type: WorkItemType;
  id: string;
  canEdit?: boolean;
  onOpen?: (type: WorkItemType, id: string) => void;
}) {
  const { data: links = [], isLoading } = useWorkLinks(type, id);
  const [mode, setMode] = useState<"none" | "link" | "task">("none");
  const required = links.filter((l) => l.link.required_for_resolution && l.task);
  const outstanding = required.filter((l) => l.task && l.task.status !== "DONE" && l.task.status !== "CANCELLED");

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Link2 className="h-4 w-4" />
          Linked work ({links.length})
        </h3>
        {canEdit && mode === "none" && (
          <div className="flex gap-1">
            {type === "ticket" && (
              <button type="button" onClick={() => setMode("task")} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700">
                <Plus className="h-3 w-3" /> New task
              </button>
            )}
            <button type="button" onClick={() => setMode("link")} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300">
              <Link2 className="h-3 w-3" /> Link existing
            </button>
          </div>
        )}
        {mode !== "none" && (
          <button type="button" onClick={() => setMode("none")} className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {type === "ticket" && required.length > 0 && (
        <p className={cn("mb-2 rounded-lg px-3 py-2 text-xs", outstanding.length ? "bg-amber-50 text-amber-800" : "bg-green-50 text-green-700")}>
          {outstanding.length
            ? `${outstanding.length} of ${required.length} required task(s) still open — the ticket can't be resolved until they're done or cancelled.`
            : "All required work is done. Verify with the requester, then resolve the ticket."}
        </p>
      )}

      {mode === "link" && <AddLink type={type} id={id} onDone={() => setMode("none")} />}
      {mode === "task" && <NewLinkedTask ticketId={id} onDone={() => setMode("none")} />}

      {isLoading ? (
        <Loader2 className="mt-2 h-4 w-4 animate-spin text-slate-400" />
      ) : links.length === 0 ? (
        mode === "none" && <p className="text-xs text-slate-400">Nothing linked yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {links.map((r) => (
            <LinkRow key={`${r.link.id}-${r.direction}`} r={r} canEdit={canEdit} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </div>
  );
}
