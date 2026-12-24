import { describe, it, expect } from 'vitest';
import { extractChallengerDoublesCuts, isSeededPlayerRow, isSeededTeamRow, layoutItemsToText, looksLikePlayerEntry, parseOfficialPdfCutoffText, countDrawByes, isRealDrawSheet } from './cutoff-pdf-parser';


// pdf.js text item shape: transform[4]=x, transform[5]=y (y grows upward).
function item(str: string, x: number, y: number, width: number) {
  return { str, transform: [1, 0, 0, 1, x, y], width };
}

describe('layoutItemsToText', () => {
  it('keeps a label and the value below it adjacent (draw-sheet bottom box)', () => {
    // Mimics a Challenger draw sheet: a two-column bottom area where the
    // "LAST DIRECT ACCEPTANCE" label (left) shares a row with prize money
    // (right), and the value sits on the row directly below the label.
    const items = [
      // top row (higher y)
      item('LAST DIRECT ACCEPTANCE', 50, 100, 120),
      item('QUARTER-FINALIST', 300, 100, 80),
      item('€ 1,030', 400, 100, 30),
      // value row (lower y, same left column)
      item('Matusevich,', 50, 90, 55),
      item('Anton', 107, 90, 25),
      item('431', 220, 90, 15),
    ];

    const text = layoutItemsToText(items);
    const lines = text.split('\n');

    // The label and the value must end up close together, not scrambled apart.
    const labelIdx = lines.findIndex((l) => /LAST DIRECT ACCEPTANCE/.test(l));
    const valueIdx = lines.findIndex((l) => /Matusevich/.test(l));
    expect(labelIdx).toBeGreaterThanOrEqual(0);
    expect(valueIdx).toBeGreaterThan(labelIdx);
    expect(valueIdx - labelIdx).toBeLessThanOrEqual(4);
  });

  it('lets the parser recover the cut rank from reconstructed layout text', () => {
    const items = [
      item('SEEDED PLAYERS', 50, 120, 80),
      item('LAST DIRECT ACCEPTANCE', 50, 100, 120),
      item('QUARTER-FINALIST', 300, 100, 80),
      item('€ 1,030', 400, 100, 30),
      item('Matusevich,', 50, 90, 55),
      item('Anton', 107, 90, 25),
      item('431', 220, 90, 15),
      item('ALTERNATES/LUCKY LOSERS', 50, 80, 130),
    ];

    const text = layoutItemsToText(items);
    const parsed = parseOfficialPdfCutoffText(text);

    expect(parsed.last_direct_acceptance_rank).toBe(431);
    expect(parsed.last_direct_acceptance_name).toMatch(/Matusevich/);
  });
});

describe('byes and alternates in the Last Direct Acceptance box', () => {
  // Text taken from the real Brazzaville 2026 draw sheets (protennislive posting 2961).
  it('reports "Byes (10)" as open slots, not as a cut of 10 (qualifying sheet)', () => {
    const text = ['Qualifying Round 1', 'Last Direct Acceptance', 'Byes (10)', 'ATP Supervisor', 'Paulo Cardoso'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
    expect(parsed.last_direct_acceptance_name).toBeNull();
    expect(parsed.byes_count).toBe(10);
  });

  it('keeps the real doubles advance cut and reads the on-site byes separately', () => {
    const text = ['Last Direct Acceptance', 'Adv. 2949 / On-site Byes (2)', 'ATP Supervisor'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
    expect(parsed.challenger_doubles_advanced_cut_rank).toBe(2949);
    expect(parsed.challenger_doubles_onsite_cut_rank).toBeNull();
    expect(parsed.byes_count).toBe(2);
  });

  it('does not turn "On-site Byes (3)" into a cut of 3 (the Temuco doubles bug)', () => {
    const text = ['Last Direct Acceptance', 'Adv. 1184 / On-site Byes (3)', 'ATP Supervisor'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
    expect(parsed.byes_count).toBe(3);
  });

  it('reads "BYE x2" and "Byes (x2)" as two open slots, not a cut (Playford 2026 qualifying, Noumea 2023)', () => {
    for (const box of ['BYE x2', 'BYE x2ATP SUPERVISOR', 'Byes (x2)', 'Byes ( x 2 )']) {
      const parsed = parseOfficialPdfCutoffText(['Last Direct Acceptance', box, 'ATP Supervisor', 'John Blom'].join('\n'));
      expect(parsed.last_direct_acceptance_rank, box).toBeNull();
      expect(parsed.byes_count, box).toBe(2);
    }
  });

  it('handles the label and Byes on one line, and a single bye', () => {
    const parsed = parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE Byes (1) ATP SUPERVISOR');
    expect(parsed.last_direct_acceptance_rank).toBeNull();
    expect(parsed.byes_count).toBe(1);
  });

  it('does not treat "Alt. (3)" as a player with rank 3 (the Brazzaville main-draw bug)', () => {
    const text = ['Last Direct Acceptance', 'Alt. (3)', 'ATP Supervisor'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
    expect(parsed.byes_count).toBeNull();
  });

  it('ignores per-slot "Bye" rows in the bracket, which have no count', () => {
    const text = ['2Bye', '3WCBOLANGI, BienvenueCOD', '6Bye', 'Last Direct Acceptance', 'Matusevich, Anton - 431', 'ATP Supervisor'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.byes_count).toBeNull();
    expect(parsed.last_direct_acceptance_rank).toBe(431);
  });

  it('still parses an ordinary cut and reports no byes', () => {
    const parsed = parseOfficialPdfCutoffText(['Last Direct Acceptance', 'Matusevich, Anton - 431', 'ATP Supervisor'].join('\n'));
    expect(parsed.last_direct_acceptance_rank).toBe(431);
    expect(parsed.byes_count).toBeNull();
  });
});

describe('doubles sheets that print only the ranking', () => {
  // Real boxes from the 2023 Indian Wells and Madrid doubles sheets.
  it('reads a bare ranking glued to the supervisor line', () => {
    const indianWells = parseOfficialPdfCutoffText(['CABAL, Juan Sebastian / FARAH, Robert', 'www.ATPTour.com', 'LAST DIRECT ACCEPTANCE: 69ATP SUPERVISOR(S)', 'ALTERNATESRETIREMENTS/WALKOVERS'].join('\n'));
    expect(indianWells.last_direct_acceptance_rank).toBe(69);
    expect(indianWells.last_direct_acceptance_name).toBeNull();
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE: 86ATP SUPERVISOR(S)').last_direct_acceptance_rank).toBe(86);
  });

  it('reads a bare ranking that is alone on the label line', () => {
    expect(parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCE: 69', '$33,460', 'MEKTIC, Nikola / PAVIC, Mate'].join('\n')).last_direct_acceptance_rank).toBe(69);
  });

  it('does not read a year, a tiny number, or a number that is only the start of other text', () => {
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE: 2023ATP SUPERVISOR(S)').last_direct_acceptance_rank).toBeNull();
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE: 2ATP SUPERVISOR(S)').last_direct_acceptance_rank).toBeNull();
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE: 69 players were seeded').last_direct_acceptance_rank).toBeNull();
  });

  it('still prefers a name and ranking when one is there', () => {
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE: Matusevich, Anton - 431ATP SUPERVISOR').last_direct_acceptance_rank).toBe(431);
  });
});

describe('byes in the 2022-23 layouts', () => {
  // Every case is a real box from an archived sheet.
  it('reads a count glued after the label (Francavilla 2022, Helsinki 2023)', () => {
    expect(parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCEByes (6)', 'PINNINGTON JONES, JackCLAVERIE, Lorenzo'].join('\n')).byes_count).toBe(6);
    expect(parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCEBye (3)', 'YEVSEYEV, DenisSAKELLARIDIS, Stefanos'].join('\n')).byes_count).toBe(3);
  });

  it('reads a count on the line before the label (Salvador 2022, Tunis 2022)', () => {
    expect(parseOfficialPdfCutoffText(['www.ATPTour.com', 'Byes (8)CHALLENGER SUPERVISOR', 'Jorge Mandl', 'LAST DIRECT ACCEPTANCE'].join('\n')).byes_count).toBe(8);
    expect(parseOfficialPdfCutoffText(['www.ATPTour.com', 'BYE (3)CHALLENGER SUPERVISOR', 'Mohamed Chahir Fitouhi', 'LAST DIRECT ACCEPTANCE'].join('\n')).byes_count).toBe(3);
  });

  it('still reads the count on the next line and on the label line (Bendigo, Lima doubles)', () => {
    expect(parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCE:', 'Bye (4)CHALLENGER SUPERVISORAhmed Abdel-Azim', 'WITHDRAWALS'].join('\n')).byes_count).toBe(4);
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCE: BYE (3)CHALLENGER SUPERVISORRafael Schneider').byes_count).toBe(3);
  });

  it('does not invent a count from a bare "Bye" (Concepcion 2022) or a stray Bye line', () => {
    expect(parseOfficialPdfCutoffText('LAST DIRECT ACCEPTANCEByeCHALLENGER SUPERVISOR(S)Jaime Chavez').byes_count).toBeNull();
    expect(parseOfficialPdfCutoffText(['Bye (9)', 'ERREY, Cooper', 'LAST DIRECT ACCEPTANCECHALLENGER SUPERVISOR(S)Ahmed Abdel-Azim'].join('\n')).byes_count).toBeNull();
  });

  it('never keeps a rank when the box says byes', () => {
    const parsed = parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCEByes (6)', 'Some Player - 431', 'ATP Supervisor'].join('\n'));
    expect(parsed.byes_count).toBe(6);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
  });
});

describe('older sheet layouts and lines that are not a cut', () => {
  // Lines below are copied from real 2022-23 draw sheets, taken from the web archive.
  it('reads the value printed just before the label (Rome 2022)', () => {
    const parsed = parseOfficialPdfCutoffText(
      ['CARRENO BUSTA, Pablo', 'G. Armstrong/C. Sanches/R. Herfel/C. Di DioATP SUPERVISORSGoffin, David - 47LAST DIRECT ACCEPTANCE:', 'THIRD ROUND€ 72,865', 'SECOND ROUND', '8'].join('\n')
    );
    expect(parsed.last_direct_acceptance_rank).toBe(47);
    expect(parsed.last_direct_acceptance_name).toBe('Goffin, David');
  });

  it('reads a value with no dash before the label (Monte-Carlo 2022)', () => {
    const parsed = parseOfficialPdfCutoffText(
      ['BASILASHVILI, Nikoloz', 'G.Armstrong/C. Sanches/C.MourierATP SUPERVISORSRinderknech, A  57LAST DIRECT ACCEPTANCE:', 'THIRD ROUND€ 72,865', 'SECOND ROUND', 'R. Bautista Agut (Right wrist)', '8'].join('\n')
    );
    expect(parsed.last_direct_acceptance_rank).toBe(57);
  });

  it('reads the Cincinnati 2022 line with the supervisors first', () => {
    const parsed = parseOfficialPdfCutoffText(
      ['8', '101619', 'Ali Nili, Roland HerfelATP SUPERVISORSBrandon Nakashima - 49LAST DIRECT ACCEPTANCE:', 'THIRD ROUND$84,510', 'SECOND ROUND'].join('\n')
    );
    expect(parsed.last_direct_acceptance_rank).toBe(49);
  });

  it('never reads the points table as a cut when the box is blank', () => {
    for (const text of [
      ['LAST DIRECT ACCEPTANCE', 'THIRD ROUND€ 72,865', 'SECOND ROUND', '8'].join('\n'),
      ['LAST DIRECT ACCEPTANCE', 'SECOND ROUND', 'R. Bautista Agut (Right wrist)', '8'].join('\n'),
      ['LAST DIRECT ACCEPTANCE', 'OPEN', '13'].join('\n'),
      ['LAST DIRECT ACCEPTANCE', 'THAILAND TENNIS TOUR 3'].join('\n'),
    ]) {
      expect(parseOfficialPdfCutoffText(text).last_direct_acceptance_rank).toBeNull();
    }
  });

  it('takes the ranking, not the alternate-list place, from "A.Fils 195 - Alt (4)" (Montpellier 2023)', () => {
    const stream = parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCE', 'www.ATPTour.com', 'A.Fils 195 - Alt (4)ATP SUPERVISOR(S)'].join('\n'));
    expect(stream.last_direct_acceptance_rank).toBe(195);
    expect(stream.last_direct_acceptance_name).toBe('A.Fils');
    const layout = parseOfficialPdfCutoffText(['LAST DIRECT ACCEPTANCE', 'A.Fils 195 - Alt', '(4)'].join('\n'));
    expect(layout.last_direct_acceptance_rank).toBe(195);
  });

  it('does not let the new rules disturb an ordinary sheet', () => {
    const parsed = parseOfficialPdfCutoffText(['ATP SUPERVISORS', 'Some Name', 'LAST DIRECT ACCEPTANCE', 'Matusevich, Anton - 431', 'ATP SUPERVISOR'].join('\n'));
    expect(parsed.last_direct_acceptance_rank).toBe(431);
  });
});

describe('parseOfficialPdfCutoffText', () => {
  it('counts [Alt] (square bracket) alternates — Glasgow doubles draw style', () => {
    const text = [
      'ALTERNATES/LUCKY LOSERS',
      'J. Kym / A. McHugh [Alt]',
      'A. Knaff / J. Mackinlay [Alt]',
      'WITHDRAWALS',
    ].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.alternate_entries_count).toBe(2);
  });

  it('counts (Alt) and [Alt] mixed notation in same draw', () => {
    const text = [
      'ALTERNATES/LUCKY LOSERS',
      'Smith / Jones (Alt)',
      'Brown / Davis [Alt]',
      'WITHDRAWALS',
    ].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.alternate_entries_count).toBe(2);
  });

  it('extracts both advanced and onsite doubles cuts from same-line format', () => {
    const text = [
      'LAST DIRECT ACCEPTANCE',
      'J. Kym / A. McHugh',
      'Advanced 978 / On-site 1040',
    ].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.challenger_doubles_advanced_cut_rank).toBe(978);
    expect(parsed.challenger_doubles_onsite_cut_rank).toBe(1040);
  });

  it('reads an inline cut value glued to trailing text (Gstaad doubles)', () => {
    const text = 'LAST DIRECT ACCEPTANCE: M.Bortolotti/M.Romios - 215ATP SUPERVISOR(S)Cedric Mourier';
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(215);
    expect(parsed.last_direct_acceptance_name).toMatch(/Bortolotti/);
  });

  it('reads an inline cut after AT DEADLINE / IN DRAW phrasing (Cordoba singles)', () => {
    const text =
      'LAST DIRECT ACCEPTANCE AT DEADLINE D.Schwartzman - 111 LAST DIRECT ACCEPTANCE IN DRAW D.Schwartzman - 111 ATP SUPERVISOR(S)';
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(111);
    expect(parsed.last_direct_acceptance_name).toMatch(/Schwartzman/);
  });

  it('reads a protected-ranking cut on the following line (Brisbane qualifying)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'Kuznetsov, Andrey - P319', 'ATP SUPERVISOR(S)'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(319);
    expect(parsed.last_direct_acceptance_name).toMatch(/Kuznetsov/);
  });

  it('rejects QUARTER-FINALIST draw-round heading as a player name (s-Hertogenbosch doubles)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'QUARTER-FINALIST', '2', 'ALTERNATES'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
  });

  it('rejects the label text captured as player name (Monte Carlo / Barcelona)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'LAST DIRECT ACCEPTANCE IN DRAW', '50', 'Cobolli, Flavio - 50'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_name).not.toMatch(/LAST DIRECT ACCEPTANCE/i);
  });

  it('strips leading seed number from player name (Tokyo draw sheet)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', '1 Fritz, Taylor - 12'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(12);
    expect(parsed.last_direct_acceptance_name).not.toMatch(/^1 /);
    expect(parsed.last_direct_acceptance_name).toMatch(/Fritz/);
  });

  it('strips bracket seeding from player name (Indian Wells draw sheet)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'A. Rublev [5] - 66'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(66);
    expect(parsed.last_direct_acceptance_name).not.toMatch(/\[5\]/);
  });

  it('rejects Madrid combined-ranking notation (D+D / S+S format)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'D+D 88; S+S 414'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
  });

  it('rejects WC wildcard marker as a player name (Hamburg Challenger doubles)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'WC 3'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
  });

  it('reads a bare rank glued between AT DEADLINE / IN DRAW labels (Newport 2023 stream order)', () => {
    const text = 'LAST DIRECT ACCEPTANCE AT DEADLINE246LAST DIRECT ACCEPTANCE IN DRAW246';
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(246);
    expect(parsed.last_direct_acceptance_name).toBeNull();
  });

  it('reads a bare rank on its own line inside the ATP footer box (Newport 2023 layout order)', () => {
    const text = [
      'LAST DIRECT ACCEPTANCE AT DEADLINE',
      '246',
      'LAST DIRECT ACCEPTANCE IN DRAW',
      '246',
      'ATP SUPERVISOR(S)',
    ].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(246);
    expect(parsed.last_direct_acceptance_name).toBeNull();
  });

  it('still rejects stray digits after a blank AT DEADLINE footer (Tokyo/Paris seed-number bug)', () => {
    // Blank value: the digits that follow are seed-table ranks, not sandwiched
    // by the IN DRAW label, so they must not be picked up as a cut.
    const text = ['LAST DIRECT ACCEPTANCE AT DEADLINE', '15', 'SEEDED PLAYERS', '35'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
  });
});

describe('parseChallengerDoublesCuts', () => {
  it('captures advanced cut from "advance N / onsite M" format (Guangzhou)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'advance 650 | onsite 998'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.challenger_doubles_advanced_cut_rank).toBe(650);
    expect(parsed.challenger_doubles_onsite_cut_rank).toBe(998);
  });
});

describe('bracketed Challenger doubles cuts', () => {
  it('reads both numbers when they are in brackets (Wuxi 2026, Maia 2023, Zadar 2022)', () => {
    expect(extractChallengerDoublesCuts('Adv. (389)/On-site (509)')).toEqual({ advanced: 389, onsite: 509 });
    expect(extractChallengerDoublesCuts('Adv (1312)/On-site (708)')).toEqual({ advanced: 1312, onsite: 708 });
    expect(extractChallengerDoublesCuts('Advanced (1708) On-site(913)')).toEqual({ advanced: 1708, onsite: 913 });
    expect(extractChallengerDoublesCuts('Adv(592) On-site(633)')).toEqual({ advanced: 592, onsite: 633 });
    // "ADE" is a typo for ADV; it only counts when On-site follows the number.
    expect(extractChallengerDoublesCuts('ADE 468 | On-site 746')).toEqual({ advanced: 468, onsite: 746 });
    expect(extractChallengerDoublesCuts('ADE 531 / on-site 612')).toEqual({ advanced: 531, onsite: 612 });
    expect(extractChallengerDoublesCuts('J. Ade 468 R. Smith')).toEqual({ advanced: null, onsite: null });
    expect(extractChallengerDoublesCuts('Advance (472) - On-site (574)')).toEqual({ advanced: 472, onsite: 574 });
  });

  it('still reads the unbracketed forms', () => {
    expect(extractChallengerDoublesCuts('Adv 3101 On site 1282')).toEqual({ advanced: 3101, onsite: 1282 });
    expect(extractChallengerDoublesCuts('Advance 1206 / On-site 704')).toEqual({ advanced: 1206, onsite: 704 });
    expect(extractChallengerDoublesCuts('Adv - 302 / On-Site - 327')).toEqual({ advanced: 302, onsite: 327 });
  });

  it('stores both cuts from a draw-sheet footer in the bracketed form', () => {
    const text = ['Last Direct Acceptance', 'Adv. (389)/On-site (509)', 'ATP Supervisor', 'Seeded Teams'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.challenger_doubles_advanced_cut_rank).toBe(389);
    expect(parsed.challenger_doubles_onsite_cut_rank).toBe(509);
  });
});

describe('seeded-team rows are never a cut', () => {
  it('recognises a seed table row', () => {
    expect(isSeededTeamRow('1 Romios / Seggerman 139')).toBe(true);
    expect(isSeededTeamRow('1 Mies / Skupski 54')).toBe(true);
    expect(isSeededTeamRow('2 Paris / Willis     175')).toBe(true);
  });

  it('leaves real doubles last direct acceptances alone', () => {
    expect(isSeededTeamRow('Brouwer/Stalder - 354')).toBe(false);
    expect(isSeededTeamRow('Hardt / Mejia (636)')).toBe(false);
    expect(isSeededTeamRow('Battistone/Vance 2907')).toBe(false);
    expect(isSeededTeamRow('Adv 3101 On site 1282')).toBe(false);
  });

  it('does not take the top seeds from beside a blank box (Canberra 2026)', () => {
    const text = ['Last Direct Acceptance', '1 Romios / Seggerman 139', 'ATP Supervisor', 'Jiri Adamovsky'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBeNull();
  });
});

describe('seeded-players rows beside an empty LDA box', () => {
  // Raw text the importer stored as cuts in 2024-26: the top of the Seeded Players table.
  it('recognises a seed-led row with no dash as a seeded player, not a cut', () => {
    expect(isSeededPlayerRow('1 Duckworth, James 89')).toBe(true);
    expect(isSeededPlayerRow('1 Nardi, Luca 89')).toBe(true);
    expect(isSeededPlayerRow('1 Meligeni Alves, Felipe 132')).toBe(true);
    expect(isSeededPlayerRow('114 9 Quinn, Ethan 225')).toBe(true);
    expect(isSeededPlayerRow('453 9 Winter Lopez, Benjamin 1021')).toBe(true);
  });

  it('leaves real last-direct-acceptance formats alone', () => {
    expect(isSeededPlayerRow('1 Fritz, Taylor - 12')).toBe(false);
    expect(isSeededPlayerRow('Chung, Hyeon - 159')).toBe(false);
    expect(isSeededPlayerRow('Wilson Leite - 575')).toBe(false);
    expect(isSeededPlayerRow('Kuznetsov, Andrey - P319')).toBe(false);
    expect(isSeededPlayerRow('112, On-site: 118')).toBe(false);
    expect(isSeededPlayerRow('235 Adv - 237 On-site')).toBe(false);
    expect(isSeededPlayerRow('1 Romios / Seggerman 139')).toBe(false);
  });

  it('returns no cut rather than the top seed when the box is empty (Mexico City 2025)', () => {
    const text = ['LAST DIRECT ACCEPTANCE', '1 Duckworth, James 89', '2 Bonzi, Benjamin 91'].join('\n');
    expect(parseOfficialPdfCutoffText(text).last_direct_acceptance_rank).toBeNull();
  });

  it('still reads a real value that follows the label', () => {
    const text = ['LAST DIRECT ACCEPTANCE', 'Hemery, Calvin - 567'].join('\n');
    expect(parseOfficialPdfCutoffText(text).last_direct_acceptance_rank).toBe(567);
  });
});

describe('year-like ranks (1900-2100)', () => {
  // Real Challenger 50 qualifying / main-draw cuts printed on PTL sheets, 2024-25.
  it('keeps a year-like rank that follows a player name', () => {
    for (const raw of ['Nortey, Isaac - 2003', 'Luis BRITTO - 1932', 'Akram EL SALLALY - 2028', 'Razvan Daiant- 2070', 'Betov, Sergey - 2098', 'Kiger, Mac (2034)']) {
      expect(looksLikePlayerEntry(raw), raw).toBe(true);
    }
    const text = ['LAST DIRECT ACCEPTANCE', 'Nortey, Isaac - 2003'].join('\n');
    expect(parseOfficialPdfCutoffText(text).last_direct_acceptance_rank).toBe(2003);
  });

  it('still rejects a calendar year from a tournament title', () => {
    for (const raw of ['Falkensteiner Punta Skala-Zadar Open 2024', 'Challenger 2025', 'Tennis Cup - 2024']) {
      expect(looksLikePlayerEntry(raw), raw).toBe(false);
    }
    const text = ['LAST DIRECT ACCEPTANCE', 'Falkensteiner Punta Skala-Zadar Open 2024'].join('\n');
    expect(parseOfficialPdfCutoffText(text).last_direct_acceptance_rank).toBeNull();
  });
});

describe('bracketed rank with padding', () => {
  // Metz 2026 (PTL 3165) prints "Dedura, Diego ( 184)"; the space inside the
  // brackets left the singles main cut "Not on record" all week.
  it('reads "Name ( 184)" the same as "Name (184)"', () => {
    const lines = (v: string) => ['Last Direct Acceptance', v, 'ATP Supervisor', 'Anne Lasserre'].join('\n');
    expect(parseOfficialPdfCutoffText(lines('Dedura, Diego ( 184)')).last_direct_acceptance_rank).toBe(184);
    expect(parseOfficialPdfCutoffText(lines('Dedura, Diego (184)')).last_direct_acceptance_rank).toBe(184);
    expect(parseOfficialPdfCutoffText(lines('Dedura, Diego ( 184 )')).last_direct_acceptance_rank).toBe(184);
  });

  it('still never reads a padded byes count as a cut', () => {
    const text = ['Last Direct Acceptance', 'Byes ( 6)', 'ATP Supervisor'].join('\n');
    expect(parseOfficialPdfCutoffText(text).last_direct_acceptance_rank).toBeNull();
  });
});

describe('open places in the draw (San Salvador qualifying 2026)', () => {
  const draw = [
    '1 1 POLING, Karl USA K. Poling 1',
    '2 Bye',
    '3 Alt WEINTRAUB, Ben ISR',
    '5 2 SHIMANOV, Ofek ISR O. Shimanov 2',
    '6 Bye',
    '10 Bye',
    '14 CLARK, Miles USA',
  ];

  it('counts Bye places among the numbered draw positions, not the footer', () => {
    expect(countDrawByes([...draw, 'Last Direct Acceptance', 'Byes (2)'], 7)).toBe(3);
    expect(countDrawByes(['1 1 POLING, Karl USA', '2 DIAZ, Sebastian BOL'], -1)).toBeNull();
  });

  it('reports open places alongside the printed lowest acceptance', () => {
    const text = [...draw, 'Last Direct Acceptance', 'Miles Clark- 2160', 'ATP Supervisor'].join('\n');
    const parsed = parseOfficialPdfCutoffText(text);
    expect(parsed.last_direct_acceptance_rank).toBe(2160);
    expect(parsed.open_places).toBe(3);
  });
});

describe('open places across both text passes', () => {
  it('counts glued stream-text positions and split layout-text positions', () => {
    expect(countDrawByes(['11POLING, KarlUSA', '2Bye', '3AltWEINTRAUB, BenISR', '6Bye', '10Bye', 'Last Direct Acceptance'], 5)).toBe(3);
    expect(countDrawByes(['1', '1 POLING, Karl', '2', 'Bye', '3 Alt', 'WEINTRAUB, Ben', '6', 'Bye', 'Last Direct Acceptance'], 8)).toBe(2);
  });
});


describe('isRealDrawSheet', () => {
  const blank = {
    last_direct_acceptance_rank: null,
    challenger_doubles_advanced_cut_rank: null,
    challenger_doubles_onsite_cut_rank: null,
    alternate_entries_count: 0,
    lucky_loser_count: 0,
    byes_count: null,
    open_places: null,
    is_challenger_sheet: true,
  };

  it('rejects a sheet with nothing on it (wrong file)', () => {
    expect(isRealDrawSheet(blank, 'main')).toBe(false);
  });

  it('accepts a cut, or an alternates section', () => {
    expect(isRealDrawSheet({ ...blank, last_direct_acceptance_rank: 799 }, 'main')).toBe(true);
    expect(isRealDrawSheet({ ...blank, alternate_entries_count: 3 }, 'qualifying')).toBe(true);
  });

  it('accepts a Challenger draw that was never full (Blumenau doubles 2026: 2 byes, no cut, no alternates)', () => {
    expect(isRealDrawSheet({ ...blank, open_places: 2 }, 'main')).toBe(true);
  });

  it('does not read ATP main-draw byes as an unfilled draw', () => {
    expect(isRealDrawSheet({ ...blank, open_places: 4, is_challenger_sheet: false }, 'main')).toBe(false);
    expect(isRealDrawSheet({ ...blank, open_places: 4, is_challenger_sheet: false }, 'qualifying')).toBe(true);
  });
});

describe('misspelled advance cut on Challenger doubles sheets', () => {
  // Real boxes that left the advance cut blank on the site.
  it.each([
    ['avdance 666 / on-site 725', 666, 725],
    ['Adv . 1128 / On-site 1688', 1128, 1688],
    ['Adv, 379 / On-site 544', 379, 544],
    ['Adavance 572 / On-Site 553', 572, 553],
    ['Advnced - 371 / On site - 297', 371, 297],
    ['Adv - 302 / On-Site - 327', 302, 327],
  ])('reads "%s"', (box, advanced, onsite) => {
    expect(extractChallengerDoublesCuts(box)).toEqual({ advanced, onsite });
  });

  it('does not take a misspelling that is not followed by an on-site figure', () => {
    expect(extractChallengerDoublesCuts('Adavance 2024 Open').advanced).toBeNull();
  });
});
