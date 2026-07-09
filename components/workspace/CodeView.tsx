"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import { languageOf, formatBytes } from "@/lib/client/files";
import type { Annotation, Finding, Loadable, Selection, Severity } from "@/lib/client/types";
import { Chat, External, Refresh, Sparkle } from "../icons";

export const ANN_COLORS: Record<Annotation["type"], string> = {
  info: "var(--color-ann-info)",
  function: "var(--color-ann-function)",
  class: "var(--color-ann-class)",
  important: "var(--color-ann-important)",
  warning: "var(--color-ann-warning)",
};

const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const HIGHLIGHT_LIMIT = 6000;

interface Props {
  path: string;
  githubUrl: string;
  size?: number;
  content: Loadable<string> | undefined;
  annotations: Loadable<Annotation[]> | undefined;
  // Present when the file can be annotated but hasn't been yet.
  onAnnotate?: () => void;
  findings: Finding[];
  activeAnnotation: number | null;
  reveal: { line: number; lineEnd: number; nonce: number } | null;
  onSelectAnnotation: (index: number | null) => void;
  onAsk: (selection: Selection, prompt?: string) => void;
  onRetry: () => void;
}

export default function CodeView({
  path,
  githubUrl,
  size,
  content,
  annotations,
  findings,
  activeAnnotation,
  reveal,
  onSelectAnnotation,
  onAsk,
  onRetry,
  onAnnotate,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [overlay, setOverlay] = useState<{ top: number; height: number; kind: "active" | "flash" } | null>(null);
  const [toolbar, setToolbar] = useState<{ x: number; y: number; selection: Selection } | null>(null);
  const selectRef = useRef(onSelectAnnotation);
  useEffect(() => {
    selectRef.current = onSelectAnnotation;
  }, [onSelectAnnotation]);

  const text = content?.status === "ready" ? content.data : "";
  const lines = useMemo(() => (text ? text.split("\n") : []), [text]);
  const anns = useMemo(() => (annotations?.status === "ready" ? annotations.data : []), [annotations]);

  // Line -> narrowest covering annotation, and line -> worst finding severity.
  const lineAnn = useMemo(() => {
    const map = new Map<number, number>();
    anns.forEach((a, i) => {
      for (let l = a.lineStart; l <= a.lineEnd; l++) {
        const prev = map.get(l);
        if (prev === undefined || anns[prev].lineEnd - anns[prev].lineStart > a.lineEnd - a.lineStart) map.set(l, i);
      }
    });
    return map;
  }, [anns]);

  const lineSev = useMemo(() => {
    const map = new Map<number, Severity>();
    for (const f of findings) {
      const prev = map.get(f.line);
      if (!prev || SEV_RANK[f.severity] < SEV_RANK[prev]) map.set(f.line, f.severity);
    }
    return map;
  }, [findings]);

  const lineProps = useCallback(
    (n: number) => {
      const idx = lineAnn.get(n);
      const sev = lineSev.get(n);
      const props: Record<string, unknown> = { className: "code-line", "data-line": n };
      const style: Record<string, string> = {};
      if (idx !== undefined) {
        props["data-ann"] = idx;
        if (lineAnn.get(n - 1) !== idx) props["data-ann-start"] = "";
        style["--ann-color"] = ANN_COLORS[anns[idx].type];
        props.onClick = () => {
          if (!window.getSelection()?.isCollapsed) return;
          selectRef.current(idx);
        };
        props.style = { cursor: "pointer" };
      }
      if (sev) {
        props["data-sev"] = sev;
        style["--sev-color"] = `var(--color-sev-${sev})`;
      }
      props.style = { ...(props.style as object), ...style };
      return props;
    },
    [lineAnn, lineSev, anns],
  );

  const highlighted = useMemo(() => {
    if (!text) return null;
    const language = lines.length > HIGHLIGHT_LIMIT ? "text" : languageOf(path);
    return (
      <SyntaxHighlighter
        language={language}
        style={vscDarkPlus}
        showLineNumbers
        wrapLines
        lineProps={lineProps as never}
        customStyle={{
          margin: 0,
          padding: "0.75rem 0 2rem",
          background: "transparent",
          fontSize: "13px",
          lineHeight: "1.5",
          minWidth: "max-content",
          overflow: "visible",
        }}
        codeTagProps={{ style: { fontFamily: "var(--font-mono)" } }}
        lineNumberStyle={{
          minWidth: "3.5em",
          paddingRight: "1.25em",
          color: "#5b5b64",
          userSelect: "none",
          textAlign: "right",
          display: "inline-block",
        }}
      >
        {text}
      </SyntaxHighlighter>
    );
  }, [text, lines.length, path, lineProps]);

  const measure = useCallback((start: number, end: number) => {
    const root = innerRef.current;
    const first = root?.querySelector<HTMLElement>(`[data-line="${start}"]`);
    const last = root?.querySelector<HTMLElement>(`[data-line="${end}"]`) ?? first;
    if (!first || !last) return null;
    return { top: first.offsetTop, height: last.offsetTop + last.offsetHeight - first.offsetTop, first };
  }, []);

  // Outline the active annotation's range.
  useLayoutEffect(() => {
    if (activeAnnotation === null || !anns[activeAnnotation]) {
      // Overlay geometry comes from measuring rendered lines, so it has to be set after layout.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOverlay((o) => (o?.kind === "active" ? null : o));
      return;
    }
    const a = anns[activeAnnotation];
    const box = measure(a.lineStart, a.lineEnd);
    if (!box) return;
    setOverlay({ top: box.top, height: box.height, kind: "active" });
    const scroller = scrollRef.current!;
    if (box.top < scroller.scrollTop || box.top > scroller.scrollTop + scroller.clientHeight - 40) {
      scroller.scrollTo({ top: Math.max(0, box.top - 80), behavior: "smooth" });
    }
  }, [activeAnnotation, anns, measure, highlighted]);

  // Jump to a line (from citations, problems, search) and flash it.
  useLayoutEffect(() => {
    if (!reveal || !highlighted) return;
    const box = measure(reveal.line, Math.max(reveal.line, reveal.lineEnd));
    if (!box) return;
    scrollRef.current?.scrollTo({ top: Math.max(0, box.top - scrollRef.current.clientHeight / 3) });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOverlay({ top: box.top, height: box.height, kind: "flash" });
    const t = setTimeout(() => setOverlay((o) => (o?.kind === "flash" ? null : o)), 1600);
    return () => clearTimeout(t);
  }, [reveal, highlighted, measure]);

  const lineOf = (node: Node | null) => {
    const el = node instanceof Element ? node : node?.parentElement;
    const lineEl = el?.closest<HTMLElement>("[data-line]");
    return lineEl ? Number(lineEl.dataset.line) : null;
  };

  const handleMouseUp = () => {
    requestAnimationFrame(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim() || !innerRef.current?.contains(sel.anchorNode)) {
        setToolbar(null);
        return;
      }
      const a = lineOf(sel.anchorNode);
      const b = lineOf(sel.focusNode);
      if (a === null || b === null) return;
      const lineStart = Math.min(a, b);
      const lineEnd = Math.max(a, b);
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      setToolbar({
        x: Math.min(window.innerWidth - 230, Math.max(8, rect.left + rect.width / 2 - 110)),
        y: Math.min(window.innerHeight - 80, Math.max(56, rect.bottom + 8 > window.innerHeight - 60 ? rect.top - 48 : rect.bottom + 8)),
        selection: { path, lineStart, lineEnd, text: lines.slice(lineStart - 1, lineEnd).join("\n") },
      });
    });
  };

  const ask = (prompt?: string) => {
    if (!toolbar) return;
    onAsk(toolbar.selection, prompt);
    setToolbar(null);
    window.getSelection()?.removeAllRanges();
  };

  const crumbs = path.split("/");
  const annStatus = annotations?.status;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-3 px-4 h-9 border-b border-line text-xs text-muted shrink-0">
        <nav className="flex items-center gap-1 min-w-0 truncate font-mono" aria-label="File path">
          {crumbs.map((c, i) => (
            <span key={i} className={i === crumbs.length - 1 ? "text-fg" : ""}>
              {c}
              {i < crumbs.length - 1 && <span className="mx-1 text-line-2">/</span>}
            </span>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          {annStatus === "loading" && (
            <span className="flex items-center gap-1.5 text-accent">
              <Sparkle size={13} className="animate-spin [animation-duration:2.5s]" /> Annotating…
            </span>
          )}
          {annStatus === "ready" && <span>{anns.length} annotations</span>}
          {onAnnotate && (
            <button onClick={onAnnotate} className="flex items-center gap-1.5 text-accent hover:text-fg" title="Generate AI annotations for this file (one AI request)">
              <Sparkle size={13} /> Annotate
            </button>
          )}
          {lines.length > 0 && <span className="tabular-nums hidden sm:inline">{lines.length.toLocaleString()} lines</span>}
          {size !== undefined && <span className="tabular-nums hidden sm:inline">{formatBytes(size)}</span>}
          <a href={githubUrl} target="_blank" rel="noreferrer" className="hover:text-fg flex items-center gap-1">
            GitHub <External size={12} />
          </a>
        </div>
      </div>

      <div ref={scrollRef} className="code-view relative flex-1 min-h-0 overflow-auto" onMouseUp={handleMouseUp} onScroll={() => toolbar && setToolbar(null)}>
        {content?.status === "error" ? (
          <div className="p-8 text-sm">
            <p className="text-sev-critical mb-3">Couldn&apos;t load this file: {content.error}</p>
            <button onClick={onRetry} className="flex items-center gap-1.5 px-3 h-8 rounded-md border border-line hover:bg-white/5 text-fg-2">
              <Refresh size={14} /> Retry
            </button>
          </div>
        ) : !text && content?.status !== "ready" ? (
          <div className="p-4 space-y-2" aria-busy="true">
            {Array.from({ length: 18 }, (_, i) => (
              <div key={i} className="skeleton h-3.5" style={{ width: `${20 + ((i * 37) % 60)}%`, marginLeft: (i % 4) * 16 }} />
            ))}
          </div>
        ) : !text ? (
          <p className="p-8 text-sm text-muted">This file is empty.</p>
        ) : (
          <div ref={innerRef} className="relative">
            {overlay && (
              <div
                aria-hidden
                className={`absolute left-0 right-0 pointer-events-none transition-all duration-200 ${
                  overlay.kind === "active" ? "bg-accent/[0.07] border-y border-accent/30" : "bg-sev-medium/10 border-y border-sev-medium/40"
                }`}
                style={{ top: overlay.top, height: overlay.height }}
              />
            )}
            {highlighted}
          </div>
        )}
      </div>

      {toolbar && (
        <div
          className="fixed z-50 flex items-center gap-1 p-1 rounded-lg bg-panel-3 border border-line-2 shadow-2xl shadow-black/60"
          style={{ left: toolbar.x, top: toolbar.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <span className="px-2 text-[11px] text-muted tabular-nums">
            L{toolbar.selection.lineStart}
            {toolbar.selection.lineEnd !== toolbar.selection.lineStart && `–${toolbar.selection.lineEnd}`}
          </span>
          <button onClick={() => ask("Explain this code.")} className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs text-fg hover:bg-white/10">
            <Sparkle size={13} /> Explain
          </button>
          <button onClick={() => ask()} className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs bg-accent text-black font-medium hover:bg-accent/90">
            <Chat size={13} /> Ask AI
          </button>
        </div>
      )}
    </div>
  );
}
