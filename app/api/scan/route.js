import { loadTree, loadFiles, isCodeFile, withLineNumbers, repoParams } from "@/lib/github.js";
import { complete, extractJsonArray, jsonError } from "@/lib/llm.js";
import { sharedCache } from "@/lib/cache.js";
import { resolveAccess } from "@/lib/access.js";

const cache = sharedCache("scans", { max: 50, ttl: 24 * 60 * 60 * 1000 });
const MAX_FILES = 30;
const BATCH_CHARS = 45000;
const CONCURRENCY = 3;
const SEVERITIES = new Set(["critical", "high", "medium", "low"]);
const CATEGORIES = new Set(["bug", "security", "performance", "maintainability"]);

// Prefers entry points and code that handles input, auth, data or money.
function priority(path, size) {
  const p = path.toLowerCase();
  let score = 0;
  if (/(^|\/)(test|tests|__tests__|spec|e2e|fixtures?|examples?|docs?)\//.test(p) || /\.(test|spec)\./.test(p)) score -= 6;
  if (/\.d\.ts$|\.min\.|generated|migrations?\//.test(p)) score -= 8;
  if (/(api|route|controller|handler|server|auth|login|session|token|crypto|db|database|query|sql|model|payment|upload|middleware|security|admin)/.test(p)) score += 4;
  if (/(^|\/)(main|index|app|server|cli)\.\w+$/.test(p)) score += 3;
  if (/^(src|lib|app|cmd|internal|pkg)\//.test(p)) score += 1;
  if (size < 300) score -= 4;
  score -= p.split("/").length * 0.3;
  return score;
}

function batches(entries) {
  const out = [];
  let current = [];
  let size = 0;
  for (const [path, content] of entries) {
    const text = withLineNumbers(content, BATCH_CHARS);
    if (current.length && size + text.length > BATCH_CHARS) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push({ path, text });
    size += text.length;
  }
  if (current.length) out.push(current);
  return out;
}

async function reviewBatch(batch, signal, access) {
  const reply = await complete({
    access,
    signal,
    temperature: 0.1,
    max_tokens: 6000,
    reasoning: { effort: "low" },
    messages: [
      {
        role: "system",
        content:
          "You are a meticulous code reviewer. Report only real, specific problems you can point to in the code, not style nits or speculation. Reply with a JSON array only.",
      },
      {
        role: "user",
        content: `Review these files for bugs, security vulnerabilities, performance problems and serious maintainability issues. Lines are prefixed with "N| ".

${batch.map((f) => `### ${f.path}\n\`\`\`\n${f.text}\n\`\`\``).join("\n\n")}

Return a JSON array (empty if nothing is wrong) of:
{"path": string, "line": number, "severity": "critical"|"high"|"medium"|"low", "category": "bug"|"security"|"performance"|"maintainability", "title": string (max 80 chars), "detail": string (what goes wrong and when), "fix": string (concrete change)}`,
      },
    ],
  });
  const paths = new Set(batch.map((f) => f.path));
  return extractJsonArray(reply)
    .filter((f) => paths.has(f.path) && f.title)
    .map((f) => ({
      path: f.path,
      line: Math.max(1, Math.round(Number(f.line)) || 1),
      severity: SEVERITIES.has(f.severity) ? f.severity : "low",
      category: CATEGORIES.has(f.category) ? f.category : "bug",
      title: String(f.title).slice(0, 120),
      detail: String(f.detail ?? ""),
      fix: String(f.fix ?? ""),
    }));
}

export async function POST(req) {
  let params;
  try {
    params = repoParams(await req.json());
  } catch (error) {
    return jsonError(error.message, 400);
  }
  const { owner, repo, sha } = params;
  const key = `${owner}/${repo}@${sha}`;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {}
      };
      const close = () => {
        try {
          controller.close();
        } catch {}
      };
      try {
        const cached = cache.get(key);
        if (cached) {
          send({ type: "start", files: cached.files, total: cached.total });
          send({ type: "findings", items: cached.findings });
          send({ type: "progress", done: cached.total, total: cached.total });
          send({ type: "done" });
          close();
          return;
        }

        let access;
        try {
          access = resolveAccess(req, { owner, repo });
        } catch (error) {
          send({ type: "error", message: error.message, code: error.code, fatal: true });
          close();
          return;
        }

        const { files } = await loadTree(owner, repo, sha);
        const selected = files
          .filter((f) => isCodeFile(f.path))
          .map((f) => ({ ...f, score: priority(f.path, f.size) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_FILES)
          .map((f) => f.path);
        const contents = await loadFiles(owner, repo, sha, selected);
        const work = batches(selected.filter((p) => contents.has(p)).map((p) => [p, contents.get(p)]));
        send({ type: "start", files: selected, total: work.length });

        const findings = [];
        let done = 0;
        let next = 0;
        let failed = 0;
        async function worker() {
          while (next < work.length && !req.signal.aborted) {
            const batch = work[next++];
            try {
              const items = await reviewBatch(batch, req.signal, access);
              findings.push(...items);
              send({ type: "findings", items });
            } catch (error) {
              failed++;
              // Out of demo quota or a bad key: the remaining batches would fail the same way.
              if (error.code) {
                next = work.length;
                send({ type: "error", message: error.message, code: error.code });
              } else send({ type: "error", message: `${batch.map((f) => f.path).join(", ")}: ${error.message}` });
            }
            send({ type: "progress", done: ++done, total: work.length });
          }
        }
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, work.length) }, worker));

        if (!failed && !req.signal.aborted) cache.set(key, { files: selected, total: work.length, findings });
        send({ type: "done" });
      } catch (error) {
        send({ type: "error", message: error.message, fatal: true });
      }
      close();
    },
  });

  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
}
