"use client";

import { useMemo, useState } from "react";
import type { FileItem } from "@/lib/client/types";
import { dirname, fileIcon } from "@/lib/client/files";
import { Search } from "../icons";

// Subsequence match scored by contiguous runs and basename hits.
function score(path: string, query: string) {
  const p = path.toLowerCase();
  const name = p.split("/").pop()!;
  let s = name.includes(query) ? 100 - name.length : 0;
  let pi = 0;
  let run = 0;
  for (const ch of query) {
    const i = p.indexOf(ch, pi);
    if (i === -1) return -1;
    run = i === pi ? run + 1 : 0;
    s += 1 + run * 2;
    pi = i + 1;
  }
  return s - p.length * 0.05;
}

interface Props {
  files: FileItem[];
  onOpen: (path: string) => void;
  onClose: () => void;
}

export default function QuickOpen({ files, onOpen, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/\s+/g, "");
    if (!q) return files.slice(0, 50);
    return files
      .map((f) => ({ f, s: score(f.path, q) }))
      .filter((r) => r.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 50)
      .map((r) => r.f);
  }, [files, query]);

  const choose = (path?: string) => {
    if (!path) return;
    onOpen(path);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex justify-center pt-[12vh] px-4" onMouseDown={onClose}>
      <div
        className="w-full max-w-xl h-fit rounded-xl border border-line-2 bg-panel shadow-2xl shadow-black/70 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Go to file"
      >
        <label className="flex items-center gap-2 px-3 h-11 border-b border-line">
          <Search size={15} className="text-muted" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                choose(results[index]?.path);
              } else if (e.key === "Escape") {
                onClose();
              }
            }}
            placeholder="Go to file…"
            className="flex-1 bg-transparent text-sm text-fg placeholder:text-muted outline-none"
            role="combobox"
            aria-expanded="true"
            aria-controls="quick-open-list"
          />
        </label>
        <ul id="quick-open-list" role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
          {results.map((f, i) => (
            <li key={f.path} role="option" aria-selected={i === index}>
              <button
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(f.path)}
                className={`w-full flex items-center gap-2 px-3 h-8 text-left text-[13px] ${i === index ? "bg-accent/15 text-fg" : "text-fg-2"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileIcon(f.path)} alt="" className="size-3.5" />
                <span className="truncate">{f.path.split("/").pop()}</span>
                <span className="text-xs text-muted truncate">{dirname(f.path)}</span>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="px-3 py-3 text-sm text-muted">No matching files.</li>}
        </ul>
      </div>
    </div>
  );
}
