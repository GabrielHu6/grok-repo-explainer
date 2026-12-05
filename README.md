# grok-repo-explainer

Paste a public GitHub repository URL. Grok reads the README, the file tree, and a bounded set of important files, then explains what the project does, how it is put together, and where a newcomer should start.

**Built with Grok.** The app calls the xAI API at `https://api.x.ai/v1` (OpenAI-compatible Chat Completions) and streams the briefing back.

## Sample output

**This is a mocked sample, not a live model call.** No `XAI_API_KEY` was used. The repository facts and the file list below come from a real read of the public GitHub API for [sindresorhus/ky](https://github.com/sindresorhus/ky) (main, 17,283 stars, captured while preparing this README). The briefing prose is a stand-in written to the same six sections the app asks Grok to produce.

A real run prints progress on stderr and the briefing on stdout. Live headings are level 2 (`## Summary` and the rest). They are level 3 in this README so they stay inside the sample section. With the default budget the tool sent these files: `readme.md`, `package.json`, `source/index.ts`, `source/core/Ky.ts`, `source/core/retry-timing.ts`, `source/errors/ForceRetryError.ts`, `source/errors/HTTPError.ts`, `source/types/hooks.ts`, `source/types/request.ts`, `source/utils/delay.ts`, `source/utils/is-network-error.ts`, `.github/workflows/main.yml`.

```text
Reading sindresorhus/ky…
sindresorhus/ky · TypeScript · MIT · 17,283 stars · main
Sending readme.md, package.json, source/index.ts, source/core/Ky.ts, … (12 files)
```

### Summary

Ky is a small TypeScript HTTP client that wraps the Fetch API with retries, timeouts, hooks, and typed errors.

### What it does

Ky is a library, not a server. Callers import a default client and use it like fetch, with shortcuts for JSON bodies and parsed responses. The readme's example is `ky.post(url, {json}).json()`. Unlike fetch, HTTP error statuses reject the promise.

The public entry in `source/index.ts` builds requests through the `Ky` class. Option mistakes and a throwing `init` hook reject that promise instead of throwing synchronously, so a caller has one error channel, matching fetch. The class pulls in timeout handling, retry timing, request and response streaming, and a set of named errors (`HTTPError`, `TimeoutError`, `NetworkError`, `ForceRetryError`, `SchemaValidationError`).

Published types and the runtime entry point are the built files in `distribution/`, produced from `source/`.

### Tech stack

- TypeScript, ESM (`"type": "module"`), Node.js 22 or newer
- Runtime API: the platform Fetch implementation, no HTTP framework
- Build: `tsc` (`tsconfig.dist.json`), output wiped with `del-cli` first
- Tests and lint, from devDependencies and the `test` script: Ava, XO, `tsc`, Playwright

### Architecture

```text
source/
  index.ts                 public client and request setup
  core/Ky.ts               request lifecycle
  core/retry-timing.ts     retry delay behavior
  errors/                  HTTPError, timeouts, network failures
  types/                   options, hooks, request types
  utils/                   merge, timeout, body streaming, delays
distribution/              build output (published)
package.json
readme.md
.github/workflows/         CI
```

`source/index.ts` is the front door. It delegates the actual request to `source/core/Ky.ts`, which composes the error types, option normalization, hooks, and body helpers. Retry timing lives beside the class rather than inside the entry file. Shared option and hook types sit under `source/types/`.

### Key files

1. `readme.md` — install snippet and the difference from raw fetch.
2. `package.json` — package entry (`distribution/index.js`), engines, and the test/build scripts.
3. `source/index.ts` — what a caller actually imports, and how a request promise is created.
4. `source/core/Ky.ts` — where retries, timeouts, streaming, and errors meet.
5. `source/core/retry-timing.ts` — how retry waits are calculated, separate from the class.
6. `source/errors/HTTPError.ts` — the error fetch would not throw on its own.
7. `source/types/hooks.ts` — extension points for callers who need to intercept a request.

### How to run it

Use it as a dependency:

```sh
npm install ky
```

```js
import ky from 'ky';

const json = await ky.post('https://example.com', {json: {foo: true}}).json();
```

Work on the repository itself with the scripts in `package.json`:

```sh
npm install
npm test
```

`npm test` lints with XO, builds `distribution/`, typechecks with `tsconfig.test.json`, and runs Ava. `npm run build` only compiles the published output.

## Setup

You need Node.js 20 or newer.

```sh
npm install
cp .env.example .env
```

Put your key in `.env`:

```sh
XAI_API_KEY=your-key-from-console.x.ai
```

`GITHUB_TOKEN` is optional. Unauthenticated GitHub requests are limited to 60 per hour, and one explanation fetches the repo, the README, the tree, and up to 12 files. A classic or fine-grained token with public read access raises that limit. The token is sent only to `api.github.com`.

Never commit `.env`. It is gitignored. `.env.example` lists the variable names with empty values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `XAI_API_KEY` | yes | Bearer token for `https://api.x.ai/v1` |
| `GITHUB_TOKEN` | no | Higher GitHub rate limit |
| `GROK_MODEL` | no | Default model. Falls back to `grok-4.7` |
| `XAI_BASE_URL` | no | Override the API base URL. Leave unset for xAI |

## Usage

### Web

```sh
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), paste a URL such as `https://github.com/honojs/hono`, and press Explain. The page streams the briefing. The key stays on the server. The "Sent to Grok" column lists the files that were actually included.

```sh
npm run build
npm start
```

### CLI

Progress (repo, files, token estimate) goes to stderr. The markdown briefing goes to stdout, so you can redirect it.

```sh
npm run explain -- https://github.com/sindresorhus/ky
npm run explain -- sindresorhus/ky --model grok-4.7 --budget 12000 --max-files 12
npm run explain -- https://github.com/vercel/next.js/tree/canary/packages/next
```

`owner/repo` works. Tree and blob URLs keep the branch. A branch name that itself contains a slash, such as `feature/foo`, is resolved by asking GitHub which prefix is a real ref, so it is not mistaken for a directory. `--budget` is a token ceiling for the file bodies (minimum 200). `--max-files` is an integer from 1 to 40.

## How it works

1. **Parse the URL.** Only `github.com` is accepted. Owner and repo are checked against GitHub's name rules, and path segments like `..` are rejected. The browser never chooses the host we fetch.
2. **Read the repo.** `GET /repos/{owner}/{repo}`, the README, and `GET /repos/{owner}/{repo}/git/trees/{ref}?recursive=1` on `api.github.com`.
3. **Choose files.** Lockfiles, `node_modules`, build output, and images are dropped. READMEs, manifests, and entrypoints rank above ordinary source. Tests rank last, so a `test/helpers/index.ts` is not treated as the program entry. At most two files are taken from the same directory unless the extra file is itself an entrypoint, and the set must fit the token budget (default 12 files and 12,000 tokens, with a per-file cap so one README cannot use the whole prompt).
4. **Fetch the bodies** of just those files and truncate anything over its allowance.
5. **Ask Grok.** The request is `POST https://api.x.ai/v1/chat/completions` with `stream: true`. The system prompt requires these headings, in order: Summary, What it does, Tech stack, Architecture, Key files, How to run it. Reasoning traces are not shown. The model is told to skip commands it cannot see in the files.

The same pipeline backs the CLI and `POST /api/explain`.

## Tests

```sh
npm test
npm run typecheck
```

Tests cover URL parsing, ref resolution, file scoring and the token budget, and one end-to-end run of the pipeline. GitHub and the Grok API are replaced with a fake `fetch`. The fake stream includes a split SSE chunk and a `reasoning_content` delta, which must not appear in the briefing.

## Deploy

The web app is a Next.js project and deploys on Vercel without a custom server.

1. Import this repository.
2. Set `XAI_API_KEY`. Set `GITHUB_TOKEN` if you expect more than a handful of explanations per hour.
3. Optionally set `GROK_MODEL`.
4. Deploy. The home page is static. `/api/explain` streams from the Node.js runtime.

The CLI is for local use (`npm run explain`). It loads `.env` without overriding variables that are already set.

## Layout

```
app/            web UI and POST /api/explain
src/cli.ts      command line
src/lib/        URL parsing, ranking, GitHub, prompt, Grok streaming
tests/          unit tests with the model mocked
```

## License

MIT
