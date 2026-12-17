"use client";

// Slide-over profile for one employee: leave balances and history, employment
// and contact details, recent payslips. Managers/admins can edit the record and
// review leave from here; the database limits what each person can see.

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  X,
  Mail,
  Phone,
  Briefcase,
  CalendarDays,
  Pencil,
  Loader2,
  Check,
  XCircle,
  FileText,
  ShieldAlert,
} from "lucide-react";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import {
  useProfileDetails,
  useUpdateEmployee,
  type Employee,
  type EmployeeUpdate,
  type LeaveRequest,
} from "@/lib/hooks/use-hr";
import { useMyPayslips } from "@/lib/hooks/use-payslips";
import { formatPeriod } from "@/lib/payroll";
import type { ContractType, LeaveStatus } from "@/lib/supabase/database.types";

const label = (v: string) => v.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

const STATUS_STYLE: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-green-100 text-green-800",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-600",
};

const CONTRACTS: ContractType[] = ["PERMANENT", "FIXED_TERM", "PART_TIME", "CONTRACTOR"];

/** "3 years 4 months" since a date. */
function serviceLength(start: string): string {
  const s = new Date(start);
  const now = new Date();
  let months = (now.getFullYear() - s.getFullYear()) * 12 + (now.getMonth() - s.getMonth());
  if (now.getDate() < s.getDate()) months--;
  if (months < 1) return "Less than a month";
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} year${y === 1 ? "" : "s"}`, m && `${m} month${m === 1 ? "" : "s"}`].filter(Boolean).join(" ");
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-gray-500">{k}</span>
      <span className="text-right font-medium text-gray-900">{v || "—"}</span>
    </div>
  );
}

export function EmployeeProfilePanel({
  employee,
  name,
  leave,
  canManage,
  canSeePay,
  canReview,
  onReview,
  onClose,
}: {
  employee: Employee;
  name: string;
  /** This employee's leave requests. */
  leave: LeaveRequest[];
  /** Manager/admin: may edit the record. */
  canManage: boolean;
  /** Manager/admin or the employee themselves: may see salary, bank and payslips. */
  canSeePay: boolean;
  canReview: (lr: LeaveRequest) => boolean;
  onReview: (lr: LeaveRequest, decision: LeaveStatus) => void;
  onClose: () => void;
}) {
  const profileQ = useProfileDetails(employee.user_id);
  const payslipsQ = useMyPayslips(canSeePay ? employee.user_id : null);
  const [editing, setEditing] = useState(false);
  const p = profileQ.data;

  const year = new Date().getFullYear();
  const todayIso = new Date().toISOString().slice(0, 10);
  const stats = useMemo(() => {
    const takenThisYear: Record<string, number> = {};
    let pendingDays = 0;
    const upcoming: LeaveRequest[] = [];
    for (const lr of leave) {
      if (lr.status === "APPROVED" && new Date(lr.start_date).getFullYear() === year) {
        takenThisYear[lr.leave_type] = (takenThisYear[lr.leave_type] ?? 0) + Number(lr.days);
      }
      if (lr.status === "PENDING") pendingDays += Number(lr.days);
      if (lr.status === "APPROVED" && lr.end_date.slice(0, 10) >= todayIso) upcoming.push(lr);
    }
    upcoming.sort((a, b) => a.start_date.localeCompare(b.start_date));
    return { takenThisYear, pendingDays, upcoming };
  }, [leave, year, todayIso]);

  const history = useMemo(() => [...leave].sort((a, b) => b.start_date.localeCompare(a.start_date)), [leave]);
  const onLeaveNow = stats.upcoming.find((lr) => lr.start_date.slice(0, 10) <= todayIso);

  const balances = [
    { key: "ANNUAL", title: "Annual leave", value: employee.annual_leave_balance, accent: "text-blue-700 bg-blue-50" },
    { key: "SICK", title: "Sick leave", value: employee.sick_leave_balance, accent: "text-red-700 bg-red-50" },
    { key: "COMPASSIONATE", title: "Compassionate", value: employee.compassionate_leave_balance, accent: "text-purple-700 bg-purple-50" },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px]" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-xl flex-col bg-gray-50 shadow-2xl" role="dialog" aria-label={`${name} profile`}>
        {/* Header */}
        <div className="border-b border-gray-200 bg-white px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-blue-100 text-base font-semibold text-blue-700">
                {p?.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.avatar} alt="" className="h-full w-full object-cover" />
                ) : (
                  name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()
                )}
              </span>
              <div>
                <h2 className="text-lg font-bold text-gray-900">{name}</h2>
                <p className="text-sm text-gray-500">
                  {[p?.job_title, p?.department].filter(Boolean).join(" · ") || "—"}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 font-mono text-[11px] text-gray-600">{employee.employee_number}</span>
                  {p && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{label(p.role)}</span>}
                  {p && !p.is_active && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] text-red-700">Inactive</span>}
                  {onLeaveNow && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800">On leave until {formatDate(onLeaveNow.end_date)}</span>}
                </div>
              </div>
            </div>
            <button onClick={onClose} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
              <X className="h-5 w-5" />
            </button>
          </div>
          {p && (
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-600">
              <a href={`mailto:${p.email}`} className="inline-flex items-center gap-1.5 hover:text-blue-700">
                <Mail className="h-3.5 w-3.5" /> {p.email}
              </a>
              {p.phone && (
                <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1.5 hover:text-blue-700">
                  <Phone className="h-3.5 w-3.5" /> {p.phone}
                </a>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {editing ? (
            <EditEmployeeForm employee={employee} onDone={() => setEditing(false)} />
          ) : (
            <>
              {/* Leave balances */}
              <section>
                <h3 className="mb-2 text-sm font-semibold text-gray-700">Leave days available</h3>
                <div className="grid grid-cols-3 gap-3">
                  {balances.map((b) => (
                    <div key={b.key} className="rounded-xl border border-gray-200 bg-white p-3">
                      <p className="text-xs text-gray-500">{b.title}</p>
                      <p className={cn("mt-1 inline-block rounded-md px-1.5 text-2xl font-bold", b.accent)}>{b.value}</p>
                      <p className="mt-1 text-[11px] text-gray-400">
                        {stats.takenThisYear[b.key] ? `${stats.takenThisYear[b.key]} taken in ${year}` : `None taken in ${year}`}
                      </p>
                    </div>
                  ))}
                </div>
                {stats.pendingDays > 0 && (
                  <p className="mt-2 text-xs text-amber-700">{stats.pendingDays} day(s) waiting for approval.</p>
                )}
                {stats.upcoming.length > 0 && (
                  <div className="mt-3 rounded-xl border border-gray-200 bg-white p-3">
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-gray-600">
                      <CalendarDays className="h-3.5 w-3.5" /> Upcoming approved leave
                    </p>
                    {stats.upcoming.map((lr) => (
                      <p key={lr.id} className="text-sm text-gray-700">
                        {label(lr.leave_type)}: {formatDate(lr.start_date)} – {formatDate(lr.end_date)} ({lr.days} day{lr.days === 1 ? "" : "s"})
                      </p>
                    ))}
                  </div>
                )}
              </section>

              {/* Leave history */}
              <section>
                <h3 className="mb-2 text-sm font-semibold text-gray-700">Leave history</h3>
                <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                  {history.length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-gray-400">No leave requests yet.</p>
                  ) : (
                    <ul className="divide-y divide-gray-100">
                      {history.map((lr) => (
                        <li key={lr.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                          <div>
                            <p className="text-sm font-medium text-gray-900">
                              {label(lr.leave_type)} · {lr.days} day{lr.days === 1 ? "" : "s"}
                            </p>
                            <p className="text-xs text-gray-500">
                              {formatDate(lr.start_date)} – {formatDate(lr.end_date)}
                              {lr.reason ? ` · ${lr.reason}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {lr.status === "PENDING" && canReview(lr) ? (
                              <>
                                <button
                                  onClick={() => onReview(lr, "APPROVED")}
                                  className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-2 py-1 text-xs font-semibold text-white hover:bg-green-700"
                                >
                                  <Check className="h-3 w-3" /> Approve
                                </button>
                                <button
                                  onClick={() => onReview(lr, "REJECTED")}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50"
                                >
                                  <XCircle className="h-3 w-3" /> Reject
                                </button>
                              </>
                            ) : (
                              <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[lr.status])}>
                                {label(lr.status)}
                              </span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* Employment */}
              <section className="rounded-xl border border-gray-200 bg-white px-4 py-3">
                <div className="mb-1 flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-700">
                    <Briefcase className="h-4 w-4" /> Employment
                  </h3>
                  {canManage && (
                    <button
                      onClick={() => setEditing(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <Pencil className="h-3 w-3" /> Edit
                    </button>
                  )}
                </div>
                <div className="divide-y divide-gray-100">
                  <Row k="Contract" v={label(employee.contract_type)} />
                  <Row k="Start date" v={`${formatDate(employee.start_date)} (${serviceLength(employee.start_date)})`} />
                  {employee.end_date && <Row k="End date" v={formatDate(employee.end_date)} />}
                  {employee.date_of_birth && <Row k="Date of birth" v={formatDate(employee.date_of_birth)} />}
                  <Row k="ID number" v={employee.id_number} />
                  <Row k="Tax number" v={employee.tax_number} />
                  <Row k="Cost code" v={employee.cost_code} />
                  {canSeePay && (
                    <>
                      <Row k="Monthly basic salary" v={employee.salary != null ? formatCurrency(employee.salary) : null} />
                      <Row k="Method of payment" v={employee.payment_method} />
                      <Row k="Bank" v={[employee.bank_name, employee.bank_account].filter(Boolean).join(" · ")} />
                    </>
                  )}
                </div>
              </section>

              {/* Emergency contact */}
              <section className="rounded-xl border border-gray-200 bg-white px-4 py-3">
                <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-gray-700">
                  <ShieldAlert className="h-4 w-4" /> Emergency contact
                </h3>
                <div className="divide-y divide-gray-100">
                  <Row k="Name" v={employee.emergency_contact} />
                  <Row k="Phone" v={employee.emergency_phone} />
                </div>
              </section>

              {/* Payslips */}
              {canSeePay && (
                <section>
                  <h3 className="mb-2 text-sm font-semibold text-gray-700">Recent payslips</h3>
                  <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                    {payslipsQ.isLoading ? (
                      <p className="flex items-center justify-center gap-2 px-4 py-6 text-sm text-gray-400">
                        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
                      </p>
                    ) : (payslipsQ.data ?? []).length === 0 ? (
                      <p className="px-4 py-6 text-center text-sm text-gray-400">No payslips yet.</p>
                    ) : (
                      <ul className="divide-y divide-gray-100">
                        {(payslipsQ.data ?? []).slice(0, 6).map((ps) => (
                          <li key={ps.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                            <div>
                              <p className="font-medium text-gray-900">{formatPeriod(ps.period)}</p>
                              <p className="text-xs text-gray-500">
                                Net {formatCurrency(ps.net_pay)} · {label(ps.status)}
                              </p>
                            </div>
                            <Link
                              href={`/salary-advice/${ps.id}`}
                              target="_blank"
                              className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                              <FileText className="h-3 w-3" /> Salary advice
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";

function EditEmployeeForm({ employee, onDone }: { employee: Employee; onDone: () => void }) {
  const update = useUpdateEmployee();
  const d = (v: string | null) => (v ? v.slice(0, 10) : "");
  const [f, setF] = useState({
    employee_number: employee.employee_number,
    contract_type: employee.contract_type,
    start_date: d(employee.start_date),
    end_date: d(employee.end_date),
    date_of_birth: d(employee.date_of_birth),
    salary: employee.salary != null ? String(employee.salary) : "",
    payment_method: employee.payment_method ?? "EFT",
    bank_name: employee.bank_name ?? "",
    bank_account: employee.bank_account ?? "",
    tax_number: employee.tax_number ?? "",
    id_number: employee.id_number ?? "",
    cost_code: employee.cost_code ?? "",
    emergency_contact: employee.emergency_contact ?? "",
    emergency_phone: employee.emergency_phone ?? "",
    annual_leave_balance: String(employee.annual_leave_balance),
    sick_leave_balance: String(employee.sick_leave_balance),
    compassionate_leave_balance: String(employee.compassionate_leave_balance),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF((prev) => ({ ...prev, [k]: e.target.value }));

  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const invalid =
    !f.employee_number.trim() ||
    !f.start_date ||
    [f.salary, f.annual_leave_balance, f.sick_leave_balance, f.compassionate_leave_balance].some(
      (v) => v.trim() !== "" && !Number.isFinite(Number(v))
    );

  async function save() {
    const txt = (v: string) => v.trim() || null;
    const toIso = (v: string) => (v ? new Date(`${v}T00:00:00Z`).toISOString() : null);
    const patch: EmployeeUpdate = {
      employee_number: f.employee_number.trim(),
      contract_type: f.contract_type,
      start_date: toIso(f.start_date)!,
      end_date: toIso(f.end_date),
      date_of_birth: toIso(f.date_of_birth),
      salary: num(f.salary),
      payment_method: f.payment_method.trim() || "EFT",
      bank_name: txt(f.bank_name),
      bank_account: txt(f.bank_account),
      tax_number: txt(f.tax_number),
      id_number: txt(f.id_number),
      cost_code: txt(f.cost_code),
      emergency_contact: txt(f.emergency_contact),
      emergency_phone: txt(f.emergency_phone),
      annual_leave_balance: num(f.annual_leave_balance) ?? 0,
      sick_leave_balance: num(f.sick_leave_balance) ?? 0,
      compassionate_leave_balance: num(f.compassionate_leave_balance) ?? 0,
    };
    try {
      await update.mutateAsync({ id: employee.id, patch });
      onDone();
    } catch {
      /* the hook shows the error */
    }
  }

  const field = (k: keyof typeof f, title: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="mb-1 block text-xs font-medium text-gray-600">{title}</label>
      <input value={f[k]} onChange={set(k)} className={inputCls} {...props} />
    </div>
  );

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Employment</h3>
        <div className="grid grid-cols-2 gap-3">
          {field("employee_number", "Employee number *")}
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-600">Contract</label>
            <select value={f.contract_type} onChange={set("contract_type")} className={inputCls}>
              {CONTRACTS.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
          </div>
          {field("start_date", "Start date *", { type: "date" })}
          {field("end_date", "End date", { type: "date" })}
          {field("date_of_birth", "Date of birth", { type: "date" })}
          {field("id_number", "ID number")}
          {field("tax_number", "Tax number")}
          {field("cost_code", "Cost code")}
        </div>
      </section>
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Pay</h3>
        <div className="grid grid-cols-2 gap-3">
          {field("salary", "Monthly basic salary (N$)", { inputMode: "decimal" })}
          {field("payment_method", "Method of payment")}
          {field("bank_name", "Bank")}
          {field("bank_account", "Account number")}
        </div>
      </section>
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="mb-1 text-sm font-semibold text-gray-700">Leave balances (days)</h3>
        <p className="mb-3 text-xs text-gray-400">Approving leave deducts from these automatically; edit only to correct them.</p>
        <div className="grid grid-cols-3 gap-3">
          {field("annual_leave_balance", "Annual", { inputMode: "decimal" })}
          {field("sick_leave_balance", "Sick", { inputMode: "decimal" })}
          {field("compassionate_leave_balance", "Compassionate", { inputMode: "decimal" })}
        </div>
      </section>
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Emergency contact</h3>
        <div className="grid grid-cols-2 gap-3">
          {field("emergency_contact", "Name")}
          {field("emergency_phone", "Phone")}
        </div>
      </section>
      <div className="flex justify-end gap-3">
        <button onClick={onDone} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
          Cancel
        </button>
        <button
          onClick={save}
          disabled={invalid || update.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {update.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Save
        </button>
      </div>
    </div>
  );
}
