import { checkKey, jsonError, providerLabel } from "@/lib/llm.js";
import { KEY_PATTERN } from "@/lib/access.js";

// Checks a visitor's OpenRouter or Gemini key (whichever header is sent)
// without running a model or spending credits. The key is never stored.
export async function POST(req) {
  const name = req.headers.has("x-gemini-key") ? "gemini" : "openrouter";
  const key = req.headers.get(name === "gemini" ? "x-gemini-key" : "x-openrouter-key")?.trim();
  const label = providerLabel(name);
  if (!key || !KEY_PATTERN.test(key)) return jsonError(`That doesn't look like a ${label} key.`, 400, "bad_key");
  try {
    const result = await checkKey(name, key);
    if (!result.ok) return jsonError(`${label} rejected this key.`, 401, "bad_key");
    return Response.json({ provider: name, freeRequests: result.freeRequests ?? null });
  } catch (error) {
    // checkKey throws its own message for HTTP errors; anything else is a network failure.
    return jsonError(error.message.includes(label) ? error.message : `Couldn't reach ${label} to check the key.`, 502);
  }
}
