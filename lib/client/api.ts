import type { RepoData } from "./types";

export interface RepoRef {
  owner: string;
  repo: string;
  sha: string;
}

// An error from our API. `code` is set for access problems: "needs_key",
// "bad_key" or "demo_quota".
export class ApiError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

async function errorFrom(res: Response) {
  try {
    const data = await res.json();
    return new ApiError(data.error || `Request failed (${res.status})`, data.code);
  } catch {
    return new ApiError(`Request failed (${res.status})`);
  }
}

// ---- Visitor's own AI keys -------------------------------------------------
// OpenRouter and/or Gemini. Kept in this browser only and sent only with AI
// requests to this app's server, which uses them for that request and never
// stores them.

export type Provider = "openrouter" | "gemini";

export interface AiSettings {
  openrouterKey: string;
  openrouterModel: string;
  geminiKey: string;
  geminiModel: string;
  // Tried first when both keys are set; the other is the fallback.
  preferred: Provider;
}

export const EMPTY_AI_SETTINGS: AiSettings = { openrouterKey: "", openrouterModel: "", geminiKey: "", geminiModel: "", preferred: "openrouter" };
export const AI_SETTINGS_KEY = "rb:ai-keys";
export const hasOwnKey = (s: AiSettings) => !!(s.openrouterKey || s.geminiKey);
const AI_ROUTES = new Set(["/api/annotate", "/api/chat", "/api/summarize", "/api/scan"]);
export const AI_SETTINGS_EVENT = "rb:ai-settings";
export const AI_USED_EVENT = "rb:ai-used";

export function aiSettings(): AiSettings {
  return { ...EMPTY_AI_SETTINGS, ...storage<Partial<AiSettings>>(AI_SETTINGS_KEY, {}) };
}

export function saveAiSettings(settings: AiSettings | null) {
  const clean = settings && {
    openrouterKey: settings.openrouterKey.trim(),
    openrouterModel: settings.openrouterModel.trim(),
    geminiKey: settings.geminiKey.trim(),
    geminiModel: settings.geminiModel.trim(),
    preferred: settings.preferred,
  };
  try {
    if (clean && hasOwnKey(clean)) store(AI_SETTINGS_KEY, clean);
    else localStorage.removeItem(AI_SETTINGS_KEY);
  } catch {}
  window.dispatchEvent(new Event(AI_SETTINGS_EVENT));
}

function headersFor(url: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!AI_ROUTES.has(url)) return headers;
  const s = aiSettings();
  if (s.openrouterKey) {
    headers["X-OpenRouter-Key"] = s.openrouterKey;
    if (s.openrouterModel) headers["X-OpenRouter-Model"] = s.openrouterModel;
  }
  if (s.geminiKey) {
    headers["X-Gemini-Key"] = s.geminiKey;
    if (s.geminiModel) headers["X-Gemini-Model"] = s.geminiModel;
  }
  if (s.openrouterKey && s.geminiKey) headers["X-AI-Provider"] = s.preferred;
  return headers;
}

export const ACCESS_ERROR_EVENT = "rb:access-error";
export const OPEN_KEY_SETTINGS_EVENT = "rb:open-key-settings";

// Tells the workspace a request failed for lack of a (working) key or quota,
// so it can show a banner with a way to fix it.
export function reportAccessError(code: string, message: string) {
  window.dispatchEvent(new CustomEvent(ACCESS_ERROR_EVENT, { detail: { code, message } }));
}

export function openKeySettings() {
  window.dispatchEvent(new Event(OPEN_KEY_SETTINGS_EVENT));
}

async function post(url: string, body: unknown, signal?: AbortSignal) {
  const res = await fetch(url, { method: "POST", headers: headersFor(url), body: JSON.stringify(body), signal });
  // Lets the demo quota display refresh after anything that may have used it.
  if (AI_ROUTES.has(url)) window.dispatchEvent(new Event(AI_USED_EVENT));
  if (!res.ok) {
    const error = await errorFrom(res);
    if (error.code) reportAccessError(error.code, error.message);
    throw error;
  }
  return res;
}

export async function checkAiKey(provider: Provider, key: string) {
  const header = provider === "gemini" ? "X-Gemini-Key" : "X-OpenRouter-Key";
  const res = await fetch("/api/key", { method: "POST", headers: { [header]: key } });
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as { provider: Provider; freeRequests: { used: number; limit: number; remaining: number } | null };
}

export interface AccessInfo {
  serverKey: boolean;
  serverProviders: Provider[];
  demo: boolean;
  demoRepos: string[];
  perVisitor: number | null;
  remaining: number | null;
}

export async function loadAccessInfo(): Promise<AccessInfo> {
  const res = await fetch("/api/config", { cache: "no-store" });
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

export async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await post(url, body, signal);
  return res.json();
}

export function loadRepo(repoUrl: string, ref?: string) {
  return postJson<RepoData>("/api/repo", { repoUrl, ref });
}

export async function loadFile({ owner, repo, sha }: RepoRef, path: string) {
  const qs = new URLSearchParams({ owner, repo, sha, path });
  const res = await fetch(`/api/file?${qs}`);
  if (!res.ok) throw await errorFrom(res);
  return res.text();
}

// POSTs and calls `onText` with the accumulated text as chunks arrive.
export async function streamPost(
  url: string,
  body: unknown,
  onText: (text: string) => void,
  signal?: AbortSignal,
): Promise<{ text: string; headers: Headers }> {
  const res = await post(url, body, signal);
  if (!res.body) throw new ApiError("Empty response");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    onText(text);
  }
  return { text, headers: res.headers };
}

// Reads a newline-delimited JSON stream, calling `onEvent` per line.
export async function streamNdjson<E>(url: string, body: unknown, onEvent: (event: E) => void, signal?: AbortSignal) {
  const res = await post(url, body, signal);
  if (!res.body) throw new ApiError("Empty response");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line));
  }
}

export function storage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

// AI results keyed by commit SHA, kept in localStorage so they survive reloads
// and dev-server restarts without spending another model call.
const AI_CACHE_KEY = "rb:ai";
const AI_CACHE_MAX = 200;

export function cachedAi<T>(key: string): T | undefined {
  return storage<Record<string, { t: number; v: T }>>(AI_CACHE_KEY, {})[key]?.v;
}

export function cacheAi(key: string, value: unknown) {
  const all = storage<Record<string, { t: number; v: unknown }>>(AI_CACHE_KEY, {});
  all[key] = { t: Date.now(), v: value };
  const keys = Object.keys(all);
  if (keys.length > AI_CACHE_MAX) {
    keys.sort((a, b) => all[a].t - all[b].t);
    for (const k of keys.slice(0, keys.length - AI_CACHE_MAX)) delete all[k];
  }
  store(AI_CACHE_KEY, all);
}
