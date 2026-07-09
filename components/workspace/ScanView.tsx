"use client";

import { useMemo, useState } from "react";
import type { Category, Finding, ScanState, Severity } from "@/lib/client/types";
import { fileIcon } from "@/lib/client/files";
import { useWorkspace } from "./context";
import { Alert, Refresh, Shield, Stop } from "../icons";

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const CATEGORIES: Category[] = ["bug", "security", "performance", "maintainability"];
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function SeverityPill({ severity }: { severity: Severity }) {
  return (
    <span className="shrink-0 self-start inline-flex items-center gap-1.5 h-5 px-1.5 rounded border border-line text-[11px] capitalize text-fg-2">
      <span className="size-2 rounded-full" style={{ background: `var(--color-sev-${severity})` }} aria-hidden />
      {severity}
    </span>
  );
}

interface Props {
  scan: ScanState;
  onStart: () => void;
  onStop: () => void;
}

export default function ScanView({ scan, onStart, onStop }: Props) {
  const { openFile } = useWorkspace();
  const [severity, setSeverity] = useState<Set<Severity>>(new Set(SEVERITIES));
  const [category, setCategory] = useState<Category | "all">("all");
  const [open, setOpen] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = { critical: 0, high: 0, medium: 0, low: 0 } as Record<Severity, number>;
    for (const f of scan.findings) c[f.severity]++;
    return c;
  }, [scan.findings]);

  const grouped = useMemo(() => {
    const groups = new Map<string, Finding[]>();
    for (const f of scan.findings) {
      if (!severity.has(f.severity) || (category !== "all" && f.category !== category)) continue;
      if (!groups.has(f.path)) groups.set(f.path, []);
      groups.get(f.path)!.push(f);
    }
    return [...groups.entries()]
      .map(([path, items]) => [path, items.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.line - b.line)] as const)
      .sort((a, b) => RANK[a[1][0].severity] - RANK[b[1][0].severity] || b[1].length - a[1].length);
  }, [scan.findings, severity, category]);

  const running = scan.status === "running";
  const pct = scan.total ? Math.round((scan.done / scan.total) * 100) : 0;

  const toggleSeverity = (s: Severity) =>
    setSeverity((prev) => {
      const next = new Set(prev);
      if (next.has(s) && next.size > 1) next.delete(s);
      else next.add(s);
      return next;
    });

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-6 py-8">
        <header className="flex flex-wrap items-start gap-4 mb-6">
          <div className="flex-1 min-w-60">
            <h1 className="text-xl font-semibold text-fg flex items-center gap-2">
              <Shield size={20} className="text-accent" /> Code review scan
            </h1>
            <p className="text-sm text-muted mt-1 max-w-xl">
              Reviews up to 30 of the highest-risk source files (entry points, API routes, auth, data access) for bugs, security
              problems and performance issues. Findings also appear in the file tree, the editor gutter and the Problems panel.
            </p>
          </div>
          {running ? (
            <button onClick={onStop} className="flex items-center gap-2 h-9 px-4 rounded-lg border border-line-2 text-sm text-fg hover:bg-white/5">
              <Stop size={14} /> Stop
            </button>
          ) : (
            <button onClick={onStart} className="flex items-center gap-2 h-9 px-4 rounded-lg bg-accent text-black text-sm font-medium hover:bg-accent/90">
              {scan.status === "idle" ? <Shield size={15} /> : <Refresh size={15} />}
              {scan.status === "idle" ? "Run scan" : "Run again"}
            </button>
          )}
        </header>

        {scan.status !== "idle" && (
          <>
            {(running || scan.total > 0) && (
              <div className="mb-6">
                <div className="flex justify-between text-xs text-muted mb-1.5">
                  <span>{running ? `Reviewing ${scan.files.length} files…` : `Reviewed ${scan.files.length} files`}</span>
                  <span className="tabular-nums">
                    {scan.done}/{scan.total} batches
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-full bg-panel-3 overflow-hidden"
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="h-full bg-accent rounded-full transition-[width] duration-500" style={{ width: `${running ? Math.max(pct, 4) : 100}%` }} />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
              {SEVERITIES.map((s) => (
                <button
                  key={s}
                  onClick={() => toggleSeverity(s)}
                  aria-pressed={severity.has(s)}
                  className={`text-left rounded-xl border p-4 transition-colors ${
                    severity.has(s) ? "border-line-2 bg-panel" : "border-line bg-transparent opacity-50"
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-xs text-fg-2 capitalize">
                    <span className="size-2 rounded-full" style={{ background: `var(--color-sev-${s})` }} />
                    {s}
                  </span>
                  <span className="block text-2xl font-semibold text-fg mt-1">{counts[s]}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-4">
              <span className="text-xs text-muted mr-1">Category</span>
              {(["all", ...CATEGORIES] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => setCategory(c)}
                  className={`h-7 px-3 rounded-full text-xs capitalize border ${
                    category === c ? "border-accent/60 bg-accent/10 text-fg" : "border-line text-fg-2 hover:bg-white/5"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            {scan.errors.length > 0 && (
              <details className="mb-4 rounded-lg border border-sev-high/30 bg-sev-high/5 px-4 py-2 text-xs text-fg-2">
                <summary className="cursor-pointer flex items-center gap-2">
                  <Alert size={13} className="text-sev-high" /> {scan.errors.length} batch(es) failed
                </summary>
                <ul className="mt-2 space-y-1 font-mono text-muted">
                  {scan.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </details>
            )}

            {grouped.length === 0 ? (
              <p className="text-sm text-muted py-8 text-center">
                {running ? "Findings will appear here as each batch finishes." : "No findings match these filters."}
              </p>
            ) : (
              <div className="space-y-2">
                {grouped.map(([path, items]) => (
                  <section key={path} className="rounded-xl border border-line bg-panel overflow-hidden">
                    <button
                      onClick={() => setOpen(open === path ? null : path)}
                      className="w-full flex items-center gap-2 px-4 h-11 text-left hover:bg-white/[0.03]"
                      aria-expanded={open === path}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={fileIcon(path)} alt="" className="size-3.5" />
                      <span className="font-mono text-[13px] text-fg truncate">{path}</span>
                      <span className="ml-auto flex items-center gap-2 shrink-0">
                        <SeverityPill severity={items[0].severity} />
                        <span className="text-xs text-muted tabular-nums w-16 text-right">
                          {items.length} finding{items.length > 1 ? "s" : ""}
                        </span>
                      </span>
                    </button>
                    {(open === path || grouped.length <= 3) && (
                      <ul className="border-t border-line divide-y divide-line">
                        {items.map((f, i) => (
                          <li key={i} className="px-4 py-3">
                            <div className="flex items-start gap-3">
                              <SeverityPill severity={f.severity} />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                  <span className="text-sm text-fg font-medium">{f.title}</span>
                                  <span className="text-[11px] text-muted capitalize">{f.category}</span>
                                </div>
                                <p className="text-[13px] text-fg-2 mt-1 leading-relaxed">{f.detail}</p>
                                {f.fix && (
                                  <p className="text-[13px] text-fg-2 mt-1.5 leading-relaxed">
                                    <span className="text-muted">Fix: </span>
                                    {f.fix}
                                  </p>
                                )}
                              </div>
                              <button
                                onClick={() => openFile(f.path, f.line)}
                                className="shrink-0 font-mono text-xs text-accent hover:underline tabular-nums"
                              >
                                L{f.line} →
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
