import { loadTree, loadFile, loadFiles, isCodeFile } from "./github.js";
import { isManifest } from "./deps.js";

const STOPWORDS = new Set(
  "the a an and or but if then else of to in on for with by from at as is are was were be been this that these those it its what which who how why when where does do did can could should would will i you we they my your our their me us them there here about into over under than not no yes any all some more most other such only own same so too very just also please explain show tell file files code repo repository project function method class work works".split(
    " ",
  ),
);

const CHUNK_LINES = 60;
const TEST_PATH = /(^|\/)(tests?|__tests__|spec|test-d|e2e|fixtures?)\/|\.(test|spec)\.\w+$|_test\.(go|py)$/i;
const MAX_CONTENT_FILES = 250;

export function tokenize(text) {
  const tokens = new Set();
  for (const word of text.match(/[A-Za-z_$][\w$]*/g) || []) {
    const lower = word.toLowerCase();
    if (lower.length > 2 && !STOPWORDS.has(lower)) tokens.add(lower);
    // Split camelCase / snake_case identifiers into their parts as well.
    for (const part of word.split(/_|(?<=[a-z])(?=[A-Z])/)) {
      const p = part.toLowerCase();
      if (p.length > 2 && !STOPWORDS.has(p)) tokens.add(p);
    }
  }
  return [...tokens];
}

function pathScore(path, tokens) {
  const lower = path.toLowerCase();
  let score = 0;
  for (const t of tokens) if (lower.includes(t)) score += lower.split("/").pop().includes(t) ? 4 : 2;
  return score;
}

function numbered(lines, start) {
  return lines.map((l, i) => `${start + i}| ${l}`).join("\n");
}

// Builds the context block for a chat turn. Returns the prompt text and the
// list of files that were included so the UI can show them.
export async function buildChatContext({ owner, repo, sha, question, activeFile, selection, budget = 60000 }) {
  const { files } = await loadTree(owner, repo, sha);
  const paths = files.map((f) => f.path);
  const tokens = tokenize(question);
  const lowerQ = question.toLowerCase();
  const used = [];
  const sections = [];
  let remaining = budget;

  const add = (label, path, body) => {
    if (remaining <= 0) return;
    const text = body.length > remaining ? body.slice(0, remaining) : body;
    sections.push(`### ${label}\n\`\`\`\n${text}\n\`\`\``);
    remaining -= text.length;
    if (path && !used.includes(path)) used.push(path);
  };

  if (selection?.text) {
    add(
      `Selected code: ${selection.path}:${selection.lineStart}-${selection.lineEnd}`,
      selection.path,
      numbered(selection.text.split("\n"), selection.lineStart),
    );
  }

  // Files the question names explicitly, plus the file the user is looking at.
  const mentioned = paths.filter((p) => lowerQ.includes(p.toLowerCase()) || lowerQ.includes(p.split("/").pop().toLowerCase() + " "));
  const pinned = [...new Set([activeFile, ...mentioned].filter((p) => p && paths.includes(p)))].slice(0, 4);
  for (const path of pinned) {
    try {
      const content = await loadFile(owner, repo, sha, path);
      add(`${path === activeFile ? "Open file" : "Referenced file"}: ${path}`, path, numbered(content.split("\n").slice(0, 1500), 1));
    } catch {}
  }

  // Rank the remaining code files by path and content relevance, chunk by chunk.
  const readme = paths.find((p) => /^readme(\.\w+)?$/i.test(p));
  const candidates = paths
    .filter((p) => !pinned.includes(p) && (isCodeFile(p) || isManifest(p) || p === readme))
    .map((p) => ({ p, s: pathScore(p, tokens) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, MAX_CONTENT_FILES)
    .map((c) => c.p);
  const contents = tokens.length ? await loadFiles(owner, repo, sha, candidates) : new Map();

  const wantsTests = /\b(tests?|specs?|testing)\b/i.test(question);
  const chunks = [];
  for (const [path, content] of contents) {
    const lines = content.split("\n");
    const pScore = pathScore(path, tokens);
    const weight = !wantsTests && TEST_PATH.test(path) ? 0.35 : 1;
    for (let start = 0; start < lines.length; start += CHUNK_LINES) {
      const slice = lines.slice(start, start + CHUNK_LINES);
      const lower = slice.join("\n").toLowerCase();
      let score = 0;
      for (const t of tokens) {
        const hits = lower.split(t).length - 1;
        if (hits) score += 1 + Math.log(hits);
      }
      if (score > 0) chunks.push({ path, start: start + 1, slice, score: (score + pScore * 0.4) * weight });
    }
  }
  chunks.sort((a, b) => b.score - a.score);

  // Keep the context diverse: at most a few chunks per file.
  const perFile = new Map();
  let taken = 0;
  for (const chunk of chunks) {
    if (taken >= 14 || remaining < 1500) break;
    if ((perFile.get(chunk.path) ?? 0) >= 3) continue;
    perFile.set(chunk.path, (perFile.get(chunk.path) ?? 0) + 1);
    taken++;
    add(`${chunk.path}:${chunk.start}-${chunk.start + chunk.slice.length - 1}`, chunk.path, numbered(chunk.slice, chunk.start));
  }

  if (readme && !used.includes(readme) && remaining > 3000) {
    try {
      add("README", readme, (await loadFile(owner, repo, sha, readme)).slice(0, 4000));
    } catch {}
  }

  const listing = paths.length > 400 ? [...paths.slice(0, 400), `… and ${paths.length - 400} more`] : paths;
  const context = `Repository: ${owner}/${repo} @ ${sha.slice(0, 7)}

## File tree
${listing.join("\n")}

## Relevant code (line-numbered)
${sections.join("\n\n") || "(no matching code found)"}`;

  return { context, files: used };
}
