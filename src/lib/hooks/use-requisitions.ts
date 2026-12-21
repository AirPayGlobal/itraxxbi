"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type {
  CompanySettingsRow,
  RequisitionEventRow,
  RequisitionLineRow,
  RequisitionRow,
  RequisitionStatus,
} from "@/lib/supabase/database.types";

// Payment requisitions. The database enforces the workflow (who may submit, approve, reject or
// mark paid, and when content can change); these hooks just read and write rows.
const supabase = createClient();
const LIST_KEY = ["requisitions"] as const;
const itemKey = (id: string) => ["requisition", id] as const;

export type Requisition = RequisitionRow;
export type RequisitionLine = RequisitionLineRow;
export type RequisitionEvent = RequisitionEventRow;

export type RequisitionDetail = {
  requisition: Requisition;
  lines: RequisitionLine[];
  events: RequisitionEvent[];
  names: Record<string, string>;
  company: CompanySettingsRow | null;
};

const num = <T extends { amount: number }>(r: T): T => ({ ...r, amount: Number(r.amount) || 0 });

async function namesFor(ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (unique.length === 0) return {};
  const { data } = await supabase.from("profiles").select("id, name").in("id", unique);
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.name]));
}

export function useRequisitions() {
  return useQuery({
    queryKey: LIST_KEY,
    queryFn: async (): Promise<{ rows: Requisition[]; names: Record<string, string> }> => {
      const { data, error } = await supabase
        .from("requisitions")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      const rows = (data ?? []).map(num);
      return { rows, names: await namesFor(rows.map((r) => r.requested_by_id)) };
    },
  });
}

export async function loadRequisition(id: string): Promise<RequisitionDetail | null> {
  const { data, error } = await supabase.from("requisitions").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [lines, events, company] = await Promise.all([
    supabase.from("requisition_lines").select("*").eq("requisition_id", id).order("position").order("created_at"),
    supabase.from("requisition_events").select("*").eq("requisition_id", id).order("created_at"),
    supabase.from("company_settings").select("*").eq("id", "default").maybeSingle(),
  ]);
  if (lines.error) throw lines.error;
  if (events.error) throw events.error;
  const req = num(data);
  const ev = events.data ?? [];
  return {
    requisition: req,
    lines: (lines.data ?? []).map((l) => ({ ...num(l), quantity: Number(l.quantity), unit_price: Number(l.unit_price) })),
    events: ev,
    names: await namesFor([req.requested_by_id, req.decided_by_id, req.paid_by_id, ...ev.map((e) => e.actor_id)]),
    company: company.data ?? null,
  };
}

export function useRequisition(id: string) {
  return useQuery({ queryKey: itemKey(id), queryFn: () => loadRequisition(id) });
}

export type RequisitionInput = Pick<
  Requisition,
  | "title" | "purpose" | "category" | "department" | "payee_name" | "payee_bank_name" | "payee_account_number"
  | "payee_branch_code" | "payee_reference" | "payment_method" | "needed_by"
>;

function useInvalidate() {
  const qc = useQueryClient();
  return (id?: string) => {
    qc.invalidateQueries({ queryKey: LIST_KEY });
    if (id) qc.invalidateQueries({ queryKey: itemKey(id) });
  };
}

export function useCreateRequisition() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: RequisitionInput): Promise<Requisition> => {
      const { data, error } = await supabase.from("requisitions").insert(input).select().single();
      if (error) throw error;
      return num(data);
    },
    onSuccess: () => invalidate(),
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useUpdateRequisition(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (patch: Partial<RequisitionInput>) => {
      const { error } = await supabase.from("requisitions").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate(id);
      toast.success("Saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteRequisition() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("requisitions").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate();
      toast.success("Draft deleted");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type LineInput = { description: string; quantity: number; unit_price: number };

export function useLineActions(requisitionId: string) {
  const invalidate = useInvalidate();
  const done = () => invalidate(requisitionId);
  const onError = (e: Error) => toast.error(e.message);
  const add = useMutation({
    mutationFn: async (line: LineInput & { position: number }) => {
      const { error } = await supabase.from("requisition_lines").insert({ requisition_id: requisitionId, ...line });
      if (error) throw error;
    },
    onSuccess: done,
    onError,
  });
  const update = useMutation({
    mutationFn: async ({ id, ...patch }: Partial<LineInput> & { id: string }) => {
      const { error } = await supabase.from("requisition_lines").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
    onError,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("requisition_lines").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
    onError,
  });
  return { add, update, remove };
}

export type Transition = {
  status: RequisitionStatus;
  decision_note?: string | null;
  payment_date?: string | null;
  payment_reference?: string | null;
};

const DONE_MESSAGE: Record<RequisitionStatus, string> = {
  DRAFT: "Withdrawn back to draft",
  SUBMITTED: "Submitted for approval",
  APPROVED: "Requisition approved",
  REJECTED: "Requisition rejected",
  PAID: "Marked as paid",
  CANCELLED: "Requisition cancelled",
};

export function useTransitionRequisition(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (t: Transition) => {
      const { data, error } = await supabase.from("requisitions").update(t).eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("You don't have permission to do that.");
      return t.status;
    },
    onSuccess: (s) => {
      invalidate(id);
      toast.success(DONE_MESSAGE[s]);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
