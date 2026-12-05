import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/lib/markdown";

describe("renderMarkdown", () => {
  it("renders headings, lists, and fenced code", () => {
    const html = renderMarkdown("## Summary\n\nA **tiny** kit.\n\n- one\n- two\n\n```ts\nexport const n = 1;\n```\n");
    expect(html).toContain("<h2>Summary</h2>");
    expect(html).toContain("<strong>tiny</strong>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<pre><code class=\"language-ts\">export const n = 1;</code></pre>");
  });

  it("escapes HTML so model output cannot inject markup", () => {
    const html = renderMarkdown("## Hi\n\n<script>alert(1)</script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
