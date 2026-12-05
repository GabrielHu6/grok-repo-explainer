import { afterEach, describe, expect, it } from "vitest";
import { ExplainerError } from "../src/lib/errors";
import { explainRepository } from "../src/lib/explain";
import { SECTION_HEADINGS } from "../src/lib/prompt";
import type { ExplainEvent } from "../src/lib/types";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

type Call = { url: string; init?: RequestInit };

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function sse(chunks: string[]): Response {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function repoFixture(calls: Call[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });

    if (url === "https://api.github.com/repos/acme/widgets") {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ghp_test");
      return json({
        full_name: "acme/widgets",
        description: "Widgets for all",
        default_branch: "main",
        stargazers_count: 42,
        language: "TypeScript",
        license: { spdx_id: "MIT" },
        html_url: "https://github.com/acme/widgets",
        topics: ["widgets"],
      });
    }

    if (url.startsWith("https://api.github.com/repos/acme/widgets/readme")) {
      return new Response("# Widgets\n\nA tiny widget kit.\n", { status: 200 });
    }

    if (url.includes("/git/trees/")) {
      return json({
        truncated: false,
        tree: [
          { path: "README.md", type: "blob", size: 80 },
          { path: "package.json", type: "blob", size: 80 },
          { path: "src/index.ts", type: "blob", size: 80 },
          { path: "node_modules/left-pad/index.js", type: "blob", size: 40 },
          { path: "package-lock.json", type: "blob", size: 9_000 },
          { path: "assets/logo.png", type: "blob", size: 2_000 },
        ],
      });
    }

    if (url.includes("/contents/")) {
      const marker = url.includes("package.json")
        ? '{"name":"widgets","private":true}'
        : url.includes("src/index.ts")
          ? "export const SECRET_WIDGET = 1;\n"
          : "unexpected file";
      return new Response(marker, { status: 200 });
    }

    if (url === "https://api.x.ai/v1/chat/completions") {
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer test-key");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        stream: boolean;
        messages: { role: string; content: string }[];
      };
      expect(body.stream).toBe(true);
      const system = body.messages.find((message) => message.role === "system")?.content ?? "";
      const user = body.messages.find((message) => message.role === "user")?.content ?? "";
      for (const heading of SECTION_HEADINGS) expect(system).toContain(`## ${heading}`);
      expect(user).toContain("A tiny widget kit.");
      expect(user).toContain("SECRET_WIDGET");
      expect(user).toContain('"name":"widgets"');
      expect(user).not.toContain("left-pad");
      expect(user).not.toContain("package-lock.json");
      return sse([
        'data: {"choices":[{"delta":{"content":"## Summary\\n"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"hide me"}}]}\n\n',
        'data: {"choices":[{"delta":{"con',
        'tent":"Widgets."}}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    }

    return json({ message: `unexpected ${url}` }, 404);
  }) as typeof fetch;
}

async function collect(fetchImpl: typeof fetch, extra: { model?: string; apiKey?: string; repoUrl?: string } = {}) {
  const events: ExplainEvent[] = [];
  for await (const event of explainRepository({
    repoUrl: extra.repoUrl ?? "https://github.com/acme/widgets",
    apiKey: extra.apiKey ?? "test-key",
    githubToken: "ghp_test",
    fetchImpl,
    ...(extra.model ? { model: extra.model } : {}),
  })) {
    events.push(event);
  }
  return events;
}

describe("explainRepository", () => {
  it("reads the repo, skips noise, and streams Grok without reasoning traces", async () => {
    const calls: Call[] = [];
    const events = await collect(repoFixture(calls));
    const deltas = events.filter((event) => event.type === "delta");
    expect(deltas.map((event) => (event.type === "delta" ? event.text : "")).join("")).toBe("## Summary\nWidgets.");
    expect(events.at(-1)?.type).toBe("done");
    const context = events.find((event) => event.type === "context");
    expect(context && context.type === "context" ? context.context.files.map((file) => file.path) : []).toEqual([
      "README.md",
      "package.json",
      "src/index.ts",
    ]);
    expect(calls.some((call) => call.url.includes("node_modules"))).toBe(false);
    const chat = calls.find((call) => call.url === "https://api.x.ai/v1/chat/completions");
    expect(JSON.parse(String(chat?.init?.body)).model).toBe("grok-4.7");
  });

  it("sends the requested model", async () => {
    process.env.GROK_MODEL = "grok-4.6";
    const calls: Call[] = [];
    await collect(repoFixture(calls), { model: "grok-4.5" });
    const chat = calls.find((call) => call.url.includes("api.x.ai"));
    expect(JSON.parse(String(chat?.init?.body)).model).toBe("grok-4.5");
  });

  it("does not call the network when the URL or the API key is missing", async () => {
    const fetchImpl = (async () => {
      throw new Error("network should not be called");
    }) as typeof fetch;

    await expect(
      collect(fetchImpl, { repoUrl: "https://gitlab.com/acme/widgets", apiKey: "test-key" }),
    ).rejects.toMatchObject({ code: "BAD_URL" });

    delete process.env.XAI_API_KEY;
    await expect(
      explainRepository({ repoUrl: "https://github.com/acme/widgets", fetchImpl }).next(),
    ).rejects.toMatchObject({ code: "NO_API_KEY" });
  });

  it("surfaces a GitHub rate limit", async () => {
    const fetchImpl = (async () =>
      json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" })) as typeof fetch;
    await expect(collect(fetchImpl)).rejects.toBeInstanceOf(ExplainerError);
    await expect(collect(fetchImpl)).rejects.toMatchObject({ code: "RATE_LIMIT" });
  });
});
