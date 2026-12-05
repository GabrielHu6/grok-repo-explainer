import { describe, expect, it } from "vitest";
import { ExplainerError } from "../src/lib/errors";
import { resolveRefHint } from "../src/lib/resolveRef";

describe("resolveRefHint", () => {
  it("uses the default branch when the URL has no ref", async () => {
    const resolved = await resolveRefHint({
      defaultBranch: "main",
      probe: async () => {
        throw new Error("probe should not run");
      },
    });
    expect(resolved).toEqual({ ref: "main" });
  });

  it("trusts a single path segment as the ref", async () => {
    const resolved = await resolveRefHint({
      defaultBranch: "main",
      refHint: "canary",
      kind: "tree",
      probe: async () => {
        throw new Error("probe should not run");
      },
    });
    expect(resolved).toEqual({ ref: "canary" });
  });

  it("keeps a slashed branch name when the whole hint exists", async () => {
    const calls: string[] = [];
    const resolved = await resolveRefHint({
      defaultBranch: "main",
      refHint: "feature/foo",
      kind: "tree",
      probe: async (ref) => {
        calls.push(ref);
        return ref === "feature/foo";
      },
    });
    expect(calls).toEqual(["feature/foo"]);
    expect(resolved).toEqual({ ref: "feature/foo" });
  });

  it("peels a directory off the branch", async () => {
    const resolved = await resolveRefHint({
      defaultBranch: "main",
      refHint: "main/src/lib",
      kind: "tree",
      probe: async (ref) => ref === "main",
    });
    expect(resolved).toEqual({ ref: "main", subpath: "src/lib" });
  });

  it("treats a blob URL as a focused file", async () => {
    const file = await resolveRefHint({
      defaultBranch: "main",
      refHint: "main/src/index.ts",
      kind: "blob",
      probe: async (ref) => ref === "main",
    });
    expect(file).toEqual({ ref: "main", subpath: "src", focusPath: "src/index.ts" });

    const root = await resolveRefHint({
      defaultBranch: "main",
      refHint: "main/README.md",
      kind: "blob",
      probe: async (ref) => ref === "main",
    });
    expect(root).toEqual({ ref: "main", focusPath: "README.md" });
  });

  it("fails when no prefix is a real ref", async () => {
    await expect(
      resolveRefHint({
        defaultBranch: "main",
        refHint: "nope/missing",
        probe: async () => false,
      }),
    ).rejects.toBeInstanceOf(ExplainerError);
  });
});
