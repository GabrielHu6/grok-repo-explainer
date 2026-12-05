import { describe, expect, it } from "vitest";
import { ExplainerError } from "../src/lib/errors";
import { parseRepoUrl } from "../src/lib/parseRepoUrl";

describe("parseRepoUrl", () => {
  it("parses https, http, protocol-less, and www URLs", () => {
    expect(parseRepoUrl("https://github.com/vercel/next.js")).toEqual({
      owner: "vercel",
      repo: "next.js",
      kind: "repo",
    });
    expect(parseRepoUrl("http://github.com/vercel/next.js/")).toEqual({
      owner: "vercel",
      repo: "next.js",
      kind: "repo",
    });
    expect(parseRepoUrl("github.com/vercel/next.js")).toMatchObject({ owner: "vercel", repo: "next.js" });
    expect(parseRepoUrl("www.github.com/vercel/next.js")).toMatchObject({ owner: "vercel", repo: "next.js" });
    expect(parseRepoUrl("  HTTPS://GitHub.com/Vercel/Next.js  ")).toEqual({
      owner: "Vercel",
      repo: "Next.js",
      kind: "repo",
    });
  });

  it("strips .git and ignores query strings and hashes", () => {
    expect(parseRepoUrl("https://github.com/vercel/next.js.git")).toMatchObject({
      owner: "vercel",
      repo: "next.js",
    });
    expect(parseRepoUrl("https://github.com/vercel/next.js?tab=readme-ov-file#installation")).toMatchObject({
      owner: "vercel",
      repo: "next.js",
      kind: "repo",
    });
  });

  it("accepts an owner/repo slug and an scp clone URL", () => {
    expect(parseRepoUrl("colinhacks/zod")).toEqual({ owner: "colinhacks", repo: "zod", kind: "repo" });
    expect(parseRepoUrl("git@github.com:pallets/flask.git")).toEqual({
      owner: "pallets",
      repo: "flask",
      kind: "repo",
    });
  });

  it("keeps the branch and path from tree and blob URLs", () => {
    expect(parseRepoUrl("https://github.com/vercel/next.js/tree/canary")).toEqual({
      owner: "vercel",
      repo: "next.js",
      kind: "tree",
      refHint: "canary",
    });
    expect(parseRepoUrl("https://github.com/vercel/next.js/tree/canary/packages/next")).toEqual({
      owner: "vercel",
      repo: "next.js",
      kind: "tree",
      refHint: "canary/packages/next",
    });
    expect(parseRepoUrl("https://github.com/vercel/next.js/blob/canary/readme.md")).toEqual({
      owner: "vercel",
      repo: "next.js",
      kind: "blob",
      refHint: "canary/readme.md",
    });
  });

  it("explains the repository when the URL points at an issue or pull request", () => {
    expect(parseRepoUrl("https://github.com/vercel/next.js/pull/12")).toEqual({
      owner: "vercel",
      repo: "next.js",
      kind: "repo",
    });
  });

  it("rejects hosts, site sections, and incomplete paths", () => {
    const bad = [
      "",
      "   ",
      "not a url",
      "https://gitlab.com/foo/bar",
      "https://github.com/vercel",
      "https://github.com/topics/javascript",
      "https://github.com/../etc/passwd",
      "owner / repo",
    ];
    for (const input of bad) {
      expect(() => parseRepoUrl(input), input).toThrow(ExplainerError);
      try {
        parseRepoUrl(input);
      } catch (err) {
        expect(err).toMatchObject({ code: "BAD_URL" });
      }
    }
  });
});
