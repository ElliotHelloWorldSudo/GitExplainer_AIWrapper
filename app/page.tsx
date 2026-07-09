"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Landing from "@/components/Landing";
import Workspace from "@/components/workspace/Workspace";
import KeyDialog from "@/components/KeyDialog";
import { loadRepo, OPEN_KEY_SETTINGS_EVENT, storage, store } from "@/lib/client/api";
import { aiStatus, useAccessInfo, useAiSettings } from "@/lib/client/access";
import type { RepoData } from "@/lib/client/types";

const RECENT_KEY = "rb:recent";

function setUrl(params: Record<string, string | null | undefined>) {
  const url = new URL(window.location.href);
  url.search = "";
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  window.history.replaceState(null, "", url.pathname + url.search.replace(/%2F/g, "/"));
}

export default function Home() {
  const [repo, setRepo] = useState<RepoData | null>(null);
  const [loading, setLoading] = useState(false);
  const [switchingRef, setSwitchingRef] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [initialFile, setInitialFile] = useState<string | null>(null);
  const activeFile = useRef<string | null>(null);
  const [keyDialog, setKeyDialog] = useState(false);
  const aiSettings = useAiSettings();
  const accessInfo = useAccessInfo();
  const status = aiStatus(aiSettings, accessInfo, repo ? `${repo.owner}/${repo.repo}` : undefined);

  useEffect(() => {
    const open = () => setKeyDialog(true);
    window.addEventListener(OPEN_KEY_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_KEY_SETTINGS_EVENT, open);
  }, []);
  const dialog = keyDialog && <KeyDialog status={status} onClose={() => setKeyDialog(false)} />;

  const open = useCallback(async (input: string, ref?: string, file?: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadRepo(input, ref);
      const name = `${data.owner}/${data.repo}`;
      const next = [name, ...storage<string[]>(RECENT_KEY, []).filter((r) => r !== name)].slice(0, 8);
      store(RECENT_KEY, next);
      setRecent(next);
      setInitialFile(file ?? null);
      setRepo(data);
      setUrl({ repo: name, ref: data.ref === data.defaultBranch ? null : data.ref, file });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setRecent(storage<string[]>(RECENT_KEY, []));
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("repo");
    if (fromUrl) open(fromUrl, params.get("ref") ?? undefined, params.get("file"));
  }, [open]);

  const changeRef = useCallback(
    async (ref: string) => {
      if (!repo) return;
      setSwitchingRef(true);
      try {
        const data = await loadRepo(`${repo.owner}/${repo.repo}`, ref);
        setInitialFile(activeFile.current);
        setRepo(data);
        setUrl({ repo: `${data.owner}/${data.repo}`, ref: data.ref === data.defaultBranch ? null : data.ref, file: activeFile.current });
      } catch (e) {
        alert(`Couldn't switch to ${ref}: ${(e as Error).message}`);
      } finally {
        setSwitchingRef(false);
      }
    },
    [repo],
  );

  const onActiveFileChange = useCallback(
    (path: string | null) => {
      activeFile.current = path;
      if (repo) setUrl({ repo: `${repo.owner}/${repo.repo}`, ref: repo.ref === repo.defaultBranch ? null : repo.ref, file: path });
    },
    [repo],
  );

  if (!repo) {
    return (
      <>
        <Landing
          accessInfo={accessInfo}
          status={status}
          loading={loading}
          error={error}
          recent={recent}
          onLoad={(url) => open(url)}
          onForget={(r) => {
            const next = recent.filter((x) => x !== r);
            store(RECENT_KEY, next);
            setRecent(next);
          }}
        />
        {dialog}
      </>
    );
  }

  return (
    <>
      <Workspace
        key={`${repo.owner}/${repo.repo}@${repo.sha}`}
        repo={repo}
        ai={status}
        initialFile={initialFile}
        switchingRef={switchingRef}
        onChangeRef={changeRef}
        onActiveFileChange={onActiveFileChange}
        onHome={() => {
          setRepo(null);
          setUrl({});
        }}
      />
      {dialog}
    </>
  );
}
