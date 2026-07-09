"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AI_SETTINGS_EVENT, AI_SETTINGS_KEY, AI_USED_EVENT, EMPTY_AI_SETTINGS, hasOwnKey, loadAccessInfo, type AccessInfo, type AiSettings, type Provider } from "./api";

function subscribe(onChange: () => void) {
  window.addEventListener(AI_SETTINGS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(AI_SETTINGS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readRaw() {
  try {
    return localStorage.getItem(AI_SETTINGS_KEY) ?? "";
  } catch {
    return "";
  }
}

// The visitor's own AI keys and models, kept in sync across components and tabs.
export function useAiSettings(): AiSettings {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "");
  return useMemo(() => {
    try {
      return { ...EMPTY_AI_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
    } catch {
      return EMPTY_AI_SETTINGS;
    }
  }, [raw]);
}

// How this deployment pays for AI, refreshed after each AI request so the
// demo quota stays current.
export function useAccessInfo(): AccessInfo | null {
  const [info, setInfo] = useState<AccessInfo | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => loadAccessInfo().then(setInfo, () => {});
    const onUsed = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 800);
    };
    refresh();
    window.addEventListener(AI_USED_EVENT, onUsed);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(AI_USED_EVENT, onUsed);
    };
  }, []);
  return info;
}

export type AiStatus =
  | { kind: "loading" }
  | { kind: "user"; providers: Provider[] }
  | { kind: "host" }
  | { kind: "demo"; remaining: number; perVisitor: number }
  | { kind: "needs-key"; demoRepos: string[] };

// Whose key would pay for AI on `repo` ("owner/name"), or on demo repos when omitted.
export function aiStatus(settings: AiSettings, info: AccessInfo | null, repo?: string): AiStatus {
  if (hasOwnKey(settings)) {
    const providers = (["openrouter", "gemini"] as Provider[])
      .filter((p) => (p === "gemini" ? settings.geminiKey : settings.openrouterKey))
      .sort((a, b) => Number(b === settings.preferred) - Number(a === settings.preferred));
    return { kind: "user", providers };
  }
  if (!info) return { kind: "loading" };
  if (!info.serverKey) return { kind: "needs-key", demoRepos: [] };
  if (!info.demo) return { kind: "host" };
  if (repo && !info.demoRepos.includes(repo.toLowerCase())) return { kind: "needs-key", demoRepos: info.demoRepos };
  return { kind: "demo", remaining: info.remaining ?? 0, perVisitor: info.perVisitor ?? 0 };
}
