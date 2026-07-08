import { parseRepoUrl, loadRepo, loadTree } from "@/lib/github.js";
import { jsonError } from "@/lib/llm.js";

// Fast path: repo metadata, branches and the file tree. File contents and
// annotations are fetched lazily by the client when a file is opened.
export async function POST(req) {
  try {
    const { repoUrl, ref } = await req.json();
    const parsed = parseRepoUrl(repoUrl);
    if (!parsed) return jsonError("Enter a GitHub URL like https://github.com/owner/repo or owner/repo", 400);

    const meta = await loadRepo(parsed.owner, parsed.repo, ref || parsed.ref);
    const tree = await loadTree(meta.owner, meta.repo, meta.sha);
    return Response.json({ ...meta, ...tree });
  } catch (error) {
    console.error("POST /api/repo:", error);
    return jsonError(error.message, error.status || 500);
  }
}
