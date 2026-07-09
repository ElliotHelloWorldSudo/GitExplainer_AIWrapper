"use client";

import { createContext, useContext } from "react";
import type { RepoData } from "@/lib/client/types";

export interface WorkspaceApi {
  repo: RepoData;
  paths: Set<string>;
  suffixIndex: Map<string, string | null>;
  openFile: (path: string, line?: number, lineEnd?: number) => void;
}

export const WorkspaceContext = createContext<WorkspaceApi | null>(null);

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside the workspace");
  return ctx;
}
