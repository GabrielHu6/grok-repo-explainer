export type CliArgs = {
  help: boolean;
  url?: string;
  model?: string;
  budget?: number;
  maxFiles?: number;
};

function takeValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return value;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }
    if (token === "--model") {
      args.model = takeValue(argv, i, token);
      i += 1;
      continue;
    }
    if (token === "--budget") {
      const raw = takeValue(argv, i, token);
      const budget = Number(raw);
      if (!Number.isFinite(budget) || budget < 200) {
        throw new Error("--budget must be a number of tokens, at least 200.");
      }
      args.budget = Math.floor(budget);
      i += 1;
      continue;
    }
    if (token === "--max-files") {
      const raw = takeValue(argv, i, token);
      const maxFiles = Number(raw);
      if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 40) {
        throw new Error("--max-files must be an integer from 1 to 40.");
      }
      args.maxFiles = maxFiles;
      i += 1;
      continue;
    }
    if (token.startsWith("--")) {
      throw new Error(`Unknown option ${token}.`);
    }
    if (args.url) throw new Error("Pass a single repository URL.");
    args.url = token;
  }
  return args;
}

export const CLI_HELP = `grok-repo-explainer — explain a public GitHub repository with Grok

Usage
  npm run explain -- <github-url> [--model grok-4.7] [--budget 12000] [--max-files 12]

Examples
  npm run explain -- https://github.com/honojs/hono
  npm run explain -- sindresorhus/ky --model grok-4.7

Environment
  XAI_API_KEY     required, from https://console.x.ai
  GITHUB_TOKEN    optional, raises GitHub API rate limits
  GROK_MODEL      default model when --model is omitted

The briefing is written to stdout. Progress goes to stderr.
`;
