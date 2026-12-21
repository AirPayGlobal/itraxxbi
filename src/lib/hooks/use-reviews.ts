"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReviewView, GoalRecord, ReviewStatus } from "@/lib/performance/workflow";
import type { Question, RaterSource, RatingEntry } from "@/lib/performance/types";

export class ApiError extends Error {
  constructor(message: string, public body: Record<string, unknown>) {
    super(message);
  }
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({ ok: false, error: `Request failed (${res.status})` }));
  if (!res.ok || body.ok === false) throw new ApiError(body.error ?? `Request failed (${res.status})`, body);
  return body as T;
}

export interface Cycle {
  id: string;
  name: string;
  period_start: string;
  period_end: string;
  cutoff_date: string;
  due_date: string;
  status: "DRAFT" | "OPEN" | "CLOSED";
  notes: string | null;
}

export interface ReviewTask {
  id: string;
  review_id: string;
  relationship: RaterSource;
  status: string;
  due_at: string | null;
  submitted_at: string | null;
  employeeName: string;
  cycleName: string;
}

export interface TeamReviewRow {
  id: string;
  cycle_id: string;
  cycleName: string;
  employee_id: string;
  employee_name: string;
  manager_name: string | null;
  department: string | null;
  status: ReviewStatus;
  statusLabel: string;
  provisional_score: number | null;
  calibrated_score: number | null;
  final_score: number | null;
  final_band: string | null;
  meeting_date: string | null;
  assigned: number;
  submitted: number;
  peers: number;
}

export interface MyReviewRow {
  id: string;
  cycle_id: string;
  cycleName: string;
  status: ReviewStatus;
  statusLabel: string;
  final_score: number | null;
  final_band: string | null;
  period_start: string;
  period_end: string;
  released: boolean;
}

export interface LegacyRow {
  id: string;
  review_date: string;
  actual_points: number;
  potential_points: number;
  unrounded_percentage: number | null;
  displayed_percentage: number | null;
  reviewer_name: string | null;
  items: { characteristic: string; label: string; points: number }[];
}

export interface ReviewsDashboard {
  viewer: { id: string; role: string; name: string; observer?: boolean };
  cycles: Cycle[];
  toComplete: ReviewTask[];
  myReviews: MyReviewRow[];
  team: TeamReviewRow[];
  legacy: LegacyRow[];
  people: { id: string; name: string; role: string; reports_to_id: string | null }[];
  allPeople: { id: string; name: string }[];
}

export function useReviewsDashboard() {
  return useQuery({ queryKey: ["reviews", "dashboard"], queryFn: () => api<ReviewsDashboard>("/api/performance/reviews") });
}

export function useCycleActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["reviews"] });
  return {
    create: useMutation({
      mutationFn: (b: { name: string; periodStart: string; periodEnd: string; cutoffDate: string; dueDate: string; notes?: string }) =>
        api<{ id: string }>("/api/performance/cycles", { method: "POST", body: JSON.stringify(b) }),
      onSuccess: done,
    }),
    act: useMutation({
      mutationFn: ({ id, ...b }: { id: string; action: "add" | "open" | "close" | "remind"; profileIds?: string[]; all?: boolean }) =>
        api<{ created?: string[]; skipped?: { name: string; reason: string }[]; opened?: number; reminded?: number }>(`/api/performance/cycles/${id}`, { method: "POST", body: JSON.stringify(b) }),
      onSuccess: done,
    }),
  };
}

export interface ReviewDetail extends ReviewView {
  cycle: { id: string; name: string; cutoff_date: string; due_date: string; status: string } | null;
  goals: { inScope: GoalRecord[]; next: GoalRecord[] };
  calibrations: { id: string; prior_score: number | null; adjusted_score: number | null; reason: string; authorised_at: string; by: string }[];
  signoffs: { id: string; action: string; review_version: number; statement: string | null; response: string | null; created_at: string; by: string }[];
  candidates: { id: string; name: string; isReport: boolean }[];
  canSuggestPeers: boolean;
  team: string[];
  viewerId: string;
}

export function useReview(id: string) {
  return useQuery({ queryKey: ["reviews", "detail", id], queryFn: () => api<ReviewDetail>(`/api/performance/reviews/${id}`) });
}

export function useReviewAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Record<string, unknown> & { action: string }) => api<{ warnings?: string[] }>(`/api/performance/reviews/${id}`, { method: "POST", body: JSON.stringify(b) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });
}

export function useGoalActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["reviews"] });
  return {
    create: useMutation({
      mutationFn: (b: Record<string, unknown> & { reviewId: string }) => api<{ warnings?: string[] }>("/api/performance/goals", { method: "POST", body: JSON.stringify(b) }),
      onSuccess: done,
    }),
    act: useMutation({
      mutationFn: ({ id, ...b }: Record<string, unknown> & { id: string; action: string }) => api<{ warnings?: string[] }>(`/api/performance/goals/${id}`, { method: "POST", body: JSON.stringify(b) }),
      onSuccess: done,
    }),
  };
}

export function useLegacyImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { employeeId: string; reviewDate: string; reviewerName?: string; fileReference?: string; items: { characteristic: string; label: string }[] }) =>
      api<{ result: { displayedPercentage: number | null } }>("/api/performance/legacy", { method: "POST", body: JSON.stringify(b) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });
}

export interface ReviewForm {
  assignment: { id: string; relationship: RaterSource; status: string; due_at: string | null; submitted_at: string | null; ratings: Record<string, RatingEntry>; objective_ratings: Record<string, RatingEntry>; answers: Record<string, string> };
  review: { id: string; employeeName: string; position: string | null; period: { from: string; to: string }; status: string };
  cycle: { name: string; due_date: string } | null;
  editable: boolean;
  anonymous: boolean;
  anonymityThreshold: number;
  evidenceRequiredRatings: number[];
  competencies: { key: string; name: string; definition: string; anchors: string[] }[];
  questions: Question[];
  objectiveItems: { key: string; name: string; definition: string; required: boolean }[];
  pipQuestion: boolean;
  ratingLabels: Record<number, string>;
  ratingMeanings: Record<number, string>;
}

export function useReviewForm(id: string) {
  return useQuery({ queryKey: ["reviews", "form", id], queryFn: () => api<ReviewForm>(`/api/performance/assignments/${id}`) });
}

export function useSaveReviewForm(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ submit, ...b }: { submit: boolean; ratings: Record<string, RatingEntry>; objectiveRatings: Record<string, RatingEntry>; answers: Record<string, string> }) =>
      api<{ warnings: string[] }>(`/api/performance/assignments/${id}`, { method: submit ? "POST" : "PUT", body: JSON.stringify(b) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });
}
