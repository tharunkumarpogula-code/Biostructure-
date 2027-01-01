"use client";

import { ArrowUpRight, Database } from "lucide-react";
import type { Database as DbName, EvidenceRecord } from "@/lib/types";

const DB_STYLES: Record<DbName, { badge: string; dot: string }> = {
  UniProt: { badge: "border-cobalt/40 text-cobalt", dot: "bg-cobalt" },
  "RCSB PDB": { badge: "border-lab-green/40 text-lab-green", dot: "bg-lab-green" },
  "RCSB CCD": { badge: "border-brass/50 text-brass", dot: "bg-brass" },
  "AlphaFold DB": { badge: "border-brass/50 text-brass", dot: "bg-brass" },
  "NCBI Gene": { badge: "border-lamp-warn/50 text-lamp-warn", dot: "bg-lamp-warn" },
  InterPro: { badge: "border-oxblood/40 text-oxblood", dot: "bg-oxblood" },
  "NVIDIA NIM": { badge: "border-cobalt/40 text-cobalt", dot: "bg-cobalt" },
};

export default function EvidencePanel({ records }: { records: EvidenceRecord[] }) {
  if (records.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex size-14 items-center justify-center border border-rule-strong bg-card">
          <Database className="size-6 text-ink-faint" strokeWidth={1.4} />
        </div>
        <p className="font-serif text-base text-ink">No records catalogued</p>
        <p className="max-w-xs text-[11.5px] leading-relaxed text-ink-faint">
          Every database or hosted-model record the agent consults is filed here with its source
          and identifiers.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 p-3">
      {records.map((record, index) => {
        const style = DB_STYLES[record.database];
        return (
          <article
            key={`${record.database}-${record.id}-${record.title}`}
            className="animate-rise border border-rule bg-card p-3"
          >
            <div className="flex items-center justify-between gap-2 border-b border-dotted border-rule pb-1.5">
              <span className={`lab-stamp ${style.badge}`}>
                <span className={`led ${style.dot}`} />
                {record.database}
              </span>
              <span className="truncate font-mono text-[8.5px] uppercase tracking-[0.1em] text-ink-faint">
                Rec. {String(index + 1).padStart(2, "0")} · {record.id}
              </span>
            </div>

            <h3 className="mt-2 font-serif text-[14px] font-semibold leading-snug text-ink">
              {record.title}
            </h3>
            {record.subtitle && (
              <p className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-[0.08em] text-ink-faint">
                {record.subtitle}
              </p>
            )}

            <dl className="mt-2 grid grid-cols-2 gap-x-3">
              {record.fields.map((field) => (
                <div
                  key={field.label}
                  className="min-w-0 border-b border-dotted border-rule/80 py-1"
                >
                  <dt className="font-mono text-[8px] uppercase tracking-[0.12em] text-ink-faint">
                    {field.label}
                  </dt>
                  <dd className="truncate text-[11px] text-ink-soft" title={field.value}>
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
                className="mt-2.5 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-cobalt transition hover:underline"
              >
                Open record
                <ArrowUpRight className="size-3" />
              </a>
            )}
          </article>
        );
      })}
    </div>
  );
}
