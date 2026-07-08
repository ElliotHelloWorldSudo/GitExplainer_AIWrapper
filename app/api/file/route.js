import { loadFile, loadTree, repoParams } from "@/lib/github.js";
import { jsonError } from "@/lib/llm.js";

export async function GET(req) {
  try {
    const params = Object.fromEntries(new URL(req.url).searchParams);
    const { owner, repo, sha } = repoParams(params);
    const { files } = await loadTree(owner, repo, sha);
    if (!files.some((f) => f.path === params.path)) return jsonError("File not found in repository", 404);

    const content = await loadFile(owner, repo, sha, params.path);
    return new Response(content, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, max-age=3600, immutable",
      },
    });
  } catch (error) {
    return jsonError(error.message, error.status || 500);
  }
}
