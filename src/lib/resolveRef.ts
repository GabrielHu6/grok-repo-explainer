import { ExplainerError } from "./errors";
import type { RepoKind } from "./types";

export type ResolvedRef = {
  ref: string;
  subpath?: string;
  focusPath?: string;
};

/**
 * Turn the leftover path of a /tree/ or /blob/ URL into a git ref plus an
 * optional directory. Longest matching ref wins, so a branch named
 * `feature/foo` is not mistaken for a directory `foo` on branch `feature`.
 * A single path segment is trusted as the ref (the tree fetch reports a miss).
 */
export async function resolveRefHint(options: {
  defaultBranch: string;
  refHint?: string;
  kind?: RepoKind;
  probe: (ref: string) => Promise<boolean>;
}): Promise<ResolvedRef> {
  const { defaultBranch, refHint, kind, probe } = options;
  if (!refHint) return { ref: defaultBranch };
  if (!refHint.includes("/")) return { ref: refHint };

  const parts = refHint.split("/").filter(Boolean);
  for (let len = parts.length; len >= 1; len -= 1) {
    const ref = parts.slice(0, len).join("/");
    if (await probe(ref)) {
      const rest = parts.slice(len).join("/");
      if (!rest) return { ref };
      if (kind === "blob") {
        const slash = rest.lastIndexOf("/");
        const subpath = slash === -1 ? undefined : rest.slice(0, slash);
        return { ref, ...(subpath ? { subpath } : {}), focusPath: rest };
      }
      return { ref, subpath: rest };
    }
  }

  throw new ExplainerError(`Could not find a branch matching "${refHint}".`, "NOT_FOUND");
}
