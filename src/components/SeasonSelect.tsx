'use client';

// Which season the report (page and email) covers.
export default function SeasonSelect({ season, years }: { season: number; years: number[] }) {
  return (
    <label className="exp-currency">
      Season
      <select className="field-input" value={season} onChange={(e) => window.location.assign(`/expenses?season=${e.target.value}`)}>
        {(years.includes(season) ? years : [season, ...years]).map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </label>
  );
}
