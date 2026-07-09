export type AnnotationType = "info" | "function" | "class" | "important" | "warning";

export interface Annotation {
  lineStart: number;
  lineEnd: number;
  annotation: string;
  type: AnnotationType;
}

export interface FileItem {
  path: string;
  size: number;
}

export interface LanguageStat {
  name: string;
  count: number;
  bytes: number;
  percentage: string;
}

export interface RepoData {
  owner: string;
  repo: string;
  ref: string;
  sha: string;
  defaultBranch: string;
  branches: string[];
  description: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  license: string | null;
  homepage: string | null;
  topics: string[];
  updatedAt: string;
  files: FileItem[];
  truncated: boolean;
  analysis: { languages: LanguageStat[]; totalFiles: number; totalSize: number };
}

export type Loadable<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: string };

export type Severity = "critical" | "high" | "medium" | "low";
export type Category = "bug" | "security" | "performance" | "maintainability";

export interface Finding {
  path: string;
  line: number;
  severity: Severity;
  category: Category;
  title: string;
  detail: string;
  fix: string;
}

export interface ScanState {
  status: "idle" | "running" | "done" | "error";
  files: string[];
  total: number;
  done: number;
  findings: Finding[];
  errors: string[];
}

export interface GraphData {
  nodes: string[];
  edges: { from: string; to: string; typeOnly?: boolean }[];
  analyzedFiles: number;
  totalCodeFiles: number;
}

export interface Dependency {
  name: string;
  version: string;
}

export interface Manifest {
  path: string;
  ecosystem: string;
  name?: string;
  runtime: Dependency[];
  dev: Dependency[];
}

export interface Selection {
  path: string;
  lineStart: number;
  lineEnd: number;
  text: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  selection?: Selection;
  files?: string[];
  error?: boolean;
}

export type Tab =
  | { kind: "file"; path: string }
  | { kind: "overview" }
  | { kind: "graph" }
  | { kind: "scan" };
