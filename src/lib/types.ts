export type ScheduleRow = {
  edition_id: string;
  tournament_id: string;
  slug: string;
  name: string;
  city: string;
  country: string | null;
  year: number;
  week: number | null;
  start_date: string;
  end_date: string | null;
  level: string;
  surface: string;
  indoor: boolean | null;
  source: string;
  // Present on the tournament detail query; used to recover the ProTennisLive
  // code for tournaments discovered from the calendar (not in the static
  // catalogue). Optional because the schedule query doesn't select it.
  source_url?: string | null;
  status: string;
  // Tournament coordinates, selected by getEditionsWithCutoffsByIds (the
  // itinerary uses them to find each stop's nearest airport).
  latitude?: number | null;
  longitude?: number | null;
};

export type CutoffSnapshot = {
  id: string;
  tournament_edition_id: string;
  event_type: 'singles' | 'doubles';
  draw_type: 'main' | 'qualifying';
  source_type: string;
  last_direct_acceptance_rank: number | null;
  last_direct_acceptance_player_name: string | null;
  last_alternate_rank: number | null;
  after_alt_rank?: number | null;
  last_alternate_player_name: string | null;
  challenger_doubles_advanced_cut_rank: number | null;
  challenger_doubles_advanced_team_name: string | null;
  challenger_doubles_onsite_cut_rank: number | null;
  challenger_doubles_onsite_team_name: string | null;
  parsed_at: string | null;
  parser_version: string | null;
  source_notes: string | null;
  alternate_entries_count: number;
  lucky_loser_count: number;
  // Byes in the qualifying draw (ITF only). On the singles-qualifying row.
  qualifying_byes_count?: number | null;
  // Empty draw slots the sheet reported in its Last Direct Acceptance box ("Byes (N)"). Any draw.
  byes_count?: number | null;
  // An alternate who got in has no singles ranking, so the cut after alts is "unranked".
  alt_unranked?: boolean | null;
  // Best and lowest ranking among alternates who got in (singles ranking, or combined ranking for doubles).
  alt_best_rank?: number | null;
  alt_lowest_rank?: number | null;
  created_at?: string;
  updated_at?: string;
};

export type CheckerStatus =
  | 'Direct Acceptance'
  | 'Via Alternate Spot'
  | 'Out'
  | 'No cutoff data';

export type CheckerResult = {
  label: string;
  status: CheckerStatus;
};
