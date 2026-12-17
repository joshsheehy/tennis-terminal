// The ☰ menu: topics, and under each topic the questions a player is likely to want. An option sends its question
// straight away; an option marked `edit` puts the question in the box with blanks (___) to fill in first.

export type MenuOption = { label: string; question: string; edit?: boolean };
export type MenuCategory = { id: string; title: string; blurb: string; options: MenuOption[] };

export const MENU: MenuCategory[] = [
  {
    id: 'ranking',
    title: 'Ranking & points',
    blurb: 'What you are defending',
    options: [
      { label: 'What am I defending?', question: 'What am I defending?' },
      { label: 'Look up another player', question: 'What is ___ defending?', edit: true },
      { label: 'When do my biggest points drop?', question: 'When do my biggest points drop, and how far does my ranking fall if I add nothing?' },
      { label: 'How do ranking points work?', question: 'How do ranking points work, and which of my results count?' },
    ],
  },
  {
    id: 'entries',
    title: 'What I would get into',
    blurb: 'Entries at your ranking',
    options: [
      { label: 'The next two months', question: 'Which Challengers over the next two months would I get into?' },
      { label: 'Main draws I made this year', question: 'Which Challenger main draws would I have gotten into this year?' },
      { label: 'Try a different ranking', question: "I'm ranked ___ in singles and ___ in doubles. What would I get into over the next two months?", edit: true },
      { label: 'A specific month', question: 'Which Challengers in ___ would I get into?', edit: true },
    ],
  },
  {
    id: 'cutoffs',
    title: 'Cutoffs',
    blurb: 'What it took to get in',
    options: [
      { label: 'Lowest ATP 250 qualifying cut', question: 'What was the lowest ATP 250 singles qualifying cut last year?' },
      { label: 'A typical Challenger 75 main draw', question: 'What is a typical Challenger 75 main-draw cut?' },
      { label: 'Easiest Challengers on clay', question: 'Which Challengers on clay were the easiest to get into last year?' },
      { label: 'Look up a tournament', question: 'Show me the cuts at ___ over the last few years.', edit: true },
      { label: 'How a cut has moved', question: 'How has the cut at ___ changed since 2022?', edit: true },
    ],
  },
  {
    id: 'deadlines',
    title: 'Deadlines',
    blurb: 'When entries close',
    options: [
      { label: 'Closing soon', question: 'What entry deadlines are coming up?' },
      { label: 'In the next 7 days', question: 'Which entry deadlines fall in the next 7 days?' },
      { label: 'A specific event', question: 'When do entries close for ___?', edit: true },
    ],
  },
  {
    id: 'doubles',
    title: 'Doubles & partners',
    blurb: 'Team ranking and entry',
    options: [
      { label: 'What can we get into together?', question: 'My partner is ranked ___. What can we get into over the next two months?', edit: true },
      { label: 'How does doubles entry work?', question: 'How does doubles entry work, and how is the team ranking worked out?' },
    ],
  },
  {
    id: 'about',
    title: 'How it works',
    blurb: 'Where the numbers come from',
    options: [
      { label: 'What are these numbers based on?', question: 'What are these numbers based on?' },
      { label: 'How do you know if I would get in?', question: 'How do you work out whether I would get in?' },
    ],
  },
];

/**
 * The menu for the owner is MENU as written. Everyone else has no saved profile, so points questions ask for a
 * player's name and every "what would I get into" question starts with the player giving their own ranking.
 */
export function menuFor(owner: boolean): MenuCategory[] {
  if (owner) return MENU;
  const ranked = (q: string) => `I'm ranked ___ in singles and ___ in doubles. ${q}`;
  return MENU.map((c) =>
    c.id === 'ranking'
      ? {
          ...c,
          blurb: 'What a player is defending',
          options: [
            { label: 'What am I defending?', question: 'What am I defending?' },
            { label: 'Look up a player', question: 'What is ___ defending?', edit: true },
            { label: 'When do their biggest points drop?', question: 'When do the biggest points drop for ___, and how far does the ranking fall if nothing is added?', edit: true },
            { label: 'How do ranking points work?', question: 'How do ranking points work, and which results count?' },
          ],
        }
      : c.id !== 'entries'
      ? c
      : {
          ...c,
          options: [
            { label: 'The next two months', question: ranked('Which Challengers over the next two months would I get into?'), edit: true },
            { label: 'Main draws I would have made this year', question: ranked('Which Challenger main draws would I have gotten into this year?'), edit: true },
            { label: 'A specific month', question: ranked('Which Challengers in ___ would I get into?'), edit: true },
          ],
        }
  );
}
