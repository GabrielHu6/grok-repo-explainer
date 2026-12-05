import { DEFAULT_MAX_FILES, DEFAULT_MODEL, DEFAULT_TOKEN_BUDGET } from "./constants";
import { ExplainerError } from "./errors";
import { loadRepository } from "./github";
import { streamChat } from "./grok";
import { parseRepoUrl } from "./parseRepoUrl";
import { buildMessages, promptTokenEstimate } from "./prompt";
import type { ExplainEvent, RepoContext } from "./types";

export type ExplainOptions = {
  repoUrl: string;
  apiKey?: string;
  githubToken?: string;
  model?: string;
  baseUrl?: string;
  tokenBudget?: number;
  maxFiles?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

function requireModel(model: string | undefined): string {
  const resolved = (model || process.env.GROK_MODEL || DEFAULT_MODEL).trim();
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(resolved)) {
    throw new ExplainerError(`Model name "${resolved}" is not valid.`, "MODEL");
  }
  return resolved;
}

/**
 * Fetch a public repository, choose the files that matter, and stream Grok's briefing.
 * Pass `fetchImpl` in tests to avoid the network.
 */
export async function* explainRepository(options: ExplainOptions): AsyncGenerator<ExplainEvent> {
  const parsed = parseRepoUrl(options.repoUrl);
  const apiKey = options.apiKey ?? process.env.XAI_API_KEY;
  if (!apiKey) {
    throw new ExplainerError("Set XAI_API_KEY to call the Grok API.", "NO_API_KEY");
  }
  const model = requireModel(options.model);

  yield { type: "status", message: `Reading ${parsed.owner}/${parsed.repo}…` };

  const loaded = await loadRepository(parsed, {
    token: options.githubToken,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    tokenBudget: options.tokenBudget ?? DEFAULT_TOKEN_BUDGET,
    maxFiles: options.maxFiles ?? DEFAULT_MAX_FILES,
  });

  const messages = buildMessages(loaded);
  const context: RepoContext = {
    owner: loaded.owner,
    repo: loaded.repo,
    url: loaded.url,
    description: loaded.description,
    language: loaded.language,
    stars: loaded.stars,
    license: loaded.license,
    topics: loaded.topics,
    ref: loaded.ref,
    treeTruncated: loaded.treeTruncated,
    files: loaded.files.map((file) => ({ path: file.path, reason: file.reason })),
    estimatedTokens: promptTokenEstimate(messages),
    model,
  };

  yield { type: "context", context };
  yield {
    type: "status",
    message: `Asking ${model} about ${context.files.length} file${context.files.length === 1 ? "" : "s"}…`,
  };

  let produced = false;
  for await (const text of streamChat({
    apiKey,
    model,
    messages,
    baseUrl: options.baseUrl,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  })) {
    produced = true;
    yield { type: "delta", text };
  }

  if (!produced) {
    throw new ExplainerError("The model returned an empty explanation.", "MODEL");
  }
  yield { type: "done" };
}
