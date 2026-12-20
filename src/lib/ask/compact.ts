// What the AI reads is not what the cards draw. entry_check returns every season of every event several times over;
// this keeps each fact once, in short form, so long windows fit and cost far less. Always returns valid JSON.

type Season = { year: number; cut: number; got_in: boolean };
type Rec = { made: number; of: number; seasons: Season[] } | null | undefined;
type Obj = Record<string, unknown>;

const record = (r: Rec) => (r ? `${r.made} of ${r.of} (${r.seasons.map((s) => `${s.year} cut ${s.cut} ${s.got_in ? 'in' : 'out'}`).join(', ')})` : null);

type Need = { cut: number; partner_must_be_ranked: number | null } | null;
type Partners = { by_season: { year: number; main: Need; qualifying: Need }[] };

// "2026 main cut 107: no partner possible; qualifying cut 210: partner 13 or better"
const needText = (label: string, n: Need) => (n ? `${label} cut ${n.cut}: ${n.partner_must_be_ranked == null ? 'no partner possible' : `partner ${n.partner_must_be_ranked} or better`}` : null);
const partners = (p: Partners) => p.by_season.slice(0, 3).map((s) => `${s.year} ${[needText('main', s.main), needText('qualifying', s.qualifying)].filter(Boolean).join('; ')}`);

function compactEvent(e: Obj): Obj {
  const s = e.singles as Obj | null | undefined;
  const d = e.doubles as Obj | null | undefined;
  const next = e.next_deadline as Obj | null | undefined;
  return {
    week_of: e.week_of,
    name: e.name,
    country: e.country,
    level: e.level,
    surface: e.surface,
    ...(e.calendar === 'published' ? {} : { calendar: e.calendar }),
    ...(s ? { singles_main: record(s.main_draw_record as Rec), singles_main_or_qualifying: record(s.main_or_qualifying_record as Rec), singles_latest: s.against_latest_cut } : {}),
    ...(d ? { doubles_main: record(d.entry_record as Rec), ...(d.main_or_qualifying_record ? { doubles_main_or_qualifying: record(d.main_or_qualifying_record as Rec) } : {}), doubles_latest: d.against_latest_cut, doubles_team_ranking: d.team_ranking, ...(d.partner_needed ? { partner_needed: partners(d.partner_needed as Partners) } : {}) } : {}),
    ...(next ? { closes: `${String(next.draw)} ${String(next.date)} (${String(next.days_left)} days)` } : {}),
    url: e.page_url,
  };
}

const HOW_TO_READ =
  'Each record reads "made of seasons (season, that season\'s real cut, whether this ranking was in or out)". Lower cut number = harder to get in. Doubles cuts and doubles_team_ranking are the two players\' best rankings added together. ATP 500s also have a doubles qualifying draw with its own cut. partner_needed lists, per season, how highly ranked a partner had to be for each doubles draw. summary holds totals counted for you across every event looked up: quote those, never count events yourself. For deadlines use only summary.closing_next, naming the events listed there with each date. No percentages, no predictions.';

/** The text handed to the model for one tool result, at most maxChars long for event lists. */
export function forModel(tool: string, resultText: string, maxChars: number): string {
  if (tool !== 'entry_check') return resultText;
  let data: Obj;
  try {
    data = JSON.parse(resultText) as Obj;
  } catch {
    return resultText;
  }
  if (!Array.isArray(data.events) || data.events.length === 0) return resultText;
  const events = (data.events as Obj[]).map(compactEvent);
  const out: Obj = { ...data, how_to_read: HOW_TO_READ, events };
  let text = JSON.stringify(out);
  let keep = events.length;
  while (text.length > maxChars && keep > 1) {
    keep = Math.max(1, Math.floor(keep * Math.min(0.9, maxChars / text.length)));
    out.events = events.slice(0, keep);
    out.truncated = `only the first ${keep} of ${events.length} events are listed here; narrow the dates or levels to see the rest`;
    text = JSON.stringify(out);
  }
  return text;
}
