import { loadFile, loadTree, repoParams } from "@/lib/github.js";
import { generateAnnotations } from "@/lib/annotations.js";
import { sharedCache } from "@/lib/cache.js";
import { jsonError } from "@/lib/llm.js";
import { resolveAccess } from "@/lib/access.js";

const cache = sharedCache("annotations", { max: 1000, ttl: 24 * 60 * 60 * 1000 });

export async function POST(req) {
  try {
    const body = await req.json();
    const { owner, repo, sha } = repoParams(body);
    const { path } = body;
    const { files } = await loadTree(owner, repo, sha);
    if (!files.some((f) => f.path === path)) return jsonError("File not found in repository", 404);

    const key = `${owner}/${repo}@${sha}:${path}`;
    // `peek` only returns what's already cached and never calls the model.
    if (body.peek) return Response.json({ path, annotations: cache.get(key) ?? null });

    const annotations = await cache.wrap(key, async () => {
      const access = resolveAccess(req, { owner, repo });
      return generateAnnotations(await loadFile(owner, repo, sha, path), path, access);
    });
    return Response.json({ path, annotations });
  } catch (error) {
    console.error("POST /api/annotate:", error);
    return jsonError(error.message, error.status || 500, error.code);
  }
}
