"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { renderMarkdown } from "../src/lib/markdown";
import type { ExplainEvent, RepoContext } from "../src/lib/types";

const EXAMPLES = [
  "https://github.com/honojs/hono",
  "https://github.com/colinhacks/zod",
  "https://github.com/pallets/flask",
];

const OUTLINE: { title: string; detail: string }[] = [
  { title: "Summary", detail: "One sentence a newcomer can repeat." },
  { title: "What it does", detail: "The problem, who it is for, and the main behavior." },
  { title: "Tech stack", detail: "Languages and libraries actually present in the repo." },
  { title: "Architecture", detail: "A folder map and how the pieces connect." },
  { title: "Key files", detail: "What to open first, and why." },
  { title: "How to run it", detail: "Install and start commands taken from the project itself." },
];

type Phase = "idle" | "loading" | "streaming" | "done" | "error";

async function* readEvents(response: Response): AsyncGenerator<ExplainEvent | { type: "error"; message: string }> {
  if (!response.body) {
    yield { type: "error", message: "The server returned an empty response." };
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let splitAt = buffer.indexOf("\n\n");
    while (splitAt !== -1) {
      const raw = buffer.slice(0, splitAt);
      buffer = buffer.slice(splitAt + 2);
      const data = raw
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data) {
        try {
          yield JSON.parse(data) as ExplainEvent | { type: "error"; message: string };
        } catch {
          yield { type: "error", message: "The server sent a response that was not valid JSON." };
        }
      }
      splitAt = buffer.indexOf("\n\n");
    }
  }
}

export function Explainer() {
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [context, setContext] = useState<RepoContext | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const html = useMemo(() => (markdown ? renderMarkdown(markdown) : ""), [markdown]);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || phase === "loading" || phase === "streaming") return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase("loading");
    setStatus("Starting…");
    setError("");
    setContext(null);
    setMarkdown("");
    setCopied(false);

    try {
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed, ...(model.trim() ? { model: model.trim() } : {}) }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || `Request failed (${response.status}).`);
      }

      for await (const item of readEvents(response)) {
        if (item.type === "status") setStatus(item.message);
        else if (item.type === "context") setContext(item.context);
        else if (item.type === "delta") {
          setPhase("streaming");
          setMarkdown((current) => current + item.text);
        } else if (item.type === "error") {
          setError(item.message);
          setStatus("");
          setPhase("error");
        } else if (item.type === "done") {
          setPhase("done");
          setStatus("");
        }
      }
      setPhase((current) => (current === "error" ? current : "done"));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setStatus("");
      setPhase("error");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const busy = phase === "loading" || phase === "streaming";

  return (
    <>
      <form className="panel" onSubmit={onSubmit}>
        <div className="composer">
          <input
            type="text"
            inputMode="url"
            autoComplete="off"
            name="url"
            required
            autoFocus
            spellCheck={false}
            placeholder="https://github.com/owner/repo"
            aria-label="GitHub repository URL"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <button type="submit" disabled={busy || url.trim().length === 0}>
            {busy ? "Explaining…" : "Explain"}
          </button>
        </div>
        <div className="advanced">
          <div className="try">
            <span>Try</span>
            {EXAMPLES.map((example) => (
              <button key={example} type="button" onClick={() => setUrl(example)}>
                {example.replace("https://github.com/", "")}
              </button>
            ))}
          </div>
          <label>
            Model
            <input
              name="model"
              spellCheck={false}
              placeholder="grok-4.7"
              aria-label="Grok model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
            />
          </label>
        </div>
        <p className="hint">Leave the model blank to use the server default (grok-4.7, or GROK_MODEL if it is set).</p>
      </form>

      <section className="workspace">
        <aside className="side">
          <h2>Sent to Grok</h2>
          {context ? (
            <>
              <p>
                <a className="repo-link" href={context.url} target="_blank" rel="noreferrer">
                  {context.owner}/{context.repo}
                </a>
              </p>
              {context.description ? <p className="description">{context.description}</p> : null}
              <div className="meta">
                {context.language ? <span className="chip">{context.language}</span> : null}
                {context.license ? <span className="chip">{context.license}</span> : null}
                <span className="chip">{context.stars.toLocaleString("en-US")} stars</span>
                <span className="chip">{context.ref}</span>
                <span className="chip">{context.model}</span>
              </div>
              <p className="quiet">
                {context.files.length} files · about {context.estimatedTokens.toLocaleString("en-US")} prompt tokens
                {context.treeTruncated ? " · GitHub returned a partial tree" : ""}
              </p>
              <ol className="files">
                {context.files.map((file) => (
                  <li key={file.path}>
                    <code>{file.path}</code>
                    <span>{file.reason}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="quiet">The README, manifests, and a few entry files will be listed here once a repo is read.</p>
          )}
        </aside>

        <article className="briefing" aria-busy={busy}>
          <div className="briefing-bar">
            <h2>Briefing</h2>
            {markdown ? (
              <button className="copy" type="button" onClick={copy}>
                {copied ? "Copied" : "Copy markdown"}
              </button>
            ) : null}
          </div>
          <p className="status" role="status">
            {status}
          </p>
          {error ? (
            <p className="alert" role="alert">
              {error}
            </p>
          ) : null}
          {markdown ? (
            <div
              className={phase === "streaming" ? "md is-streaming" : "md"}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <div className="outline">
              <p className="quiet">Every explanation has the same six parts.</p>
              <ol>
                {OUTLINE.map((section, index) => (
                  <li key={section.title}>
                    <span className="num">{String(index + 1).padStart(2, "0")}</span>
                    <span>
                      <b>{section.title}.</b> {section.detail}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {context && phase === "done" ? (
            <p className="footnote">Explained by {context.model}. Built with Grok.</p>
          ) : null}
        </article>
      </section>
    </>
  );
}
