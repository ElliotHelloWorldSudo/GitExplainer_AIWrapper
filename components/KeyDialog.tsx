"use client";

import { useState } from "react";
import { ApiError, checkAiKey, saveAiSettings, type AiSettings, type Provider } from "@/lib/client/api";
import { useAiSettings, type AiStatus } from "@/lib/client/access";
import { Close, External, Key } from "./icons";

export const SOURCE_URL = "https://github.com/life2harsh/GitExplainer_AIWrapper";
export const HOST_YOUR_OWN_URL = `${SOURCE_URL}#host-your-own`;

const PROVIDERS: { id: Provider; label: string; keyUrl: string; placeholder: string; modelPlaceholder: string; modelHint: React.ReactNode }[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    keyUrl: "https://openrouter.ai/keys",
    placeholder: "sk-or-v1-…",
    modelPlaceholder: "Default: free models",
    modelHint: (
      <>
        Any OpenRouter model ID, or up to three separated by commas. Models without <code className="font-mono">:free</code> bill your
        account.
      </>
    ),
  },
  {
    id: "gemini",
    label: "Google Gemini",
    keyUrl: "https://aistudio.google.com/apikey",
    placeholder: "AIza…",
    modelPlaceholder: "Default: gemini-flash-latest",
    modelHint: <>Any Gemini model ID, or up to three separated by commas. Flash models have a free tier.</>,
  },
];

const fieldKey = (id: Provider): "geminiKey" | "openrouterKey" => (id === "gemini" ? "geminiKey" : "openrouterKey");
const fieldModel = (id: Provider): "geminiModel" | "openrouterModel" => (id === "gemini" ? "geminiModel" : "openrouterModel");

function statusLine(status: AiStatus) {
  switch (status.kind) {
    case "user":
      return "AI requests use your keys.";
    case "host":
      return "This deployment covers AI requests with its own key. You can still use yours.";
    case "demo":
      return `You're on the demo: AI works on the demo repos with ${status.remaining} of ${status.perVisitor} requests left today. Add a key to use AI on any repo, with no daily cap from this app.`;
    case "needs-key":
      return status.demoRepos.length
        ? "The host's key only covers the demo repos. Add a key to use AI on any repo."
        : "This deployment has no AI key of its own. Add one to use annotations, chat, the overview and review scans.";
    default:
      return "";
  }
}

type CheckState = { kind: "idle" } | { kind: "checking" } | { kind: "ok"; text: string } | { kind: "error"; text: string; canForce: boolean };

interface Props {
  status: AiStatus;
  onClose: () => void;
}

export default function KeyDialog({ status, onClose }: Props) {
  const saved = useAiSettings();
  const [draft, setDraft] = useState<AiSettings>(saved);
  const [show, setShow] = useState(false);
  const [state, setState] = useState<CheckState>({ kind: "idle" });
  const hasSaved = !!(saved.openrouterKey || saved.geminiKey);
  const filled = PROVIDERS.filter((p) => draft[fieldKey(p.id)].trim());

  const update = (patch: Partial<AiSettings>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setState({ kind: "idle" });
  };

  const save = async () => {
    if (!filled.length) return;
    setState({ kind: "checking" });
    const results = await Promise.allSettled(filled.map((p) => checkAiKey(p.id, draft[fieldKey(p.id)].trim())));
    const errors = results.flatMap((r, i) => (r.status === "rejected" ? [{ provider: filled[i], error: r.reason as Error }] : []));
    if (errors.length) {
      setState({
        kind: "error",
        text: errors.map((e) => e.error.message).join(" "),
        canForce: errors.every((e) => !(e.error instanceof ApiError && e.error.code === "bad_key")),
      });
      return;
    }
    saveAiSettings(draft);
    const free = results.flatMap((r) => (r.status === "fulfilled" && r.value.freeRequests ? [r.value.freeRequests] : []))[0];
    setState({
      kind: "ok",
      text: `Saved ${filled.map((p) => p.label).join(" and ")} key${filled.length > 1 ? "s" : ""}.${
        free ? ` OpenRouter: ${free.remaining} of ${free.limit} free-model requests left today.` : ""
      }`,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex justify-center items-start pt-[6vh] px-4 overflow-y-auto" onMouseDown={onClose}>
      <div
        className="w-full max-w-lg mb-8 rounded-xl border border-line-2 bg-panel shadow-2xl shadow-black/70"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="key-dialog-title"
      >
        <div className="flex items-center gap-2 px-5 h-12 border-b border-line">
          <Key size={16} className="text-accent" />
          <h2 id="key-dialog-title" className="text-sm font-medium text-fg">
            Your AI keys
          </h2>
          <button onClick={onClose} className="ml-auto p-1.5 rounded text-muted hover:text-fg hover:bg-white/5" aria-label="Close">
            <Close size={14} />
          </button>
        </div>

        <form
          className="p-5 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <p className="text-sm text-fg-2">
            {statusLine(status)} Add an OpenRouter key, a Gemini key, or both. With both, the second is used whenever the first is
            rate-limited.
          </p>

          {PROVIDERS.map((p, i) => (
            <fieldset key={p.id} className="space-y-2.5">
              <legend className="flex w-full items-baseline text-sm font-medium text-fg mb-2.5">
                {p.label}
                <a href={p.keyUrl} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 text-xs font-normal text-accent hover:underline">
                  Get a free key <External size={11} />
                </a>
              </legend>
              <label className="flex items-center gap-2 rounded-lg border border-line-2 bg-bg focus-within:border-accent/60 px-3">
                <span className="sr-only">{p.label} API key</span>
                <input
                  autoFocus={i === 0}
                  type={show ? "text" : "password"}
                  value={draft[fieldKey(p.id)]}
                  onChange={(e) => update({ [fieldKey(p.id)]: e.target.value })}
                  placeholder={p.placeholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 h-10 bg-transparent outline-none font-mono text-[13px] text-fg placeholder:text-muted"
                />
                {i === 0 && (
                  <button type="button" onClick={() => setShow((s) => !s)} className="text-xs text-muted hover:text-fg">
                    {show ? "Hide keys" : "Show keys"}
                  </button>
                )}
              </label>
              {draft[fieldKey(p.id)].trim() && (
                <label className="block">
                  <span className="sr-only">{p.label} model (optional)</span>
                  <input
                    value={draft[fieldModel(p.id)]}
                    onChange={(e) => update({ [fieldModel(p.id)]: e.target.value })}
                    placeholder={p.modelPlaceholder}
                    spellCheck={false}
                    className="w-full h-9 rounded-lg border border-line bg-bg focus:border-accent/60 outline-none px-3 font-mono text-[12px] text-fg placeholder:text-muted"
                  />
                  <span className="block text-xs text-muted mt-1.5">{p.modelHint}</span>
                </label>
              )}
            </fieldset>
          ))}

          {filled.length > 1 && (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-muted">Try first</span>
              <div className="flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="Provider to try first">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={draft.preferred === p.id}
                    onClick={() => update({ preferred: p.id })}
                    className={`h-7 px-3 rounded-md text-xs ${draft.preferred === p.id ? "bg-accent/15 text-accent" : "text-fg-2 hover:text-fg"}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {state.kind === "ok" && <p className="text-sm text-[#199e70]">{state.text}</p>}
          {state.kind === "error" && (
            <p className="text-sm text-sev-critical">
              {state.text}{" "}
              {state.canForce && (
                <button
                  type="button"
                  onClick={() => {
                    saveAiSettings(draft);
                    setState({ kind: "ok", text: "Saved without checking." });
                  }}
                  className="text-accent hover:underline"
                >
                  Save anyway
                </button>
              )}
            </p>
          )}

          <div className="flex items-center gap-2">
            {hasSaved && (
              <button
                type="button"
                onClick={() => {
                  saveAiSettings(null);
                  setDraft({ ...draft, openrouterKey: "", openrouterModel: "", geminiKey: "", geminiModel: "" });
                  setState({ kind: "idle" });
                }}
                className="h-9 px-3 rounded-lg text-sm text-sev-critical hover:bg-sev-critical/10"
              >
                Remove keys
              </button>
            )}
            <button type="button" onClick={onClose} className="ml-auto h-9 px-4 rounded-lg text-sm text-fg-2 hover:bg-white/5">
              {state.kind === "ok" ? "Done" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={!filled.length || state.kind === "checking"}
              className="h-9 px-4 rounded-lg bg-accent text-black text-sm font-medium hover:bg-accent/90 disabled:opacity-40"
            >
              {state.kind === "checking" ? "Checking…" : "Check and save"}
            </button>
          </div>

          <p className="text-xs text-muted border-t border-line pt-4">
            Your keys stay in this browser. They&apos;re sent only with AI requests to this app&apos;s server, which passes them to the
            provider and never stores or logs them. For full control,{" "}
            <a href={HOST_YOUR_OWN_URL} target="_blank" rel="noreferrer" className="text-accent hover:underline">
              host your own copy
            </a>
            .
          </p>
        </form>
      </div>
    </div>
  );
}
