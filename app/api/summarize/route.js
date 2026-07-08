import { loadRepo, loadTree, loadFiles, repoParams } from "@/lib/github.js";
import { isManifest } from "@/lib/deps.js";
import { sharedCache } from "@/lib/cache.js";
import { streamText, jsonError } from "@/lib/llm.js";
import { resolveAccess } from "@/lib/access.js";

const cache = sharedCache("summaries", { max: 200, ttl: 24 * 60 * 60 * 1000 });

export async function POST(req) {
  try {
    const body = await req.json();
    const { owner, repo, sha } = repoParams(body);
    const cached = cache.get(`${owner}/${repo}@${sha}`);
    if (cached) return new Response(cached, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    // `peek` only returns a cached overview and never calls the model.
    if (body.peek) return new Response(null, { status: 204 });
    const access = resolveAccess(req, { owner, repo });

    const [meta, { files, analysis }] = await Promise.all([loadRepo(owner, repo), loadTree(owner, repo, sha)]);
    const paths = files.map((f) => f.path);
    const readme = paths.find((p) => /^readme(\.\w+)?$/i.test(p));
    const manifests = paths.filter((p) => isManifest(p) && p.split("/").length <= 2).slice(0, 4);
    const contents = await loadFiles(owner, repo, sha, [readme, ...manifests].filter(Boolean));

    const dirs = {};
    for (const p of paths) {
      const top = p.includes("/") ? p.split("/")[0] + "/" : p;
      dirs[top] = (dirs[top] || 0) + 1;
    }

    const prompt = `Write an overview of the GitHub repository ${owner}/${repo} for a developer who is about to read its code.

Description: ${meta.description || "none"}
Languages: ${analysis.languages.slice(0, 6).map((l) => `${l.name} ${l.percentage}%`).join(", ")}
Top-level layout (entry: file count):
${Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([d, n]) => `- ${d}: ${n}`).join("\n")}

${[...contents].map(([p, c]) => `### ${p}\n\`\`\`\n${c.slice(0, 6000)}\n\`\`\``).join("\n\n")}

Use markdown with these sections, keeping each tight:
## What it is
## How it's organized
(walk through the important directories and entry points, citing paths in backticks)
## Tech stack
## Where to start reading
(3-5 files, in order, with one line each on why)`;

    const stream = await streamText({
      access,
      temperature: 0.3,
      max_tokens: 2500,
      signal: req.signal,
      messages: [{ role: "user", content: prompt }],
      onDone: (text) => text && cache.set(`${owner}/${repo}@${sha}`, text),
    });
    return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  } catch (error) {
    console.error("POST /api/summarize:", error);
    return jsonError(error.message, error.status || 500, error.code);
  }
}
