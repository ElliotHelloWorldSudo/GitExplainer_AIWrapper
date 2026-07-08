// Decides whose key pays for an AI request, and with which provider.
//
// - "user": the visitor sent their own OpenRouter and/or Gemini key
//   (X-OpenRouter-Key, X-Gemini-Key). Works on any repo.
// - "host": the deployment's OPENROUTER_API_KEY and/or GEMINI_API_KEY,
//   unrestricted (self-hosted, DEMO_MODE off).
// - "demo": the deployment's keys with DEMO_MODE on. Only the DEMO_REPOS, and
//   each visitor gets DEMO_DAILY_LIMIT model calls per day, with
//   DEMO_TOTAL_DAILY_LIMIT across all visitors. OpenRouter allows 50
//   free-model requests a day on a key without credits (1000 with $10 of
//   credits), so the defaults stay under 50.
//
// With two keys, the preferred provider goes first and the other is the
// fallback when it's rate-limited or down (lib/llm.js).
//
// Cached results never need a key; routes resolve access only on a cache miss.

import { PROVIDER_NAMES } from "./llm.js";

const DEFAULT_DEMO_REPOS = ["sindresorhus/ky", "pallets/flask", "expressjs/express", "charmbracelet/bubbletea"];
const HOST_KEYS = { openrouter: "OPENROUTER_API_KEY", gemini: "GEMINI_API_KEY" };
const USER_HEADERS = {
  openrouter: { key: "x-openrouter-key", model: "x-openrouter-model" },
  gemini: { key: "x-gemini-key", model: "x-gemini-model" },
};

const env = (name, fallback) => process.env[name]?.trim() || fallback;
const truthy = (v) => /^(1|true|yes|on)$/i.test(v ?? "");

// Puts `preferred` first, keeping the others as fallbacks.
const ordered = (providers, preferred) => [...providers].sort((a, b) => (b.name === preferred) - (a.name === preferred));

function hostProviders() {
  const providers = PROVIDER_NAMES.filter((name) => env(HOST_KEYS[name])).map((name) => ({ name, apiKey: env(HOST_KEYS[name]) }));
  return ordered(providers, env("AI_PROVIDER", "openrouter"));
}

export function accessConfig() {
  return {
    serverProviders: hostProviders().map((p) => p.name),
    demo: truthy(env("DEMO_MODE")),
    demoRepos: env("DEMO_REPOS", DEFAULT_DEMO_REPOS.join(","))
      .split(",")
      .map((r) => r.trim().toLowerCase())
      .filter(Boolean),
    perVisitor: Math.max(0, Number(env("DEMO_DAILY_LIMIT", "10")) || 0),
    total: Math.max(0, Number(env("DEMO_TOTAL_DAILY_LIMIT", "40")) || 0),
  };
}

// In-memory daily counters. On a multi-instance host each instance counts
// separately, which is fine for a demo.
const usage = (globalThis.__repoBrowserDemoUsage ??= { day: "", total: 0, visitors: new Map() });

function today() {
  const day = new Date().toISOString().slice(0, 10);
  if (usage.day !== day) {
    usage.day = day;
    usage.total = 0;
    usage.visitors.clear();
  }
  return usage;
}

export function visitorId(req) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("x-real-ip") || "local";
}

export function demoRemaining(req) {
  const { perVisitor, total } = accessConfig();
  const u = today();
  return Math.max(0, Math.min(perVisitor - (u.visitors.get(visitorId(req)) ?? 0), total - u.total));
}

function fail(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

export const KEY_PATTERN = /^[\w-]{20,200}$/;
const MODEL_PATTERN = /^[\w.\-/:@]+$/;

function userModels(req, header) {
  const raw = req.headers.get(header)?.trim();
  if (!raw) return undefined;
  const models = raw.split(",").map((m) => m.trim()).filter(Boolean).slice(0, 3);
  if (!models.every((m) => MODEL_PATTERN.test(m) && m.length <= 100)) throw fail("That model name isn't valid.", 400, "bad_model");
  return models;
}

function userProviders(req) {
  const providers = [];
  for (const name of PROVIDER_NAMES) {
    const apiKey = req.headers.get(USER_HEADERS[name].key)?.trim();
    if (!apiKey) continue;
    if (!KEY_PATTERN.test(apiKey)) throw fail("One of your AI keys doesn't look right. Check it in AI key settings.", 401, "bad_key");
    providers.push({ name, apiKey, models: userModels(req, USER_HEADERS[name].model) });
  }
  return ordered(providers, req.headers.get("x-ai-provider")?.trim());
}

export function isDemoRepo(owner, repo) {
  return accessConfig().demoRepos.includes(`${owner}/${repo}`.toLowerCase());
}

// Returns { mode, providers, use }. `use()` runs before each model call; in
// demo mode it counts against the quotas and throws once they run out.
export function resolveAccess(req, { owner, repo }) {
  const own = userProviders(req);
  if (own.length) return { mode: "user", providers: own, use() {} };

  const config = accessConfig();
  const providers = hostProviders();
  if (!providers.length) {
    throw fail("This deployment has no AI key of its own. Add your OpenRouter or Gemini key in AI key settings to use AI features.", 401, "needs_key");
  }
  if (!config.demo) return { mode: "host", providers, use() {} };

  if (!isDemoRepo(owner, repo)) {
    throw fail(
      `AI on this repo needs your own OpenRouter or Gemini key (both have free tiers). The host's key only covers the demo repos: ${config.demoRepos.join(", ")}.`,
      401,
      "needs_key",
    );
  }
  const visitor = visitorId(req);
  return {
    mode: "demo",
    providers,
    use() {
      const u = today();
      const used = u.visitors.get(visitor) ?? 0;
      if (used >= config.perVisitor || u.total >= config.total) {
        throw fail(
          used >= config.perVisitor
            ? `You've used today's ${config.perVisitor} demo AI requests. Add your own OpenRouter or Gemini key to keep going.`
            : "The demo has used all of today's AI requests. Add your own OpenRouter or Gemini key to keep going.",
          429,
          "demo_quota",
        );
      }
      u.visitors.set(visitor, used + 1);
      u.total++;
    },
  };
}
