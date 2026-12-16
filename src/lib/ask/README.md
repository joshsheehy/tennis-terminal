# Ask: the AI assistant (private test)

A chat where a player asks about entry cuts, what they would get into, the points they are defending, and their
season. Claude decides which tools to call; the tools read TennisCuts data; Claude writes the answer.

```
/ask page  ->  POST /api/ask  ->  engine.ts (loop)  ->  Claude (claude.ts)  <->  tools (registry.ts)  ->  database
```

| File | Job |
|---|---|
| `registry.ts` | The tools (cuts, entry check, points, season plan): description, input check, code that runs |
| `prompt.ts` | The instructions and ground rules (numbers only from tools, no cut predictions, short phone answers) |
| `engine.ts` | The loop: ask Claude, run tools, send results back, repeat. Emits events for the screen |
| `claude.ts` | The real model call (cheapest model by default) and friendly error messages |
| `mock.ts` | Test mode: scripted answers from real data, no key, no cost |
| `access.ts` | Off unless `ASK_ACCESS_CODE` is set; per-hour and daily limits |
| `log.ts` | Every question, tools used and tokens, to `.ask-logs/` (git-ignored) |
| `lookup.ts`, `planner.ts`, `model.ts`, `points.ts` | The data lookups, entry odds, points book and season optimizer |
| `entry-filter.ts` | "Only the main draws I would have made", and the days left on a deadline |
| `../../components/ask/` | The screen: `AskChat` (blank start, ☰ menu, follow-ups), `AskCards` (tables drawn from tool data), `menu.ts` (the topics and their options) |

**The screen draws the tables.** For my_profile, entry_check and plan_year the engine sends the raw result to the page
(`data` event) and the page draws a table card. The AI only adds a few sentences, so numbers are never retyped and a
table is always a table. **Follow-ups** work because the page sends the earlier answers plus which lookups ran.

## Run it for a phone test

```
scripts/ask-dev.sh
```

Reads `~/.tenniscuts-ask.env` (outside the repo). The dev server listens on this Mac only; `scripts/ask-proxy.mjs`
is the only thing on the Wi-Fi and forwards just `/ask`, `/api/ask` and the site's assets. Dev mode leaves the
site's admin `/api` routes unlocked, so never bind the dev server to the network directly.

| Setting | Meaning |
|---|---|
| `ASK_ACCESS_CODE` | Required (8+ characters). The feature does not exist without it. |
| `ASK_MOCK=1` | Scripted answers. Remove it to use the real AI. |
| `ANTHROPIC_API_KEY` | Needed for the real AI. |
| `ASK_MODEL`, `ASK_EFFORT` | Default `claude-haiku-5-5`, effort `medium`. |
| `ASK_MAX_PER_HOUR`, `ASK_DAILY_TOKENS` | Limits (default 60 questions an hour, 600,000 tokens a day). |
| `ASK_DATA_DIR` | Private player files and the 2025 results data, kept outside the repo. |

## Before this can go on the live site

- The player profile must come from the database (it is a private file today).
- The results data (`results_*.json`, `rank_curves.json`, `benchmark_2025.json`) must ship with the deploy or sit in the database.
- `/api/ask` is blocked in production by `src/middleware.ts` until it is added to `PUBLIC_API_PATHS`; replace the access code with account sign-in at the same time.
- Anthropic API key and spend limit set on the server.
- The Apple AI-consent screen and privacy-label update before the tab is shown to everyone.
