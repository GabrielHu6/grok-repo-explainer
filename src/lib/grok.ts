import { DEFAULT_BASE_URL, DEFAULT_MODEL } from "./constants";
import { ExplainerError } from "./errors";
import type { ChatMessage } from "./types";

type FetchLike = typeof fetch;

export type StreamChatOptions = {
  apiKey: string;
  messages: ChatMessage[];
  model?: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
};

type ChatChunk = {
  choices?: {
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
    message?: { content?: string | null };
  }[];
  error?: { message?: string } | string;
};

function extractDelta(payload: ChatChunk): string {
  const choice = payload.choices?.[0];
  const content = choice?.delta?.content ?? choice?.message?.content;
  return typeof content === "string" ? content : "";
}

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  if (!text) return response.statusText || `HTTP ${response.status}`;
  try {
    const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof json.error === "string") return json.error;
    return json.error?.message || json.message || text.slice(0, 400);
  } catch {
    return text.slice(0, 400);
  }
}

/** Yield `data:` payloads from an OpenAI-compatible SSE body. */
export async function* iterateSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let splitAt = buffer.indexOf("\n\n");
      while (splitAt !== -1) {
        const rawEvent = buffer.slice(0, splitAt);
        buffer = buffer.slice(splitAt + 2);
        const data = rawEvent
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data) yield data;
        splitAt = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Stream assistant text from the xAI Chat Completions endpoint.
 * Reasoning traces are ignored so the briefing stays the answer itself.
 */
export async function* streamChat(options: StreamChatOptions): AsyncGenerator<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = options.model || process.env.GROK_MODEL || DEFAULT_MODEL;
  const baseUrl = (options.baseUrl || process.env.XAI_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, "");

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: options.messages,
        stream: true,
      }),
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    const message = err instanceof Error ? err.message : "request failed";
    throw new ExplainerError(`Could not reach the Grok API (${message}).`, "MODEL");
  }

  if (!response.ok) {
    const detail = await readError(response);
    if (response.status === 401 || response.status === 403) {
      throw new ExplainerError(`The xAI API rejected the key (${response.status}). Check XAI_API_KEY. ${detail}`, "NO_API_KEY");
    }
    throw new ExplainerError(`Grok API returned ${response.status}: ${detail}`, "MODEL");
  }
  if (!response.body) {
    throw new ExplainerError("The Grok API returned an empty body.", "MODEL");
  }

  for await (const data of iterateSseData(response.body)) {
    if (data === "[DONE]") return;
    let payload: ChatChunk;
    try {
      payload = JSON.parse(data) as ChatChunk;
    } catch {
      continue;
    }
    if (payload.error) {
      const message = typeof payload.error === "string" ? payload.error : payload.error.message;
      throw new ExplainerError(message || "The Grok API returned an error while streaming.", "MODEL");
    }
    const delta = extractDelta(payload);
    if (delta) yield delta;
  }
}
