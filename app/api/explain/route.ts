import { explainRepository } from "../../../src/lib/explain";
import { ExplainerError } from "../../../src/lib/errors";
import type { ExplainEvent } from "../../../src/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type ErrorEvent = { type: "error"; message: string };

function sse(event: ExplainEvent | ErrorEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function POST(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Send JSON with a url field." }, { status: 400 });
  }

  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const url = typeof record.url === "string" ? record.url : "";
  const model = typeof record.model === "string" ? record.model : undefined;
  if (!url.trim()) {
    return Response.json({ error: "Enter a GitHub repository URL." }, { status: 400 });
  }
  if (url.length > 500) {
    return Response.json({ error: "That URL is too long." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of explainRepository({
          repoUrl: url,
          ...(model?.trim() ? { model: model.trim() } : {}),
          signal: request.signal,
        })) {
          controller.enqueue(encoder.encode(sse(event)));
        }
      } catch (err) {
        const message = err instanceof ExplainerError || err instanceof Error ? err.message : "Something went wrong.";
        controller.enqueue(encoder.encode(sse({ type: "error", message })));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
