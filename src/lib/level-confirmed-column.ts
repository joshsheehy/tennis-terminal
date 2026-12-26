import { pool } from './db';

// The day a level was last seen on ATP's live calendar (see live-levels.ts). Importers call this before
// any query that reads the column.
let columnReady: Promise<unknown> | null = null;
export function ensureLevelConfirmedColumn() {
  columnReady ??= pool
    .query('alter table tournament_editions add column if not exists level_confirmed_on date')
    .catch((error) => {
      columnReady = null;
      throw error;
    });
  return columnReady;
}
