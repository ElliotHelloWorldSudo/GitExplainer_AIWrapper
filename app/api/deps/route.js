import { loadTree, loadFiles, repoParams } from "@/lib/github.js";
import { isManifest, parseManifest } from "@/lib/deps.js";
import { jsonError } from "@/lib/llm.js";

export async function POST(req) {
  try {
    const { owner, repo, sha } = repoParams(await req.json());
    const { files } = await loadTree(owner, repo, sha);
    const manifests = files
      .map((f) => f.path)
      .filter(isManifest)
      .sort((a, b) => a.split("/").length - b.split("/").length)
      .slice(0, 20);
    const contents = await loadFiles(owner, repo, sha, manifests);
    const parsed = manifests
      .filter((p) => contents.has(p))
      .map((p) => parseManifest(p, contents.get(p)))
      .filter((m) => m.runtime.length || m.dev.length);
    return Response.json({ manifests: parsed });
  } catch (error) {
    return jsonError(error.message, error.status || 500);
  }
}
