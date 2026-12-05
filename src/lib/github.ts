import { GITHUB_API, USER_AGENT } from "./constants";
import { ExplainerError } from "./errors";
import { truncateToTokens } from "./prompt";
import { resolveRefHint } from "./resolveRef";
import { selectFiles, summarizeTree } from "./selectFiles";
import type { GitTreeEntry, LoadedFile, LoadedRepo, ParsedRepo } from "./types";

type FetchLike = typeof fetch;

type RepoJson = {
  full_name?: string;
  description?: string | null;
  default_branch?: string;
  stargazers_count?: number;
  language?: string | null;
  license?: { spdx_id?: string | null } | null;
  html_url?: string;
  private?: boolean;
  topics?: string[];
  message?: string;
};

type TreeJson = {
  truncated?: boolean;
  tree?: { path?: string; type?: string; size?: number }[];
  message?: string;
};

export type LoadRepositoryOptions = {
  token?: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  tokenBudget?: number;
  maxFiles?: number;
};

function githubHeaders(token: string | undefined, raw: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  if (!text) return response.statusText || `HTTP ${response.status}`;
  try {
    const json = JSON.parse(text) as { message?: string; error?: string };
    return json.message || json.error || text.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

function rateLimitMessage(response: Response): string | null {
  const remaining = response.headers.get("x-ratelimit-remaining");
  if (response.status === 429 || (response.status === 403 && remaining === "0")) {
    return "GitHub rate limit reached. Set GITHUB_TOKEN to raise the limit for public repositories.";
  }
  return null;
}

async function githubFetch(
  path: string,
  options: { token?: string; fetchImpl: FetchLike; signal?: AbortSignal; raw?: boolean },
): Promise<Response> {
  let response: Response;
  try {
    response = await options.fetchImpl(`${GITHUB_API}${path}`, {
      headers: githubHeaders(options.token, Boolean(options.raw)),
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    const message = err instanceof Error ? err.message : "request failed";
    throw new ExplainerError(`Could not reach the GitHub API (${message}).`, "GITHUB");
  }
  const limited = rateLimitMessage(response);
  if (limited) throw new ExplainerError(limited, "RATE_LIMIT");
  return response;
}

function encodePath(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function looksBinary(text: string): boolean {
  return text.includes("\u0000");
}

export async function loadRepository(parsed: ParsedRepo, options: LoadRepositoryOptions = {}): Promise<LoadedRepo> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const token = options.token || process.env.GITHUB_TOKEN || undefined;
  const signal = options.signal;

  const repoRes = await githubFetch(`/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`, {
    token,
    fetchImpl,
    signal,
  });
  if (repoRes.status === 404) {
    throw new ExplainerError(
      `Repository ${parsed.owner}/${parsed.repo} was not found. It may be private, renamed, or misspelled.`,
      "NOT_FOUND",
    );
  }
  if (!repoRes.ok) {
    throw new ExplainerError(`GitHub returned ${repoRes.status}: ${await readError(repoRes)}`, "GITHUB");
  }
  const repo = (await repoRes.json()) as RepoJson;
  const defaultBranch = repo.default_branch || "main";
  const owner = parsed.owner;
  const name = parsed.repo;

  const resolved = await resolveRefHint({
    defaultBranch,
    refHint: parsed.refHint,
    kind: parsed.kind,
    probe: async (ref) => {
      const res = await githubFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits/${encodeURIComponent(ref)}`,
        { token, fetchImpl, signal },
      );
      if (res.status === 404) return false;
      if (!res.ok) {
        throw new ExplainerError(`GitHub returned ${res.status}: ${await readError(res)}`, "GITHUB");
      }
      return true;
    },
  });

  const readmeRes = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/readme?ref=${encodeURIComponent(resolved.ref)}`,
    { token, fetchImpl, signal, raw: true },
  );
  let readmeText: string | null = null;
  if (readmeRes.ok) {
    readmeText = await readmeRes.text();
  } else if (readmeRes.status !== 404) {
    throw new ExplainerError(`GitHub returned ${readmeRes.status}: ${await readError(readmeRes)}`, "GITHUB");
  }

  const treeRes = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${encodeURIComponent(resolved.ref)}?recursive=1`,
    { token, fetchImpl, signal },
  );
  if (treeRes.status === 404) {
    throw new ExplainerError(`Branch "${resolved.ref}" was not found on ${owner}/${name}.`, "NOT_FOUND");
  }
  if (treeRes.status === 409) {
    throw new ExplainerError(`Repository ${owner}/${name} looks empty on ${resolved.ref}.`, "NOT_FOUND");
  }
  if (!treeRes.ok) {
    throw new ExplainerError(`GitHub returned ${treeRes.status}: ${await readError(treeRes)}`, "GITHUB");
  }
  const treeJson = (await treeRes.json()) as TreeJson;
  const entries: GitTreeEntry[] = (treeJson.tree ?? [])
    .filter((item): item is { path: string; type: string; size?: number } => Boolean(item.path && item.type))
    .map((item) => ({
      path: item.path,
      type: item.type,
      ...(typeof item.size === "number" ? { size: item.size } : {}),
    }));

  const selection = selectFiles(entries, {
    tokenBudget: options.tokenBudget,
    maxFiles: options.maxFiles,
    subpath: resolved.subpath,
    focusPath: resolved.focusPath,
  });

  const files: LoadedFile[] = [];

  await mapPool(selection.selected, 4, async (file) => {
    let content = "";
    const baseName = file.path.split("/").pop() ?? "";
    const isRootReadme =
      readmeText !== null && file.path.split("/").length === 1 && /^readme(\.|$)/i.test(baseName);
    if (isRootReadme && readmeText !== null) {
      content = readmeText;
    } else {
      const res = await githubFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodePath(file.path)}?ref=${encodeURIComponent(resolved.ref)}`,
        { token, fetchImpl, signal, raw: true },
      );
      if (!res.ok) return;
      content = await res.text();
    }
    if (looksBinary(content)) return;
    const clipped = truncateToTokens(content, file.tokenAllowance);
    files.push({
      path: file.path,
      content: clipped.text,
      reason: file.reason,
      truncated: clipped.truncated,
    });
  });

  const order = new Map(selection.selected.map((file, index) => [file.path, index]));
  files.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));

  const loaded: LoadedRepo = {
    owner,
    repo: name,
    url: repo.html_url || `https://github.com/${owner}/${name}`,
    description: repo.description ?? null,
    language: repo.language ?? null,
    stars: repo.stargazers_count ?? 0,
    license: repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION" ? repo.license.spdx_id : null,
    topics: Array.isArray(repo.topics) ? repo.topics : [],
    ref: resolved.ref,
    defaultBranch,
    ...(resolved.subpath ? { subpath: resolved.subpath } : {}),
    ...(resolved.focusPath ? { focusPath: resolved.focusPath } : {}),
    treeTruncated: Boolean(treeJson.truncated),
    treeSummary: summarizeTree(entries, { subpath: resolved.subpath }),
    files,
    estimatedTokens: selection.estimatedTokens,
  };
  return loaded;
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await fn(items[index] as T);
    }
  });
  await Promise.all(workers);
}
