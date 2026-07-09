# Repo Browser

An IDE-style workspace for understanding any GitHub repository. Paste a repo URL and get a file explorer, AI annotations in the editor gutter, a chat grounded in the repo's code, an import-graph architecture map, and an automated code review.

## Features

- **Workspace**: collapsible file tree, editor tabs, resizable panes, quick open (`⌘/Ctrl+P`), branch switching, and shareable URLs (`?repo=owner/name&ref=branch&file=path`).
- **AI annotations**: source files are annotated when you open them. Markers in the gutter link each code block to its explanation in the Annotations panel.
- **Repo-aware chat**: each question pulls the most relevant code chunks from the repo (plus the open file and any selected lines) into the prompt. Answers stream in and cite `file:line`, and each citation opens the file at that line. Conversations are saved per repository.
- **Ask about a selection**: select code in the editor and choose **Explain** or **Ask AI**.
- **Overview**: repo stats, language breakdown, a streamed AI walkthrough of the codebase, and dependencies read from `package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile`, `composer.json`, `pom.xml`, `build.gradle` and `pubspec.yaml`.
- **Architecture map**: a folder-level dependency map and a per-file view of what imports a file and what it imports, plus the most-imported files and import cycles. Import analysis covers JS/TS, Python, Go, Rust, Java/Kotlin, C/C++, Ruby and PHP.
- **Review scan**: reviews up to 30 of the highest-risk source files for bugs, security, performance and maintainability issues. Findings stream in as each batch finishes and show up in the Review tab, the file tree, the gutter and the Problems panel.

## Three ways to use it

1. **Try the demo.** On the public site, AI features run on the host's key for a few demo repos, with a small daily allowance per visitor.
2. **Bring your own key.** Click the key icon and paste an [OpenRouter key](https://openrouter.ai/keys), a [Gemini key](https://aistudio.google.com/apikey), or both. Both have free tiers. AI then works on any repo. With both keys, you choose which to try first, and the other takes over when the first is rate-limited. Keys are stored only in your browser. They're sent only with AI requests to the app's server, which forwards them to the provider and never stores or logs them.
3. **Host your own.** Run your own copy with your own key and no limits. See below.

## Host your own

Requires Node.js 20+ (or Docker). AI keys are optional: set an [OpenRouter](https://openrouter.ai/keys) key, a [Gemini](https://aistudio.google.com/apikey) key, or both. Without either, browsing works and each visitor brings their own key for AI. The defaults only use free models, so keys with no credits work.

```bash
git clone https://github.com/life2harsh/GitExplainer_AIWrapper.git
cd GitExplainer_AIWrapper
cp .env.example .env.local   # then fill in OPENROUTER_API_KEY and/or GEMINI_API_KEY
```

**Node**

```bash
npm install
npm run dev                  # development, http://localhost:3000
npm run build && npm start   # production
```

**Docker**

```bash
docker build -t repo-browser .
docker run -p 3000:3000 --env-file .env.local repo-browser
```

**Vercel**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Flife2harsh%2FGitExplainer_AIWrapper&env=OPENROUTER_API_KEY,GEMINI_API_KEY&envDescription=Optional.%20Set%20either%20or%20both%20AI%20keys%3B%20set%20DEMO_MODE%3Dtrue%20if%20the%20site%20is%20public.)

### Configuration

All settings are environment variables; `.env.example` lists them.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | none | Your OpenRouter key. |
| `GEMINI_API_KEY` | none | Your Google Gemini key. Without either key, visitors must bring their own for AI. |
| `AI_PROVIDER` | `openrouter` | With both keys: which provider to try first. The other is the fallback. |
| `GITHUB_TOKEN` | none | Raises GitHub's rate limit from 60 to 5000 requests an hour. Needed for private repos. |
| `DEMO_MODE` | `false` | Restricts your key to demo repos and daily caps. Turn this on for a public deployment. |
| `DEMO_REPOS` | ky, flask, express, bubbletea | Comma-separated `owner/repo` list your key covers in demo mode. |
| `DEMO_DAILY_LIMIT` | `10` | AI requests per visitor (by IP) per day on your key. |
| `DEMO_TOTAL_DAILY_LIMIT` | `40` | AI requests per day on your key across all visitors. |
| `OPENROUTER_MODEL` | free fallback chain | A model, or a comma-separated fallback list. |
| `GEMINI_MODEL` | `gemini-flash-latest` | A Gemini model, or a comma-separated fallback list. |
| `OPENROUTER_PROVIDER_SORT` | none | Paid models only: `throughput` (fast) or `price` (cheap). |
| `AI_CONCURRENCY` | `2` | Max model calls running at once per key. Extra requests wait in a queue. |
| `APP_URL` | `http://localhost:3000` | Sent to OpenRouter as the HTTP-Referer. |

### Running a public demo

Set `DEMO_MODE=true`. Your keys then only pay for AI on `DEMO_REPOS`, up to `DEMO_DAILY_LIMIT` requests per visitor and `DEMO_TOTAL_DAILY_LIMIT` in total each day (UTC). Results that are already cached cost nothing and don't count. Visitors who add their own key can use any repo, and their requests never touch your key or quota.

OpenRouter allows 50 free-model requests a day on a key without credits, or 1000 a day once you've bought $10 of credits. Gemini's free tier has its own per-minute and per-day limits for each model. Keep `DEMO_TOTAL_DAILY_LIMIT` under your allowance. Setting both keys gives the demo more room, since one takes over when the other is rate-limited. The counters are kept in memory, so they reset on restart, and on a multi-instance host each instance counts separately.

### Models

By default the app uses OpenRouter's free models: `nvidia/nemotron-3-super-120b-a12b:free`, falling back to `nvidia/nemotron-3-ultra-550b-a55b:free` and then `poolside/laguna-s-2.1:free` when one is rate-limited. Free models cost nothing, but they're slower (annotating a large file can take 30–60s), they have per-minute and daily request limits, and the providers may log prompts. For faster responses, set `OPENROUTER_MODEL=openai/gpt-oss-120b` with `OPENROUTER_PROVIDER_SORT=throughput`. That costs roughly $0.01 per chat question.

On Gemini the default is `gemini-flash-latest`, an alias for Google's current Flash model, which has a free tier. Free-tier prompts may be used by Google to improve its products.

AI only runs when you ask, so loading a repo doesn't spend any requests. Annotations, the overview and the review scan each start from a button. The **AI** toggle in the status bar switches to auto mode, which generates the overview on load and annotates a file once it has been open for 1.5 seconds. Results are cached on the server and in the browser by commit SHA, so revisiting a file or restarting the dev server doesn't call the model again.

> If your shell exports `NODE_ENV=development`, run builds as `NODE_ENV=production npm run build`. Otherwise Next.js fails while prerendering.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘/Ctrl+P` | Go to file |
| `⌘/Ctrl+B` | Toggle explorer |
| `⌘/Ctrl+J` | Toggle annotations/problems panel |
| `⌘/Ctrl+I` | Toggle chat |

## How it works

A repo URL is resolved to a commit SHA first, and every later request is keyed by that SHA. File contents, annotations, graphs, summaries and scans can therefore be cached in memory without going stale (`lib/cache.js`).

| Route | Purpose |
| --- | --- |
| `POST /api/repo` | Repo metadata, branches and the file tree. Fast: no file contents or AI. |
| `GET /api/file` | Raw file contents. |
| `POST /api/annotate` | AI annotations for one file. |
| `POST /api/chat` | Streams a chat answer, using retrieved code as context (`lib/context.js`). |
| `POST /api/summarize` | Streams a Markdown overview built from the README, manifests and directory layout. |
| `POST /api/deps` | Parsed dependency manifests. |
| `POST /api/graph` | The internal import graph (`lib/deps.js`). |
| `POST /api/scan` | Streams code review findings as NDJSON. |
| `GET /api/config` | Whether the deployment has its own key, demo repos and the visitor's remaining demo quota. |
| `POST /api/key` | Checks a visitor's OpenRouter or Gemini key without running a model. |

AI routes take the visitor's keys from the `X-OpenRouter-Key` and `X-Gemini-Key` headers, with optional `X-OpenRouter-Model`, `X-Gemini-Model` and `X-AI-Provider` (which to try first). `lib/access.js` decides whose keys pay for each request, and `lib/llm.js` calls the providers, falling back from one to the other.

## Tech stack

Next.js 16 (App Router), React 19, Tailwind CSS 4, react-syntax-highlighter, react-markdown, OpenRouter and Gemini (via its OpenAI-compatible API).

## License

MIT
