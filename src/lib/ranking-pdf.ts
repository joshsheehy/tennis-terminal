/**
 * Reads the official ATP ranking lists that ProTennisLive publishes as PDFs
 * (posting/ramr/singles_entry_numerical.pdf and doubles_entry_alpha.pdf). Only the current list of each is
 * ever online.
 */
import type { PositionedText } from './draw-alternates';
import type { RankedPlayer } from './after-alts';

/**
 * The numbers printed after each name, in the PDF's column order.
 *   singles: total, Grand Slam, Masters 1000, other, tournaments played, points dropping, next best
 *   doubles: total, tournaments played, points dropping, next best
 * "Points dropping" is what leaves the total at the next Monday's update; "next best" is the best result
 * that is not currently counting, which replaces part of it.
 */
export type RankStats = number[];
export const STAT_COLUMNS = {
  singles: ['total', 'grandSlam', 'masters', 'other', 'played', 'dropping', 'nextBest'],
  doubles: ['total', 'played', 'dropping', 'nextBest'],
} as const;

export type RankingList = {
  kind: 'singles' | 'doubles';
  listDate: string;
  players: RankedPlayer[];
  /** One entry per player, same order as `players`. */
  stats: RankStats[];
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function rowsOf(items: PositionedText[]): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedText[][] = [];
  for (const item of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - item.y) <= 2) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) =>
    row
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str.trim())
      .filter(Boolean)
      .join(' ')
  );
}

export function parseRankingPages(pages: PositionedText[][]): RankingList | null {
  let listDate: string | null = null;
  let kind: RankingList['kind'] | null = null;
  const players: RankedPlayer[] = [];
  const stats: RankStats[] = [];
  for (const items of pages) {
    for (const row of rowsOf(items)) {
      // The page footer names the list: "Rankings/ Alphabetical Order/ Complete/ Doubles".
      const title = row.match(/Rankings\s*\/[^/]*Order\s*\/\s*Complete\s*\/\s*(Singles|Doubles)/i);
      if (title) kind = title[1].toLowerCase() as RankingList['kind'];
      const date = row.match(/Rankings Date:\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i);
      if (date) {
        const month = MONTHS.indexOf(date[1].toLowerCase()) + 1;
        if (month) listDate = `${date[3]}-${String(month).padStart(2, '0')}-${date[2].padStart(2, '0')}`;
        continue;
      }
      // "2312 T Holder, Carl (GBR) 1 0 0 …" — ties print as "T" or "1T"; the country is blank for neutral athletes.
      const m = row.match(/^(\d{1,4})(?:\s*T)?\s+([^,\d][^,]*?),\s*(.*?)\s*(?:\(([A-Z]{3})\))?\s+([\d,]+(?:\s+[\d,]+){3,})$/);
      if (m) {
        players.push([Number(m[1]), m[2].trim(), m[3].trim(), m[4] ?? '']);
        stats.push(m[5].split(/\s+/).map((n) => Number(n.replace(/,/g, ''))));
      }
    }
  }
  return kind && listDate && players.length ? { kind, listDate, players, stats } : null;
}

export async function extractRankingList(buffer: Buffer): Promise<RankingList | null> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
    getDocument: (opts: Record<string, unknown>) => {
      promise: Promise<{
        numPages: number;
        getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: Array<{ str?: string; transform?: number[] }> }> }>;
        destroy: () => Promise<void>;
      }>;
    };
  };
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true, useSystemFonts: true }).promise;
  const pages: PositionedText[][] = [];
  try {
    for (let p = 1; p <= doc.numPages; p += 1) {
      const content = await (await doc.getPage(p)).getTextContent();
      pages.push(
        content.items
          .filter((i) => typeof i.str === 'string' && i.str.trim() && i.transform)
          .map((i) => ({ str: i.str as string, x: (i.transform as number[])[4], y: (i.transform as number[])[5] }))
      );
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }
  return parseRankingPages(pages);
}
