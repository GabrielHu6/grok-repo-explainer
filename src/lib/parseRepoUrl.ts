import { ExplainerError } from "./errors";
import type { ParsedRepo, RepoKind } from "./types";

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** Top-level github.com sections that are not user or org names. */
const NON_OWNERS = new Set([
  "about",
  "apps",
  "codespaces",
  "collections",
  "customer-stories",
  "enterprise",
  "events",
  "explore",
  "features",
  "login",
  "marketplace",
  "new",
  "orgs",
  "organizations",
  "pricing",
  "readme",
  "security",
  "settings",
  "signup",
  "sponsors",
  "team",
  "topics",
  "trending",
]);

function reject(message: string): never {
  throw new ExplainerError(message, "BAD_URL");
}

function finalize(owner: string, repoRaw: string, refHint: string | undefined, kind: RepoKind): ParsedRepo {
  const repo = repoRaw.replace(/\.git$/i, "");
  if (NON_OWNERS.has(owner.toLowerCase())) {
    reject("That GitHub URL is not a repository. Use a link like github.com/owner/repo.");
  }
  if (!OWNER_RE.test(owner)) {
    reject("That doesn't look like a GitHub owner name.");
  }
  if (!repo || repo === "." || repo === ".." || !REPO_RE.test(repo)) {
    reject("That doesn't look like a GitHub repository name.");
  }
  const hint = refHint?.replace(/^\/+|\/+$/g, "");
  return {
    owner,
    repo,
    kind,
    ...(hint ? { refHint: hint } : {}),
  };
}

/**
 * Accepts a public GitHub URL or an `owner/repo` slug.
 * Tree and blob URLs keep the remainder so the caller can resolve the branch.
 */
export function parseRepoUrl(input: string): ParsedRepo {
  const trimmed = input.trim();
  if (!trimmed) reject("Enter a GitHub repository URL.");
  if (/\s/.test(trimmed)) reject("The repository URL cannot contain spaces.");
  if (/(^|[/:])\.\.($|[/?#])/.test(trimmed)) {
    reject("That URL is not a GitHub repository.");
  }

  const scp = /^git@github\.com:([^/\s]+)\/([^/\s]+)$/i.exec(trimmed);
  if (scp?.[1] && scp[2]) return finalize(scp[1], scp[2], undefined, "repo");

  const slug = /^([^/\s]+)\/([^/\s]+)$/.exec(trimmed);
  if (
    slug?.[1] &&
    slug[2] &&
    !trimmed.includes("://") &&
    !/^github\.com$/i.test(slug[1]) &&
    !/^www\.github\.com$/i.test(slug[1])
  ) {
    return finalize(slug[1], slug[2], undefined, "repo");
  }

  let withProtocol = trimmed;
  if (!/^https?:\/\//i.test(withProtocol)) {
    withProtocol = `https://${withProtocol}`;
  }

  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    reject("Enter a GitHub URL like https://github.com/owner/repo.");
  }

  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    reject("Only public github.com repositories are supported.");
  }

  const parts = url.pathname.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });

  if (parts.length < 2) {
    reject("The URL needs both an owner and a repository, like github.com/owner/repo.");
  }

  const owner = parts[0];
  const repo = parts[1];
  if (!owner || !repo) {
    reject("The URL needs both an owner and a repository, like github.com/owner/repo.");
  }
  const mode = parts[2]?.toLowerCase();
  if (mode === "tree" || mode === "blob") {
    const hint = parts.slice(3).join("/");
    return finalize(owner, repo, hint || undefined, mode);
  }

  return finalize(owner, repo, undefined, "repo");
}
