# Weekly ranking breakdowns

What it fills: `atp_players` (ATP id per ranked player) and `rank_breakdowns` (every result behind each
player's singles / doubles points, with the Monday it drops). The last 6 weeks are kept.

## What is automatic and what is not

- **Automatic:** the ranking PDFs (`after-alts.yml`, daily) give every player's rank and points, so name
  search and autofill follow the list on their own. Ids learned in earlier weeks carry into a new list.
- **Not automatic:** the per-result breakdown. atptour.com refused (403) both a plain script and a
  Playwright-driven Chrome on 2026-12-16, so it is read through the operator's normal Chrome with Claude.
  `breakdowns-due.yml` sends a Telegram message on Tuesdays and Thursdays while the current list's breakdowns are missing.
  The hands-off fix is for ATP to give a feed or let the server through.

## Run it

Tell Claude Code: **"do the weekly rank pull"**. It runs:

1. `python3 -I weekly.py start` — stops here if nothing is due. Otherwise starts a local receiver (keeping the
   Mac awake), launches Chrome and prints one line of JavaScript.
2. Opens `https://www.atptour.com/en/rankings/singles` in a Chrome tab and runs that line; waits for
   `window.__rb.finished`.
3. `python3 -I weekly.py finish` — refuses to upload if the pull did not finish, players are missing, or ATP's
   breakdowns are not yet on the new week (their rank differs from the directory); otherwise uploads, stops the receiver and confirms what the server holds. Closes the tab.

Only players whose numbers changed since last week, or who had points dropping, are fetched; the rest are
carried forward on the server (only from a list exactly one week old).
The first list of each month is fetched in full (about 5,200 requests, 30-60 minutes).

A copy of this folder is installed at `~/.config/tenniscuts/rank-pull/`; re-copy it after changing anything here.

`weekly.py start --force` pulls everything again. `--limit N` is a test run that never uploads.

## Server side

- `POST /api/player-directory`, `GET`/`POST /api/rank-breakdowns`: public at the middleware layer, authorised in
  the route by `X-Ingest-Key` (`RANK_INGEST_KEY`, 24+ chars) or the admin secret.
- `GET /api/player-search?q=` / `?keys=`, `GET /api/player-breakdown?id=`: public, read-only.
- PDF points are stored in `ranking_snapshots.stats` (column order in `src/lib/ranking-pdf.ts`).
