const ICONS: Record<string, string> = {
  js: "/icons/js.jpg",
  mjs: "/icons/js.jpg",
  cjs: "/icons/js.jpg",
  jsx: "/icons/react.png",
  ts: "/icons/typescript.png",
  tsx: "/icons/react.png",
  py: "/icons/python.png",
  java: "/icons/java.png",
  cpp: "/icons/cpp.png",
  cc: "/icons/cpp.png",
  hpp: "/icons/cpp.png",
  c: "/icons/c.png",
  h: "/icons/c.png",
  cs: "/icons/csharp.png",
  go: "/icons/go.png",
  rs: "/icons/rust.png",
  php: "/icons/php.png",
  r: "/icons/r.png",
  swift: "/icons/swift.png",
  html: "/icons/html.png",
  css: "/icons/css.png",
  scss: "/icons/css.png",
  json: "/icons/json.png",
  md: "/icons/md.png",
  mdx: "/icons/md.png",
  yml: "/icons/yaml.png",
  yaml: "/icons/yaml.png",
  env: "/icons/env.png",
};

const LANGUAGES: Record<string, string> = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx", ts: "typescript", tsx: "tsx",
  py: "python", java: "java", kt: "kotlin", kts: "kotlin", scala: "scala", cpp: "cpp", cc: "cpp",
  cxx: "cpp", hpp: "cpp", c: "c", h: "c", cs: "csharp", go: "go", rs: "rust", php: "php", rb: "ruby",
  swift: "swift", dart: "dart", lua: "lua", html: "markup", xml: "markup", svg: "markup", vue: "markup",
  css: "css", scss: "scss", sass: "sass", less: "less", json: "json", md: "markdown", mdx: "markdown",
  yml: "yaml", yaml: "yaml", toml: "toml", sh: "bash", bash: "bash", zsh: "bash", sql: "sql",
  graphql: "graphql", gql: "graphql", dockerfile: "docker", makefile: "makefile", ex: "elixir",
  exs: "elixir", hs: "haskell", zig: "zig", r: "r", proto: "protobuf", ini: "ini", tf: "hcl",
};

const CODE_EXTS = new Set([
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "vue", "svelte", "py", "java", "kt", "kts", "scala", "go",
  "rs", "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "php", "rb", "swift", "dart", "lua", "sh", "bash",
  "sql", "ex", "exs", "erl", "hs", "ml", "clj", "r", "m", "zig",
]);

export function extension(path: string) {
  const name = path.split("/").pop()!.toLowerCase();
  if (name === "dockerfile" || name === "makefile") return name;
  return name.includes(".") ? name.split(".").pop()! : "";
}

export function fileIcon(path: string) {
  return ICONS[extension(path)] || "/icons/generic.png";
}

export function languageOf(path: string) {
  return LANGUAGES[extension(path)] || "text";
}

export function isCodeFile(path: string) {
  return CODE_EXTS.has(extension(path));
}

export function basename(path: string) {
  return path.split("/").pop() || path;
}

export function dirname(path: string) {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function compact(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
  size?: number;
}

export function buildTree(files: { path: string; size: number }[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      if (i === parts.length - 1) {
        node.children!.push({ name: part, path, size: file.size });
        return;
      }
      let child = node.children!.find((c) => c.children && c.name === part);
      if (!child) {
        child = { name: part, path, children: [] };
        node.children!.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => Number(!!b.children) - Number(!!a.children) || a.name.localeCompare(b.name));
    nodes.forEach((n) => n.children && sort(n.children));
    return nodes;
  };
  return sort(root.children!);
}

// Resolves a model citation like `src/app.ts:12-20` or `app.ts:12` to a real path.
export function resolveFileRef(text: string, paths: Set<string>, suffixIndex: Map<string, string | null>) {
  // Models often write ranges with non-ASCII dashes (‑ – —), so accept those too.
  const match = text.trim().match(/^([^\s:`]+?)(?::(\d+)(?:\s*[-‐‑–—]\s*(\d+))?)?$/);
  if (!match) return null;
  let path = match[1].replace(/^\.?\//, "");
  if (!paths.has(path)) {
    const hit = suffixIndex.get(path);
    if (!hit) return null;
    path = hit;
  }
  const line = match[2] ? Number(match[2]) : undefined;
  const lineEnd = match[3] ? Number(match[3]) : line;
  return { path, line, lineEnd };
}

// Maps each path suffix ("app.ts", "src/app.ts") to its unique full path, or
// null when the suffix is ambiguous.
export function buildSuffixIndex(paths: string[]) {
  const index = new Map<string, string | null>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const suffix = parts.slice(i).join("/");
      index.set(suffix, index.has(suffix) ? null : path);
    }
  }
  return index;
}
