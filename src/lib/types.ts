export type RepoKind = "repo" | "tree" | "blob";

export type ParsedRepo = {
  owner: string;
  repo: string;
  /** Everything after /tree/ or /blob/, before the ref is resolved. */
  refHint?: string;
  kind: RepoKind;
};

export type GitTreeEntry = {
  path: string;
  type: string;
  size?: number;
};

export type RankedFile = {
  path: string;
  score: number;
  reason: string;
  size: number;
};

export type SelectedFile = RankedFile & {
  /** Token allowance for this file's body. Smaller than the natural size when truncated. */
  tokenAllowance: number;
};

export type FileSelection = {
  selected: SelectedFile[];
  estimatedTokens: number;
  candidates: number;
  skippedNoise: number;
};

export type LoadedFile = {
  path: string;
  content: string;
  reason: string;
  truncated: boolean;
};

export type LoadedRepo = {
  owner: string;
  repo: string;
  url: string;
  description: string | null;
  language: string | null;
  stars: number;
  license: string | null;
  topics: string[];
  ref: string;
  defaultBranch: string;
  subpath?: string;
  focusPath?: string;
  treeTruncated: boolean;
  treeSummary: string;
  files: LoadedFile[];
  estimatedTokens: number;
};

export type RepoContext = {
  owner: string;
  repo: string;
  url: string;
  description: string | null;
  language: string | null;
  stars: number;
  license: string | null;
  topics: string[];
  ref: string;
  treeTruncated: boolean;
  files: { path: string; reason: string }[];
  estimatedTokens: number;
  model: string;
};

export type ExplainEvent =
  | { type: "status"; message: string }
  | { type: "context"; context: RepoContext }
  | { type: "delta"; text: string }
  | { type: "done" };

export type ChatMessage = {
  role: "system" | "user";
  content: string;
};
