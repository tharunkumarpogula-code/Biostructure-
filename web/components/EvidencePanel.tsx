"use client";

import { ArrowUpRight, Database, FileText } from "lucide-react";
import type { Database as DbName, EvidenceRecord } from "@/lib/types";

const DB_STYLES: Record<DbName, { badge: string; dot: string }> = {
  UniProt: { badge: "bg-sky-400/12 text-sky-300 border-sky-400/25", dot: "bg-sky-400" },
  "RCSB PDB": { badge: "bg-emerald-400/12 text-emerald-300 border-emerald-400/25", dot: "bg-emerald-400" },
  "AlphaFold DB": { badge: "bg-violet-400/12 text-violet-300 border-violet-400/25", dot: "bg-violet-400" },
  "NCBI Gene": { badge: "bg-amber-400/12 text-amber-300 border-amber-400/25", dot: "bg-amber-400" },
  InterPro: { badge: "bg-rose-400/12 text-rose-300 border-rose-400/25", dot: "bg-rose-400" },
};

export default function EvidencePanel({ records }: { records: EvidenceRecord[] }) {
  if (records.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03]">
          <Database className="size-6 text-slate-500" />
        </div>
        <p className="text-sm font-medium text-slate-300">No records yet</p>
        <p className="max-w-xs text-xs leading-relaxed text-slate-500">
          Every UniProt, PDB, AlphaFold, NCBI Gene and InterPro record the agent consults is logged
          here with a link to the source.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 p-3">
      {records.map((record) => {
        const style = DB_STYLES[record.database];
        return (
          <article
            key={`${record.database}-${record.id}-${record.title}`}
            className="card animate-rise p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className={`flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${style.badge}`}>
                <span className={`size-1.5 rounded-full ${style.dot}`} />
                {record.database}
              </div>
              <span className="font-mono text-[11px] text-slate-500">{record.id}</span>
            </div>

            <h3 className="mt-2 text-sm font-medium leading-snug text-slate-100">{record.title}</h3>
            {record.subtitle && (
              <p className="mt-0.5 text-[11px] text-slate-500">{record.subtitle}</p>
            )}

            <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
              {record.fields.map((field) => (
                <div key={field.label} className="min-w-0">
                  <dt className="text-[10px] uppercase tracking-wide text-slate-600">
                    {field.label}
                  </dt>
                  <dd className="truncate text-[11px] text-slate-300" title={field.value}>
                    {field.value}
                  </dd>
                </div>
              ))}
            </dl>

            {record.url && (
              <a
                href={record.url}
                target="_blank"
                rel="noreferrer"
                className="mt-2.5 inline-flex items-center gap-1 text-[11px] text-cyan-300/80 transition hover:text-cyan-200"
              >
                <FileText className="size-3" /> open record
                <ArrowUpRight className="size-3" />
              </a>
            )}
          </article>
        );
      })}
    </div>
  );
}
