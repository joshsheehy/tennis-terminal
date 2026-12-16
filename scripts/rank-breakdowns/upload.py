#!/usr/bin/env python3
"""Sends what collect.js saved (dir-*.json, bd-*.json) to TennisCuts.

  RANK_INGEST_KEY=... python3 -I upload.py <folder> [--base https://tenniscuts.com] [--dry-run]

Directories go first (they carry the ids), then the breakdown chunks, in order. Every chunk is its own request
and is safe to send again: the server upserts per player and week.
"""
import json, os, sys, time, urllib.request, urllib.error, glob

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    base = 'https://tenniscuts.com'
    if '--base' in sys.argv:
        base = sys.argv[sys.argv.index('--base') + 1]
        args = [a for a in args if a != base]
    dry = '--dry-run' in sys.argv
    if len(args) != 1:
        sys.exit(__doc__)
    key = os.environ.get('RANK_INGEST_KEY', '')
    if not key and not dry:
        sys.exit('Set RANK_INGEST_KEY in the environment.')
    folder = args[0]
    files = sorted(glob.glob(os.path.join(folder, 'dir-*.json'))) + sorted(glob.glob(os.path.join(folder, 'bd-*.json')))
    if not files:
        sys.exit(f'No dir-*.json or bd-*.json in {folder}')
    sent = 0
    for path in files:
        body = open(path, 'rb').read()
        info = json.loads(body)
        endpoint = '/api/player-directory' if os.path.basename(path).startswith('dir-') else '/api/rank-breakdowns'
        n = len(info.get('players') or info.get('items') or info.get('carry') or [])
        print(f"{os.path.basename(path)}: {info.get('kind')} {info.get('listDate')} {n} rows", end=' ')
        if dry:
            print('(dry run)')
            continue
        req = urllib.request.Request(base.rstrip('/') + endpoint, data=body, method='POST',
                                     headers={'Content-Type': 'application/json', 'X-Ingest-Key': key, 'User-Agent': 'TennisCutsRankIngest/1.0'})
        for attempt in (1, 2, 3):
            try:
                with urllib.request.urlopen(req, timeout=120) as res:
                    print('->', res.read().decode()[:120])
                    sent += 1
                    break
            except urllib.error.HTTPError as exc:
                print(f'-> HTTP {exc.code} {exc.read().decode()[:160]}')
                if exc.code in (401, 403, 400, 413, 422):
                    sys.exit(1)
                time.sleep(5 * attempt)
            except Exception as exc:  # network blip
                print('->', exc)
                time.sleep(5 * attempt)
        else:
            sys.exit(f'giving up on {path}')
    print(f'{sent} of {len(files)} files sent')

main()
