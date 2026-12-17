"use client";

import { History, Loader2 } from "lucide-react";
import { useWorkEvents, useStaff } from "@/lib/hooks/use-work";
import { describeEvent } from "@/lib/work";
import type { WorkEventRow } from "@/lib/supabase/database.types";

/** Append-only history for a task, ticket or milestone. */
export function ActivityTimeline({ type, id }: { type: WorkEventRow["source_type"]; id: string }) {
  const { data: events = [], isLoading } = useWorkEvents(type, id);
  const { data: staff = [] } = useStaff();
  const name = (pid: string | null) => (pid ? staff.find((s) => s.id === pid)?.name ?? "Someone" : "System");

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <History className="h-4 w-4" />
        Activity history
      </h3>
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
      ) : events.length === 0 ? (
        <p className="text-xs text-slate-400">No recorded activity yet.</p>
      ) : (
        <ol className="max-h-80 space-y-3 overflow-y-auto pr-1">
          {events.map((e) => (
            <li key={e.id} className="flex gap-3 text-xs">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-blue-400" />
              <div className="min-w-0">
                <p className="text-slate-700 dark:text-slate-300">
                  {describeEvent(e)}
                  {e.event_type === "ASSIGNED" && (
                    <>
                      {" "}→ <span className="font-medium">{name((e.new_value?.assignee_id ?? e.new_value?.assigned_to_id ?? e.new_value?.owner_id ?? e.new_value?.technician_id ?? null) as string | null)}</span>
                    </>
                  )}
                </p>
                {e.reason && <p className="mt-0.5 italic text-slate-500">“{e.reason}”</p>}
                <p className="mt-0.5 text-slate-400">
                  {new Date(e.occurred_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {" · "}
                  {name(e.actor_id)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
