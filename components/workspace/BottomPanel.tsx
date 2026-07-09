"use client";

import { useEffect, useRef } from "react";
import type { Annotation, Finding, Loadable } from "@/lib/client/types";
import { ANN_COLORS } from "./CodeView";
import { SeverityPill } from "./ScanView";
import { Close, Refresh, Sparkle } from "../icons";

export type BottomTab = "annotations" | "problems";

interface Props {
  tab: BottomTab;
  onTab: (tab: BottomTab) => void;
  onClose: () => void;
  path: string | null;
  annotations: Loadable<Annotation[]> | undefined;
  findings: Finding[];
  totalFindings: number;
  activeAnnotation: number | null;
  onSelectAnnotation: (index: number) => void;
  onRevealLine: (line: number) => void;
  // Present when the open file can be annotated.
  onAnnotate?: () => void;
  onOpenReview: () => void;
}

export default function BottomPanel({
  tab,
  onTab,
  onClose,
  path,
  annotations,
  findings,
  totalFindings,
  activeAnnotation,
  onSelectAnnotation,
  onRevealLine,
  onAnnotate,
  onOpenReview,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeAnnotation === null) return;
    listRef.current?.querySelector(`[data-ann-index="${activeAnnotation}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeAnnotation]);

  const annCount = annotations?.status === "ready" ? annotations.data.length : null;
  const tabButton = (id: BottomTab, label: string, count: number | null) => (
    <button
      role="tab"
      aria-selected={tab === id}
      onClick={() => onTab(id)}
      className={`h-full px-3 text-[11px] uppercase tracking-wider border-b-2 ${
        tab === id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg-2"
      }`}
    >
      {label}
      {count !== null && <span className="ml-1.5 px-1.5 rounded-full bg-panel-3 text-fg-2 normal-case tabular-nums">{count}</span>}
    </button>
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-panel">
      <div className="flex items-center h-9 px-2 border-b border-line shrink-0" role="tablist">
        {tabButton("annotations", "Annotations", annCount)}
        {tabButton("problems", "Problems", findings.length)}
        <button onClick={onClose} className="ml-auto p-1.5 rounded text-muted hover:text-fg hover:bg-white/5" aria-label="Close panel">
          <Close size={14} />
        </button>
      </div>

      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto">
        {!path ? (
          <p className="p-4 text-sm text-muted">Open a file to see its annotations and problems.</p>
        ) : tab === "annotations" ? (
          !annotations ? (
            onAnnotate ? (
              <div className="p-4 text-sm text-muted">
                <p className="mb-3">This file hasn&apos;t been annotated yet. Annotating uses one AI request.</p>
                <button
                  onClick={onAnnotate}
                  className="flex items-center gap-1.5 px-3 h-7 rounded-md bg-accent/15 text-accent hover:bg-accent/25 text-xs font-medium"
                >
                  <Sparkle size={13} /> Annotate this file
                </button>
              </div>
            ) : (
              <p className="p-4 text-sm text-muted">Annotations are available for source files under 120 KB.</p>
            )
          ) : annotations.status === "loading" ? (
            <div className="p-3 space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-12" />
              ))}
            </div>
          ) : annotations.status === "error" ? (
            <div className="p-4 text-sm">
              <p className="text-sev-critical mb-2">Annotation failed: {annotations.error}</p>
              <button onClick={onAnnotate} className="flex items-center gap-1.5 px-3 h-7 rounded-md border border-line hover:bg-white/5 text-fg-2 text-xs">
                <Refresh size={13} /> Retry
              </button>
            </div>
          ) : annotations.data.length === 0 ? (
            <p className="p-4 text-sm text-muted">The model returned no annotations for this file.</p>
          ) : (
            <ul className="py-1">
              {annotations.data.map((a, i) => (
                <li key={i}>
                  <button
                    data-ann-index={i}
                    onClick={() => onSelectAnnotation(i)}
                    className={`w-full text-left flex gap-3 px-3 py-2 border-l-2 ${
                      activeAnnotation === i ? "bg-accent/10 border-accent" : "border-transparent hover:bg-white/[0.03]"
                    }`}
                  >
                    <span className="shrink-0 w-20 pt-0.5 font-mono text-[11px] text-muted tabular-nums">
                      L{a.lineStart}
                      {a.lineEnd !== a.lineStart && `–${a.lineEnd}`}
                    </span>
                    <span className="shrink-0 w-20 pt-0.5 flex items-center gap-1.5 text-[11px] text-fg-2 capitalize self-start">
                      <span className="size-2 rounded-sm" style={{ background: ANN_COLORS[a.type] }} />
                      {a.type}
                    </span>
                    <span className="text-[13px] leading-relaxed text-fg-2">{a.annotation}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : findings.length === 0 ? (
          <div className="p-4 text-sm text-muted">
            {totalFindings > 0 ? (
              <>No problems found in this file. </>
            ) : (
              <>Run a review scan to find bugs and security issues. </>
            )}
            <button onClick={onOpenReview} className="text-accent hover:underline">
              Open Review
            </button>
          </div>
        ) : (
          <ul className="py-1">
            {findings.map((f, i) => (
              <li key={i}>
                <button onClick={() => onRevealLine(f.line)} className="w-full text-left flex gap-3 px-3 py-2 hover:bg-white/[0.03]">
                  <span className="shrink-0 w-14 pt-0.5 font-mono text-[11px] text-muted tabular-nums">L{f.line}</span>
                  <SeverityPill severity={f.severity} />
                  <span className="min-w-0">
                    <span className="block text-[13px] text-fg">{f.title}</span>
                    <span className="block text-xs text-muted mt-0.5">{f.detail}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
