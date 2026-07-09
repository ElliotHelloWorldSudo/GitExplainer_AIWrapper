"use client";

import { useState } from "react";
import { openKeySettings, type AccessInfo } from "@/lib/client/api";
import type { AiStatus } from "@/lib/client/access";
import { HOST_YOUR_OWN_URL, SOURCE_URL } from "./KeyDialog";
import { Chat, Graph, Shield, Sparkle, Github, Close, Key, Server } from "./icons";

const EXAMPLES = ["expressjs/express", "pallets/flask", "charmbracelet/bubbletea", "sindresorhus/ky"];

const FEATURES = [
  { icon: Sparkle, title: "Line-by-line annotations", text: "Every source file explained in the gutter as you open it." },
  { icon: Chat, title: "Repo-aware chat", text: "Answers grounded in the relevant code, with clickable file:line citations." },
  { icon: Graph, title: "Architecture map", text: "Folder and file import graphs, hubs and import cycles." },
  { icon: Shield, title: "Review scan", text: "Bugs, security and performance issues ranked by severity." },
];

interface Props {
  accessInfo: AccessInfo | null;
  status: AiStatus;
  loading: boolean;
  error: string | null;
  recent: string[];
  onLoad: (url: string) => void;
  onForget: (repo: string) => void;
}

export default function Landing({ accessInfo, status, loading, error, recent, onLoad, onForget }: Props) {
  const [url, setUrl] = useState("");
  const demo = !!accessInfo?.demo;
  const examples = demo && accessInfo.demoRepos.length ? accessInfo.demoRepos : EXAMPLES;

  return (
    <div className="min-h-dvh bg-bg text-fg flex flex-col">
      <div className="absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(ellipse_at_top,_rgba(167,139,250,0.14),_transparent_65%)] pointer-events-none" />
      <main className="relative flex-1 w-full max-w-3xl mx-auto px-4 pt-[14vh] pb-16">
        <div className="flex items-center gap-2 mb-6">
          <span className="grid place-items-center size-9 rounded-xl bg-accent/15 text-accent">
            <Sparkle size={18} />
          </span>
          <span className="text-sm font-medium text-fg-2">Repo Browser</span>
          <nav className="ml-auto flex items-center gap-1 text-sm">
            <button onClick={openKeySettings} className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-fg-2 hover:text-fg hover:bg-white/5">
              <Key size={14} />
              {status.kind === "user" ? "Your keys" : "Use your key"}
              {status.kind === "user" && <span className="size-1.5 rounded-full bg-accent" />}
            </button>
            <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="p-2 rounded-lg text-fg-2 hover:text-fg hover:bg-white/5" aria-label="Source on GitHub">
              <Github size={16} />
            </a>
          </nav>
        </div>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-balance">Understand any GitHub repo in minutes.</h1>
        <p className="text-fg-2 mt-4 text-lg max-w-2xl text-pretty">
          An IDE-style workspace with AI annotations, a chat that reads the code for you, an architecture map, and an automated
          review.
        </p>

        <form
          className="mt-10"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) onLoad(url.trim());
          }}
        >
          <div className="flex flex-col sm:flex-row gap-2 p-2 rounded-2xl border border-line-2 bg-panel focus-within:border-accent/60 shadow-2xl shadow-black/40">
            <label className="flex items-center gap-2 flex-1 px-3">
              <Github size={18} className="text-muted shrink-0" />
              <input
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="github.com/owner/repo or owner/repo"
                className="w-full h-11 bg-transparent outline-none text-fg placeholder:text-muted"
                aria-label="GitHub repository"
              />
            </label>
            <button
              type="submit"
              disabled={loading || !url.trim()}
              className="h-11 px-6 rounded-xl bg-accent text-black font-medium hover:bg-accent/90 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {loading ? "Loading…" : "Open workspace"}
            </button>
          </div>
          {error && <p className="mt-3 text-sm text-sev-critical">{error}</p>}
        </form>

        <AccessNote status={status} demo={demo} />

        <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">{demo ? "Demo repos" : "Try"}</span>
          {examples.map((ex) => (
            <button
              key={ex}
              onClick={() => onLoad(ex)}
              disabled={loading}
              className="px-3 h-8 rounded-full border border-line text-fg-2 hover:border-line-2 hover:text-fg font-mono text-xs"
            >
              {ex}
            </button>
          ))}
        </div>

        {recent.length > 0 && (
          <section className="mt-10">
            <h2 className="text-xs uppercase tracking-wider text-muted mb-3">Recent</h2>
            <ul className="grid sm:grid-cols-2 gap-2">
              {recent.map((r) => (
                <li key={r} className="group flex items-center rounded-xl border border-line bg-panel hover:border-line-2">
                  <button onClick={() => onLoad(r)} disabled={loading} className="flex-1 flex items-center gap-2 px-4 h-11 text-left text-sm min-w-0">
                    <Github size={15} className="text-muted shrink-0" />
                    <span className="truncate font-mono text-[13px]">{r}</span>
                  </button>
                  <button
                    onClick={() => onForget(r)}
                    className="p-2 mr-1 rounded text-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-fg"
                    aria-label={`Remove ${r} from recent`}
                  >
                    <Close size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-14 grid sm:grid-cols-2 gap-3">
          <button
            onClick={openKeySettings}
            className="text-left rounded-xl border border-line bg-panel/60 p-4 hover:border-line-2 hover:bg-panel"
          >
            <Key size={18} className="text-accent" />
            <h3 className="text-sm font-medium text-fg mt-3">Bring your own key</h3>
            <p className="text-sm text-muted mt-1">
              Use this site on any repo with your own OpenRouter or Gemini key. Both have free tiers. Keys stay in your browser.
            </p>
          </button>
          <a href={HOST_YOUR_OWN_URL} target="_blank" rel="noreferrer" className="rounded-xl border border-line bg-panel/60 p-4 hover:border-line-2 hover:bg-panel">
            <Server size={18} className="text-accent" />
            <h3 className="text-sm font-medium text-fg mt-3">Host your own</h3>
            <p className="text-sm text-muted mt-1">Run your own copy with Node or Docker, or deploy it to Vercel. Open source, MIT licensed.</p>
          </a>
        </section>

        <section className="mt-3 grid sm:grid-cols-2 gap-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-xl border border-line bg-panel/60 p-4">
              <Icon size={18} className="text-accent" />
              <h3 className="text-sm font-medium text-fg mt-3">{title}</h3>
              <p className="text-sm text-muted mt-1">{text}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}

function AccessNote({ status, demo }: { status: AiStatus; demo: boolean }) {
  const link = (text: string) => (
    <button onClick={openKeySettings} className="text-accent hover:underline">
      {text}
    </button>
  );
  let note: React.ReactNode = null;
  if (status.kind === "user") note = <>AI runs on your own key. {link("Change")}</>;
  else if (status.kind === "demo" || (demo && status.kind === "needs-key"))
    note = (
      <>
        AI is free on the demo repos below
        {status.kind === "demo" && ` (${status.remaining} requests left today)`}. For any other repo, {link("add your own OpenRouter or Gemini key")}.
      </>
    );
  else if (status.kind === "needs-key") note = <>{link("Add an OpenRouter or Gemini key")} to use annotations, chat and reviews. Browsing works without one.</>;
  return note ? <p className="mt-4 text-sm text-muted">{note}</p> : null;
}
