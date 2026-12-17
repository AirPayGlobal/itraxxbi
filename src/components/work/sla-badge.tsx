"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { SLA_COLORS, ticketSla } from "@/lib/work";
import type { TicketLite } from "@/lib/hooks/use-work";

/** Re-renders every minute so countdowns stay current without a page refresh. */
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function SlaBadge({
  ticket,
  which = "resolve",
  className,
}: {
  ticket: Pick<TicketLite, "status" | "sla_ack_due_at" | "sla_resolve_due_at" | "first_response_at" | "resolved_at" | "first_resolved_at" | "sla_paused_at">;
  which?: "ack" | "resolve";
  className?: string;
}) {
  const now = useNow();
  const c = ticketSla(ticket, now)[which];
  if (c.phase === "NONE") return null;
  return (
    <span
      className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", SLA_COLORS[c.phase], className)}
      title={c.dueAt ? `${which === "ack" ? "Response" : "Resolution"} due ${new Date(c.dueAt).toLocaleString("en-GB")}` : undefined}
    >
      <Clock className="h-3 w-3" />
      {which === "ack" ? "Response: " : "Resolve: "}
      {c.label}
    </span>
  );
}
