import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/lib/cliArgs";

describe("parseCliArgs", () => {
  it("reads a URL and options", () => {
    expect(parseCliArgs(["https://github.com/honojs/hono", "--model", "grok-4.6", "--budget", "4000", "--max-files", "6"])).toEqual({
      help: false,
      url: "https://github.com/honojs/hono",
      model: "grok-4.6",
      budget: 4000,
      maxFiles: 6,
    });
  });

  it("rejects a missing flag value and a second URL", () => {
    expect(() => parseCliArgs(["--model"])).toThrow(/Missing value/);
    expect(() => parseCliArgs(["acme/widgets", "other/repo"])).toThrow(/single repository/);
    expect(() => parseCliArgs(["--budget", "10"])).toThrow(/at least 200/);
  });
});
