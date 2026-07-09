"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cacheAi, cachedAi, postJson, streamPost } from "@/lib/client/api";
import { compact, formatBytes } from "@/lib/client/files";
import type { LanguageStat, Manifest } from "@/lib/client/types";
import Markdown from "../Markdown";
import { useWorkspace } from "./context";
import { Branch, Fork, Graph, Package, Refresh, Shield, Sparkle, Star } from "../icons";

// Categorical slots (dark steps), validated against the panel surface. Fixed
// order; anything past slot 7 folds into "Other" (neutral).
const SLOTS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9"];
const OTHER = "#5b5b64";

function LanguageBar({ languages, totalFiles }: { languages: LanguageStat[]; totalFiles: number }) {
  const [hover, setHover] = useState<{ i: number; x: number; w: number } | null>(null);
  const segments = useMemo(() => {
    const known = languages.filter((l) => l.name !== "Other" && l.bytes > 0);
    const head = known.slice(0, SLOTS.length);
    const rest = [...known.slice(SLOTS.length), ...languages.filter((l) => l.name === "Other")];
    const total = languages.reduce((s, l) => s + l.bytes, 0) || 1;
    const segs = head.map((l, i) => ({ name: l.name, bytes: l.bytes, count: l.count, color: SLOTS[i], pct: (l.bytes / total) * 100 }));
    const otherBytes = rest.reduce((s, l) => s + l.bytes, 0);
    if (otherBytes > 0) {
      segs.push({ name: "Other", bytes: otherBytes, count: rest.reduce((s, l) => s + l.count, 0), color: OTHER, pct: (otherBytes / total) * 100 });
    }
    return segs;
  }, [languages]);
  const barRef = useRef<HTMLDivElement>(null);

  if (!segments.length) return null;
  const active = hover ? segments[hover.i] : null;

  return (
    <div>
      <div className="relative">
        <div
          ref={barRef}
          className="flex h-3 gap-[2px] rounded-[4px] overflow-hidden"
          role="img"
          aria-label={`Language composition: ${segments.map((s) => `${s.name} ${s.pct.toFixed(1)}%`).join(", ")}`}
          onMouseLeave={() => setHover(null)}
        >
          {segments.map((s, i) => (
            <div
              key={s.name}
              className="h-full min-w-[3px] transition-opacity"
              style={{ width: `${s.pct}%`, background: s.color, opacity: hover && hover.i !== i ? 0.45 : 1 }}
              onMouseMove={(e) => {
                const r = barRef.current!.getBoundingClientRect();
                setHover({ i, x: e.clientX - r.left, w: r.width });
              }}
            />
          ))}
        </div>
        {active && (
          <div
            className="absolute bottom-5 z-10 -translate-x-1/2 pointer-events-none whitespace-nowrap rounded-md border border-line-2 bg-panel-3 px-2.5 py-1.5 text-xs shadow-xl"
            style={{ left: Math.min(Math.max(hover!.x, 70), hover!.w - 70) }}
          >
            <div className="flex items-center gap-1.5 text-fg font-medium">
              <span className="size-2 rounded-full" style={{ background: active.color }} />
              {active.name}
            </div>
            <div className="text-fg-2 tabular-nums mt-0.5">
              {active.pct.toFixed(1)}% · {formatBytes(active.bytes)} · {active.count} files
            </div>
          </div>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
        {segments.map((s) => (
          <li key={s.name} className="flex items-center gap-1.5 text-xs text-fg-2">
            <span className="size-2 rounded-full" style={{ background: s.color }} />
            {s.name}
            <span className="text-muted tabular-nums">{s.pct.toFixed(1)}%</span>
          </li>
        ))}
      </ul>
      <p className="sr-only">{totalFiles} files analysed</p>
    </div>
  );
}

function StatTile({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-center gap-1.5 text-xs text-muted">
        {icon}
        {label}
      </div>
      <div className="text-2xl font-semibold text-fg mt-1">{value}</div>
    </div>
  );
}

interface Props {
  onOpenGraph: () => void;
  onOpenScan: () => void;
  aiAuto: boolean;
}

export default function OverviewView({ onOpenGraph, onOpenScan, aiAuto }: Props) {
  const { repo } = useWorkspace();
  const [summary, setSummary] = useState("");
  const [summaryState, setSummaryState] = useState<"checking" | "idle" | "loading" | "streaming" | "done" | "error">("checking");
  const [summaryError, setSummaryError] = useState("");
  const [manifests, setManifests] = useState<Manifest[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const ref = useMemo(() => ({ owner: repo.owner, repo: repo.repo, sha: repo.sha }), [repo.owner, repo.repo, repo.sha]);
  const cacheKey = `summary:${ref.owner}/${ref.repo}@${ref.sha}`;
  const autoRef = useRef(aiAuto);
  useEffect(() => {
    autoRef.current = aiAuto;
  }, [aiAuto]);

  const loadSummary = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setSummary("");
    setSummaryState("loading");
    try {
      const { text } = await streamPost(
        "/api/summarize",
        ref,
        (text) => {
          setSummary(text);
          setSummaryState("streaming");
        },
        ctrl.signal,
      );
      setSummaryState("done");
      if (text.trim()) cacheAi(cacheKey, text);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setSummaryError((e as Error).message);
      setSummaryState("error");
    }
  }, [ref, cacheKey]);

  // Show an existing overview (browser or server cache) without calling the
  // model; only generate one automatically in auto mode.
  useEffect(() => {
    let cancelled = false;
    const local = cachedAi<string>(cacheKey);
    if (local) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSummary(local);
      setSummaryState("done");
    } else {
      fetch("/api/summarize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...ref, peek: true }) })
        .then((res) => (res.status === 200 ? res.text() : null))
        .catch(() => null)
        .then((text) => {
          if (cancelled) return;
          if (text) {
            cacheAi(cacheKey, text);
            setSummary(text);
            setSummaryState("done");
          } else if (autoRef.current) loadSummary();
          else setSummaryState("idle");
        });
    }
    return () => {
      cancelled = true;
    };
  }, [ref, cacheKey, loadSummary]);

  useEffect(() => {
    postJson<{ manifests: Manifest[] }>("/api/deps", ref)
      .then((d) => setManifests(d.manifests))
      .catch(() => setManifests([]));
  }, [ref]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const updated = new Date(repo.updatedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-6 py-8">
        <header className="mb-8">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted mb-1">
            <span>{repo.owner}</span>
            <span className="text-line-2">/</span>
          </div>
          <h1 className="text-3xl font-semibold text-fg tracking-tight">{repo.repo}</h1>
          {repo.description && <p className="text-fg-2 mt-2 max-w-3xl">{repo.description}</p>}
          <div className="flex flex-wrap items-center gap-2 mt-4 text-xs">
            {repo.license && <span className="px-2 h-6 inline-flex items-center rounded-full border border-line text-fg-2">{repo.license}</span>}
            {repo.topics.slice(0, 8).map((t) => (
              <span key={t} className="px-2 h-6 inline-flex items-center rounded-full bg-accent/10 text-accent">
                {t}
              </span>
            ))}
            <span className="text-muted">Last push {updated}</span>
            {repo.homepage && (
              <a href={repo.homepage} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                {repo.homepage.replace(/^https?:\/\//, "")}
              </a>
            )}
          </div>
        </header>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <StatTile label="Stars" value={compact(repo.stars)} icon={<Star size={13} />} />
          <StatTile label="Forks" value={compact(repo.forks)} icon={<Fork size={13} />} />
          <StatTile label="Files" value={compact(repo.files.length)} icon={<Package size={13} />} />
          <StatTile label="Branches" value={repo.branches.length >= 100 ? "100+" : String(repo.branches.length || 1)} icon={<Branch size={13} />} />
        </div>

        <section className="rounded-xl border border-line bg-panel p-5 mb-6">
          <h2 className="text-sm font-medium text-fg mb-4">Languages by size</h2>
          <LanguageBar languages={repo.analysis.languages} totalFiles={repo.analysis.totalFiles} />
        </section>

        <div className="grid lg:grid-cols-[1fr_300px] gap-6">
          <section className="rounded-xl border border-line bg-panel p-5 min-w-0">
            <div className="flex items-center gap-2 mb-4">
              <Sparkle size={15} className="text-accent" />
              <h2 className="text-sm font-medium text-fg">AI overview</h2>
              {(summaryState === "done" || summaryState === "error") && (
                <button onClick={loadSummary} className="ml-auto flex items-center gap-1 text-xs text-muted hover:text-fg">
                  <Refresh size={12} /> Regenerate
                </button>
              )}
            </div>
            {summaryState === "idle" ? (
              <div className="text-sm text-muted">
                <p className="mb-3">A walkthrough of what this repo does, how it&apos;s organized and where to start reading. Uses one AI request.</p>
                <button
                  onClick={loadSummary}
                  className="flex items-center gap-1.5 px-3 h-8 rounded-md bg-accent/15 text-accent hover:bg-accent/25 text-xs font-medium"
                >
                  <Sparkle size={13} /> Generate overview
                </button>
              </div>
            ) : summaryState === "checking" || summaryState === "loading" ? (
              <div className="space-y-2.5" aria-busy="true">
                {[90, 75, 82, 60, 70].map((w, i) => (
                  <div key={i} className="skeleton h-3" style={{ width: `${w}%` }} />
                ))}
              </div>
            ) : summaryState === "error" ? (
              <p className="text-sm text-sev-critical">Couldn&apos;t generate the overview: {summaryError}</p>
            ) : (
              <Markdown streaming={summaryState === "streaming"}>{summary}</Markdown>
            )}
          </section>

          <aside className="space-y-6">
            <div className="grid gap-2">
              <button onClick={onOpenGraph} className="flex items-center gap-3 rounded-xl border border-line bg-panel p-4 text-left hover:border-line-2 hover:bg-panel-2">
                <Graph size={18} className="text-accent shrink-0" />
                <span>
                  <span className="block text-sm text-fg">Architecture map</span>
                  <span className="block text-xs text-muted">How modules import each other</span>
                </span>
              </button>
              <button onClick={onOpenScan} className="flex items-center gap-3 rounded-xl border border-line bg-panel p-4 text-left hover:border-line-2 hover:bg-panel-2">
                <Shield size={18} className="text-accent shrink-0" />
                <span>
                  <span className="block text-sm text-fg">Review scan</span>
                  <span className="block text-xs text-muted">Find bugs and security issues</span>
                </span>
              </button>
            </div>

            <section className="rounded-xl border border-line bg-panel p-4">
              <h2 className="text-sm font-medium text-fg mb-3 flex items-center gap-2">
                <Package size={14} className="text-muted" /> Dependencies
              </h2>
              {manifests === null ? (
                <div className="space-y-2">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="skeleton h-3" />
                  ))}
                </div>
              ) : manifests.length === 0 ? (
                <p className="text-xs text-muted">No dependency manifests found.</p>
              ) : (
                <div className="space-y-4">
                  {manifests.map((m) => (
                    <DependencyList key={m.path} manifest={m} />
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}

function DependencyList({ manifest }: { manifest: Manifest }) {
  const { openFile } = useWorkspace();
  const [showAll, setShowAll] = useState(false);
  const all = [...manifest.runtime.map((d) => ({ ...d, dev: false })), ...manifest.dev.map((d) => ({ ...d, dev: true }))];
  const shown = showAll ? all : all.slice(0, 10);
  return (
    <div>
      <button onClick={() => openFile(manifest.path)} className="flex items-center gap-2 text-xs font-mono text-accent hover:underline mb-1.5">
        {manifest.path}
        <span className="text-muted no-underline font-sans">{manifest.ecosystem}</span>
      </button>
      <ul className="space-y-0.5">
        {shown.map((d) => (
          <li key={`${d.name}-${d.dev}`} className="flex items-baseline gap-2 text-xs">
            <span className="font-mono text-fg-2 truncate">{d.name}</span>
            {d.dev && <span className="text-[10px] text-muted border border-line rounded px-1">dev</span>}
            <span className="ml-auto font-mono text-muted truncate max-w-24">{d.version}</span>
          </li>
        ))}
      </ul>
      {all.length > 10 && (
        <button onClick={() => setShowAll(!showAll)} className="text-xs text-muted hover:text-fg mt-1.5">
          {showAll ? "Show less" : `Show all ${all.length}`}
        </button>
      )}
    </div>
  );
}
