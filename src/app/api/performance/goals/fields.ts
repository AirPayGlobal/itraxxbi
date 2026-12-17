// Goal fields accepted from the client (spec 8.1).

export const GOAL_FIELDS = [
  "category", "title", "business_purpose", "measure", "baseline", "target", "weight", "owner_id", "start_date", "due_date",
  "check_in_dates", "dependencies", "support_required", "evidence_source",
] as const;

export function pickGoal(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of GOAL_FIELDS) {
    if (!(k in b)) continue;
    const v = b[k];
    if (k === "weight") out[k] = v === "" || v === null || v === undefined ? null : Number(v);
    else out[k] = typeof v === "string" ? v.trim() || null : v ?? null;
  }
  return out;
}
