"use client";

import { use, useEffect } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Printer } from "lucide-react";
import { loadRequisition } from "@/lib/hooks/use-requisitions";
import { RequisitionSheet } from "@/components/requisitions/requisition-sheet";

export default function RequisitionPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ["requisition", id], queryFn: () => loadRequisition(id) });
  const d = q.data;

  useEffect(() => {
    if (d) document.title = `${d.requisition.number} - ${d.requisition.title}`;
  }, [d]);

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-[210mm] items-center justify-between gap-3 px-4 py-3">
          <Link href={`/requisitions/${id}`} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900">
            <ArrowLeft className="h-4 w-4" /> Back
          </Link>
          {d && (
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">Choose &ldquo;Save as PDF&rdquo; in the print dialog to download.</span>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Printer className="h-4 w-4" /> Print / Save PDF
              </button>
            </div>
          )}
        </div>
      </div>

      {q.isLoading && (
        <div className="flex items-center justify-center py-24 text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading requisition…
        </div>
      )}
      {q.isError && (
        <p className="py-24 text-center text-sm text-red-600">Couldn&rsquo;t load this requisition: {(q.error as Error).message}</p>
      )}
      {q.isSuccess && !d && (
        <p className="py-24 text-center text-sm text-slate-600">Requisition not found, or you don&rsquo;t have access to it.</p>
      )}
      {d && <RequisitionSheet d={d} />}
    </div>
  );
}
