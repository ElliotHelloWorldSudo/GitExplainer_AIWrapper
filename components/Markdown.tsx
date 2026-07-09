"use client";

import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import { resolveFileRef } from "@/lib/client/files";
import { useWorkspace } from "./workspace/context";

function FileRef({ children }: { children: string }) {
  const { paths, suffixIndex, openFile } = useWorkspace();
  const ref = resolveFileRef(children, paths, suffixIndex);
  if (!ref) return <code>{children}</code>;
  return (
    <button
      type="button"
      onClick={() => openFile(ref.path, ref.line, ref.lineEnd)}
      title={`Open ${ref.path}${ref.line ? ` at line ${ref.line}` : ""}`}
      className="font-mono text-[0.8em] px-1.5 py-0.5 rounded bg-accent/10 text-accent hover:bg-accent/20 underline decoration-accent/40 underline-offset-2 cursor-pointer"
    >
      {children}
    </button>
  );
}

const components: Components = {
  code({ className, children }) {
    const text = String(children ?? "");
    const lang = /language-([\w-]+)/.exec(className || "")?.[1];
    if (!lang && !text.includes("\n")) return <FileRef>{text}</FileRef>;
    return (
      <SyntaxHighlighter
        language={lang || "text"}
        style={vscDarkPlus}
        PreTag="div"
        customStyle={{ margin: 0, padding: "0.75rem 1rem", background: "#0d0d0f", fontSize: "0.8rem" }}
        codeTagProps={{ style: { fontFamily: "var(--font-mono)" } }}
      >
        {text.replace(/\n$/, "")}
      </SyntaxHighlighter>
    );
  },
  pre({ children }) {
    return <pre>{children}</pre>;
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    );
  },
};

// Some models cite as 【path:12-20】 instead of inline code; normalize so citations stay clickable.
const normalizeCitations = (text: string) => text.replace(/【([^】\n]+)】/g, " `$1`");

function Markdown({ children, streaming }: { children: string; streaming?: boolean }) {
  return (
    <div className={`md ${streaming ? "streaming-caret" : ""}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {normalizeCitations(children)}
      </ReactMarkdown>
    </div>
  );
}

export default memo(Markdown);
