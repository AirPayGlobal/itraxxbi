import type {
  RequisitionCategory,
  RequisitionPaymentMethod,
  RequisitionStatus,
} from "@/lib/supabase/database.types";

export const CATEGORY_LABEL: Record<RequisitionCategory, string> = {
  SUPPLIES: "Office supplies & consumables",
  EQUIPMENT: "Equipment & tools",
  FUEL_TRAVEL: "Fuel & travel",
  REPAIRS: "Repairs & maintenance",
  SERVICES: "Services & contractors",
  UTILITIES: "Utilities, rent & subscriptions",
  STAFF_REIMBURSEMENT: "Staff reimbursement",
  CLIENT_REFUND: "Client refund",
  OTHER: "Other",
};

export const METHOD_LABEL: Record<RequisitionPaymentMethod, string> = {
  EFT: "EFT / bank transfer",
  CASH: "Cash",
  CARD: "Company card",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

export const STATUS_LABEL: Record<RequisitionStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Awaiting approval",
  APPROVED: "Approved – to pay",
  REJECTED: "Rejected",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

export const STATUS_TONE: Record<RequisitionStatus, "indigo" | "green" | "amber" | "gray" | "red"> = {
  DRAFT: "gray",
  SUBMITTED: "amber",
  APPROVED: "indigo",
  REJECTED: "red",
  PAID: "green",
  CANCELLED: "gray",
};

/** History labels for requisition_events.action. */
export const EVENT_LABEL: Record<string, string> = {
  CREATED: "Created",
  SUBMITTED: "Submitted for approval",
  DRAFT: "Withdrawn to draft",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

export function formatMoney(amount: number, currency = "NAD"): string {
  return `${currency} ${(Number(amount) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
