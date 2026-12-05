import { estimateTokensFromText } from "./selectFiles";
import type { ChatMessage, LoadedRepo } from "./types";

export const SECTION_HEADINGS = [
  "Summary",
  "What it does",
  "Tech stack",
  "Architecture",
  "Key files",
  "How to run it",
] as const;

const SYSTEM_PROMPT = `You are Grok, explaining a public GitHub repository to a developer who has never opened it.

Write a concise, concrete briefing in Markdown. Use exactly these level-2 headings, in this order, and no other level-2 headings:

## Summary
One sentence a newcomer can repeat. No marketing fluff.

## What it does
What problem it solves, who it is for, and the main behavior. Two to four short paragraphs. Ground every claim in the files below.

## Tech stack
A bullet list of languages, frameworks, and important libraries you can actually see in manifests, imports, or config. Do not guess a stack that is not evidenced.

## Architecture
How the code is laid out. Start with a short folder map in a fenced code block, using only directories and files that appear in the tree or the selected files. Then a few sentences on how the pieces connect: entrypoints, core modules, and boundaries.

## Key files
A numbered reading list, most important first. For each file, one line: the path in backticks, then why a newcomer should read it. Only name files that were provided or are clearly present in the tree.

## How to run it
The shortest path to install dependencies and start or import the project, taken from the README and manifests. Use a fenced shell block when you have real commands. If scripts or docs are missing, say what is unknown instead of inventing commands.

Rules:
- Prefer specifics (file names, script names, exported symbols) over generalities.
- If the repository is a library, say how a caller uses it. If it is an app, say how a user runs it.
- If the tree was truncated or a file body was truncated, do not pretend you saw the missing part.
- Do not open with a heading other than ## Summary. No preamble, no closing remark.
- Write in plain English. Short paragraphs. No emojis.`;

function fence(content: string): string {
  const runs = content.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}\n${content}\n${ticks}`;
}

export function truncateToTokens(text: string, maxTokens: number): { text: string; truncated: boolean } {
  const maxChars = Math.max(0, maxTokens) * 4;
  if (text.length <= maxChars) return { text, truncated: false };
  let cut = text.slice(0, maxChars);
  const newline = cut.lastIndexOf("\n");
  if (newline > maxChars * 0.6) cut = cut.slice(0, newline);
  return { text: `${cut}\n… (truncated)`, truncated: true };
}

export function buildMessages(repo: LoadedRepo): ChatMessage[] {
  const facts = [
    `Repository: ${repo.owner}/${repo.repo}`,
    `URL: ${repo.url}`,
    `Ref: ${repo.ref}`,
    `Default branch: ${repo.defaultBranch}`,
    `Description: ${repo.description ?? "(none)"}`,
    `Primary language: ${repo.language ?? "(unknown)"}`,
    `License: ${repo.license ?? "(unknown)"}`,
    `Stars: ${repo.stars}`,
    `Topics: ${repo.topics.length ? repo.topics.join(", ") : "(none)"}`,
  ];
  if (repo.subpath) facts.push(`Path in the URL: ${repo.subpath}`);
  if (repo.focusPath) facts.push(`File linked in the URL: ${repo.focusPath}`);
  if (repo.treeTruncated) {
    facts.push("Note: GitHub truncated the recursive tree. The listing below is partial.");
  }

  const fileBlocks = repo.files.map((file) => {
    const note = file.truncated ? " (body truncated to fit the token budget)" : "";
    return [`### ${file.path}`, `Included because: ${file.reason}${note}`, fence(file.content || "(empty file)")].join(
      "\n",
    );
  });

  const user = [
    facts.join("\n"),
    "",
    "# File tree",
    repo.treeSummary || "(empty)",
    "",
    "# Selected files",
    fileBlocks.join("\n\n") || "(no files selected)",
  ].join("\n");

  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

export function promptTokenEstimate(messages: ChatMessage[]): number {
  return estimateTokensFromText(messages.map((message) => message.content).join("\n"));
}
