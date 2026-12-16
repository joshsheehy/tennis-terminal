// Weekly pull of every ranked player's ranking breakdown from atptour.com.
//
// atptour.com refuses servers (403), so this runs inside a real Chrome tab that is open on any atptour.com page,
// started by pasting it into that tab's console (or by Claude through the Chrome extension). Nothing is sent to
// ATP beyond the page's own requests; results go to a small receiver on 127.0.0.1:8765 (see receiver.py), and
// upload.py sends them to TennisCuts afterwards.
//
// Normally started by `weekly.py start`, which serves this file (with its settings on top) from the receiver
// and prints the one line to run in the tab. window.__rb shows progress: phase, done / total, carried, errors.
// Players listed in cfg.skip kept the same numbers as last week: they are not fetched, only carried forward.
//
// Per player: /en/-/www/rank/breakdown/<id>/<sgl|dbl>/roll  (what the Rankings Breakdown page itself loads).
(() => {
  const cfg = Object.assign({ listDate: null, token: null, receiver: 'http://127.0.0.1:8791', workers: 3, pauseMs: 200, chunk: 250, skip: {} }, window.__RB_CFG || {});
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cfg.listDate || '')) throw new Error('set window.__RB_CFG.listDate = "YYYY-MM-DD" first');
  const st = (window.__rb = { phase: 'directory', done: 0, total: 0, carried: 0, sent: 0, errors: [], rankMismatch: 0, byKind: {}, aborted: false, finished: false });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const post = async (name, body) => {
    const r = await fetch(`${cfg.receiver}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`receiver ${r.status}`);
  };

  // One request per tour lists everyone with their ATP id; each player appears twice (desktop + mobile rows).
  async function directory(kind) {
    const r = await fetch(`/en/rankings/${kind}?rankRange=1-5000&dateWeek=${cfg.listDate}`, { credentials: 'include' });
    if (!r.ok) throw new Error(`directory ${kind}: HTTP ${r.status}`);
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const seen = new Map();
    for (const tr of doc.querySelectorAll('table tbody tr')) {
      const a = tr.querySelector('a[href*="/overview"]');
      const m = a && a.getAttribute('href').match(/\/players\/([^/]+)\/([a-z0-9]{4})\/overview/i);
      if (!m) continue;
      const rank = parseInt(tr.innerText.trim().split(/\s+/)[0], 10);
      if (!Number.isInteger(rank) || seen.has(m[2].toUpperCase())) continue;
      seen.set(m[2].toUpperCase(), { id: m[2].toUpperCase(), slug: m[1], rank });
    }
    return [...seen.values()];
  }

  async function breakdown(id, t) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const r = await fetch(`/en/-/www/rank/breakdown/${id}/${t}/roll?v=1`, { credentials: 'include' });
      if (r.status === 403 || r.status === 429) {
        if (attempt === 3) { st.aborted = true; throw new Error(`HTTP ${r.status} — stop and let it cool down`); }
        await sleep(10000 * attempt);
        continue;
      }
      if (r.status === 404) return null; // no breakdown published for this player
      if (!r.ok) { await sleep(1500 * attempt); continue; }
      return r.json();
    }
    return undefined;
  }

  const day = (s) => (typeof s === 'string' ? s.slice(0, 10) : '');
  function compact(json) {
    const events = [];
    for (const sec of json.Breakdown || []) {
      const counts = /^non-countable/i.test(sec.EventClass || '') ? 0 : 1;
      for (const e of sec.Events || []) {
        events.push([String(e.EventId || ''), String(e.EventName || ''), day(e.EventDate), (e.HiRound && e.HiRound.ShortName) || '', typeof e.Points === 'number' ? e.Points : 0, day(e.PointsDropDate), counts, String(sec.EventType || '')]);
      }
    }
    return events;
  }

  (async () => {
    try {
      // Only talk to our own receiver: another program may own the port.
      const hello = await fetch(`${cfg.receiver}/hello`).then((r) => r.json()).catch(() => null);
      if (!hello || hello.receiver !== 'tenniscuts-rank-breakdowns' || !cfg.token || hello.token !== cfg.token) throw new Error('receiver on that port is not ours (token mismatch)');
      const dirs = { singles: await directory('singles'), doubles: await directory('doubles') };
      for (const kind of ['singles', 'doubles']) await post(`dir-${kind}`, { kind, listDate: cfg.listDate, players: dirs[kind] });
      // cfg.limit is for testing: the directories above are complete, only the pull is cut short.
      if (cfg.limit) for (const k of ['singles', 'doubles']) dirs[k] = dirs[k].slice(0, cfg.limit);
      const skip = { singles: new Set(cfg.skip.singles || []), doubles: new Set(cfg.skip.doubles || []) };
      st.total = ['singles', 'doubles'].reduce((n, k) => n + dirs[k].filter((p) => !skip[k].has(p.id)).length, 0);
      st.phase = 'breakdowns';
      for (const kind of ['singles', 'doubles']) {
        const t = kind === 'singles' ? 'sgl' : 'dbl';
        const queue = dirs[kind].filter((p) => !skip[kind].has(p.id));
        const carry = dirs[kind].filter((p) => skip[kind].has(p.id)).map((p) => ({ id: p.id, rank: p.rank }));
        if (carry.length) await post(`bd-${kind}-000`, { kind, listDate: cfg.listDate, carry });
        st.carried += carry.length;
        const pending = [];
        let n = 0;
        const tally = (st.byKind[kind] = { fetched: 0, mismatch: 0 });
        const flush = async (force) => {
          while (pending.length >= cfg.chunk || (force && pending.length)) {
            n += 1;
            await post(`bd-${kind}-${String(n).padStart(3, '0')}`, { kind, listDate: cfg.listDate, items: pending.splice(0, cfg.chunk) });
            st.sent += 1;
          }
        };
        const worker = async () => {
          while (queue.length && !st.aborted) {
            const p = queue.shift();
            try {
              const j = await breakdown(p.id, t);
              if (j === undefined) st.errors.push(`${p.id}/${t}: failed`);
              else if (j) {
                tally.fetched += 1;
                if (typeof j.Rank === 'number' && j.Rank !== p.rank) {
                  st.rankMismatch += 1;
                  tally.mismatch += 1;
                }
                pending.push({ id: p.id, rank: typeof j.Rank === 'number' ? j.Rank : p.rank, points: typeof j.Points === 'number' ? j.Points : null, events: compact(j) });
              }
            } catch (e) {
              st.errors.push(`${p.id}/${t}: ${e.message}`);
            }
            st.done += 1;
            if (pending.length >= cfg.chunk) await flush(false);
            await sleep(cfg.pauseMs);
          }
        };
        await Promise.all(Array.from({ length: cfg.workers }, worker));
        await flush(true);
        if (st.aborted) break;
      }
      st.phase = st.aborted ? 'aborted' : 'done';
      // weekly.py finish reads this: breakdowns are ATP's current week, whatever week the directory was asked for.
      if (!st.aborted) await post('status', st.byKind);
    } catch (e) {
      st.errors.push(String(e.message || e));
      st.phase = 'failed';
    }
    st.finished = true;
  })();
})();
