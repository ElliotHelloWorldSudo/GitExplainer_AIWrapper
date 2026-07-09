"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { storage, store, streamPost } from "@/lib/client/api";
import { basename } from "@/lib/client/files";
import type { ChatMessage, Selection } from "@/lib/client/types";
import Markdown from "../Markdown";
import { useWorkspace } from "./context";
import { Chat, Close, Send, Stop, Trash } from "../icons";

export interface ChatHandle {
  attach: (selection: Selection, prompt?: string) => void;
  focus: () => void;
}

interface Props {
  activeFile: string | null;
  onClose: () => void;
}

const SUGGESTIONS = [
  "What does this project do and how is it structured?",
  "Where is the main entry point and what happens at startup?",
  "How does data flow through the app?",
  "What are the riskiest parts of this codebase?",
];

const ChatPanel = forwardRef<ChatHandle, Props>(function ChatPanel({ activeFile, onClose }, ref) {
  const { repo, openFile } = useWorkspace();
  const key = `rb:chat:${repo.owner}/${repo.repo}`;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    setMessages(storage<ChatMessage[]>(key, []));
    loadedKey.current = key;
  }, [key]);

  useEffect(() => {
    if (!busy && loadedKey.current === key) store(key, messages.slice(-40));
  }, [messages, busy, key]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async (text: string, selection: Selection | null = attachment) => {
    const content = text.trim();
    if (!content || busy) return;
    const userMsg: ChatMessage = { role: "user", content, selection: selection ?? undefined };
    const history = [...messages, userMsg];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setAttachment(null);
    setBusy(true);
    stick.current = true;

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const update = (patch: Partial<ChatMessage>) =>
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { ...next[next.length - 1], ...patch };
        return next;
      });

    try {
      const { headers } = await streamPost(
        "/api/chat",
        {
          owner: repo.owner,
          repo: repo.repo,
          sha: repo.sha,
          activeFile,
          selection,
          messages: history.map((m) => ({
            role: m.role,
            content: m.selection
              ? `${m.content}\n\n(About ${m.selection.path}:${m.selection.lineStart}-${m.selection.lineEnd})`
              : m.content,
          })),
        },
        (partial) => update({ content: partial }),
        ctrl.signal,
      );
      try {
        update({ files: JSON.parse(decodeURIComponent(headers.get("X-Context-Files") || "[]")) });
      } catch {}
    } catch (e) {
      if (ctrl.signal.aborted) {
        update({});
      } else {
        update({ content: `Something went wrong: ${(e as Error).message}`, error: true });
      }
    } finally {
      setBusy(false);
    }
  };

  useImperativeHandle(ref, () => ({
    attach(selection, prompt) {
      if (prompt) {
        send(prompt, selection);
      } else {
        setAttachment(selection);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    },
    focus() {
      inputRef.current?.focus();
    },
  }));

  const clear = () => {
    abortRef.current?.abort();
    setMessages([]);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-panel">
      <div className="flex items-center gap-2 h-10 px-3 border-b border-line shrink-0">
        <Chat size={15} className="text-accent" />
        <span className="text-sm font-medium text-fg">Ask AI</span>
        <span className="text-xs text-muted truncate">about {repo.repo}</span>
        <div className="ml-auto flex items-center">
          {messages.length > 0 && (
            <button onClick={clear} className="p-1.5 rounded text-muted hover:text-fg hover:bg-white/5" aria-label="Clear conversation" title="Clear conversation">
              <Trash size={14} />
            </button>
          )}
          <button onClick={onClose} className="p-1.5 rounded text-muted hover:text-fg hover:bg-white/5" aria-label="Close chat">
            <Close size={14} />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-5"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <div className="pt-6">
            <p className="text-sm text-fg-2 mb-1">Ask anything about this codebase.</p>
            <p className="text-xs text-muted mb-4">
              Answers are grounded in the most relevant files, and cite <code className="font-mono">file:line</code> links you can click.
              Select code in the editor to ask about it.
            </p>
            <div className="space-y-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => send(s, null)}
                  className="w-full text-left text-[13px] text-fg-2 px-3 py-2 rounded-lg border border-line hover:border-line-2 hover:bg-white/[0.03]"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-6">
                {m.selection && (
                  <button
                    onClick={() => openFile(m.selection!.path, m.selection!.lineStart, m.selection!.lineEnd)}
                    className="block ml-auto mb-1 text-[11px] font-mono text-muted hover:text-accent"
                  >
                    {basename(m.selection.path)}:{m.selection.lineStart}-{m.selection.lineEnd}
                  </button>
                )}
                <div className="rounded-xl rounded-tr-sm bg-panel-3 px-3 py-2 text-[13px] text-fg whitespace-pre-wrap break-words">{m.content}</div>
              </div>
            ) : (
              <div key={i}>
                {!m.content && busy && i === messages.length - 1 ? (
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span className="size-1.5 rounded-full bg-accent animate-pulse" />
                    Reading the codebase…
                  </div>
                ) : m.error ? (
                  <p className="text-[13px] text-sev-critical">{m.content}</p>
                ) : (
                  <Markdown streaming={busy && i === messages.length - 1}>{m.content || "_Stopped._"}</Markdown>
                )}
                {m.files && m.files.length > 0 && (
                  <details className="mt-2 text-[11px] text-muted">
                    <summary className="cursor-pointer hover:text-fg-2">Used {m.files.length} files as context</summary>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {m.files.map((f) => (
                        <button key={f} onClick={() => openFile(f)} className="px-1.5 py-0.5 rounded bg-panel-3 font-mono hover:text-accent" title={f}>
                          {basename(f)}
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            ),
          )
        )}
      </div>

      <div className="p-3 border-t border-line shrink-0">
        {attachment && (
          <div className="flex items-center gap-2 mb-2 px-2 py-1 rounded-md bg-accent/10 border border-accent/30 text-xs">
            <span className="font-mono text-fg truncate">
              {basename(attachment.path)}:{attachment.lineStart}-{attachment.lineEnd}
            </span>
            <button onClick={() => setAttachment(null)} className="ml-auto text-muted hover:text-fg" aria-label="Remove attached code">
              <Close size={12} />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2 rounded-xl border border-line bg-panel-2 focus-within:border-accent/60 p-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
            rows={Math.min(6, Math.max(1, input.split("\n").length))}
            placeholder={attachment ? "Ask about the selected code…" : activeFile ? `Ask about ${basename(activeFile)} or the repo…` : "Ask about the repo…"}
            className="flex-1 resize-none bg-transparent text-[13px] text-fg placeholder:text-muted outline-none px-1 py-1 max-h-40"
            aria-label="Message"
          />
          {busy ? (
            <button onClick={() => abortRef.current?.abort()} className="p-2 rounded-lg bg-panel-3 text-fg hover:bg-white/10" aria-label="Stop generating">
              <Stop size={14} />
            </button>
          ) : (
            <button
              onClick={() => send(input)}
              disabled={!input.trim()}
              className="p-2 rounded-lg bg-accent text-black disabled:opacity-30 disabled:cursor-not-allowed hover:bg-accent/90"
              aria-label="Send"
            >
              <Send size={14} />
            </button>
          )}
        </div>
        <p className="text-[10px] text-muted mt-1.5 px-1">Enter to send · Shift+Enter for newline</p>
      </div>
    </div>
  );
});

export default ChatPanel;
