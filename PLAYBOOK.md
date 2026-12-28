# The audit → boss → you pipeline

Three layers, each escalating only what the one before it couldn't handle:

1. **The audit** (`scripts/monday-audit.mjs`) finds problems. It never fixes anything.
2. **The boss** (`scripts/boss/orchestrate.mjs`) tries a fixed, deterministic remedy for the problems it
   knows how to fix, using the same admin API a person would. Nothing else. No LLM, no shell access, no
   free-form code changes.
3. **You**, on Telegram — only for what the boss couldn't fix, and only once.

Everything in between lives in the case ledger: a database table (`agent_cases`, `sql/018`), not a file in
the repo, because it changes every run and several things write to it. `src/lib/agent-cases.ts` is the only
code that touches it.

## Why the boss has no AI in it

The original idea for this was a second, more powerful agent — headless Claude Code, given edit access and
a Bash tool, reviewing findings and fixing them like an employee reporting to a boss. Building it surfaced
a real problem: Claude Code's `--allowedTools "Bash(cmd *)"` allowlist is a prefix match on the literal
shell string, not a sandbox. In testing, `node scripts/boss/tools.mjs case 1; cat secret.txt` and
`... && cat secret.txt` both ran the second command — a semicolon or `&&` after an allowed prefix gets
through. `Edit(/path)` rules *do* enforce correctly (only the named file can be touched), but the moment a
tool-using agent has Bash at all — even "restricted" to one wrapper script — a hostile or merely
overconfident agent, or a tournament name with the wrong text in it, can run anything.

So v1 has no tool-using agent. Every fix the boss can make was one the audit could already point at exactly
what to do, from data it already had — which turned out to be every fix worth automating anyway:

| Check | Remedy | Why it's safe to automate |
|---|---|---|
| `V1` (stored cut disagrees with its sheet) | re-import that exact sheet | the audit already fetched and parsed it to find the disagreement; the URL and the correct slug/year/event/draw come from the finding itself |
| `A1`/`A2`, cause = "posted" | re-import the singles main sheet | the audit's own `probeSheet` already confirmed the sheet exists at that URL |
| `C1` (impossible cut value) | `/api/cleanup-anomalous-cuts?apply=true` | a global sweep the app already exposes; re-running it is idempotent |

Everything else — a missing PTL code, a duplicate to merge, a surface override, a pipeline outage, a
certificate expiring — goes straight to `escalated`. Each of those needs either a live web search
(`ptl-code-overrides.ts`'s own header explains why probing codes doesn't scale and atptour.com 403s
runners) or a human judgment call the user has made by hand before (Plovdiv's surface override was kept for
the *wrong* clay edition on purpose; Hamburg's was a explicit rule, not a mechanical "most history" pick).

`D7` ("Detail sheet available for upcoming Challenger/ATP editions") is the same missing-PTL-code problem,
caught earlier than A1/A2 would catch it: a new tournament (Fort Worth was the case that found this gap)
can sit on the calendar for weeks with no code and therefore no `/ds` entry, long before any cut is even
due. It escalates the same way — probing protennislive.com for a code isn't something the boss can do
safely in-band (see `ptl-code-sync.yml`'s own header: the host rate-limits hard, by what looks like UA
and/or IP, and a 120-minute scan has come back empty more than once). The actual fix is still a human (or a
later session) running `ptl-code-sync.yml` (code unknown, needs a probe) or
`import-ptl-code.yml` (code already in hand — e.g. someone found the tournament's own posting URL) from
the Actions tab.
Teaching a script to guess those is how the byes/anomaly bugs earlier in this project's history happened in
the first place — a plausible-looking number, trusted without a check.

If a genuine judgment case is ever worth automating, the right shape is a plain `fetch` to the Anthropic
Messages API with no tools at all — text in, a small JSON verdict out, validated by the orchestrator before
it acts on it — never a tool-using agent with edit or shell access. Nothing in v1 needs that yet.

## The lifecycle of a case

```
audit finds it  →  open  →  boss attempts it (max 2)  →  fixed (if the audit stops finding it)
                                                       →  escalated (if it has no remedy, or runs out of attempts)
```

- `syncFindings` (`src/lib/agent-cases.ts`) opens a case per new finding key, refreshes ones already open,
  reopens ones that had been marked fixed and came back, and marks fixed anything an already-*ran* check no
  longer reports. A case only closes because the audit stopped finding it — the boss never marks its own
  work "fixed" for anything that needs a deploy to take effect (there is nothing like that in v1, but the
  design leaves room for it: a registry-file edit would need this same discipline).
- `MAX_ATTEMPTS` is 2 (`src/lib/agent-cases.ts`). A case that fails twice — or that had no remedy at
  all — is escalated and the user is notified once (`notified_at`), with a reminder every 7 days
  (`casesToTellUser`) while it stays open.
- Every remedy the boss tries logs to `agent_case_events`, so `SELECT * FROM agent_case_events WHERE
  case_id = ...` (or asking the bot) shows exactly what was attempted and why it didn't stick.

## Guardrails (`src/lib/boss-policy.ts`)

Even though v1 never gives the boss a tool-using agent, the policy module exists because it's the one
place all of this is written down and tested, and because it's what a future judgment-call remedy (see
above) would be checked against before it's allowed to act:

- `judgeAdminCall` — the only admin routes anything is allowed to call, and only with the query shape those
  routes actually expect (an import needs a real ProTennisLive/Wayback sheet URL; the admin key is always
  added by the caller, never accepted as a parameter).
- `isSheetUrl` — a draw-sheet URL must be `protennislive.com/posting/<year>/<code>/(mds|qs|mdd).pdf`, live or
  through `web.archive.org`. Nothing else is fetched.
- `disallowedChanges` / `diffTooLarge` — if this project ever does give an agent `Edit` access to the three
  small registry files (`ptl-code-overrides.ts`, `surface-overrides.ts`, `tournament-aliases.ts`), these
  are what would keep a change small and on-target before it's committed.
- `leaksSecret` — refuses to publish text containing a configured secret's actual value.

## Talking to it on Telegram

A webhook: Telegram POSTs each message straight to `/api/telegram-webhook`
(`src/app/api/telegram-webhook/route.ts`) on the live Next.js app, which replies immediately via
`replyFor` (`src/lib/telegram-reply.ts`).

This used to be `scripts/telegram-bot.mjs`, polled by `.github/workflows/telegram-poll.yml` on a
`*/5 * * * *` cron. That was a deliberate choice at the time — polling needs no new public endpoint,
and Telegram allows only one active consumer of a bot's updates, so a webhook meant taking on both a
new unauthenticated-looking route and the responsibility of not running the poller alongside it. The
tradeoff was framed as five-minute-cadence replies instead of instant ones, which seemed acceptable.

It wasn't five minutes in practice. Pulling the poller's actual run history (19 consecutive runs) showed
gaps of 2-5 hours between runs, not 5 minutes — a 24-60x deviation from the configured schedule. GitHub
Actions does not treat `schedule:` as a promise, and deprioritizes frequent schedules further on a repo
already running this many other scheduled workflows. A message to the bot could sit unanswered for
hours, which is what "the bot takes over an hour to answer" turned out to mean. That's why this moved to
a webhook: the poller's replies were never actually fast, so the reason to avoid a webhook stopped
applying.

The webhook route is carved out of `src/middleware.ts`'s admin-secret gate (Telegram can't supply
`ADMIN_SECRET`) and authenticates itself instead via Telegram's own `secret_token` mechanism: whatever
value `TELEGRAM_WEBHOOK_SECRET` is set to gets registered with `setWebhook`, and Telegram echoes it back
on every delivery as the `X-Telegram-Bot-Api-Secret-Token` header. A request without a matching header
gets a bare 401 and nothing else runs.

Every reply is still a lookup (`ledgerSummary`, `listCases`), never a model call:

- "status" / "resolved?" / "any progress" → what's fixed in the last 7 days, what's escalated, when the
  audit last ran.
- "open" / "list" / "cases" → what's open right now.
- anything else → a one-line reminder of those two.

Only messages from `TELEGRAM_CHAT_ID` get a reply — everything else is silently dropped — so finding the
bot on Telegram doesn't hand a stranger a read of the case ledger.

## Setup

One new secret beyond what the audit already needs: **`ADMIN_SECRET`**, the same value already configured
as the app's admin API key (Railway → your Next.js service → Variables → `ADMIN_SECRET`). Add it as a
GitHub repository secret with that exact value. Nothing else changes — `DATABASE_URL`,
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` are all already in place from the Monday audit setup.

For the Telegram webhook specifically, one more secret is needed, in *two* places with the *same* value:
**`TELEGRAM_WEBHOOK_SECRET`** — as a Railway environment variable (so the route can check incoming
requests against it) and as a GitHub repository secret (so `.github/workflows/register-telegram-webhook.yml`
can hand it to Telegram's `setWebhook` call). After both are set, run that workflow once by hand from the
Actions tab to register the webhook. Safe to re-run any time, e.g. after rotating the secret.

## Keeping the calendar in step with ATP's live one

Pune 2027 went from two 50s to two 75s while every calendar PDF still said 50. So:

- The nightly import takes the **newest-dated** PDF across Player Zone and atptour.com.
- The cloud routine "TennisCuts daily calendar check" (13:00 UTC) reads ATP's live Challenger and Tour
  calendars and posts what it saw to `agent-ops.yml` `confirm-levels`, with ATP's event count per month.
  WebFetch only: scripts get a 403, do not work around it. The tool will not quote the raw JSON, so the
  routine asks for a table twice and keeps only rows where both reads agree.
- `src/lib/live-levels.ts` decides, `live-actions.ts` carries it out. **It is autonomous: ATP's website
  is the first source**, and nothing waits for a person.
  - Levels apply at once. Adding, moving, cancelling and restoring need a second complete read on a later
    day. An unusually large batch waits three days, then applies.
  - Cancelling sets `not_held` (hidden, never deleted). A listed event that is hidden is restored, even if
    a PDF marked it cancelled.
  - A move needs the event's feed Id or code, not just its name. Grand Slams are never added, moved or
    cancelled. A month read short draws no conclusion about what is absent.
- A PDF event the website shows within 28 days on another date is moved, not added twice. An event that has
  already started is never moved.
- The pins lapse if the check stops: after 3 days without a complete read, a PDF published after the last
  one may correct them.
- **`live_*` columns win over every other writer.** A database trigger (`src/lib/live-pins.ts`) puts them
  back on any update, so PDF imports, sweeps and repair routes cannot undo a live decision. That includes a
  hand fix: to override one, clear the `live_*` column in the same statement.
- `agent-ops.yml` sends the Telegram after acting. `live-calendar-watchdog.yml` (16:00 UTC) warns if either
  calendar has had no complete read for over two days, and lists what could not be applied on Mondays.
- Limits: the Challenger feed runs about three months ahead, it has no cancelled flag (an event just
  disappears), and nothing here can see a change ATP has not published.

## The daily cloud routine (between the boss and you)

A scheduled claude.ai routine, "TennisCuts daily PTL code sweep" (14:00 UTC), picks up what the boss
escalates and the boss cannot fix because it needs a web search: a ProTennisLive (PTL) code that is not
known yet. It has **no `ADMIN_SECRET`** and no repo write access; everything it does is a
`gh workflow run` of one of three workflows:

| Workflow | What it is for |
|---|---|
| `case-ledger-report.yml` | read the ledger |
| `agent-ops.yml` | its writes (below) plus a read-only `lookup` to confirm them |
| `notify-telegram.yml` | the message to Josh |

It is deliberately NOT given `admin-get.yml`: that workflow is "GET-only", but many admin GETs write
(`sync-canonical`, anything with `apply=true`), so a prompt-level "reads only" rule would be the only guard.
Anything it may do is an op in `agent-ops.yml`, where the workflow enforces it.

`agent-ops.yml` wraps the writes in the checks a person would do. `attach-code` puts a PTL code on one
**existing** edition only if the posting is a real sheet (tens of KB, `%PDF`), its header contains the city
hint (which must itself be part of the slug), the edition's month and the year, and no other tournament
already holds the code that season; it
defaults to a dry run, and an apply then pulls the cuts. `import-cutoffs` re-runs the deterministic importer
for one slug. It never sets a cut value (`set-cut`), merges, hides or creates anything: those stay human.

Why it handles more than "no code" cases: Lima 2026 sat in the ledger as "likely cancelled" for a week
because the audit only probes the code last year used; the 2026 sheets were under a new code. So the routine
hunts for a new code before it accepts "cancelled", and the A1 cause text now says so. It also re-imports a
"posted but not imported" case once, and if the importer still reads nothing it reports the Last Direct
Acceptance box text so a coding session can fix the parser (Metz 2026: `Name ( 184)`, a space inside the
brackets).

It messages Josh only when it fixed something or something needs him; on a quiet day it sends nothing,
except a one-line heartbeat on Mondays (UTC). It never touches ATP Player Zone: that is read by hand only.
To change its behaviour, edit the routine's prompt (claude.ai/code/routines), not this repo; keep this
section in step with it.

## ITF events: the ITF calendar is the source of truth

`itf-sync.yml` fetches the men's ITF calendar on a runner (itftennis.com blocks Railway) and posts it to
`/api/import-itf-rows`. Two rules keep our ITF rows equal to ITF's list:

- **Own year, own week.** An event is kept only by the request for the calendar year it starts in. ITF's opener
  week (28 Dec 2026) is returned by both the 2026 and 2027 requests; it used to be kept by both (2026 wk 52 and
  2027 wk 1), so it showed twice and shared "Week 1" with the 4 Jan events. Now 28 Dec 2026 is 2026 week 52 and
  4 Jan 2027 is 2027 week 1 (the M15 Monastir pair on those weeks are two real events, each on its own week).
- **Stale sweep.** After each season is posted, the run sends the exact slug + season list it fetched to
  `/api/sweep-itf-stale`, which hides future men's events in that date window that are not on it (a renamed
  event, e.g. "M15 Sunrise, FL" -> "M15 Sunrise", or one ITF re-categorised, e.g. M15 -> M25 Antalya, used to stay
  `held` beside the real one). It refuses unless the list matches 80%+ of what is held, never hides a row with
  cuts, and a blocked fetch just skips it. A push to the workflow runs as a dry run; a manual run takes
  `sweep_apply`.

To compare by hand, read https://www.world.tennis/en/tournament-calendar/mens-world-tennis-tour-calendar/ (month
by month) against `/api/debug-week?year=&from=&to=`. The ATP side has no such sweep: duplicates there come from the
same tournament under two names, found with `/api/same-week-duplicates?from=2026` and merged with
`/api/merge-tournaments` plus an entry in `tournament-aliases.ts`.

## Cut after alternates (weekly)

`.github/workflows/after-alts.yml` runs daily, singles and doubles together, with no manual step. It captures
the official ATP ranking PDFs (`protennislive.com/posting/ramr/singles_entry_numerical.pdf` and
`doubles_entry_alpha.pdf`; only the current ones are ever online), re-reads the sheets of events from the last
10 days, then fills "N after alts" and "Unranked after alts". A draw is judged on the lists from the Monday
before its tournament week.

- A run fails red if either list has not been captured for more than 3 days. Fix it within about 5 days:
  once the next list posts, the missed one is gone. `cut-sync.yml` captures the lists too, as a backstop.
- A missed week can be recovered from atptour.com's ranking pages in a browser and posted with
  `ranking-upload.yml` (full lists only, and never a different week's list).
- A draw it cannot place with certainty (two players share the name, a garbled name) is left blank.
- To check it by hand: run the workflow with `apply=false` and read "waiting" in the log.
