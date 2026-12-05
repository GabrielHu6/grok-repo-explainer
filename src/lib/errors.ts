export type ExplainerErrorCode =
  | "BAD_URL"
  | "NOT_FOUND"
  | "RATE_LIMIT"
  | "GITHUB"
  | "NO_API_KEY"
  | "MODEL";

export class ExplainerError extends Error {
  readonly code: ExplainerErrorCode;

  constructor(message: string, code: ExplainerErrorCode) {
    super(message);
    this.name = "ExplainerError";
    this.code = code;
  }
}

export function toExplainerError(err: unknown, fallback: string): ExplainerError {
  if (err instanceof ExplainerError) return err;
  if (err instanceof Error && err.name === "AbortError") {
    return new ExplainerError("The request was cancelled.", "GITHUB");
  }
  const message = err instanceof Error && err.message ? err.message : fallback;
  return new ExplainerError(message, "GITHUB");
}
