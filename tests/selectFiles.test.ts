import { describe, expect, it } from "vitest";
import { scorePath, selectFiles, summarizeTree } from "../src/lib/selectFiles";
import type { GitTreeEntry } from "../src/lib/types";

function blob(path: string, size = 100): GitTreeEntry {
  return { path, type: "blob", size };
}

describe("scorePath", () => {
  it("ranks the root README and manifests above ordinary source", () => {
    expect(scorePath("README.md")).toMatchObject({ score: 100, reason: "readme" });
    expect(scorePath("package.json")?.score).toBeGreaterThan(scorePath("src/util.ts")?.score ?? 0);
    expect(scorePath("src/index.ts")?.reason).toBe("entrypoint");
    expect(scorePath("docs/README.md")?.score).toBeLessThan(100);
    expect(scorePath("source/core/Ky.ts")?.score).toBeGreaterThan(scorePath("test-d/error-names.ts")?.score ?? 0);
  });

  it("treats test indexes and type tests as tests, not entrypoints", () => {
    expect(scorePath("test/helpers/index.ts")).toMatchObject({ reason: "test" });
    expect(scorePath("test-d/error-names.ts")).toMatchObject({ reason: "test" });
    expect(scorePath("src/index.test.ts")).toMatchObject({ reason: "test" });
  });

  it("drops dependencies, lockfiles, and assets", () => {
    expect(scorePath("node_modules/left-pad/index.js")).toBeNull();
    expect(scorePath("vendor/lib/main.go")).toBeNull();
    expect(scorePath("package-lock.json")).toBeNull();
    expect(scorePath("pnpm-lock.yaml")).toBeNull();
    expect(scorePath("assets/logo.png")).toBeNull();
    expect(scorePath("dist/index.js")).toBeNull();
    expect(scorePath(".next/server/app.js")).toBeNull();
  });
});

describe("selectFiles", () => {
  it("skips noise and keeps the manifest", () => {
    const selection = selectFiles([
      blob("README.md", 400),
      blob("package.json", 200),
      blob("package-lock.json", 90_000),
      blob("node_modules/left-pad/index.js", 50),
      blob("assets/logo.png", 4_000),
      blob("src/index.ts", 300),
    ]);
    const paths = selection.selected.map((file) => file.path);
    expect(paths).toContain("README.md");
    expect(paths).toContain("package.json");
    expect(paths).toContain("src/index.ts");
    expect(paths.some((path) => path.includes("node_modules") || path.endsWith(".png") || path.includes("lock"))).toBe(
      false,
    );
    expect(selection.skippedNoise).toBe(3);
  });

  it("stops when the token budget is spent", () => {
    const selection = selectFiles(
      [blob("README.md", 100), blob("a.ts", 100), blob("b.ts", 100)],
      { tokenBudget: 60, maxFiles: 10 },
    );
    expect(selection.selected.map((file) => file.path)).toEqual(["README.md", "a.ts"]);
    expect(selection.estimatedTokens).toBeLessThanOrEqual(60);
  });

  it("keeps a single truncated README when the budget cannot hold it whole", () => {
    const selection = selectFiles(
      [blob("README.md", 200_000), blob("src/small.ts", 80)],
      { tokenBudget: 500, maxFiles: 12 },
    );
    expect(selection.selected).toHaveLength(1);
    expect(selection.selected[0]).toMatchObject({ path: "README.md", tokenAllowance: 500 });
  });

  it("respects maxFiles", () => {
    const entries = Array.from({ length: 10 }, (_, index) => blob(`src/pkg/file-${index}.ts`, 40));
    const selection = selectFiles(entries, { maxFiles: 3, tokenBudget: 20_000 });
    expect(selection.selected).toHaveLength(3);
  });

  it("does not let one directory crowd out the rest of the tree", () => {
    const selection = selectFiles(
      [
        blob("src/a/one.ts", 80),
        blob("src/a/three.ts", 80),
        blob("src/a/two.ts", 80),
        blob("src/b/one.ts", 80),
      ],
      { maxFiles: 3, tokenBudget: 20_000 },
    );
    expect(selection.selected.filter((file) => file.path.startsWith("src/a/"))).toHaveLength(2);
    expect(selection.selected.map((file) => file.path)).toContain("src/b/one.ts");
  });

  it("ranks a core module above generic files in the same folder", () => {
    const core = scorePath("source/core/Ky.ts");
    const constants = scorePath("source/core/constants.ts");
    if (!core || !constants) throw new Error("expected both files to be scored");
    expect(core.score).toBeGreaterThan(constants.score);

    const selection = selectFiles(
      [
        blob("readme.md", 75_000),
        blob("package.json", 2_351),
        blob("source/index.ts", 4_251),
        blob("source/core/constants.ts", 11_152),
        blob("source/core/Ky.ts", 18_000),
        blob("source/core/retry-timing.ts", 6_110),
        blob("source/utils/types.ts", 61),
      ],
      { maxFiles: 6, tokenBudget: 8_000 },
    );
    const paths = selection.selected.map((file) => file.path);
    expect(paths).toContain("source/core/Ky.ts");
    expect(paths).not.toContain("source/core/constants.ts");
  });

  it("prefers library source over similarly named test helpers", () => {
    const selection = selectFiles(
      [
        blob("readme.md", 500),
        blob("package.json", 400),
        blob("source/index.ts", 800),
        blob("source/core/Ky.ts", 2_000),
        blob("test/helpers/index.ts", 100),
        blob("test-d/error-names.ts", 200),
      ],
      { maxFiles: 4, tokenBudget: 20_000 },
    );
    expect(selection.selected.map((file) => file.path)).toEqual([
      "readme.md",
      "package.json",
      "source/index.ts",
      "source/core/Ky.ts",
    ]);
  });

  it("prefers the file linked from a blob URL", () => {
    const selection = selectFiles(
      [blob("README.md", 100), blob("src/popular.ts", 100), blob("deep/rare.ts", 100)],
      { maxFiles: 2, focusPath: "deep/rare.ts" },
    );
    expect(selection.selected.map((file) => file.path)).toEqual(["README.md", "deep/rare.ts"]);
    expect(selection.selected[1]?.reason).toBe("linked from the URL");
  });

  it("boosts files under a tree subpath", () => {
    const selection = selectFiles([blob("src/core/a.ts", 80), blob("lib/b.ts", 80)], {
      maxFiles: 1,
      subpath: "src/core",
    });
    expect(selection.selected.map((file) => file.path)).toEqual(["src/core/a.ts"]);
  });
});

describe("summarizeTree", () => {
  it("omits noise and marks files past the limit", () => {
    const entries = [
      blob("README.md"),
      blob("node_modules/pkg/index.js"),
      blob("src/a.ts"),
      blob("src/b.ts"),
    ];
    expect(summarizeTree(entries)).toBe("README.md\nsrc/a.ts\nsrc/b.ts");
    expect(summarizeTree(entries, { limit: 2 })).toBe("README.md\nsrc/a.ts\n… 1 more files");
  });
});
