# Ask: the AI assistant (owner only for now)

A chat where a player asks about entry cuts, what they would get into, the points they are defending. Claude decides which tools to call; the tools read TennisCuts data; Claude writes the answer.

```
/ask page  ->  POST /api/ask  ->  engine.ts (loop)  ->  Claude (claude.ts)  <->  tools (registry.ts)  ->  database
```

| File | Job |
|---|---|
| `registry.ts` | The tools (cuts, entry check, points): description, input check, code that runs |
| `prompt.ts` | The instructions and ground rules (numbers only from tools, no cut predictions, short phone answers) |
| `engine.ts` | The loop: ask Claude, run tools, send results back, repeat. Emits events for the screen |
| `claude.ts` | The real model call (cheapest model by default) and friendly error messages |
| `mock.ts` | Test mode: scripted answers from real data, no key, no cost |
| `access.ts`, `usage-db.ts` | Who may use it (allowed accounts or access code); hourly, daily and monthly limits |
| `connector.ts`, `../../app/api/mcp` | The same tools as a connector for the owner's Claude app |
| `live-profile.ts` | The player's points book from the weekly ranking pull |
| `compact.ts` | The short form of event lists that the AI reads |
| `log.ts` | Every question, tools used and tokens, to `.ask-logs/` (git-ignored) |
| `lookup.ts`, `planner.ts`, `model.ts`, `points.ts` | The data lookups, entry odds, points book and season optimizer |
| `entry-filter.ts` | "Only the main draws I would have made", and the days left on a deadline |
| `../../components/ask/` | The screen: `AskChat` (blank start, ☰ menu, follow-ups), `AskCards` (tables drawn from tool data), `menu.ts` (the topics and their options) |

**The screen draws the tables.** For my_profile and entry_check the engine sends the raw result to the page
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
| `ASK_ACCESS_CODE` | For the phone test (8+ characters). Leave it unset in production. |
| `ASK_PLAYER_ATP_ID`, `ASK_PARTNER_RANK` | Whose points book to load, and the usual partner's best ranking. |
| `ASK_MOCK=1` | Scripted answers. Remove it to use the real AI. |
| `ANTHROPIC_API_KEY` | Needed for the real AI. |
| `ASK_MODEL`, `ASK_EFFORT` | Default `claude-haiku-5-5`, effort `medium`. |
| `ASK_MAX_PER_HOUR`, `ASK_DAILY_TOKENS` | Limits (default 60 questions an hour, 600,000 tokens a day). |
| `ASK_DATA_DIR` | Where the anonymous results data is (default `data/ask`). |

## On the live site

Everything is off (404) until these are set on the Railway web service.

| Setting | Turns on |
|---|---|
| `ASK_PLAYER_ATP_ID` | `my_profile` for that player |
| `ASK_CONNECTOR_TOKEN` (32+ characters) | the connector at `https://tenniscuts.com/api/mcp` |
| `ASK_ALLOWED_EMAILS` | the Ask tab, for those signed-in accounts only (the owner: full version with the saved ranking profile) |
| `ASK_OPEN_TO_ALL=1` | the Ask tab for EVERY signed-in account, with the general tools only (cuts, tournaments, deadlines, look a player up by name; no saved profile). Remove it to close the feature again |
| `ASK_PUBLIC_PER_DAY` / `ASK_PUBLIC_PER_HOUR` | questions each non-owner account may ask (default 10 a day; the hourly limit defaults to the same number) |
| `ANTHROPIC_API_KEY` | real answers in the Ask tab (billed per use; set a spend limit in the Console first) |

The connector is added in Claude under Customize, Connectors, Add custom connector: URL above, no sign-in, and a
request header `Authorization: Bearer <token>`. It runs on the owner's Claude plan and its normal usage limits.

Before showing the tab to anyone else: per-player profiles, and the Apple AI-consent screen and privacy-label update.
