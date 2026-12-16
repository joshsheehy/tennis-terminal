# Weekly ranking breakdowns

What it fills: `atp_players` (ATP id per ranked player) and `rank_breakdowns` (every result behind each
player's singles / doubles points, with the Monday it drops). The picker, "What's coming off" and the AI tab
read these. The last 6 weeks are kept.

**Not fully automatic.** atptour.com answers servers with 403, so the pull runs in a real Chrome (Josh's Mac,
Claude in Chrome connected) about every Monday after the new list is out (ATP list dated Monday, published
Sunday night UTC). What *is* automatic: the PDFs (`after-alts.yml` runs daily), which give every player's
rank, points, points dropping and next best. So search and autofill never go stale; only the per-result
breakdown waits for the weekly pull.

## Run it (about 10-25 minutes, ~5,200 requests, 3 at a time)

1. Receiver on the Mac (any free port; the token stops the collector talking to some other program):

       python3 -I scripts/rank-breakdowns/receiver.py /tmp/rb-<date> 8791 <token>

2. Open any atptour.com page in Chrome, then run `collect.js` in that tab with

       window.__RB_CFG = { listDate: 'YYYY-MM-DD', receiver: 'http://127.0.0.1:8791', token: '<token>' };

   `listDate` is the Monday of the list (same date as the newest `/api/rankings` snapshot). Watch
   `window.__rb` (phase, done/total, errors, rankMismatch). It stops by itself on 403/429.

3. Send it to TennisCuts (needs `RANK_INGEST_KEY`, which can write only these two endpoints):

       RANK_INGEST_KEY=... python3 -I scripts/rank-breakdowns/upload.py /tmp/rb-<date>

   Safe to rerun; the server upserts per player and week. Check with
   `GET /api/player-directory` (admin) for the stored counts.

4. Stop the receiver and close the tab.

## Server side

- `POST /api/player-directory`, `POST /api/rank-breakdowns`: public at the middleware layer, authorised in the
  route by `X-Ingest-Key` (`RANK_INGEST_KEY`, 24+ chars) or the admin secret.
- `GET /api/player-search?q=` / `?keys=`, `GET /api/player-breakdown?id=`: public, read-only.
- PDF points are stored in `ranking_snapshots.stats` (column order in `src/lib/ranking-pdf.ts`).
