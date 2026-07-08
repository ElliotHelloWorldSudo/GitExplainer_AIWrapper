import { sharedCache } from "./cache.js";
import { isAnalyzableFile, analyzeRepoLanguages } from "./fileFilter.js";

const repoCache = sharedCache("repo", { max: 50, ttl: 10 * 60 * 1000 });
const treeCache = sharedCache("tree", { max: 50, ttl: 60 * 60 * 1000 });
const fileCache = sharedCache("file", { max: 3000, ttl: 60 * 60 * 1000 });

function githubHeaders() {
  const headers = { Accept: "application/vnd.github+json" };
  const token = process.env.GITHUB_TOKEN;
  if (token && !token.startsWith("your_github_token")) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function gh(path) {
  const res = await fetch(`https://api.github.com${path}`, { headers: githubHeaders() });
  if (!res.ok) {
    if (res.status === 404) throw new Error("Repository or ref not found (private repos need GITHUB_TOKEN)");
    if (res.status === 403 || res.status === 429) {
      throw new Error("GitHub rate limit reached. Add GITHUB_TOKEN to .env to raise it.");
    }
    throw new Error(`GitHub API error ${res.status}`);
  }
  return res.json();
}

export function parseRepoUrl(input) {
  const trimmed = (input || "").trim().replace(/\.git$/, "");
  const match =
    trimmed.match(/github\.com[/:]([\w.-]+)\/([\w.-]+)(?:\/tree\/(.+))?/) ||
    trimmed.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!match) return null;
  return { owner: match[1], repo: match[2], ref: match[3]?.replace(/\/$/, "") };
}

export function encodePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

// Resolves a repo + optional ref to an immutable commit sha, along with
// metadata and branches. Everything downstream is keyed by that sha.
export async function loadRepo(owner, repo, ref) {
  const key = `${owner}/${repo}@${ref || ""}`.toLowerCase();
  return repoCache.wrap(key, async () => {
    const [info, branches] = await Promise.all([
      gh(`/repos/${owner}/${repo}`),
      gh(`/repos/${owner}/${repo}/branches?per_page=100`).catch(() => []),
    ]);
    const selectedRef = ref || info.default_branch;
    let sha = branches.find((b) => b.name === selectedRef)?.commit?.sha;
    if (!sha) {
      const commit = await gh(`/repos/${owner}/${repo}/commits/${encodeURIComponent(selectedRef)}`);
      sha = commit.sha;
    }
    return {
      owner: info.owner.login,
      repo: info.name,
      ref: selectedRef,
      sha,
      defaultBranch: info.default_branch,
      branches: branches.map((b) => b.name),
      description: info.description,
      stars: info.stargazers_count,
      forks: info.forks_count,
      openIssues: info.open_issues_count,
      license: info.license?.spdx_id || null,
      homepage: info.homepage || null,
      topics: info.topics || [],
      updatedAt: info.pushed_at || info.updated_at,
    };
  });
}

export async function loadTree(owner, repo, sha) {
  return treeCache.wrap(`${owner}/${repo}@${sha}`, async () => {
    const tree = await gh(`/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`);
    const files = tree.tree
      .filter((item) => item.type === "blob" && isAnalyzableFile(item.path, item.size))
      .map((item) => ({ path: item.path, size: item.size }));
    return { files, truncated: Boolean(tree.truncated), analysis: analyzeRepoLanguages(files) };
  });
}

export async function loadFile(owner, repo, sha, path) {
  return fileCache.wrap(`${owner}/${repo}@${sha}:${path}`, async () => {
    const { Authorization } = githubHeaders();
    const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${encodePath(path)}`, {
      headers: Authorization ? { Authorization } : {},
    });
    if (!res.ok) throw new Error(`Could not fetch ${path} (${res.status})`);
    return res.text();
  });
}

// Fetches many files with bounded concurrency. Failed files are skipped.
export async function loadFiles(owner, repo, sha, paths, concurrency = 12) {
  const result = new Map();
  let index = 0;
  async function worker() {
    while (index < paths.length) {
      const path = paths[index++];
      try {
        result.set(path, await loadFile(owner, repo, sha, path));
      } catch {}
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, paths.length) }, worker));
  return result;
}

const CODE_EXTENSIONS = new Set([
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "vue", "svelte", "py", "java", "kt", "kts", "scala",
  "go", "rs", "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "php", "rb", "swift", "dart", "lua",
  "sh", "bash", "sql", "ex", "exs", "erl", "hs", "ml", "clj", "r", "m", "zig",
]);

export function isCodeFile(path) {
  return CODE_EXTENSIONS.has(path.split(".").pop()?.toLowerCase());
}

export function withLineNumbers(content, maxChars = 120000) {
  const text = content.length > maxChars ? content.slice(0, maxChars) : content;
  return text
    .split("\n")
    .map((line, i) => `${i + 1}| ${line}`)
    .join("\n");
}

// Parses a request body of the shape { owner, repo, sha } and validates it.
export function repoParams(body) {
  const { owner, repo, sha } = body || {};
  const valid = /^[\w.-]+$/;
  if (!valid.test(owner || "") || !valid.test(repo || "") || !/^[0-9a-f]{40}$/i.test(sha || "")) {
    throw Object.assign(new Error("Missing or invalid owner/repo/sha"), { status: 400 });
  }
  return { owner, repo, sha };
}
