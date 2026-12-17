"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Copy, Eye, Pencil, Rocket, Trash2 } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { useAuth } from "@/components/providers/session-provider";
import {
  useConfigActions,
  usePerfConfigs,
  usePerfPeople,
  useSavePerfSettings,
  type ConfigWithValidation,
} from "@/lib/hooks/use-performance";
import { ConfigEditor } from "@/components/performance/config-editor";
import { Scorecard } from "@/components/performance/scorecard";
import type { LiveResult } from "@/lib/performance/server";

const STATUS_TONE = { DRAFT: "bg-amber-50 text-amber-700", ACTIVE: "bg-emerald-50 text-emerald-700", RETIRED: "bg-gray-100 text-gray-500" };

function PeopleTab() {
  const { data, isLoading, error } = usePerfPeople();
  const save = useSavePerfSettings();
  const [msg, setMsg] = useState<string | null>(null);
  if (isLoading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (error) return <p className="p-6 text-sm text-red-600">{(error as Error).message}</p>;
  const people = data!.people;
  const templates = data!.configs.filter((c) => c.kind === "TEMPLATE");
  const profiles = data!.configs.filter((c) => c.kind === "ROLE_PROFILE");
  const update = (profileId: string, patch: Record<string, string | null>) =>
    save.mutate({ profileId, ...patch }, { onSuccess: () => setMsg("Saved."), onError: (e) => setMsg((e as Error).message) });

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500">
        Set each person&apos;s line manager (team metrics and who reviews whom), review template, role profile and function.
        Left blank, people with direct reports get the people-manager template, technicians the Technical profile and everyone else Operations Administrator.
      </p>
      {msg && <p className="text-xs text-gray-600">{msg}</p>}
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr><th className="px-3 py-2">Person</th><th className="px-3 py-2">Reports to</th><th className="px-3 py-2">Template</th><th className="px-3 py-2">Role profile</th><th className="px-3 py-2">Function</th></tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {people.map((p) => {
              const s = p.settings;
              const profile = profiles.find((x) => x.code === s?.role_profile_code);
              return (
                <tr key={p.id}>
                  <td className="px-3 py-2">
                    <p className="font-medium text-gray-900">{p.name}</p>
                    <p className="text-xs text-gray-500">{p.role.toLowerCase()}{p.job_title ? ` · ${p.job_title}` : ""}{p.directReports ? ` · ${p.directReports} report${p.directReports === 1 ? "" : "s"}` : ""}</p>
                  </td>
                  <td className="px-3 py-2">
                    <select className="w-full rounded-md border border-gray-200 px-2 py-1 text-sm" value={p.reports_to_id ?? ""} onChange={(e) => update(p.id, { reportsToId: e.target.value || null })}>
                      <option value="">—</option>
                      {people.filter((x) => x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select className="w-full rounded-md border border-gray-200 px-2 py-1 text-sm" value={s?.template_code ?? ""} onChange={(e) => update(p.id, { templateCode: e.target.value || null })}>
                      <option value="">Automatic</option>
                      {templates.map((t) => <option key={t.code} value={t.code}>{t.name} (v{t.version})</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select className="w-full rounded-md border border-gray-200 px-2 py-1 text-sm" value={s?.role_profile_code ?? ""} onChange={(e) => update(p.id, { roleProfileCode: e.target.value || null, roleFunction: null })}>
                      <option value="">Automatic</option>
                      {profiles.map((t) => <option key={t.code} value={t.code}>{t.name} (v{t.version})</option>)}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select className="w-full rounded-md border border-gray-200 px-2 py-1 text-sm" value={s?.role_function ?? ""} disabled={!profile} onChange={(e) => update(p.id, { roleFunction: e.target.value || null })}>
                      <option value="">{profile ? "Choose…" : "Pick a role profile first"}</option>
                      {(profile?.functions ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Preview({ row, onClose }: { row: ConfigWithValidation; onClose: () => void }) {
  const { data } = usePerfPeople();
  const { preview } = useConfigActions();
  const today = new Date().toISOString().slice(0, 10);
  const [profileId, setProfileId] = useState("");
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [result, setResult] = useState<LiveResult | null>(null);
  return (
    <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <p className="mr-auto text-sm font-semibold text-gray-900">Preview {row.name} v{row.version} on real data</p>
        <select className="rounded-md border border-gray-200 px-2 py-1 text-sm" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
          <option value="">Choose a person…</option>
          {data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input type="date" className="rounded-md border border-gray-200 px-2 py-1 text-sm" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" className="rounded-md border border-gray-200 px-2 py-1 text-sm" value={to} onChange={(e) => setTo(e.target.value)} />
        <button type="button" disabled={!profileId || preview.isPending} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          onClick={() => preview.mutate({ id: row.id, profileId, from, to }, { onSuccess: setResult })}>
          {preview.isPending ? "Calculating…" : "Preview"}
        </button>
        <button type="button" className="text-sm text-gray-500 hover:text-gray-800" onClick={onClose}>Close</button>
      </div>
      {preview.error && <p className="text-xs text-red-600">{(preview.error as Error).message}</p>}
      {result && <Scorecard result={result} />}
    </div>
  );
}

function TemplatesTab() {
  const { data, isLoading, error } = usePerfConfigs();
  const actions = useConfigActions();
  const [editing, setEditing] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, ConfigWithValidation[]>();
    for (const r of data?.configs ?? []) m.set(r.code, [...(m.get(r.code) ?? []), r]);
    return [...m.entries()].sort((a, b) => (a[1][0].kind === b[1][0].kind ? a[0].localeCompare(b[0]) : a[1][0].kind === "TEMPLATE" ? -1 : 1));
  }, [data]);
  if (isLoading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (error) return <p className="p-6 text-sm text-red-600">{(error as Error).message}</p>;
  const all = data!.configs;
  const report = (text: string, isError = false) => setMsg({ text, error: isError });

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">
        Templates set the score components, feedback competencies and growth goals. Role profiles set the 50% operational KPI block.
        Edit a draft, preview it on someone&apos;s real data, then activate it. Active versions are frozen, so running and past reviews never change silently.
      </p>
      {msg && <p className={cn("text-sm", msg.error ? "text-red-600" : "text-emerald-700")}>{msg.text}</p>}
      {groups.map(([code, versions]) => {
        const active = versions.find((v) => v.status === "ACTIVE");
        const draft = versions.find((v) => v.status === "DRAFT");
        const latest = active ?? versions[0];
        return (
          <div key={code} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <div className="mr-auto">
                <p className="font-semibold text-gray-900">{latest.name}</p>
                <p className="text-xs text-gray-500">{latest.kind === "TEMPLATE" ? "Review template" : "Role profile"} · {code}</p>
              </div>
              {!draft && (
                <button type="button" className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
                  disabled={actions.createDraft.isPending}
                  onClick={() => actions.createDraft.mutate({ fromId: latest.id }, {
                    onSuccess: (r) => { setEditing(r.id); report("Draft created."); },
                    onError: (e) => report((e as Error).message, true),
                  })}>
                  <Copy className="h-4 w-4" /> New version
                </button>
              )}
            </div>
            <div className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-100">
              {versions.map((v) => (
                <div key={v.id} className="space-y-3 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium text-gray-800">{v.builtIn ? "Built-in" : `v${v.version}`}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_TONE[v.status])}>{v.status.toLowerCase()}</span>
                    {v.effective_from && <span className="text-xs text-gray-500">from {formatDate(v.effective_from)}{v.effective_to ? ` to ${formatDate(v.effective_to)}` : ""}</span>}
                    {v.change_note && <span className="truncate text-xs text-gray-500">· {v.change_note}</span>}
                    {v.validation.errors.length > 0 ? (
                      <span className="text-xs text-red-600">{v.validation.errors.length} issue{v.validation.errors.length === 1 ? "" : "s"}</span>
                    ) : <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                    <span className="ml-auto flex gap-1">
                      <button type="button" title="Preview" className="rounded p-1 text-gray-500 hover:bg-gray-100" onClick={() => setPreviewing(previewing === v.id ? null : v.id)}><Eye className="h-4 w-4" /></button>
                      {v.status === "DRAFT" && (
                        <>
                          <button type="button" title="Edit" className="rounded p-1 text-gray-500 hover:bg-gray-100" onClick={() => setEditing(editing === v.id ? null : v.id)}><Pencil className="h-4 w-4" /></button>
                          <button type="button" title="Activate" className="rounded p-1 text-emerald-600 hover:bg-emerald-50" disabled={v.validation.errors.length > 0}
                            onClick={() => {
                              const changeNote = window.prompt("Describe what changed in this version:", v.change_note ?? "");
                              if (!changeNote?.trim()) return;
                              const effectiveFrom = window.prompt("Effective from (YYYY-MM-DD). Leave blank for today:", "") || undefined;
                              actions.activate.mutate({ id: v.id, changeNote, effectiveFrom }, {
                                onSuccess: (r) => report(`Activated v${v.version}.${r.warnings?.length ? ` Note: ${r.warnings.join(" ")}` : ""}`),
                                onError: (e) => report((e as Error).message, true),
                              });
                            }}><Rocket className="h-4 w-4" /></button>
                          <button type="button" title="Delete draft" className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-600"
                            onClick={() => window.confirm("Delete this draft?") && actions.deleteDraft.mutate(v.id, { onError: (e) => report((e as Error).message, true) })}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                  {editing === v.id && v.status === "DRAFT" && (
                    <ConfigEditor row={v} all={all} catalogue={data!.platformMetrics} saving={actions.saveDraft.isPending}
                      onCancel={() => setEditing(null)}
                      onSave={(d) => actions.saveDraft.mutate({ id: v.id, ...d }, {
                        onSuccess: (r) => report(r.validation.errors.length ? "Draft saved. Fix the listed issues before activating." : "Draft saved and valid."),
                        onError: (e) => report((e as Error).message, true),
                      })} />
                  )}
                  {previewing === v.id && <Preview row={v} onClose={() => setPreviewing(null)} />}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function PerformanceSettingsPage() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<"people" | "templates">("people");
  if (profile && profile.role !== "ADMIN") {
    return <p className="p-6 text-sm text-gray-600">Only administrators can manage performance settings.</p>;
  }
  return (
    <div className="space-y-5">
      <div>
        <Link href="/my-performance" className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="h-4 w-4" /> My Performance</Link>
        <h1 className="mt-1 text-2xl font-bold text-gray-900">Performance settings</h1>
      </div>
      <div className="flex gap-1 border-b border-gray-200">
        {(["people", "templates"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={cn("-mb-px border-b-2 px-4 py-2 text-sm", tab === t ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-gray-500 hover:text-gray-800")}>
            {t === "people" ? "People" : "Templates and KPIs"}
          </button>
        ))}
      </div>
      {tab === "people" ? <PeopleTab /> : <TemplatesTab />}
      <p className="text-xs text-gray-400">Every change is recorded in the audit log.</p>
    </div>
  );
}
