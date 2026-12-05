import {
  DEFAULT_MAX_FILES,
  DEFAULT_PER_FILE_TOKENS,
  DEFAULT_README_TOKENS,
  DEFAULT_TOKEN_BUDGET,
} from "./constants";
import type { FileSelection, GitTreeEntry, RankedFile, SelectedFile } from "./types";

const SKIP_DIRS = new Set([
  "node_modules",
  "vendor",
  "dist",
  "build",
  "out",
  "coverage",
  ".git",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  "pods",
  ".gradle",
  ".cache",
  ".turbo",
  ".svelte-kit",
  "storybook-static",
  "site-packages",
  "bower_components",
  ".terraform",
]);

const SKIP_FILE_RE =
  /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|tar|bz2|7z|wasm|woff2?|ttf|eot|otf|mp4|mp3|mov|avi|webm|lock|map|min\.js|min\.css)$/i;

const LOCKFILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "go.sum",
  "poetry.lock",
  "composer.lock",
  "gemfile.lock",
  "shrinkwrap.yaml",
  "packages.lock.json",
]);

const SOURCE_EXT = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "rb",
  "php",
  "cs",
  "cpp",
  "cc",
  "c",
  "h",
  "hpp",
  "swift",
  "scala",
  "ex",
  "exs",
  "clj",
  "hs",
  "ml",
  "lua",
  "sh",
  "bash",
  "sql",
  "vue",
  "svelte",
]);

const MANIFESTS: Record<string, string> = {
  "package.json": "package manifest",
  "pyproject.toml": "Python project manifest",
  "setup.py": "Python project manifest",
  "setup.cfg": "Python project manifest",
  "requirements.txt": "Python dependencies",
  "pipfile": "Python dependencies",
  "cargo.toml": "Rust manifest",
  "go.mod": "Go module",
  "composer.json": "PHP manifest",
  gemfile: "Ruby dependencies",
  "mix.exs": "Elixir project",
  "pom.xml": "Maven manifest",
  "build.gradle": "Gradle build",
  "build.gradle.kts": "Gradle build",
  "cmakelists.txt": "CMake project",
  "pubspec.yaml": "Dart manifest",
  "package.swift": "Swift package",
  "project.clj": "Clojure project",
  "stack.yaml": "Haskell project",
  "cabal.project": "Haskell project",
};

const ENTRY_RE =
  /^(main|index|app|server|cli|mod|lib|manage)\.(py|go|rs|ts|tsx|js|jsx|mjs|cjs|rb|java|kt|php|swift|scala|ex|exs)$/;

const MAX_PER_DIR = 2;
const UNKNOWN_SIZE_BYTES = 8_000;

export function estimateTokensFromText(text: string): number {
  return Math.ceil(text.length / 4);
}

export function estimateTokensFromBytes(bytes: number, capTokens: number): number {
  const capBytes = Math.max(0, capTokens) * 4;
  const used = Math.min(Math.max(0, bytes), capBytes);
  return Math.ceil(used / 4);
}

export function isReadmePath(filePath: string): boolean {
  const base = filePath.split("/").pop()?.toLowerCase() ?? "";
  return base === "readme" || base.startsWith("readme.");
}

export function isNoisePath(filePath: string): boolean {
  const parts = filePath.split("/");
  const base = parts[parts.length - 1] ?? "";
  const lower = base.toLowerCase();
  if (parts.some((part) => SKIP_DIRS.has(part.toLowerCase()))) return true;
  if (LOCKFILES.has(lower)) return true;
  if (SKIP_FILE_RE.test(base)) return true;
  if (lower.endsWith(".min.js") || lower.endsWith(".min.css")) return true;
  return false;
}

function extensionOf(filePath: string): string {
  const base = filePath.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

function isTestPath(filePath: string): boolean {
  const base = filePath.split("/").pop()?.toLowerCase() ?? "";
  if (/\.(test|spec)\.[a-z0-9]+$/.test(base)) return true;
  return /(^|\/)(tests?|__tests__|test-d|spec|fixtures?|__mocks__)(\/|$)/i.test(filePath);
}

function depthOf(filePath: string): number {
  return filePath.split("/").length - 1;
}

/**
 * Score a single blob path. Noise (dependencies, locks, assets) returns null
 * so it is neither sent to the model nor shown in the tree summary.
 */
export function scorePath(filePath: string): { score: number; reason: string } | null {
  if (!filePath || filePath.endsWith("/")) return null;
  if (isNoisePath(filePath)) return null;

  const base = filePath.split("/").pop() ?? "";
  const lower = base.toLowerCase();
  const depth = depthOf(filePath);
  const ext = extensionOf(filePath);

  if (isReadmePath(filePath) && !isTestPath(filePath)) {
    return { score: depth === 0 ? 100 : 70, reason: "readme" };
  }

  if (isTestPath(filePath)) return { score: 18, reason: "test" };

  const manifest = MANIFESTS[lower];
  if (manifest) {
    if (depth === 0) return { score: 94, reason: manifest };
    if (depth <= 2) return { score: 86, reason: manifest };
    return { score: 70, reason: manifest };
  }

  if (/^dockerfile/i.test(base) || lower === "makefile" || lower === "procfile" || lower === "justfile") {
    return { score: depth === 0 ? 84 : 76, reason: "build file" };
  }

  if (
    lower === "docker-compose.yml" ||
    lower === "docker-compose.yaml" ||
    lower === "compose.yml" ||
    lower === "compose.yaml"
  ) {
    return { score: 80, reason: "compose file" };
  }

  if (
    /^(next|vite|nuxt|astro|svelte|tailwind|postcss|webpack|rollup|eslint|prettier)\.config\.[a-z]+$/.test(
      lower,
    ) ||
    lower === "tsconfig.json" ||
    lower === "jsconfig.json" ||
    lower === "angular.json" ||
    lower === "meson.build"
  ) {
    return { score: depth === 0 ? 76 : 68, reason: "project config" };
  }

  if (lower === ".env.example" || lower === ".env.sample" || lower === "env.example") {
    return { score: 74, reason: "env example" };
  }

  if (/^app\/(page|layout|route)\.(tsx|jsx|ts|js)$/.test(filePath)) {
    return { score: 90, reason: "entrypoint" };
  }
  if (/^src\/app\/(page|layout|route)\.(tsx|jsx|ts|js)$/.test(filePath)) {
    return { score: 90, reason: "entrypoint" };
  }
  if (/^pages\/index\.(tsx|jsx|ts|js)$/.test(filePath)) {
    return { score: 88, reason: "entrypoint" };
  }
  if (/^cmd\/[^/]+\/main\.go$/.test(filePath) || filePath === "src/main.rs" || filePath === "src/lib.rs") {
    return { score: 90, reason: "entrypoint" };
  }
  if (ENTRY_RE.test(lower) && depth <= 3) {
    return { score: 90 - depth * 3, reason: "entrypoint" };
  }

  const isTest =
    /\.(test|spec)\.[a-z]+$/.test(lower) ||
    filePath.includes("__tests__/") ||
    filePath.startsWith("tests/") ||
    filePath.includes("/tests/") ||
    filePath.startsWith("test/") ||
    filePath.includes("/test/");

  if (SOURCE_EXT.has(ext)) {
    if (isTest) return { score: 18, reason: "test" };
    let score = 62 - depth * 4;
    if (/^(src|source|app|lib|cmd|pkg|internal|server|client|api|pages)\//.test(filePath)) score += 10;
    if (filePath.includes("/core/")) score += 6;
    // Generic names lose a tie to the module that actually implements behavior.
    if (/^(constants?|types?|utils?|helpers?|util|helper|common|shared)\.[a-z]+$/.test(lower)) score -= 8;
    return { score, reason: "source" };
  }

  if (ext === "md" || ext === "rst" || ext === "adoc") {
    if (lower.includes("contributing") || lower.includes("architecture")) {
      return { score: 72, reason: "doc" };
    }
    return { score: Math.max(28, 40 - depth * 3), reason: "doc" };
  }

  if (filePath.startsWith(".github/workflows/") && (ext === "yml" || ext === "yaml")) {
    return { score: 42, reason: "ci workflow" };
  }

  return null;
}

function parentDir(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx === -1 ? "" : filePath.slice(0, idx);
}

export type SelectFilesOptions = {
  tokenBudget?: number;
  maxFiles?: number;
  perFileTokenCap?: number;
  readmeTokenCap?: number;
  subpath?: string;
  focusPath?: string;
};

function rank(entries: GitTreeEntry[], options: SelectFilesOptions): { ranked: RankedFile[]; skippedNoise: number } {
  const ranked: RankedFile[] = [];
  let skippedNoise = 0;
  const subpath = options.subpath?.replace(/^\/+|\/+$/g, "");

  for (const entry of entries) {
    if (entry.type !== "blob") continue;
    const base = scorePath(entry.path);
    if (!base) {
      if (isNoisePath(entry.path)) skippedNoise += 1;
      continue;
    }
    let score = base.score;
    let reason = base.reason;
    if (subpath && (entry.path === subpath || entry.path.startsWith(`${subpath}/`))) {
      score += 8;
    }
    if (options.focusPath && entry.path === options.focusPath) {
      score = Math.max(score, 96);
      reason = "linked from the URL";
    }
    ranked.push({
      path: entry.path,
      score,
      reason,
      size: typeof entry.size === "number" && entry.size >= 0 ? entry.size : UNKNOWN_SIZE_BYTES,
    });
  }

  ranked.sort(
    (a, b) => b.score - a.score || a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path),
  );
  return { ranked, skippedNoise };
}

function tokenCap(filePath: string, perFileTokenCap: number, readmeTokenCap: number): number {
  return isReadmePath(filePath) ? readmeTokenCap : perFileTokenCap;
}

/**
 * Pick a high-signal subset of blobs that fits a token budget.
 * Manifests and the root README outrank ordinary source. At most two files
 * are taken from the same directory unless the extra file is itself a manifest
 * or entrypoint (score >= 90), so one package cannot crowd out the rest of the tree.
 */
export function selectFiles(entries: GitTreeEntry[], options: SelectFilesOptions = {}): FileSelection {
  const tokenBudget = options.tokenBudget ?? DEFAULT_TOKEN_BUDGET;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const perFileTokenCap = options.perFileTokenCap ?? DEFAULT_PER_FILE_TOKENS;
  const readmeTokenCap = options.readmeTokenCap ?? DEFAULT_README_TOKENS;
  const { ranked, skippedNoise } = rank(entries, options);

  const selected: SelectedFile[] = [];
  const deferred: RankedFile[] = [];
  const dirCount = new Map<string, number>();
  let remaining = Math.max(0, tokenBudget);

  const take = (file: RankedFile, allowance: number) => {
    selected.push({ ...file, tokenAllowance: allowance });
    const dir = parentDir(file.path);
    dirCount.set(dir, (dirCount.get(dir) ?? 0) + 1);
    remaining -= allowance;
  };

  const consider = (file: RankedFile, ignoreDiversity: boolean): "continue" | "stop" => {
    if (selected.length >= maxFiles || remaining <= 0) return "stop";
    const dir = parentDir(file.path);
    if (!ignoreDiversity && (dirCount.get(dir) ?? 0) >= MAX_PER_DIR && file.score < 90) {
      deferred.push(file);
      return "continue";
    }
    const cap = tokenCap(file.path, perFileTokenCap, readmeTokenCap);
    const natural = estimateTokensFromBytes(file.size, cap);
    if (natural <= remaining) {
      take(file, natural);
      return "continue";
    }
    const important = file.score >= 85 && (selected.length === 0 || file.score >= 94);
    if (important && remaining >= 80) {
      take(file, remaining);
      return "stop";
    }
    return "continue";
  };

  for (const file of ranked) {
    if (consider(file, false) === "stop") break;
  }
  if (remaining > 0 && selected.length < maxFiles) {
    for (const file of deferred) {
      if (consider(file, true) === "stop") break;
    }
  }

  const estimatedTokens = selected.reduce((sum, file) => sum + file.tokenAllowance, 0);
  return {
    selected,
    estimatedTokens,
    candidates: ranked.length,
    skippedNoise,
  };
}

export function summarizeTree(
  entries: GitTreeEntry[],
  options: { limit?: number; subpath?: string } = {},
): string {
  const limit = options.limit ?? 250;
  const subpath = options.subpath?.replace(/^\/+|\/+$/g, "");
  const blobs = entries
    .filter((entry) => entry.type === "blob" && scorePath(entry.path))
    .map((entry) => entry.path);

  blobs.sort((a, b) => {
    const aIn = subpath && (a === subpath || a.startsWith(`${subpath}/`)) ? 0 : 1;
    const bIn = subpath && (b === subpath || b.startsWith(`${subpath}/`)) ? 0 : 1;
    return aIn - bIn || a.localeCompare(b);
  });

  const shown = blobs.slice(0, limit);
  const extra = blobs.length - shown.length;
  const body = shown.join("\n");
  if (!body) return "(no source files in the tree)";
  if (extra > 0) return `${body}\n… ${extra} more files`;
  return body;
}
