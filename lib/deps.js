// Static import analysis: extracts import specifiers per language and resolves
// them to files in the repo, plus third-party dependencies from manifests.

const JS_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".d.ts"];
const JS_INDEX = ["/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.mjs"];

function dirname(path) {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

function normalize(path) {
  const out = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function join(...parts) {
  return normalize(parts.filter(Boolean).join("/"));
}

function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function extractSpecifiers(path, code) {
  const ext = path.split(".").pop().toLowerCase();
  const specs = [];
  const typeOnly = new Set();
  const push = (re, text = code) => {
    for (const m of text.matchAll(re)) specs.push(m[1]);
  };

  if (["js", "jsx", "ts", "tsx", "mjs", "cjs", "vue", "svelte"].includes(ext)) {
    const clean = stripComments(code);
    const runtime = new Set();
    for (const m of clean.matchAll(/(import|export)(\s+type)?\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g)) {
      specs.push(m[3]);
      if (m[2]) typeOnly.add(m[3]);
      else runtime.add(m[3]);
    }
    for (const s of runtime) typeOnly.delete(s);
    push(/import\s*['"]([^'"]+)['"]/g, clean);
    push(/(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g, clean);
  } else if (ext === "py") {
    for (const m of code.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+([\w*, ()]+)/gm)) {
      specs.push(m[1]);
      if (/^\.+$/.test(m[1])) {
        for (const name of m[2].replace(/[()]/g, "").split(",")) specs.push(m[1] + name.trim().split(" ")[0]);
      }
    }
    for (const m of code.matchAll(/^\s*import\s+([\w., ]+)/gm)) {
      for (const name of m[1].split(",")) specs.push(name.trim().split(" ")[0]);
    }
  } else if (ext === "go") {
    for (const block of code.matchAll(/import\s*\(([\s\S]*?)\)/g)) push(/"([^"]+)"/g, block[1]);
    push(/import\s+(?:\w+\s+)?"([^"]+)"/g);
  } else if (ext === "rs") {
    push(/^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm);
    for (const m of code.matchAll(/^\s*(?:pub\s+)?use\s+((?:crate|super|self)::[\w:]+)/gm)) specs.push(m[1]);
  } else if (["java", "kt", "kts", "scala"].includes(ext)) {
    push(/^\s*import\s+(?:static\s+)?([\w.]+)/gm);
  } else if (["c", "h", "cc", "cpp", "cxx", "hpp"].includes(ext)) {
    push(/#\s*include\s*"([^"]+)"/g);
  } else if (ext === "rb") {
    push(/require_relative\s+['"]([^'"]+)['"]/g);
  } else if (ext === "php") {
    push(/(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/g);
  }
  return [...new Set(specs.filter(Boolean))].map((spec) => ({ spec, typeOnly: typeOnly.has(spec) }));
}

function createResolver(paths, goModule) {
  const set = new Set(paths);
  const bySuffix = new Map();
  for (const p of paths) {
    const noExt = p.replace(/\.[^./]+$/, "");
    const parts = noExt.split("/");
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join("/");
      if (!bySuffix.has(suffix)) bySuffix.set(suffix, p);
    }
  }
  const dirs = new Map();
  for (const p of paths) {
    const d = dirname(p);
    if (!dirs.has(d)) dirs.set(d, []);
    dirs.get(d).push(p);
  }

  const tryJs = (base) => {
    for (const e of JS_EXTS) if (set.has(base + e)) return base + e;
    for (const e of JS_INDEX) if (set.has(base + e)) return base + e;
    return null;
  };

  return function resolve(from, spec) {
    const ext = from.split(".").pop().toLowerCase();
    const dir = dirname(from);

    if (["js", "jsx", "ts", "tsx", "mjs", "cjs", "vue", "svelte"].includes(ext)) {
      if (spec.startsWith(".")) return tryJs(join(dir, spec.replace(/\.(js|jsx|mjs)$/, ""))) ?? tryJs(join(dir, spec));
      const alias = spec.match(/^(?:@|~|#)\/(.*)/);
      if (alias) return tryJs(alias[1]) ?? tryJs(join("src", alias[1]));
      if (spec.startsWith("src/")) return tryJs(spec);
      return null;
    }
    if (ext === "py") {
      const dots = spec.match(/^\.+/)?.[0].length ?? 0;
      const mod = spec.slice(dots).replace(/\./g, "/");
      let base = mod;
      if (dots) {
        let d = dir;
        for (let i = 1; i < dots; i++) d = dirname(d);
        base = join(d, mod);
      }
      for (const root of dots ? [""] : ["", "src", "lib", "app"]) {
        const b = join(root, base);
        if (set.has(`${b}.py`)) return `${b}.py`;
        if (set.has(`${b}/__init__.py`)) return `${b}/__init__.py`;
      }
      return null;
    }
    if (ext === "go") {
      if (!goModule || !spec.startsWith(goModule)) return null;
      const pkgDir = spec.slice(goModule.length).replace(/^\//, "");
      return (dirs.get(pkgDir) || []).find((p) => p.endsWith(".go") && !p.endsWith("_test.go")) ?? null;
    }
    if (ext === "rs") {
      if (!spec.includes("::")) {
        const base = /(main|lib|mod)\.rs$/.test(from) ? dir : join(dir, from.split("/").pop().replace(/\.rs$/, ""));
        return [`${base}/${spec}.rs`, `${base}/${spec}/mod.rs`].map(normalize).find((p) => set.has(p)) ?? null;
      }
      const parts = spec.split("::");
      const crateRoot = from.includes("src/") ? from.slice(0, from.indexOf("src/") + 3) : "src";
      let baseDir = parts[0] === "crate" ? crateRoot : dir;
      if (parts[0] === "super") baseDir = dirname(dir);
      const segs = parts.slice(1);
      for (let n = segs.length; n > 0; n--) {
        const b = join(baseDir, segs.slice(0, n).join("/"));
        if (set.has(`${b}.rs`)) return `${b}.rs`;
        if (set.has(`${b}/mod.rs`)) return `${b}/mod.rs`;
      }
      return null;
    }
    if (["java", "kt", "kts", "scala"].includes(ext)) {
      const hit = bySuffix.get(spec.replace(/\.\*$/, "").replace(/\./g, "/"));
      return hit && hit !== from ? hit : null;
    }
    if (["c", "h", "cc", "cpp", "cxx", "hpp", "rb", "php"].includes(ext)) {
      const local = join(dir, ext === "rb" && !spec.endsWith(".rb") ? `${spec}.rb` : spec);
      if (set.has(local)) return local;
      if (ext === "rb" || ext === "php") return null;
      const bare = spec.replace(/\.[^./]+$/, "");
      const hit = bySuffix.get(bare);
      return hit && hit !== from ? hit : null;
    }
    return null;
  };
}

export function buildImportGraph(contents, goModule) {
  const paths = [...contents.keys()];
  const resolve = createResolver(paths, goModule);
  const edges = [];
  const seen = new Map();
  for (const [from, code] of contents) {
    for (const { spec, typeOnly } of extractSpecifiers(from, code)) {
      const to = resolve(from, spec);
      if (!to || to === from) continue;
      const key = `${from}\u0000${to}`;
      const existing = seen.get(key);
      if (existing) {
        if (!typeOnly) existing.typeOnly = false;
        continue;
      }
      const edge = typeOnly ? { from, to, typeOnly: true } : { from, to };
      seen.set(key, edge);
      edges.push(edge);
    }
  }
  for (const edge of edges) if (!edge.typeOnly) delete edge.typeOnly;
  return { nodes: paths, edges };
}

export const MANIFEST_FILES = [
  "package.json", "requirements.txt", "pyproject.toml", "Pipfile", "go.mod", "Cargo.toml",
  "Gemfile", "composer.json", "pom.xml", "build.gradle", "build.gradle.kts", "pubspec.yaml",
];

export function isManifest(path) {
  return MANIFEST_FILES.includes(path.split("/").pop());
}

function tomlSection(text, header) {
  const re = new RegExp(`^\\[${header.replace(/[.[\]]/g, "\\$&")}\\]\\s*$([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, "m");
  return text.match(re)?.[1] ?? "";
}

function tomlKeys(section) {
  return [...section.matchAll(/^\s*([\w.-]+)\s*=\s*(?:"([^"]*)"|\{[^}]*?version\s*=\s*"([^"]*)"|.*)/gm)].map((m) => ({
    name: m[1],
    version: m[2] || m[3] || "",
  }));
}

export function parseManifest(path, text) {
  const file = path.split("/").pop();
  const result = { path, ecosystem: "", runtime: [], dev: [] };
  try {
    if (file === "package.json" || file === "composer.json") {
      const json = JSON.parse(text);
      result.ecosystem = file === "package.json" ? "npm" : "composer";
      const toList = (o) => Object.entries(o || {}).map(([name, version]) => ({ name, version: String(version) }));
      result.runtime = toList(json.dependencies || json.require);
      result.dev = toList(json.devDependencies || json["require-dev"]);
      result.name = json.name;
    } else if (file === "requirements.txt") {
      result.ecosystem = "pip";
      result.runtime = text
        .split("\n")
        .map((l) => l.replace(/#.*/, "").trim())
        .filter((l) => l && !l.startsWith("-"))
        .map((l) => {
          const m = l.match(/^([\w.[\]-]+)\s*(.*)$/);
          return { name: m?.[1] ?? l, version: m?.[2] ?? "" };
        });
    } else if (file === "pyproject.toml") {
      result.ecosystem = "pip";
      const deps = text.match(/^dependencies\s*=\s*\[([\s\S]*?)\]/m)?.[1] ?? "";
      result.runtime = [...deps.matchAll(/"([\w.[\]-]+)\s*([^"]*)"/g)].map((m) => ({ name: m[1], version: m[2] }));
      const poetry = tomlKeys(tomlSection(text, "tool.poetry.dependencies")).filter((d) => d.name !== "python");
      result.runtime.push(...poetry);
      result.dev = tomlKeys(tomlSection(text, "tool.poetry.group.dev.dependencies"));
    } else if (file === "Pipfile") {
      result.ecosystem = "pip";
      result.runtime = tomlKeys(tomlSection(text, "packages"));
      result.dev = tomlKeys(tomlSection(text, "dev-packages"));
    } else if (file === "go.mod") {
      result.ecosystem = "go";
      result.name = text.match(/^module\s+(\S+)/m)?.[1];
      const block = text.match(/require\s*\(([\s\S]*?)\)/)?.[1] ?? "";
      const lines = [...block.split("\n"), ...[...text.matchAll(/^require\s+([^(\s].*)$/gm)].map((m) => m[1])];
      for (const line of lines) {
        const m = line.trim().match(/^(\S+)\s+(\S+)(.*)$/);
        if (!m) continue;
        (m[3].includes("// indirect") ? result.dev : result.runtime).push({ name: m[1], version: m[2] });
      }
    } else if (file === "Cargo.toml") {
      result.ecosystem = "cargo";
      result.name = tomlSection(text, "package").match(/name\s*=\s*"([^"]+)"/)?.[1];
      result.runtime = tomlKeys(tomlSection(text, "dependencies"));
      result.dev = tomlKeys(tomlSection(text, "dev-dependencies"));
    } else if (file === "Gemfile") {
      result.ecosystem = "rubygems";
      result.runtime = [...text.matchAll(/^\s*gem\s+['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/gm)].map((m) => ({
        name: m[1],
        version: m[2] ?? "",
      }));
    } else if (file === "pom.xml") {
      result.ecosystem = "maven";
      for (const m of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
        const get = (tag) => m[1].match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? "";
        const dep = { name: `${get("groupId")}:${get("artifactId")}`, version: get("version") };
        (get("scope") === "test" ? result.dev : result.runtime).push(dep);
      }
    } else if (file.startsWith("build.gradle")) {
      result.ecosystem = "gradle";
      for (const m of text.matchAll(/^\s*(\w+)\s*\(?\s*['"]([^'"]+)['"]/gm)) {
        if (!/implementation|api|compile|runtimeOnly|testImplementation|kapt|ksp/i.test(m[1])) continue;
        const [group, name, version = ""] = m[2].split(":");
        (/test/i.test(m[1]) ? result.dev : result.runtime).push({ name: `${group}:${name}`, version });
      }
    } else if (file === "pubspec.yaml") {
      result.ecosystem = "pub";
      const section = (name) =>
        (text.match(new RegExp(`^${name}:\\s*\\n((?:[ \\t]+.*\\n?)*)`, "m"))?.[1] ?? "")
          .split("\n")
          .map((l) => l.match(/^ {2}([\w-]+):\s*(.*)$/))
          .filter(Boolean)
          .map((m) => ({ name: m[1], version: m[2] }));
      result.runtime = section("dependencies");
      result.dev = section("dev_dependencies");
    }
  } catch {}
  return result;
}
