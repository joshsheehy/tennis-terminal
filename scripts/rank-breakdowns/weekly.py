#!/usr/bin/env python3
"""The weekly ranking-breakdown pull, in two steps around the part that has to happen in a real Chrome.

  python3 -I weekly.py start   # checks whether a pull is due, starts the receiver, launches Chrome, prints one line
  (run that line in the atptour.com tab; wait until window.__rb.finished is true)
  python3 -I weekly.py finish  # checks the pull is complete and for the right week, uploads, stops the receiver

Options for start: --force (pull even if already stored), --limit N (first N players of each list, for testing;
finish then refuses to upload). Both take --base URL (default https://tenniscuts.com).
The upload key is read from ~/.config/tenniscuts/rank-ingest-key.
"""
import glob, json, os, re, secrets, shutil, signal, socket, subprocess, sys, time, unicodedata, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.expanduser('~/Library/Caches/tenniscuts-rank-pull')
STATE = os.path.join(ROOT, 'state.json')
KEY_FILE = os.path.expanduser('~/.config/tenniscuts/rank-ingest-key')


def option(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def key():
    try:
        return open(KEY_FILE).read().strip()
    except OSError:
        sys.exit(f'No upload key at {KEY_FILE}.')


def get(base, path):
    req = urllib.request.Request(base + path, headers={'X-Ingest-Key': key(), 'User-Agent': 'TennisCutsRankIngest/1.0'})
    with urllib.request.urlopen(req, timeout=120) as res:
        return json.loads(res.read())


def name_key(name):
    text = ''.join(c for c in unicodedata.normalize('NFD', name) if not unicodedata.combining(c)).lower()
    return ' '.join(sorted(re.sub(r'[^a-z0-9]+', ' ', text).split()))


def stop_receiver(state):
    try:
        os.killpg(state['pid'], signal.SIGTERM)
    except (OSError, KeyError):
        pass


def start():
    base = option('--base', 'https://tenniscuts.com').rstrip('/')
    limit = int(option('--limit', 0))
    plan = get(base, '/api/rank-breakdowns')
    if plan['done'] and '--force' not in sys.argv and not limit:
        print(f"Nothing to do: breakdowns for the {plan['listDate']} list are already stored.")
        return
    if not plan['listDate']:
        sys.exit('The server has no ranking list yet.')
    if os.path.exists(STATE):
        stop_receiver(json.load(open(STATE)))
    folder = os.path.join(ROOT, plan['listDate'])
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    with socket.socket() as s:  # a port nothing else holds
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    token = secrets.token_hex(8)
    skip = {} if '--force' in sys.argv else plan['unchanged']
    cfg = {'listDate': plan['listDate'], 'receiver': f'http://127.0.0.1:{port}', 'token': token, 'skip': skip}
    if limit:
        cfg['limit'] = limit
    with open(os.path.join(folder, 'run.js'), 'w') as f:
        f.write(f'window.__RB_CFG = {json.dumps(cfg)};\n' + open(os.path.join(HERE, 'collect.js')).read())
    # caffeinate keeps the Mac awake for as long as the receiver runs
    proc = subprocess.Popen(['/usr/bin/caffeinate', '-i', sys.executable, '-I', os.path.join(HERE, 'receiver.py'), folder, str(port), token],
                            start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    state = {'pid': proc.pid, 'port': port, 'folder': folder, 'base': base, 'listDate': plan['listDate'], 'sample': plan['sample'], 'limit': limit}
    with open(STATE, 'w') as f:
        json.dump(state, f)
    # Launch Chrome if it is closed (in the background, no new tab); the pull opens its own atptour.com tab.
    subprocess.run(['/usr/bin/open', '-g', '-a', 'Google Chrome'], check=False)
    skipped = sum(len(v) for v in skip.values())
    print(f"Pull due for the {plan['listDate']} list ({skipped} unchanged players will be carried forward, not fetched).")
    print('Run this in an https://www.atptour.com/en/rankings/singles tab:\n')
    print(f"(0, eval)(await (await fetch('http://127.0.0.1:{port}/run.js')).text());\n")
    print('Then wait for window.__rb.finished and run: python3 -I weekly.py finish')


def load(folder, pattern, field):
    rows = []
    for path in sorted(glob.glob(os.path.join(folder, pattern))):
        rows += json.load(open(path)).get(field) or []
    return rows


def finish():
    if not os.path.exists(STATE):
        sys.exit('Nothing was started.')
    state = json.load(open(STATE))
    folder = state['folder']
    problems = []
    try:
        tally = json.load(open(os.path.join(folder, 'status.json')))
    except OSError:
        sys.exit('Not uploaded: the pull in Chrome has not finished (no status.json). Wait for window.__rb.finished.')
    for kind, t in tally.items():
        # A breakdown's rank is ATP's current one. If it disagrees with this week's directory, ATP has not caught up.
        print(f"{kind}: {t['fetched']} fetched, {t['mismatch']} with a different rank")
        if t['mismatch'] > max(3, t['fetched'] * 0.02):
            problems.append(f'{kind}: breakdowns do not match the {state["listDate"]} ranking yet; try again later')
    for kind in ('singles', 'doubles'):
        directory = load(folder, f'dir-{kind}.json', 'players')
        covered = {r['id'] for r in load(folder, f'bd-{kind}-*.json', 'items')} | {r['id'] for r in load(folder, f'bd-{kind}-*.json', 'carry')}
        if not directory:
            problems.append(f'{kind}: no directory was collected')
            continue
        wanted = {p['id'] for p in directory}
        missing = len(wanted - covered)
        ranks = {name_key(p['slug'].replace('-', ' ')): p['rank'] for p in directory}
        seen = [(ranks[n], r) for n, r in state['sample'][kind] if n in ranks]
        same = sum(a == b for a, b in seen)
        print(f'{kind}: {len(wanted)} players, {len(covered & wanted)} covered, {missing} missing; rank check {same}/{len(seen)}')
        if missing > max(5, len(wanted) * 0.01):
            problems.append(f'{kind}: {missing} players missing')
        if len(seen) < 20 or same < len(seen) * 0.9:
            problems.append(f'{kind}: ATP is not showing the {state["listDate"]} ranking; try again later')
    if state.get('limit'):
        print(f"Test run (--limit {state['limit']}): not uploading.")
        stop_receiver(state)
        return
    if problems:
        sys.exit('Not uploaded. ' + '; '.join(problems) + '. The receiver is still running; rerun the line in Chrome, or start again.')
    env = dict(os.environ, RANK_INGEST_KEY=key())
    subprocess.run([sys.executable, '-I', os.path.join(HERE, 'upload.py'), folder, '--base', state['base']], env=env, check=True)
    stop_receiver(state)
    plan = get(state['base'], '/api/rank-breakdowns')
    os.remove(STATE)
    print(f"Done. Stored for {plan['listDate']}: {'complete' if plan['done'] else 'INCOMPLETE, check the server'}")


if __name__ == '__main__':
    {'start': start, 'finish': finish}.get(sys.argv[1] if len(sys.argv) > 1 else '', lambda: sys.exit(__doc__))()
