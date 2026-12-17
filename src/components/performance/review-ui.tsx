// Small shared pieces for the review pages.

export const REL_LABEL: Record<string, string> = { SELF: "Self-reflection", MANAGER: "Manager assessment", PEER: "Peer feedback", DIRECT_REPORT: "Upward feedback" };
export const card = "rounded-xl border border-gray-200 bg-white shadow-sm";
export const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50";
export const input = "w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm";

export function StatusPill({ s, tone = "indigo" }: { s: string; tone?: "indigo" | "green" | "amber" | "gray" | "red" }) {
  const t = { indigo: "bg-indigo-50 text-indigo-700", green: "bg-green-50 text-green-700", amber: "bg-amber-50 text-amber-700", gray: "bg-gray-100 text-gray-600", red: "bg-red-50 text-red-700" }[tone];
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{s}</span>;
}
