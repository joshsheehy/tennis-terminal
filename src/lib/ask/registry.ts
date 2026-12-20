// The tools the AI may call. One list, used by the chat endpoint (and any other front end), so the
// description, the input check and the code that runs can never drift apart.

import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { cutsByLevel, searchTournaments, tournamentCuts } from './lookup';
import { primeProfile } from './live-profile';
import { entryCheck, myProfile } from './planner';
import { playerProfile } from './player-lookup';

const EVENT = z.enum(['singles', 'doubles']);
const DRAW = z.enum(['main', 'qualifying']);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

const PLAYER = z.string().optional().describe("Leave out. Only the owner's own profile is loaded.");
const FOCUS = z.enum(['balanced', 'singles', 'doubles']).optional().describe('Which ranking matters more. Default balanced (weights each point by how much it moves that ranking).');
const LEVELS = z.array(z.string()).optional().describe('Levels to consider, e.g. ["Challenger"]. Default: Challengers (plus ATP tour events only for players near direct-entry range).');
const SHOW_TABLE = z
  .boolean()
  .optional()
  .describe('The screen draws a table from this lookup. Set false when the player asked something narrow that a sentence or two answers, or the same table is already in this chat.');
const FILTERS = {
  surfaces: z.array(z.string()).optional().describe('Only these surfaces, e.g. ["Hard","Clay"]'),
  include_countries: z.array(z.string()).optional().describe('Only these countries, e.g. ["United States","Mexico"]'),
  exclude_countries: z.array(z.string()).optional().describe('Skip these countries'),
  max_distance_from_home_km: z.number().positive().optional().describe('Skip events farther than this from home'),
  home: z.object({ lat: z.number(), lon: z.number(), label: z.string().optional() }).optional().describe('Home base; default is the saved profile'),
  partner_rank: z.number().int().positive().optional().describe("Doubles partner's BEST ranking, singles or doubles; default: the saved partner"),
};

export type AskTool = {
  name: string;
  description: string;
  schema: z.ZodType<Record<string, unknown>>;
  run: (input: never) => Promise<unknown>;
};

const def = <S extends z.ZodType<Record<string, unknown>>>(
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>) => Promise<unknown>
): AskTool => ({ name, description, schema, run: run as AskTool['run'] });

export const ASK_TOOLS: AskTool[] = [
  def(
    'search_tournaments',
    'Find tournaments by name or city. Returns slugs (needed by tournament_cuts), levels and dates per season.',
    z.object({ query: z.string().min(2).describe('Tournament name or city, e.g. "Houston" or "Monte Carlo"') }),
    ({ query }) => searchTournaments(query)
  ),
  def(
    'tournament_cuts',
    'Every season on record for one tournament: level, surface, dates, and per draw the headline cut (same number the site shows), direct-acceptance and after-alternates numbers, ALT/LL counts, byes, definition and source PDF. Actual cuts only, no predictions.',
    z.object({ slug: z.string().describe('Slug from search_tournaments') }),
    ({ slug }) => tournamentCuts(slug)
  ),
  def(
    'cuts_by_level',
    'All cuts for one season, level(s) and draw: every event sorted toughest (lowest number) to easiest (highest number), plus toughest, easiest, median and coverage counts. Use for questions like "lowest ATP 250 qualifying cut in 2025" or "typical Challenger 75 main-draw cut on clay".',
    z.object({
      year: z.number().int().describe('Season, e.g. 2025'),
      levels: z
        .array(z.string())
        .min(1)
        .describe('Levels: "ATP 250", "ATP 500", "ATP 1000", "Grand Slam", "Grand Slam Qualifying", "Challenger" (all tiers) or "Challenger 50/75/100/125/175", "ITF" or "ITF M15"/"ITF M25"'),
      event: EVENT,
      draw: DRAW,
      surface: z.string().optional().describe('Optional: "Clay", "Grass", "Hard" (matches Indoor Hard too), "Indoor Hard"'),
    }),
    (a) => cutsByLevel(a)
  ),
  def(
    'my_profile',
    "The player's current ATP singles and doubles ranking and points, every result that counts with its drop date, what expires each month (and the ranking if no new results came in), and how many events players at the same ranking play per year (2025 benchmark).",
    z.object({ player: PLAYER, show_table: SHOW_TABLE }),
    (a) => myProfile(a)
  ),
  def(
    'player_profile',
    "What a NAMED player is defending, found by name in the weekly ATP lists: singles and doubles ranking and points, every result that counts with its drop date, and what expires each month (and the ranking if no new results came in). If the name is ambiguous it returns candidates: ask which one, then call again with their atp_id. Use this whenever the player gives a name.",
    z.object({
      name: z.string().min(2).describe('The player name as typed, e.g. "Sheehy" or "Joshua Sheehy"'),
      atp_id: z.string().regex(/^[A-Za-z0-9]{3,6}$/).optional().describe('ATP id from an earlier candidates list, to pick one of several players'),
      show_table: SHOW_TABLE,
    }),
    (a) => playerProfile(a)
  ),
  def(
    'entry_check',
    "One call for a whole date window: every event with level, surface, deadlines, the last five seasons' real cuts (singles main, qualifying, doubles), and for the player how many of those seasons the ranking would have got in (made out of of, with each season's cut), plus whether it would have made the latest cut. Pass singles_rank / doubles_rank / partner_rank to ask about any rankings; omit them to use the saved profile. Also the tool for calendar and deadline questions, and for the question what would I have got into this year (use from = Jan 1 and to = today: events already played are judged against their real cut). Unpublished weeks are projected from last season and marked. When the player names one event, pass tournament. Each doubles result has partner_needed: how highly ranked a partner would have had to be for the main draw and, at ATP 500s, for doubles qualifying.",
    z.object({
      singles_rank: z.number().int().positive().optional().describe('Singles ranking to check; omit to use the saved profile'),
      doubles_rank: z.number().int().positive().optional().describe('Doubles ranking to check; omit to use the saved profile'),
      sort: z.enum(['date', 'value', 'deadline']).optional().describe('date (default), value = most expected points first (ignores travel), or deadline = soonest entry deadline first (events whose deadlines have all passed are left out)'),
      show: z
        .enum(['all', 'singles_main_draw', 'singles_qualifying_or_better', 'doubles_in'])
        .optional()
        .describe('Narrow the list to what the player asked for: only events whose singles main draw the ranking makes, singles main or qualifying, or doubles entry. Default all.'),
      top: z.number().int().min(1).max(150).optional().describe('Most events to return, default 80'),
      tournament: z.string().min(2).optional().describe('ONE tournament by name or city, e.g. "Dallas Open". ALWAYS use this when the player names an event: it searches every level over the next year and returns only that event. Leave from/to and levels out.'),
      show_table: SHOW_TABLE,
      player: PLAYER,
      focus: FOCUS,
      levels: LEVELS,
      ...FILTERS,
      from: DATE.optional().describe('First date, default today'),
      to: DATE.optional().describe('Last date, default 12 weeks after from'),
    }),
    (a) => entryCheck(a)
  ),
];

// Two audiences (see access.ts). The owner has a saved ranking profile; everyone else does not, so for them
// my_profile does not exist and entry_check works only on the rankings they type. This is enforced in runTool
// as well as by what is offered, and the typed-ranking path of entry_check never reads the saved profile.
export type Audience = 'owner' | 'public';
const PUBLIC_TOOLS = new Set(['search_tournaments', 'tournament_cuts', 'cuts_by_level', 'player_profile', 'entry_check']);
const PUBLIC_ENTRY_CHECK =
  "One call for a whole date window: every event with level, surface, deadlines, the last five seasons' real cuts (singles main, qualifying, doubles), and how many of those seasons the given rankings would have got in (made out of of, with each season's cut), plus whether they would have made the latest cut. You MUST pass the player's own singles_rank and/or doubles_rank (and partner_rank for doubles): ask the player for them first, nobody's rankings are saved. When the player names one event, pass tournament. Each doubles result has partner_needed: how highly ranked a partner would have had to be for the main draw and, at ATP 500s, for doubles qualifying. Also the tool for calendar and deadline questions, and for what would I have got into this year (use from = Jan 1 and to = today). Unpublished weeks are projected from last season and marked.";

const toolsFor = (audience: Audience) => (audience === 'owner' ? ASK_TOOLS : ASK_TOOLS.filter((t) => PUBLIC_TOOLS.has(t.name)));

/** Tool definitions in the shape the Messages API wants. */
export function toolDefinitions(audience: Audience = 'owner'): Anthropic.Tool[] {
  return toolsFor(audience).map((t) => {
    const { $schema: _ignored, ...input_schema } = z.toJSONSchema(t.schema) as Record<string, unknown>;
    void _ignored;
    let description = t.description;
    if (audience === 'public' && t.name === 'entry_check') {
      description = PUBLIC_ENTRY_CHECK;
      // The field help text talks about a saved profile; for everyone else there is none.
      const props = { ...((input_schema.properties ?? {}) as Record<string, Record<string, unknown>>) };
      delete props.player;
      delete props.home;
      delete props.max_distance_from_home_km;
      props.singles_rank = { ...props.singles_rank, description: "The player's singles ranking (ask them)" };
      props.doubles_rank = { ...props.doubles_rank, description: "The player's doubles ranking (ask them)" };
      props.partner_rank = { ...props.partner_rank, description: "Doubles partner's BEST ranking, singles or doubles (ask the player)" };
      input_schema.properties = props;
    }
    return { name: t.name, description, input_schema: input_schema as Anthropic.Tool.InputSchema };
  });
}

const USES_PROFILE = new Set(['my_profile', 'entry_check']);

/** Run one tool call the model asked for. Input is checked first; failures come back as text the model can read. */
export async function runTool(name: string, rawInput: unknown, audience: Audience = 'owner'): Promise<{ ok: boolean; text: string }> {
  const tool = toolsFor(audience).find((t) => t.name === name);
  if (!tool) {
    return { ok: false, text: ASK_TOOLS.some((t) => t.name === name) ? `Error: "${name}" is not available for this account (no profile is saved). Ask the player for their rankings instead.` : `Error: there is no tool called "${name}".` };
  }
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { ok: false, text: `Error: bad input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}` };
  }
  if (audience === 'public' && name === 'entry_check') {
    const a = parsed.data as { singles_rank?: number; doubles_rank?: number };
    if (a.singles_rank == null && a.doubles_rank == null) {
      return { ok: false, text: "Error: ask the player for their singles ranking and/or doubles ranking first (nothing is saved for them), then call entry_check with singles_rank / doubles_rank." };
    }
  }
  try {
    if (audience === 'owner' && USES_PROFILE.has(name)) await primeProfile();
    return { ok: true, text: JSON.stringify(await tool.run(parsed.data as never)) };
  } catch (e) {
    return { ok: false, text: `Error: ${e instanceof Error ? e.message : String(e)}` };
  }
}
