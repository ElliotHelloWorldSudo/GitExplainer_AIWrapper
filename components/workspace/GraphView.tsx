"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GraphData, Loadable } from "@/lib/client/types";
import { basename, dirname } from "@/lib/client/files";
import { folderGraph, groupKey, importCycles, layeredLayout, NODE_H, NODE_W } from "@/lib/client/graph";
import { useWorkspace } from "./context";
import { Alert, Graph as GraphIcon, Maximize, Minus, Plus, Refresh } from "../icons";

const SLOTS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9"];
const OTHER = "#5b5b64";
const PAD = 40;

interface Props {
  graph: Loadable<GraphData> | undefined;
  activeFile: string | null;
  onRetry: () => void;
}

type View = { x: number; y: number; k: number };

function truncate(text: string, max = 24) {
  return text.length > max ? `…${text.slice(-(max - 1))}` : text;
}

export default function GraphView({ graph, activeFile, onRetry }: Props) {
  const { openFile } = useWorkspace();
  const [mode, setMode] = useState<"folders" | "file">("folders");
  const [depth, setDepth] = useState(1);
  const [focus, setFocus] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  const data = graph?.status === "ready" ? graph.data : null;

  const stats = useMemo(() => {
    if (!data) return null;
    const inDeg = new Map<string, number>();
    const outDeg = new Map<string, number>();
    for (const e of data.edges) {
      inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
      outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    }
    const hubs = [...inDeg].sort((a, b) => b[1] - a[1]).slice(0, 8);
    // Type-only imports vanish at runtime, so they can't form a real cycle.
    return { inDeg, outDeg, hubs, cycles: importCycles(data.nodes, data.edges.filter((e) => !e.typeOnly)) };
  }, [data]);

  // Colour follows the top-level folder (largest first), never rank in the current view.
  const colorOf = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of data?.nodes ?? []) counts.set(groupKey(n, 1), (counts.get(groupKey(n, 1)) ?? 0) + 1);
    const order = [...counts].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const map = new Map(order.slice(0, SLOTS.length).map((k, i) => [k, SLOTS[i]]));
    const top = (id: string) => (id === "(root)" || !id.includes("/") ? "(root)" : id.split("/")[0]);
    // Folder ids like "src" are their own top-level group; file ids map through their first segment.
    const get = (id: string) => map.get(data?.nodes.includes(id) ? groupKey(id, 1) : top(id + "/")) ?? OTHER;
    return { get, legend: [...map], more: order.length > SLOTS.length };
  }, [data]);

  const focusFile = useMemo(() => {
    if (!data) return null;
    if (focus && data.nodes.includes(focus)) return focus;
    if (activeFile && data.nodes.includes(activeFile)) return activeFile;
    return stats?.hubs[0]?.[0] ?? data.nodes[0] ?? null;
  }, [data, focus, activeFile, stats]);

  const layout = useMemo(() => {
    if (!data) return null;
    if (mode === "folders") {
      const g = folderGraph(data.nodes, data.edges, depth);
      const l = layeredLayout(g.ids, g.edges);
      return { ...l, label: (id: string) => id, meta: (id: string) => `${g.files.get(id)} files`, shown: g.ids.length, total: g.total };
    }
    if (!focusFile) return null;
    const importers = data.edges.filter((e) => e.to === focusFile).map((e) => e.from);
    const imports = data.edges.filter((e) => e.from === focusFile).map((e) => e.to);
    const cap = 40;
    const left = importers.slice(0, cap);
    const right = imports.filter((p) => !left.includes(p)).slice(0, cap);
    const column = (ids: string[], x: number) => {
      const h = ids.length * (NODE_H + 14) - 14;
      return ids.map((id, i) => ({ id, x, y: i * (NODE_H + 14) - h / 2, layer: 0 }));
    };
    const nodes = [
      ...column(left, 0),
      { id: focusFile, x: NODE_W + 120, y: -NODE_H / 2, layer: 1 },
      ...column(right, 2 * (NODE_W + 120)),
    ];
    const minY = Math.min(...nodes.map((n) => n.y));
    nodes.forEach((n) => (n.y -= minY));
    const edges = [
      ...left.map((id) => ({ from: id, to: focusFile, weight: 1, back: false })),
      ...right.map((id) => ({ from: focusFile, to: id, weight: 1, back: false })),
    ];
    return {
      nodes,
      edges,
      width: right.length ? 3 * NODE_W + 240 : left.length ? 2 * NODE_W + 120 : NODE_W,
      height: Math.max(...nodes.map((n) => n.y)) + NODE_H,
      label: (id: string) => basename(id),
      meta: (id: string) => dirname(id) || "(root)",
      shown: nodes.length,
      total: importers.length + imports.length + 1,
    };
  }, [data, mode, depth, focusFile]);

  const fit = useCallback(() => {
    const svg = svgRef.current;
    if (!svg || !layout) return;
    const { width, height } = svg.getBoundingClientRect();
    const k = Math.min(1.2, (width - PAD * 2) / Math.max(layout.width, 1), (height - PAD * 2) / Math.max(layout.height, 1));
    // Keep labels legible: below this zoom, pin to the top and let the user pan.
    const kk = Math.max(0.6, k);
    const contentH = layout.height * kk;
    setView({ k: kk, x: (width - layout.width * kk) / 2, y: contentH > height - PAD * 2 ? PAD : (height - contentH) / 2 });
  }, [layout]);

  useEffect(fit, [fit]);

  const onWheel = (e: React.WheelEvent) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    setView((v) => {
      const k = Math.min(3, Math.max(0.1, v.k * Math.exp(-e.deltaY * 0.0015)));
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  };

  const zoom = (factor: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const px = rect.width / 2;
    const py = rect.height / 2;
    setView((v) => {
      const k = Math.min(3, Math.max(0.1, v.k * factor));
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  };

  const highlight = hovered ?? selected;
  const linked = useMemo(() => {
    if (!highlight || !layout) return null;
    const s = new Set([highlight]);
    for (const e of layout.edges) {
      if (e.from === highlight) s.add(e.to);
      if (e.to === highlight) s.add(e.from);
    }
    return s;
  }, [highlight, layout]);

  const onNodeClick = (id: string) => {
    if (drag.current?.moved) return;
    if (mode === "file") {
      if (id === focusFile) openFile(id);
      else setFocus(id);
    } else {
      setSelected(selected === id ? null : id);
    }
  };

  const selectedFiles = useMemo(() => {
    if (mode !== "folders" || !selected || !data) return [];
    return data.nodes.filter((n) => groupKey(n, depth) === selected);
  }, [mode, selected, data, depth]);

  if (!graph || graph.status === "loading") {
    return (
      <div className="h-full grid place-items-center text-sm text-muted">
        <div className="text-center">
          <GraphIcon size={28} className="mx-auto mb-3 text-accent animate-pulse" />
          Reading source files and resolving imports…
        </div>
      </div>
    );
  }
  if (graph.status === "error") {
    return (
      <div className="h-full grid place-items-center text-sm">
        <div className="text-center">
          <p className="text-sev-critical mb-3">Couldn&apos;t build the graph: {graph.error}</p>
          <button onClick={onRetry} className="inline-flex items-center gap-1.5 px-3 h-8 rounded-md border border-line hover:bg-white/5 text-fg-2">
            <Refresh size={14} /> Retry
          </button>
        </div>
      </div>
    );
  }

  const g = graph.data;
  const nodeById = new Map(layout?.nodes.map((n) => [n.id, n]));

  return (
    <div className="h-full flex min-h-0">
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2 border-b border-line text-xs">
          <div className="flex rounded-md border border-line overflow-hidden" role="tablist">
            {(["folders", "file"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`px-3 h-7 ${mode === m ? "bg-accent/15 text-fg" : "text-fg-2 hover:bg-white/5"}`}
              >
                {m === "folders" ? "Folder map" : "File imports"}
              </button>
            ))}
          </div>
          {mode === "folders" ? (
            <label className="flex items-center gap-2 text-muted">
              Depth
              <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} className="bg-panel-2 border border-line rounded h-7 px-2 text-fg">
                {[1, 2, 3, 4].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="flex items-center gap-2 text-muted min-w-0">
              Focus
              <select
                value={focusFile ?? ""}
                onChange={(e) => setFocus(e.target.value)}
                className="bg-panel-2 border border-line rounded h-7 px-2 text-fg max-w-72 font-mono"
              >
                {[...g.nodes].sort().map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="text-muted">
            {layout && layout.shown < layout.total ? `Showing ${layout.shown} of ${layout.total}` : null}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={() => zoom(1 / 1.25)} className="p-1.5 rounded hover:bg-white/5 text-fg-2" aria-label="Zoom out">
              <Minus size={14} />
            </button>
            <button onClick={() => zoom(1.25)} className="p-1.5 rounded hover:bg-white/5 text-fg-2" aria-label="Zoom in">
              <Plus size={14} />
            </button>
            <button onClick={fit} className="p-1.5 rounded hover:bg-white/5 text-fg-2" aria-label="Fit to view">
              <Maximize size={14} />
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 bg-[radial-gradient(circle,_#1c1c20_1px,_transparent_1px)] [background-size:20px_20px]">
          {g.edges.length === 0 ? (
            <div className="absolute inset-0 grid place-items-center text-sm text-muted text-center px-6">
              No internal imports were detected. Import analysis supports JS/TS, Python, Go, Rust, Java/Kotlin, C/C++, Ruby and PHP.
            </div>
          ) : (
            <svg
              ref={svgRef}
              className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing select-none"
              onWheel={onWheel}
              onPointerDown={(e) => {
                (e.target as Element).setPointerCapture?.(e.pointerId);
                drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d) return;
                const dx = e.clientX - d.x;
                const dy = e.clientY - d.y;
                if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
                if (d.moved) setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
              }}
              onPointerUp={() => {
                setTimeout(() => (drag.current = null));
              }}
              role="img"
              aria-label={mode === "folders" ? "Folder dependency map" : `Imports of ${focusFile}`}
            >
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#5b5b64" />
                </marker>
                <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#a78bfa" />
                </marker>
              </defs>
              <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
                {layout?.edges.map((e) => {
                  const a = nodeById.get(e.from);
                  const b = nodeById.get(e.to);
                  if (!a || !b) return null;
                  const on = highlight && (e.from === highlight || e.to === highlight);
                  const x1 = a.x + NODE_W;
                  const y1 = a.y + NODE_H / 2;
                  const x2 = b.x;
                  const y2 = b.y + NODE_H / 2;
                  const d = e.back
                    ? `M${a.x + NODE_W / 2},${a.y + NODE_H} C${a.x + NODE_W / 2},${a.y + NODE_H + 60} ${b.x + NODE_W / 2},${b.y + NODE_H + 60} ${b.x + NODE_W / 2},${b.y + NODE_H}`
                    : `M${x1},${y1} C${x1 + 48},${y1} ${x2 - 48},${y2} ${x2},${y2}`;
                  return (
                    <path
                      key={`${e.from}>${e.to}`}
                      d={d}
                      fill="none"
                      stroke={on ? "#a78bfa" : "#3a3a42"}
                      strokeWidth={on ? 2 : Math.min(1 + Math.log2(e.weight), 4)}
                      strokeDasharray={e.back ? "4 4" : undefined}
                      opacity={highlight && !on ? 0.15 : 1}
                      markerEnd={on ? "url(#arrow-hi)" : "url(#arrow)"}
                    >
                      <title>
                        {e.from} → {e.to}
                        {e.weight > 1 ? ` (${e.weight} imports)` : ""}
                        {e.back ? " · part of a cycle" : ""}
                      </title>
                    </path>
                  );
                })}
                {layout?.nodes.map((n) => {
                  const dim = linked && !linked.has(n.id);
                  const isFocus = mode === "file" && n.id === focusFile;
                  const isSel = selected === n.id;
                  return (
                    <g
                      key={n.id}
                      transform={`translate(${n.x},${n.y})`}
                      opacity={dim ? 0.3 : 1}
                      onPointerEnter={() => setHovered(n.id)}
                      onPointerLeave={() => setHovered(null)}
                      onClick={() => onNodeClick(n.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        width={NODE_W}
                        height={NODE_H}
                        rx={8}
                        fill={isFocus ? "#211b38" : "#141417"}
                        stroke={isFocus || isSel ? "#a78bfa" : "#2c2c32"}
                        strokeWidth={isFocus || isSel ? 1.5 : 1}
                      />
                      <rect x={0} y={8} width={3} height={NODE_H - 16} rx={1.5} fill={colorOf.get(n.id)} />
                      <text x={12} y={17} fill="#ececef" fontSize={12} fontFamily="var(--font-mono)">
                        {truncate(layout.label(n.id))}
                      </text>
                      <text x={12} y={31} fill="#7c7c86" fontSize={10.5}>
                        {truncate(layout.meta(n.id), 30)}
                        {mode === "folders" && stats ? "" : ` · ${stats?.inDeg.get(n.id) ?? 0}↓ ${stats?.outDeg.get(n.id) ?? 0}↑`}
                      </text>
                      <title>{n.id}</title>
                    </g>
                  );
                })}
              </g>
            </svg>
          )}
          <div className="absolute left-3 bottom-3 rounded-lg border border-line bg-panel/90 backdrop-blur px-3 py-2 text-[11px] text-fg-2 max-w-[60%]">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {colorOf.legend.map(([k, c]) => (
                <span key={k} className="flex items-center gap-1.5">
                  <span className="w-[3px] h-3 rounded-sm" style={{ background: c }} />
                  {k}
                </span>
              ))}
              {colorOf.more && (
                <span className="flex items-center gap-1.5">
                  <span className="w-[3px] h-3 rounded-sm" style={{ background: OTHER }} />
                  other
                </span>
              )}
            </div>
            <div className="text-muted mt-1">
              Arrows point from importer to dependency{mode === "folders" ? "; dashed = cycle" : ""}. Cycles ignore type-only imports. Scroll to zoom, drag to pan.
            </div>
          </div>
        </div>
      </div>

      <aside className="w-72 shrink-0 border-l border-line overflow-y-auto hidden xl:block">
        <div className="p-4 border-b border-line text-xs text-muted">
          Analysed {g.analyzedFiles} of {g.totalCodeFiles} source files · {g.edges.length} internal imports
        </div>

        {selectedFiles.length > 0 && (
          <section className="p-4 border-b border-line">
            <h3 className="text-xs uppercase tracking-wider text-muted mb-2">{selected}</h3>
            <ul className="space-y-0.5 max-h-60 overflow-y-auto">
              {selectedFiles.map((f) => (
                <li key={f}>
                  <button
                    onClick={() => {
                      setMode("file");
                      setFocus(f);
                    }}
                    className="w-full text-left font-mono text-xs text-fg-2 hover:text-accent truncate"
                    title={f}
                  >
                    {f.slice(selected!.length + 1) || f}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {mode === "file" && focusFile && (
          <section className="p-4 border-b border-line">
            <h3 className="text-xs uppercase tracking-wider text-muted mb-2">Focused file</h3>
            <p className="font-mono text-xs text-fg break-all mb-2">{focusFile}</p>
            <p className="text-xs text-muted mb-3">
              Imported by {stats?.inDeg.get(focusFile) ?? 0} · imports {stats?.outDeg.get(focusFile) ?? 0}
            </p>
            <button onClick={() => openFile(focusFile)} className="text-xs text-accent hover:underline">
              Open file →
            </button>
          </section>
        )}

        <section className="p-4 border-b border-line">
          <h3 className="text-xs uppercase tracking-wider text-muted mb-2">Most imported</h3>
          <ol className="space-y-1">
            {stats?.hubs.map(([path, count]) => (
              <li key={path} className="flex items-center gap-2 text-xs">
                <button
                  onClick={() => {
                    setMode("file");
                    setFocus(path);
                  }}
                  className="font-mono text-fg-2 hover:text-accent truncate text-left"
                  title={path}
                >
                  {basename(path)}
                </button>
                <span className="ml-auto text-muted tabular-nums">{count}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="p-4">
          <h3 className="text-xs uppercase tracking-wider text-muted mb-2 flex items-center gap-1.5">
            Import cycles
            {stats && stats.cycles.length > 0 && <Alert size={12} className="text-sev-medium" />}
          </h3>
          {!stats?.cycles.length ? (
            <p className="text-xs text-muted">None found.</p>
          ) : (
            <ul className="space-y-2">
              {stats.cycles.slice(0, 6).map((c, i) => (
                <li key={i} className="rounded-md border border-line p-2">
                  <div className="text-[11px] text-muted mb-1">{c.length} files</div>
                  {c.slice(0, 5).map((p) => (
                    <button
                      key={p}
                      onClick={() => {
                        setMode("file");
                        setFocus(p);
                      }}
                      className="block font-mono text-xs text-fg-2 hover:text-accent truncate max-w-full text-left"
                      title={p}
                    >
                      {p}
                    </button>
                  ))}
                  {c.length > 5 && <span className="text-[11px] text-muted">+{c.length - 5} more</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}
