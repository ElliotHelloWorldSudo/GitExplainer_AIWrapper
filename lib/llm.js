// Chat completions over OpenRouter or Google Gemini. Both speak the OpenAI
// chat format, so one request/stream path serves both.
//
// Every call takes `access` from resolveAccess() (lib/access.js): the ordered
// list of providers and keys to try, plus `use()` for demo quotas. When a
// provider is rate-limited or down, the next one in the list is tried.

const PROVIDERS = {
  openrouter: {
    label: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    // Free models by default; OpenRouter tries each in order when one is
    // rate-limited or down. Override with OPENROUTER_MODEL (comma-separated).
    defaultModels: ["nvidia/nemotron-3-super-120b-a12b:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "poolside/laguna-s-2.1:free"],
    envModels: "OPENROUTER_MODEL",
  },
  gemini: {
    label: "Gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    // The "-latest" alias tracks Google's current Flash model, which has a free tier.
    defaultModels: ["gemini-flash-latest"],
    envModels: "GEMINI_MODEL",
  },
};

export const PROVIDER_NAMES = Object.keys(PROVIDERS);
export const providerLabel = (name) => PROVIDERS[name]?.label ?? name;

function defaultModels(name) {
  const p = PROVIDERS[name];
  return (process.env[p.envModels] || p.defaultModels.join(","))
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

// Optional OpenRouter provider ordering for paid models: "throughput" is ~10x
// faster than the default but routes to pricier providers; "price" is cheapest.
const OPENROUTER_SORT = process.env.OPENROUTER_PROVIDER_SORT ? { sort: process.env.OPENROUTER_PROVIDER_SORT } : undefined;

// One HTTP attempt per entry. OpenRouter takes the whole model list in one
// request and falls back itself; Gemini needs one request per model.
function attempts(access) {
  return access.providers.flatMap(({ name, apiKey, models }) => {
    const list = models?.length ? models : defaultModels(name);
    return name === "openrouter" ? [{ name, apiKey, models: list }] : list.map((m) => ({ name, apiKey, models: [m] }));
  });
}

function buildRequest({ name, apiKey, models }, { messages, temperature, max_tokens, reasoning, stream }) {
  const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
  const body = { messages, temperature, max_tokens, ...(stream && { stream: true }) };
  if (name === "openrouter") {
    headers["HTTP-Referer"] = process.env.APP_URL || "http://localhost:3000";
    headers["X-Title"] = "Repo Browser";
    Object.assign(body, models.length > 1 ? { models } : { model: models[0] });
    body.provider = OPENROUTER_SORT;
    body.reasoning = { exclude: true, ...reasoning };
  } else {
    body.model = models[0];
    if (reasoning?.effort) body.reasoning_effort = reasoning.effort;
  }
  return { url: PROVIDERS[name].url, init: { method: "POST", headers, body: JSON.stringify(body) } };
}

function keyError(name, mode) {
  const label = providerLabel(name);
  return Object.assign(new Error(mode === "user" ? `${label} rejected your key. Check it in AI key settings.` : `${label} rejected the server's API key.`), {
    status: 401,
    code: mode === "user" ? "bad_key" : undefined,
  });
}

async function failure(res, attempt, mode) {
  let message = "";
  try {
    const data = await res.json();
    // Gemini's OpenAI-compatible endpoint wraps errors in an array.
    message = (Array.isArray(data) ? data[0] : data)?.error?.message ?? "";
  } catch {}
  const label = providerLabel(attempt.name);
  const badKey = res.status === 401 || res.status === 403 || (attempt.name === "gemini" && res.status === 400 && /api key/i.test(message));
  if (badKey) return { error: keyError(attempt.name, mode), retry: false };
  if (res.status === 429) {
    return { error: new Error(`${label} is rate-limited right now (free tiers are shared). Try again in a minute.`), retry: true };
  }
  if (res.status === 402) {
    const fix = mode === "user" ? "Pick a free model in AI key settings or add credits." : "Use a :free model in OPENROUTER_MODEL.";
    return { error: new Error(`${label} says this model needs credits. ${fix}`), retry: true };
  }
  // 404: unknown model. 5xx: provider trouble. Either way another provider may work.
  return { error: new Error(message || `${label} error ${res.status}`), retry: res.status === 404 || res.status >= 500 };
}

async function request(options, signal, access) {
  access.use();
  let lastError;
  for (const attempt of attempts(access)) {
    const { url, init } = buildRequest(attempt, options);
    let res;
    try {
      res = await fetch(url, { ...init, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = new Error(`Couldn't reach ${providerLabel(attempt.name)}. Check your connection and try again.`);
      continue;
    }
    if (res.ok) return res;
    const { error, retry } = await failure(res, attempt, access.mode);
    if (!retry) throw error;
    lastError = error;
  }
  throw lastError ?? new Error("No AI provider is configured");
}

// Caps how many model calls run at once per key, so a burst of clicks (or a
// review scan) queues up instead of spending the free-tier per-minute quota
// all at once. Each key gets its own queue, so visitors using their own key
// never wait behind the host's demo traffic.
const MAX_CONCURRENT = Math.max(1, Number(process.env.AI_CONCURRENCY || process.env.OPENROUTER_CONCURRENCY) || 2);
const queues = (globalThis.__repoBrowserQueues ??= new Map());

function acquire(access, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const key = access.providers[0]?.apiKey ?? "";
  if (!queues.has(key)) queues.set(key, { active: 0, queue: [] });
  const slots = queues.get(key);
  const release = () => {
    slots.active--;
    slots.queue.shift()?.();
    if (!slots.active && !slots.queue.length) queues.delete(key);
  };
  if (slots.active < MAX_CONCURRENT) {
    slots.active++;
    return Promise.resolve(once(release));
  }
  return new Promise((resolve, reject) => {
    const waiter = () => {
      signal?.removeEventListener("abort", onAbort);
      slots.active++;
      resolve(once(release));
    };
    const onAbort = () => {
      slots.queue.splice(slots.queue.indexOf(waiter), 1);
      reject(signal.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    slots.queue.push(waiter);
  });
}

function once(fn) {
  let called = false;
  return () => {
    if (!called) {
      called = true;
      fn();
    }
  };
}

// Free models are slow on large files, so allow plenty of time.
const TIMEOUT_MS = 180000;

// One-shot completion. `reasoning` like { effort: "low" } keeps reasoning
// models brief for structured extraction, where long reasoning only adds latency.
export async function complete(options) {
  if (!options.access) throw new Error("complete() needs an access object");
  const done = await acquire(options.access, options.signal);
  try {
    return await completeUnlimited(options);
  } finally {
    done();
  }
}

async function completeUnlimited({ messages, temperature = 0.2, max_tokens = 4000, reasoning, signal, access }) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const res = await request({ messages, temperature, max_tokens, reasoning }, combined, access);
      const raw = await res.json();
      const data = Array.isArray(raw) ? raw[0] : raw;
      if (data.error) throw new Error(data.error.message || "Model error");
      const choice = data.choices?.[0];
      const content = choice?.message?.content;
      if (typeof content === "string" && content.trim()) return content.trim();
      lastError = new Error(
        choice?.finish_reason === "length"
          ? "The model used its whole token budget before answering"
          : "The model returned an empty response",
      );
    } catch (error) {
      if (signal?.aborted || error.status) throw error;
      lastError = timeout.aborted ? new Error(`The model didn't respond within ${TIMEOUT_MS / 1000}s`) : error;
      if (!timeout.aborted) throw lastError;
    }
  }
  throw lastError;
}

// Streams the completion as plain UTF-8 text chunks. `onDone` receives the full text.
export async function streamText({ messages, temperature = 0.3, max_tokens = 4000, reasoning, signal, onDone, access }) {
  if (!access) throw new Error("streamText() needs an access object");
  const releaseSlot = await acquire(access, signal);
  let res;
  try {
    res = await request({ messages, temperature, max_tokens, reasoning, stream: true }, signal, access);
  } catch (error) {
    releaseSlot();
    throw error;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let full = "";

  return new ReadableStream({
    async pull(controller) {
      while (true) {
        let chunk;
        try {
          chunk = await reader.read();
        } catch (error) {
          releaseSlot();
          throw error;
        }
        const { done, value } = chunk;
        if (done) {
          releaseSlot();
          onDone?.(full);
          controller.close();
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        let emitted = false;
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const json = JSON.parse(payload);
            if (json.error) {
              releaseSlot();
              controller.error(new Error(json.error.message || "Stream error"));
              return;
            }
            const delta = json.choices?.[0]?.delta?.content;
            if (delta) {
              full += delta;
              controller.enqueue(encoder.encode(delta));
              emitted = true;
            }
          } catch {}
        }
        if (emitted) return;
      }
    },
    cancel() {
      releaseSlot();
      reader.cancel();
    },
  });
}

// Checks a key without running a model or spending credits.
export async function checkKey(name, apiKey) {
  const res =
    name === "gemini"
      ? await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
          headers: { "x-goog-api-key": apiKey },
          signal: AbortSignal.timeout(10000),
        })
      : await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10000) });
  if (res.status === 400 || res.status === 401 || res.status === 403) return { ok: false };
  if (!res.ok) throw new Error(`${providerLabel(name)} returned ${res.status}. Try again.`);
  if (name === "gemini") return { ok: true };
  const { data } = await res.json();
  // e.g. { used: 8, limit: 50, remaining: 42 }
  return { ok: true, freeRequests: data?.free_model_daily_requests ?? null };
}

// Pulls the first JSON array (or object) out of a model reply, tolerating code
// fences and stray prose. Falls back to parsing each flat {...} object.
export function extractJsonArray(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(body.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  const items = [];
  for (const match of body.matchAll(/\{[^{}]*\}/g)) {
    try {
      items.push(JSON.parse(match[0]));
    } catch {}
  }
  return items;
}

export function jsonError(message, status = 500, code) {
  return Response.json({ error: message, ...(code && { code }) }, { status });
}
