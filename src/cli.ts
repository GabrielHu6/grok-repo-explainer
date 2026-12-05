import { createInterface } from "node:readline";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CLI_HELP, parseCliArgs } from "./lib/cliArgs";
import { explainRepository } from "./lib/explain";
import { ExplainerError } from "./lib/errors";

function loadDotEnv(cwd = process.cwd()): void {
  for (const name of [".env", ".env.local"]) {
    const path = resolve(cwd, name);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const lines: string[] = [];
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) lines.push(line);
  return lines.join("\n").trim();
}

async function main(): Promise<void> {
  loadDotEnv();
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(CLI_HELP);
    return;
  }

  const url = args.url || (await readStdin());
  if (!url) {
    process.stderr.write(CLI_HELP);
    process.exitCode = 1;
    return;
  }

  let started = false;
  for await (const event of explainRepository({
    repoUrl: url,
    ...(args.model ? { model: args.model } : {}),
    ...(args.budget ? { tokenBudget: args.budget } : {}),
    ...(args.maxFiles ? { maxFiles: args.maxFiles } : {}),
  })) {
    if (event.type === "status") {
      process.stderr.write(`${event.message}\n`);
    } else if (event.type === "context") {
      const { context } = event;
      const bits = [
        context.language,
        context.license,
        `${context.stars.toLocaleString("en-US")} stars`,
        context.ref,
      ].filter(Boolean);
      process.stderr.write(`${context.owner}/${context.repo} · ${bits.join(" · ")}\n`);
      process.stderr.write(
        `Sending ${context.files.map((file) => file.path).join(", ") || "no files"} (~${context.estimatedTokens.toLocaleString("en-US")} tokens)\n\n`,
      );
    } else if (event.type === "delta") {
      started = true;
      process.stdout.write(event.text);
    } else if (event.type === "done" && started) {
      process.stdout.write("\n");
    }
  }
}

main().catch((err: unknown) => {
  const message = err instanceof ExplainerError || err instanceof Error ? err.message : "Something went wrong.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
