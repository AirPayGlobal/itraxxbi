"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { createClient, getSignedInProfile } from "@/lib/supabase/client";
import type {
  Priority,
  ProfileRow,
  ProjectMilestoneRow,
  TaskRow,
  TicketRow,
  WorkEventRow,
  WorkItemLinkRow,
  WorkItemType,
  WorkLinkType,
} from "@/lib/supabase/database.types";

const supabase = createClient();

export type StaffMember = Pick<ProfileRow, "id" | "name" | "role" | "job_title" | "department">;

/** Active staff who can own work (not clients or read-only viewers). */
export function useStaff() {
  return useQuery({
    queryKey: ["profiles", "staff"],
    queryFn: async (): Promise<StaffMember[]> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, name, role, job_title, department")
        .eq("is_active", true)
        .in("role", ["ADMIN", "MANAGER", "TECHNICIAN", "STAFF"])
        .order("name");
      if (error) throw error;
      return (data ?? []) as StaffMember[];
    },
    staleTime: 60_000,
  });
}

// ---- Links ---------------------------------------------------------------------------------------

export type TaskLite = Pick<TaskRow, "id" | "title" | "status" | "priority" | "due_date" | "assignee_id" | "project_id" | "acceptance_required" | "completed_at" | "submitted_at" | "blocker_type">;
export type TicketLite = Pick<TicketRow, "id" | "ticket_number" | "subject" | "status" | "priority" | "assigned_to_id" | "sla_ack_due_at" | "sla_resolve_due_at" | "first_response_at" | "resolved_at" | "first_resolved_at" | "sla_paused_at">;

export interface ResolvedLink {
  link: WorkItemLinkRow;
  /** outgoing: this item is the source ("Resolves X"); incoming: this item is the target. */
  direction: "out" | "in";
  otherType: WorkItemType;
  task?: TaskLite;
  ticket?: TicketLite;
}

const TASK_LITE = "id, title, status, priority, due_date, assignee_id, project_id, acceptance_required, completed_at, submitted_at, blocker_type";
const TICKET_LITE = "id, ticket_number, subject, status, priority, assigned_to_id, sla_ack_due_at, sla_resolve_due_at, first_response_at, resolved_at, first_resolved_at, sla_paused_at";

const linksKey = (type: WorkItemType, id: string) => ["work_links", type, id] as const;

export function useWorkLinks(type: WorkItemType, id: string | null) {
  return useQuery({
    queryKey: id ? linksKey(type, id) : ["work_links", "none"],
    enabled: !!id,
    queryFn: async (): Promise<ResolvedLink[]> => {
      const [out, inc] = await Promise.all([
        supabase.from("work_item_links").select("*").eq("source_type", type).eq("source_id", id!),
        supabase.from("work_item_links").select("*").eq("target_type", type).eq("target_id", id!),
      ]);
      if (out.error) throw out.error;
      if (inc.error) throw inc.error;
      const rows: ResolvedLink[] = [
        ...(out.data ?? []).map((l) => ({ link: l as WorkItemLinkRow, direction: "out" as const, otherType: l.target_type as WorkItemType })),
        ...(inc.data ?? []).map((l) => ({ link: l as WorkItemLinkRow, direction: "in" as const, otherType: l.source_type as WorkItemType })),
      ];
      const otherId = (r: ResolvedLink) => (r.direction === "out" ? r.link.target_id : r.link.source_id);
      const taskIds = rows.filter((r) => r.otherType === "task").map(otherId);
      const ticketIds = rows.filter((r) => r.otherType === "ticket").map(otherId);
      const [tasks, tickets] = await Promise.all([
        taskIds.length ? supabase.from("tasks").select(TASK_LITE).in("id", taskIds) : Promise.resolve({ data: [], error: null }),
        ticketIds.length ? supabase.from("tickets").select(TICKET_LITE).in("id", ticketIds) : Promise.resolve({ data: [], error: null }),
      ]);
      const tMap = new Map(((tasks.data ?? []) as TaskLite[]).map((t) => [t.id, t]));
      const kMap = new Map(((tickets.data ?? []) as TicketLite[]).map((t) => [t.id, t]));
      // Items the viewer isn't allowed to see simply drop out of the list.
      return rows
        .map((r) => ({ ...r, task: tMap.get(otherId(r)), ticket: kMap.get(otherId(r)) }))
        .filter((r) => r.task || r.ticket);
    },
  });
}

function invalidateWork(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["work_links"] });
  qc.invalidateQueries({ queryKey: ["work_events"] });
  qc.invalidateQueries({ queryKey: ["tasks"] });
  qc.invalidateQueries({ queryKey: ["tickets"] });
  qc.invalidateQueries({ queryKey: ["my_work"] });
}

export function useCreateLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      source_type: WorkItemType;
      source_id: string;
      target_type: WorkItemType;
      target_id: string;
      link_type: WorkLinkType;
      required_for_resolution?: boolean;
    }) => {
      const { error } = await supabase.from("work_item_links").insert(input);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateWork(qc);
      toast.success("Linked");
    },
    onError: (e: Error) => toast.error(e.message.includes("duplicate") ? "These items are already linked." : e.message),
  });
}

export function useUpdateLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, required_for_resolution }: { id: string; required_for_resolution: boolean }) => {
      const { error } = await supabase.from("work_item_links").update({ required_for_resolution }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => invalidateWork(qc),
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("work_item_links").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateWork(qc);
      toast.success("Link removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Creates a task for a ticket and links it (RESOLVES), in two steps the database validates. */
export function useCreateLinkedTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      ticketId: string;
      title: string;
      description?: string | null;
      assignee_id?: string | null;
      due_date?: string | null;
      priority?: Priority;
      project_id?: string | null;
      acceptance_required?: boolean;
      acceptance_criteria?: string | null;
      required: boolean;
    }) => {
      const me = await getSignedInProfile();
      if (!me) throw new Error("You must be signed in.");
      const { data: task, error } = await supabase
        .from("tasks")
        .insert({
          title: input.title,
          description: input.description ?? null,
          assignee_id: input.assignee_id ?? null,
          due_date: input.due_date ?? null,
          priority: input.priority ?? "MEDIUM",
          project_id: input.project_id ?? null,
          acceptance_required: input.acceptance_required ?? false,
          acceptance_criteria: input.acceptance_criteria ?? null,
          status: "TODO",
          is_recurring: false,
          created_by_id: me.id,
        })
        .select("id")
        .single();
      if (error) throw error;
      const { error: linkError } = await supabase.from("work_item_links").insert({
        source_type: "task",
        source_id: task.id,
        target_type: "ticket",
        target_id: input.ticketId,
        link_type: "RESOLVES",
        required_for_resolution: input.required,
      });
      if (linkError) {
        await supabase.from("tasks").delete().eq("id", task.id);
        throw linkError;
      }
      return task.id as string;
    },
    onSuccess: () => {
      invalidateWork(qc);
      toast.success("Linked task created");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Search tasks or tickets to link to. */
export function useWorkSearch(type: WorkItemType, q: string) {
  return useQuery({
    queryKey: ["work_search", type, q],
    enabled: q.trim().length >= 2,
    queryFn: async () => {
      const term = `%${q.trim().replace(/[%_,()]/g, " ")}%`;
      if (type === "task") {
        const { data, error } = await supabase.from("tasks").select(TASK_LITE).ilike("title", term).limit(10);
        if (error) throw error;
        return (data ?? []).map((t) => ({ id: t.id, label: t.title, sub: t.status as string }));
      }
      const { data, error } = await supabase
        .from("tickets")
        .select(TICKET_LITE)
        .or(`subject.ilike.${term},ticket_number.ilike.${term}`)
        .limit(10);
      if (error) throw error;
      return (data ?? []).map((t) => ({ id: t.id, label: `${t.ticket_number} · ${t.subject}`, sub: t.status as string }));
    },
  });
}

// ---- Events --------------------------------------------------------------------------------------

export function useWorkEvents(type: WorkEventRow["source_type"], id: string | null) {
  return useQuery({
    queryKey: ["work_events", type, id],
    enabled: !!id,
    queryFn: async (): Promise<WorkEventRow[]> => {
      const { data, error } = await supabase
        .from("work_events")
        .select("*")
        .eq("source_type", type)
        .eq("source_id", id!)
        .order("occurred_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as WorkEventRow[];
    },
  });
}

// ---- Milestones ----------------------------------------------------------------------------------

export function useMilestones(projectId: string | null) {
  return useQuery({
    queryKey: ["milestones", projectId],
    enabled: !!projectId,
    queryFn: async (): Promise<ProjectMilestoneRow[]> => {
      const { data, error } = await supabase
        .from("project_milestones")
        .select("*")
        .eq("project_id", projectId!)
        .order("sort_order")
        .order("due_date", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as ProjectMilestoneRow[];
    },
  });
}

export function useAllMilestones() {
  return useQuery({
    queryKey: ["milestones", "all"],
    queryFn: async (): Promise<ProjectMilestoneRow[]> => {
      const { data, error } = await supabase.from("project_milestones").select("*").order("due_date");
      if (error) throw error;
      return (data ?? []) as ProjectMilestoneRow[];
    },
  });
}

export function useSaveMilestone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (m: Partial<ProjectMilestoneRow> & { project_id: string; title: string }) => {
      const { id, created_at: _c, updated_at: _u, accepted_at: _a, accepted_by_id: _b, original_due_date: _o, is_demo: _d, ...rest } = m;
      void _c; void _u; void _a; void _b; void _o; void _d;
      const res = id
        ? await supabase.from("project_milestones").update(rest).eq("id", id)
        : await supabase.from("project_milestones").insert(rest);
      if (res.error) throw res.error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["milestones"] });
      qc.invalidateQueries({ queryKey: ["work_events"] });
      toast.success("Milestone saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteMilestone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("project_milestones").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["milestones"] });
      toast.success("Milestone deleted");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ---- My Work -------------------------------------------------------------------------------------

export function useMyWork() {
  return useQuery({
    queryKey: ["my_work"],
    queryFn: async () => {
      const me = await getSignedInProfile();
      if (!me) throw new Error("You must be signed in.");
      const [mine, toAccept, tickets] = await Promise.all([
        supabase.from("tasks").select("*").eq("assignee_id", me.id).order("due_date", { ascending: true, nullsFirst: false }),
        supabase.from("tasks").select("*").eq("created_by_id", me.id).eq("status", "REVIEW").eq("acceptance_required", true),
        supabase.from("tickets").select("*").eq("assigned_to_id", me.id).order("sla_resolve_due_at", { ascending: true, nullsFirst: false }),
      ]);
      if (mine.error) throw mine.error;
      if (toAccept.error) throw toAccept.error;
      if (tickets.error) throw tickets.error;
      const taskIds = (mine.data ?? []).map((t) => t.id);
      const links = taskIds.length
        ? await supabase.from("work_item_links").select("*").eq("source_type", "task").eq("target_type", "ticket").in("source_id", taskIds)
        : { data: [], error: null };
      const linkedTicketIds = [...new Set((links.data ?? []).map((l) => l.target_id))];
      const linkedTickets = linkedTicketIds.length
        ? await supabase.from("tickets").select(TICKET_LITE).in("id", linkedTicketIds)
        : { data: [], error: null };
      return {
        me,
        tasks: (mine.data ?? []) as TaskRow[],
        toAccept: (toAccept.data ?? []) as TaskRow[],
        tickets: (tickets.data ?? []) as TicketRow[],
        links: (links.data ?? []) as WorkItemLinkRow[],
        linkedTickets: (linkedTickets.data ?? []) as TicketLite[],
      };
    },
  });
}
