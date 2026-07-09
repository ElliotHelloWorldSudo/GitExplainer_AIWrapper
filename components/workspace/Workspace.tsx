"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ACCESS_ERROR_EVENT,
  AI_SETTINGS_EVENT,
  cacheAi,
  cachedAi,
  loadFile,
  openKeySettings,
  postJson,
  reportAccessError,
  storage,
  store,
  streamNdjson,
} from "@/lib/client/api";
import type { AiStatus } from "@/lib/client/access";
import { basename, buildSuffixIndex, fileIcon, isCodeFile, languageOf } from "@/lib/client/files";
import type { Annotation, Finding, GraphData, Loadable, RepoData, ScanState, Selection, Severity, Tab } from "@/lib/client/types";
import { WorkspaceContext, type WorkspaceApi } from "./context";
import FileTree from "./FileTree";
import CodeView from "./CodeView";
import BottomPanel, { type BottomTab } from "./BottomPanel";
import ChatPanel, { type ChatHandle } from "./ChatPanel";
import OverviewView from "./OverviewView";
import GraphView from "./GraphView";
import ScanView from "./ScanView";
import QuickOpen from "./QuickOpen";
import {
  Branch,
  Chat,
  Close,
  Files,
  Github,
  Graph,
  Home,
  Key,
  PanelBottom,
  Search,
  Shield,
  Sparkle,
} from "../icons";

const ANNOTATE_LIMIT = 120000;
// Workspace only renders client-side, so reading navigator here can't cause a hydration mismatch.
const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const EMPTY_SCAN: ScanState = { status: "idle", files: [], total: 0, done: 0, findings: [], errors: [] };

const tabKey = (t: Tab) => (t.kind === "file" ? `file:${t.path}` : t.kind);
const SPECIAL: Record<Exclude<Tab["kind"], "file">, { label: string; icon: typeof Home }> = {
  overview: { label: "Overview", icon: Home },
  graph: { label: "Architecture", icon: Graph },
  scan: { label: "Review", icon: Shield },
};

interface LayoutPrefs {
  sidebar: number;
  chat: number;
  bottom: number;
  sidebarOpen: boolean;
  chatOpen: boolean;
  bottomOpen: boolean;
  // Generate annotations and the overview automatically instead of on request.
  aiAuto: boolean;
}

const DEFAULT_LAYOUT: LayoutPrefs = {
  sidebar: 272,
  chat: 400,
  bottom: 220,
  sidebarOpen: true,
  chatOpen: true,
  bottomOpen: true,
  aiAuto: false,
};
// In auto mode, a file is only annotated once it has been open this long, so
// clicking through files doesn't fire a model call for each one.
const AUTO_ANNOTATE_DELAY = 1500;

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function Resizer({ axis, onDrag }: { axis: "x" | "y"; onDrag: (delta: number) => void }) {
  const start = useRef<number | null>(null);
  return (
    <div
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      className={`group relative shrink-0 z-10 ${axis === "x" ? "w-px cursor-col-resize bg-line" : "h-px cursor-row-resize bg-line"}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = axis === "x" ? e.clientX : e.clientY;
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(e) => {
        if (start.current === null) return;
        const pos = axis === "x" ? e.clientX : e.clientY;
        onDrag(pos - start.current);
        start.current = pos;
      }}
      onPointerUp={() => {
        start.current = null;
        document.body.style.userSelect = "";
      }}
    >
      <div className={`absolute ${axis === "x" ? "inset-y-0 -left-1 -right-1" : "inset-x-0 -top-1 -bottom-1"} group-hover:bg-accent/40 transition-colors`} />
    </div>
  );
}

interface Props {
  repo: RepoData;
  ai: AiStatus;
  initialFile?: string | null;
  switchingRef: boolean;
  onChangeRef: (ref: string) => void;
  onHome: () => void;
  onActiveFileChange: (path: string | null) => void;
}

export default function Workspace({ repo, ai, initialFile, switchingRef, onChangeRef, onHome, onActiveFileChange }: Props) {
  const repoRef = useMemo(() => ({ owner: repo.owner, repo: repo.repo, sha: repo.sha }), [repo.owner, repo.repo, repo.sha]);
  const paths = useMemo(() => new Set(repo.files.map((f) => f.path)), [repo.files]);
  const suffixIndex = useMemo(() => buildSuffixIndex(repo.files.map((f) => f.path)), [repo.files]);
  const sizes = useMemo(() => new Map(repo.files.map((f) => [f.path, f.size])), [repo.files]);

  const [tabs, setTabs] = useState<Tab[]>(() => [
    { kind: "overview" },
    ...(initialFile && paths.has(initialFile) ? [{ kind: "file" as const, path: initialFile }] : []),
  ]);
  const [active, setActive] = useState<string>(() => (initialFile && paths.has(initialFile) ? `file:${initialFile}` : "overview"));
  const [files, setFiles] = useState<Record<string, Loadable<string>>>({});
  const [annotations, setAnnotations] = useState<Record<string, Loadable<Annotation[]>>>({});
  const [activeAnn, setActiveAnn] = useState<number | null>(null);
  const [reveal, setReveal] = useState<{ path: string; line: number; lineEnd: number; nonce: number } | null>(null);
  const [graph, setGraph] = useState<Loadable<GraphData>>();
  const [scan, setScan] = useState<ScanState>(EMPTY_SCAN);
  const [layout, setLayout] = useState<LayoutPrefs>(DEFAULT_LAYOUT);
  const [bottomTab, setBottomTab] = useState<BottomTab>("annotations");
  const [quickOpen, setQuickOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<"none" | "files" | "chat">("none");
  const wide = useMediaQuery("(min-width: 1024px)");
  const chatRef = useRef<ChatHandle>(null);
  const pendingAsk = useRef<{ selection: Selection; prompt?: string } | null>(null);
  const scanAbort = useRef<AbortController | null>(null);
  const requested = useRef(new Set<string>());
  const [accessError, setAccessError] = useState<{ code: string; message: string } | null>(null);
  const [dismissedBanner, setDismissedBanner] = useState<string | null>(null);
  // Auto mode would only produce errors when no key can pay for this repo.
  const aiAuto = layout.aiAuto && ai.kind !== "needs-key";

  useEffect(() => {
    const onError = (e: Event) => setAccessError((e as CustomEvent<{ code: string; message: string }>).detail);
    const onSettings = () => setAccessError(null);
    window.addEventListener(ACCESS_ERROR_EVENT, onError);
    window.addEventListener(AI_SETTINGS_EVENT, onSettings);
    return () => {
      window.removeEventListener(ACCESS_ERROR_EVENT, onError);
      window.removeEventListener(AI_SETTINGS_EVENT, onSettings);
    };
  }, []);

  useEffect(() => {
    setLayout({ ...DEFAULT_LAYOUT, ...storage<Partial<LayoutPrefs>>("rb:layout", {}) });
  }, []);
  const updateLayout = useCallback((patch: Partial<LayoutPrefs>) => {
    setLayout((prev) => {
      const next = { ...prev, ...patch };
      store("rb:layout", next);
      return next;
    });
  }, []);

  const activeTab = tabs.find((t) => tabKey(t) === active) ?? tabs[0];
  const activeFile = activeTab?.kind === "file" ? activeTab.path : null;

  useEffect(() => {
    onActiveFileChange(activeFile);
  }, [activeFile, onActiveFileChange]);

  // ---- Data loading -------------------------------------------------------

  const fetchFile = useCallback(
    (path: string, force = false) => {
      const key = `file:${path}`;
      if (requested.current.has(key) && !force) return;
      requested.current.add(key);
      setFiles((f) => ({ ...f, [path]: { status: "loading" } }));
      loadFile(repoRef, path)
        .then((data) => setFiles((f) => ({ ...f, [path]: { status: "ready", data } })))
        .catch((e) => setFiles((f) => ({ ...f, [path]: { status: "error", error: e.message } })));
    },
    [repoRef],
  );

  const annCacheKey = useCallback((path: string) => `ann:${repoRef.owner}/${repoRef.repo}@${repoRef.sha}:${path}`, [repoRef]);

  // Calls the model (unless the server already has a cached result).
  const fetchAnnotations = useCallback(
    (path: string, force = false) => {
      const key = `ann:${path}`;
      if (requested.current.has(key) && !force) return;
      requested.current.add(key);
      setAnnotations((a) => ({ ...a, [path]: { status: "loading" } }));
      postJson<{ annotations: Annotation[] }>("/api/annotate", { ...repoRef, path })
        .then((d) => {
          cacheAi(annCacheKey(path), d.annotations);
          setAnnotations((a) => ({ ...a, [path]: { status: "ready", data: d.annotations } }));
        })
        .catch((e) => setAnnotations((a) => ({ ...a, [path]: { status: "error", error: e.message } })));
    },
    [repoRef, annCacheKey],
  );

  // Shows annotations that already exist (browser or server cache) without calling the model.
  const restoreAnnotations = useCallback(
    (path: string) => {
      const key = `peek:${path}`;
      if (requested.current.has(key)) return;
      requested.current.add(key);
      const local = cachedAi<Annotation[]>(annCacheKey(path));
      if (local) {
        setAnnotations((a) => ({ ...a, [path]: a[path] ?? { status: "ready", data: local } }));
        return;
      }
      postJson<{ annotations: Annotation[] | null }>("/api/annotate", { ...repoRef, path, peek: true })
        .then((d) => {
          if (!d.annotations) return;
          cacheAi(annCacheKey(path), d.annotations);
          setAnnotations((a) => ({ ...a, [path]: a[path] ?? { status: "ready", data: d.annotations! } }));
        })
        .catch(() => {});
    },
    [repoRef, annCacheKey],
  );

  const fetchGraph = useCallback(
    (force = false) => {
      if (requested.current.has("graph") && !force) return;
      requested.current.add("graph");
      setGraph({ status: "loading" });
      postJson<GraphData>("/api/graph", repoRef)
        .then((data) => setGraph({ status: "ready", data }))
        .catch((e) => setGraph({ status: "error", error: e.message }));
    },
    [repoRef],
  );

  const fileState = activeFile ? files[activeFile] : undefined;
  useEffect(() => {
    if (activeFile) fetchFile(activeFile);
  }, [activeFile, fetchFile]);

  const canAnnotate =
    !!activeFile && fileState?.status === "ready" && isCodeFile(activeFile) && !!fileState.data.trim() && fileState.data.length <= ANNOTATE_LIMIT;
  const hasAnnotations = !!activeFile && !!annotations[activeFile];

  useEffect(() => {
    if (!activeFile || !canAnnotate) return;
    restoreAnnotations(activeFile);
  }, [activeFile, canAnnotate, restoreAnnotations]);

  useEffect(() => {
    if (!activeFile || !canAnnotate || !aiAuto || hasAnnotations) return;
    const timer = setTimeout(() => fetchAnnotations(activeFile), AUTO_ANNOTATE_DELAY);
    return () => clearTimeout(timer);
  }, [activeFile, canAnnotate, aiAuto, hasAnnotations, fetchAnnotations]);

  useEffect(() => {
    if (tabs.some((t) => t.kind === "graph")) fetchGraph();
  }, [tabs, fetchGraph]);

  // ---- Navigation ---------------------------------------------------------

  const openTab = useCallback((tab: Tab) => {
    setTabs((prev) => (prev.some((t) => tabKey(t) === tabKey(tab)) ? prev : [...prev, tab]));
    setActive(tabKey(tab));
  }, []);

  const openFile = useCallback(
    (path: string, line?: number, lineEnd?: number) => {
      if (!paths.has(path)) return;
      openTab({ kind: "file", path });
      setActiveAnn(null);
      if (line) setReveal({ path, line, lineEnd: lineEnd ?? line, nonce: Date.now() });
      if (!wide) setMobilePane("none");
    },
    [paths, openTab, wide],
  );

  const closeTab = (key: string) => {
    const i = tabs.findIndex((t) => tabKey(t) === key);
    const next = tabs.filter((t) => tabKey(t) !== key);
    setTabs(next);
    if (key === active) setActive(next.length ? tabKey(next[Math.min(i, next.length - 1)]) : "");
  };

  useEffect(() => {
    setActiveAnn(null);
  }, [activeFile]);

  const askAboutSelection = useCallback(
    (selection: Selection, prompt?: string) => {
      if (chatRef.current) chatRef.current.attach(selection, prompt);
      else pendingAsk.current = { selection, prompt };
      if (wide) updateLayout({ chatOpen: true });
      else setMobilePane("chat");
    },
    [wide, updateLayout],
  );

  // Deliver a selection queued while the chat panel was closed.
  useEffect(() => {
    if (pendingAsk.current && chatRef.current) {
      chatRef.current.attach(pendingAsk.current.selection, pendingAsk.current.prompt);
      pendingAsk.current = null;
    }
  });

  // ---- Scan ---------------------------------------------------------------

  const startScan = useCallback(async () => {
    scanAbort.current?.abort();
    const ctrl = new AbortController();
    scanAbort.current = ctrl;
    setScan({ ...EMPTY_SCAN, status: "running" });
    try {
      await streamNdjson<
        | { type: "start"; files: string[]; total: number }
        | { type: "findings"; items: Finding[] }
        | { type: "progress"; done: number; total: number }
        | { type: "error"; message: string; code?: string; fatal?: boolean }
        | { type: "done" }
      >(
        "/api/scan",
        repoRef,
        (ev) => {
          if (ev.type === "error" && ev.code) reportAccessError(ev.code, ev.message);
          setScan((s) => {
            switch (ev.type) {
              case "start":
                return { ...s, files: ev.files, total: ev.total };
              case "findings":
                return { ...s, findings: [...s.findings, ...ev.items] };
              case "progress":
                return { ...s, done: ev.done, total: ev.total };
              case "error":
                return { ...s, errors: [...s.errors, ev.message], status: ev.fatal ? "error" : s.status };
              case "done":
                return { ...s, status: s.status === "error" ? "error" : "done" };
            }
          });
        },
        ctrl.signal,
      );
      setScan((s) => (s.status === "running" ? { ...s, status: "done" } : s));
    } catch (e) {
      setScan((s) => ({ ...s, status: ctrl.signal.aborted ? "done" : "error", errors: ctrl.signal.aborted ? s.errors : [...s.errors, (e as Error).message] }));
    }
  }, [repoRef]);

  useEffect(() => () => scanAbort.current?.abort(), []);

  const problems = useMemo(() => {
    const map = new Map<string, { count: number; worst: Severity }>();
    for (const f of scan.findings) {
      const prev = map.get(f.path);
      map.set(f.path, {
        count: (prev?.count ?? 0) + 1,
        worst: prev && RANK[prev.worst] <= RANK[f.severity] ? prev.worst : f.severity,
      });
    }
    return map;
  }, [scan.findings]);

  const fileFindings = useMemo(
    () => (activeFile ? scan.findings.filter((f) => f.path === activeFile).sort((a, b) => a.line - b.line) : []),
    [scan.findings, activeFile],
  );

  // ---- Keyboard shortcuts -------------------------------------------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === "p" || (k === "k" && !e.shiftKey)) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (k === "b") {
        e.preventDefault();
        if (wide) updateLayout({ sidebarOpen: !layout.sidebarOpen });
        else setMobilePane((p) => (p === "files" ? "none" : "files"));
      } else if (k === "j") {
        e.preventDefault();
        updateLayout({ bottomOpen: !layout.bottomOpen });
      } else if (k === "i") {
        e.preventDefault();
        if (wide) updateLayout({ chatOpen: !layout.chatOpen });
        else setMobilePane((p) => (p === "chat" ? "none" : "chat"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout, updateLayout, wide]);

  const api: WorkspaceApi = useMemo(() => ({ repo, paths, suffixIndex, openFile }), [repo, paths, suffixIndex, openFile]);

  const showSidebar = wide ? layout.sidebarOpen : mobilePane === "files";
  const showChat = wide ? layout.chatOpen : mobilePane === "chat";
  const githubBase = `https://github.com/${repo.owner}/${repo.repo}`;

  const activity = (label: string, icon: React.ReactNode, onClick: () => void, on: boolean, shortcut?: string) => (
    <button
      onClick={onClick}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={on}
      className={`relative grid place-items-center size-10 rounded-lg ${on ? "text-fg bg-white/[0.06]" : "text-muted hover:text-fg-2 hover:bg-white/[0.03]"}`}
    >
      {on && <span className="absolute -left-1.5 top-2 bottom-2 w-0.5 rounded-full bg-accent" />}
      {icon}
    </button>
  );

  const sidebar = (
    <div className="flex flex-col h-full min-h-0 bg-panel">
      <div className="flex items-center h-10 px-3 border-b border-line text-[11px] uppercase tracking-wider text-muted shrink-0">
        Explorer
        <span className="ml-auto normal-case tracking-normal tabular-nums">{repo.files.length} files</span>
      </div>
      {repo.truncated && (
        <p className="px-3 py-2 text-[11px] text-sev-medium border-b border-line">GitHub truncated this tree; some files are missing.</p>
      )}
      <div className="flex-1 min-h-0">
        <FileTree files={repo.files} activePath={activeFile} problems={problems} onOpen={openFile} />
      </div>
    </div>
  );

  // Explains why AI can't run here and how to fix it.
  const banner =
    accessError?.code === "bad_key"
      ? { text: accessError.message, action: "Update key" }
      : accessError?.code === "demo_quota" || (ai.kind === "demo" && ai.remaining === 0)
        ? { text: accessError?.message ?? "You've used today's demo AI requests. Add your own OpenRouter or Gemini key to keep going.", action: "Add your key" }
        : ai.kind === "needs-key"
          ? {
              text: ai.demoRepos.length
                ? "AI on this repo needs your own OpenRouter or Gemini key. The host's key only covers the demo repos."
                : "This deployment has no AI key of its own. Add an OpenRouter or Gemini key to use annotations, chat and reviews.",
              action: "Add your key",
            }
          : null;

  const keyLabel =
    ai.kind === "user"
      ? `Your key · ${ai.providers.map((p) => (p === "gemini" ? "Gemini" : "OpenRouter")).join(" → ")}`
      : ai.kind === "demo"
        ? `Demo · ${ai.remaining} left`
        : ai.kind === "host"
          ? "Host key"
          : ai.kind === "needs-key"
            ? "No AI key"
            : "";

  const chat = <ChatPanel ref={chatRef} activeFile={activeFile} onClose={() => (wide ? updateLayout({ chatOpen: false }) : setMobilePane("none"))} />;

  return (
    <WorkspaceContext.Provider value={api}>
      <div className="h-dvh flex flex-col bg-bg text-fg overflow-hidden">
        {/* Top bar */}
        <header className="flex items-center gap-2 h-12 px-3 border-b border-line bg-panel shrink-0">
          <button onClick={onHome} className="flex items-center gap-2 pr-2 text-sm font-semibold text-fg hover:text-accent" title="Open another repository">
            <span className="grid place-items-center size-7 rounded-lg bg-accent/15 text-accent">
              <Sparkle size={15} />
            </span>
            <span className="hidden sm:inline">Repo Browser</span>
          </button>
          <span className="text-line-2 hidden sm:inline">/</span>
          <a href={githubBase} target="_blank" rel="noreferrer" className="text-sm text-fg-2 hover:text-fg truncate min-w-0">
            {repo.owner}/<span className="text-fg font-medium">{repo.repo}</span>
          </a>
          <label className="flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-md border border-line text-xs text-fg-2 shrink-0">
            <Branch size={13} className="text-muted" />
            <select
              value={repo.ref}
              onChange={(e) => onChangeRef(e.target.value)}
              disabled={switchingRef}
              className="bg-transparent outline-none max-w-36 truncate disabled:opacity-50"
              aria-label="Branch"
            >
              {!repo.branches.includes(repo.ref) && <option value={repo.ref}>{repo.ref}</option>}
              {repo.branches.map((b) => (
                <option key={b} value={b} className="bg-panel">
                  {b}
                </option>
              ))}
            </select>
          </label>
          {switchingRef && <span className="text-xs text-muted animate-pulse">Switching…</span>}

          <button
            onClick={() => setQuickOpen(true)}
            className="ml-auto hidden md:flex items-center gap-2 h-8 w-72 px-3 rounded-lg border border-line bg-panel-2 text-xs text-muted hover:border-line-2"
          >
            <Search size={14} /> Go to file…
            <kbd className="ml-auto font-mono text-[10px] px-1.5 py-0.5 rounded border border-line">{MOD}P</kbd>
          </button>
          <div className="ml-auto md:ml-2 flex items-center gap-1">
            <button onClick={() => setQuickOpen(true)} className="md:hidden p-2 rounded-md text-fg-2 hover:bg-white/5" aria-label="Go to file">
              <Search size={16} />
            </button>
            <button
              onClick={openKeySettings}
              className="relative p-2 rounded-md text-fg-2 hover:bg-white/5 hover:text-fg"
              aria-label="AI key settings"
              title={`AI key settings (${keyLabel})`}
            >
              <Key size={16} />
              {ai.kind === "user" && <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent" />}
            </button>
            <a href={githubBase} target="_blank" rel="noreferrer" className="p-2 rounded-md text-fg-2 hover:bg-white/5 hover:text-fg" aria-label="Open on GitHub">
              <Github size={16} />
            </a>
            <button
              onClick={() => (wide ? updateLayout({ chatOpen: !layout.chatOpen }) : setMobilePane(mobilePane === "chat" ? "none" : "chat"))}
              className={`flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${showChat ? "bg-accent/15 text-accent" : "bg-accent text-black hover:bg-accent/90"}`}
            >
              <Chat size={14} /> Ask AI
            </button>
          </div>
        </header>

        {banner && dismissedBanner !== banner.text && (
          <div className="flex items-center gap-3 px-4 py-2 border-b border-line bg-accent/10 text-xs text-fg-2 shrink-0" role="status">
            <Key size={14} className="text-accent shrink-0" />
            <span className="min-w-0">{banner.text}</span>
            <button onClick={openKeySettings} className="shrink-0 h-7 px-3 rounded-md bg-accent text-black font-medium hover:bg-accent/90">
              {banner.action}
            </button>
            <button
              onClick={() => setDismissedBanner(banner.text)}
              className="ml-auto shrink-0 p-1 rounded text-muted hover:text-fg"
              aria-label="Dismiss"
            >
              <Close size={13} />
            </button>
          </div>
        )}

        <div className="flex flex-1 min-h-0 relative">
          {/* Activity bar */}
          <nav className="w-12 shrink-0 flex flex-col items-center gap-1 py-2 border-r border-line bg-panel" aria-label="Views">
            {activity(
              "Explorer",
              <Files size={18} />,
              () => (wide ? updateLayout({ sidebarOpen: !layout.sidebarOpen }) : setMobilePane(mobilePane === "files" ? "none" : "files")),
              showSidebar,
              `${MOD}B`,
            )}
            {activity("Overview", <Home size={18} />, () => openTab({ kind: "overview" }), active === "overview")}
            {activity("Architecture", <Graph size={18} />, () => openTab({ kind: "graph" }), active === "graph")}
            {activity("Review", <Shield size={18} />, () => openTab({ kind: "scan" }), active === "scan")}
            <div className="mt-auto" />
            {activity("Toggle panel", <PanelBottom size={18} />, () => updateLayout({ bottomOpen: !layout.bottomOpen }), layout.bottomOpen, `${MOD}J`)}
          </nav>

          {/* Explorer */}
          {showSidebar &&
            (wide ? (
              <>
                <div style={{ width: layout.sidebar }} className="shrink-0 min-h-0">
                  {sidebar}
                </div>
                <Resizer axis="x" onDrag={(d) => updateLayout({ sidebar: Math.min(520, Math.max(180, layout.sidebar + d)) })} />
              </>
            ) : (
              <div className="absolute inset-y-0 left-12 z-30 w-[min(320px,calc(100vw-3rem))] border-r border-line shadow-2xl">{sidebar}</div>
            ))}

          {/* Editor column */}
          <main className="flex-1 min-w-0 flex flex-col min-h-0">
            <div className="flex h-10 shrink-0 border-b border-line bg-panel overflow-x-auto overflow-y-hidden" role="tablist">
              {tabs.map((t) => {
                const key = tabKey(t);
                const on = key === active;
                const special = t.kind !== "file" ? SPECIAL[t.kind] : null;
                const Icon = special?.icon;
                const problem = t.kind === "file" ? problems.get(t.path) : undefined;
                return (
                  <div
                    key={key}
                    role="tab"
                    aria-selected={on}
                    onMouseDown={(e) => e.button === 1 && (e.preventDefault(), closeTab(key))}
                    className={`group flex items-center gap-2 pl-3 pr-1.5 border-r border-line text-[13px] shrink-0 cursor-pointer ${
                      on ? "bg-bg text-fg shadow-[inset_0_2px_0_var(--color-accent)]" : "text-muted hover:text-fg-2 hover:bg-white/[0.02]"
                    }`}
                    onClick={() => setActive(key)}
                    title={t.kind === "file" ? t.path : special!.label}
                  >
                    {Icon ? (
                      <Icon size={14} className={on ? "text-accent" : ""} />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={fileIcon((t as { path: string }).path)} alt="" className="size-3.5" />
                    )}
                    <span className={problem ? "text-sev-high/90" : ""}>{special ? special.label : basename((t as { path: string }).path)}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(key);
                      }}
                      className={`p-0.5 rounded hover:bg-white/10 ${on ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                      aria-label={`Close ${special ? special.label : basename((t as { path: string }).path)}`}
                    >
                      <Close size={13} />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 relative">
              {tabs.some((t) => t.kind === "overview") && (
                <div className={active === "overview" ? "h-full" : "hidden"}>
                  <OverviewView aiAuto={aiAuto} onOpenGraph={() => openTab({ kind: "graph" })} onOpenScan={() => openTab({ kind: "scan" })} />
                </div>
              )}
              {tabs.some((t) => t.kind === "graph") && (
                <div className={active === "graph" ? "h-full" : "hidden"}>
                  <GraphView graph={graph} activeFile={tabs.findLast((t) => t.kind === "file")?.path ?? null} onRetry={() => fetchGraph(true)} />
                </div>
              )}
              {tabs.some((t) => t.kind === "scan") && (
                <div className={active === "scan" ? "h-full" : "hidden"}>
                  <ScanView scan={scan} onStart={startScan} onStop={() => scanAbort.current?.abort()} />
                </div>
              )}
              {activeFile && (
                <div className="h-full flex flex-col min-h-0">
                  <div className="flex-1 min-h-0">
                    <CodeView
                      key={activeFile}
                      path={activeFile}
                      githubUrl={`${githubBase}/blob/${repo.sha}/${activeFile}`}
                      size={sizes.get(activeFile)}
                      content={fileState}
                      annotations={annotations[activeFile]}
                      findings={fileFindings}
                      activeAnnotation={activeAnn}
                      reveal={reveal?.path === activeFile ? reveal : null}
                      onSelectAnnotation={(i) => {
                        setActiveAnn(i);
                        setBottomTab("annotations");
                        if (!layout.bottomOpen) updateLayout({ bottomOpen: true });
                      }}
                      onAsk={askAboutSelection}
                      onRetry={() => fetchFile(activeFile, true)}
                      onAnnotate={canAnnotate && !hasAnnotations ? () => fetchAnnotations(activeFile, true) : undefined}
                    />
                  </div>
                  {layout.bottomOpen && (
                    <>
                      <Resizer axis="y" onDrag={(d) => updateLayout({ bottom: Math.min(600, Math.max(100, layout.bottom - d)) })} />
                      <div style={{ height: layout.bottom }} className="shrink-0 min-h-0">
                        <BottomPanel
                          tab={bottomTab}
                          onTab={setBottomTab}
                          onClose={() => updateLayout({ bottomOpen: false })}
                          path={activeFile}
                          annotations={annotations[activeFile]}
                          findings={fileFindings}
                          totalFindings={scan.findings.length}
                          activeAnnotation={activeAnn}
                          onSelectAnnotation={setActiveAnn}
                          onRevealLine={(line) => setReveal({ path: activeFile, line, lineEnd: line, nonce: Date.now() })}
                          onAnnotate={canAnnotate ? () => fetchAnnotations(activeFile, true) : undefined}
                          onOpenReview={() => openTab({ kind: "scan" })}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
              {!activeTab && (
                <div className="h-full grid place-items-center text-center px-6">
                  <div>
                    <p className="text-fg-2 mb-1">No open editors</p>
                    <p className="text-sm text-muted mb-4">Pick a file from the explorer or press {MOD}P.</p>
                    <button onClick={() => openTab({ kind: "overview" })} className="text-sm text-accent hover:underline">
                      Open overview
                    </button>
                  </div>
                </div>
              )}
            </div>
          </main>

          {/* Chat */}
          {showChat &&
            (wide ? (
              <>
                <Resizer axis="x" onDrag={(d) => updateLayout({ chat: Math.min(720, Math.max(300, layout.chat - d)) })} />
                <div style={{ width: layout.chat }} className="shrink-0 min-h-0">
                  {chat}
                </div>
              </>
            ) : (
              <div className="absolute inset-0 z-30">{chat}</div>
            ))}
        </div>

        {/* Status bar */}
        <footer className="flex items-center gap-4 h-6 px-3 border-t border-line bg-panel text-[11px] text-muted shrink-0 overflow-hidden">
          <span className="flex items-center gap-1">
            <Branch size={11} />
            {repo.ref} @ <span className="font-mono">{repo.sha.slice(0, 7)}</span>
          </span>
          <button
            onClick={() => updateLayout({ aiAuto: !layout.aiAuto })}
            className="flex items-center gap-1 hover:text-fg"
            title={
              layout.aiAuto
                ? "Files are annotated automatically after you stay on them. Click to only run AI when you ask."
                : "AI only runs when you ask. Click to annotate files and generate the overview automatically."
            }
          >
            <Sparkle size={11} className={layout.aiAuto ? "text-accent" : ""} />
            AI: {layout.aiAuto ? "auto" : "on request"}
          </button>
          {keyLabel && (
            <button onClick={openKeySettings} className={`flex items-center gap-1 hover:text-fg ${ai.kind === "needs-key" ? "text-sev-medium" : ""}`}>
              <Key size={11} /> {keyLabel}
            </button>
          )}
          {scan.status === "running" && (
            <span className="text-accent">
              Reviewing… {scan.done}/{scan.total}
            </span>
          )}
          {scan.status === "done" && <span>{scan.findings.length} problems</span>}
          {activeFile && (
            <span className="ml-auto flex items-center gap-4">
              {fileState?.status === "ready" && <span className="tabular-nums">{fileState.data.split("\n").length} lines</span>}
              <span className="capitalize">{languageOf(activeFile)}</span>
            </span>
          )}
          <span className={`${activeFile ? "" : "ml-auto"} hidden md:inline`}>{`${MOD}P files · ${MOD}B explorer · ${MOD}J panel · ${MOD}I chat`}</span>
        </footer>

        {quickOpen && <QuickOpen files={repo.files} onOpen={(p) => openFile(p)} onClose={() => setQuickOpen(false)} />}
      </div>
    </WorkspaceContext.Provider>
  );
}
