"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LiveResult, ConfigRow } from "@/lib/performance/server";
import type { ValidationResult } from "@/lib/performance/validation";
import type { PlatformMetricKey } from "@/lib/performance/types";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({ ok: false, error: `Request failed (${res.status})` }));
  if (!res.ok || body.ok === false) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export interface PerfPerson {
  id: string;
  name: string;
  role: string;
  job_title: string | null;
  department: string | null;
  reports_to_id: string | null;
  directReports: number;
  settings: { template_code: string | null; role_profile_code: string | null; role_function: string | null } | null;
}

export interface ActiveConfigLite {
  code: string;
  kind: "TEMPLATE" | "ROLE_PROFILE";
  name: string;
  version: number;
  functions: string[];
}

export function usePerfPeople() {
  return useQuery({
    queryKey: ["performance", "people"],
    queryFn: () => api<{ viewer: { id: string; role: string }; people: PerfPerson[]; configs: ActiveConfigLite[] }>("/api/performance/people"),
  });
}

export function useLivePerformance(profileId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: ["performance", "live", profileId, from, to],
    queryFn: () =>
      api<{ result: LiveResult }>(`/api/performance/live?${new URLSearchParams({ from, to, ...(profileId ? { profileId } : {}) })}`).then((r) => r.result),
    enabled: !!from && !!to,
    // Deadlines and SLA targets elapse without any event, so refresh periodically.
    refetchInterval: 5 * 60_000,
  });
}

export function useSavePerfSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { profileId: string; reportsToId?: string | null; templateCode?: string | null; roleProfileCode?: string | null; roleFunction?: string | null }) =>
      api("/api/performance/people", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["performance"] }),
  });
}

export function useExclusion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { sourceType: string; sourceId: string; reasonCode: string; note: string } | { revoke: true; sourceType: string; sourceId: string; reason: string }) =>
      "revoke" in body
        ? api(`/api/performance/exclusions?${new URLSearchParams({ sourceType: body.sourceType, sourceId: body.sourceId, reason: body.reason })}`, { method: "DELETE" })
        : api("/api/performance/exclusions", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["performance", "live"] }),
  });
}

export type ConfigWithValidation = ConfigRow & { validation: ValidationResult };

export function usePerfConfigs() {
  return useQuery({
    queryKey: ["performance", "configs"],
    queryFn: () =>
      api<{
        configs: ConfigWithValidation[];
        platformMetrics: Record<PlatformMetricKey, { label: string; unit: string; direction: string; description: string }>;
        exclusionReasons: Record<string, string>;
      }>("/api/performance/config"),
  });
}

export function useConfigActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["performance"] });
  return {
    createDraft: useMutation({
      mutationFn: (body: { fromId: string; code?: string; name?: string }) => api<{ id: string }>("/api/performance/config", { method: "POST", body: JSON.stringify(body) }),
      onSuccess: done,
    }),
    saveDraft: useMutation({
      mutationFn: ({ id, ...body }: { id: string; config?: unknown; name?: string; changeNote?: string | null }) =>
        api<{ validation: ValidationResult }>(`/api/performance/config/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
      onSuccess: done,
    }),
    deleteDraft: useMutation({
      mutationFn: (id: string) => api(`/api/performance/config/${id}`, { method: "DELETE" }),
      onSuccess: done,
    }),
    activate: useMutation({
      mutationFn: ({ id, ...body }: { id: string; changeNote: string; effectiveFrom?: string }) =>
        api<{ warnings: string[] }>(`/api/performance/config/${id}/activate`, { method: "POST", body: JSON.stringify(body) }),
      onSuccess: done,
    }),
    preview: useMutation({
      mutationFn: ({ id, ...body }: { id: string; profileId: string; from: string; to: string }) =>
        api<{ result: LiveResult }>(`/api/performance/config/${id}`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.result),
    }),
  };
}
