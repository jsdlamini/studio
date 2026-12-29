// The road under a course's picture: the next five weeks, with a dot and a date
// for each piece of work.
const DAY = 86_400_000;
const DAYS_SHOWN = 35;
const DOT = 14, DOT_STEP = 17, DOT_GAP = 7, LETTER = 7.9, APART = 12, EDGE = 10;
/** Narrower roads leave the weekday out. */
const ROOMY = 600;

export type RoadStop = { x: number; dots: number; label: string };
type Group = { want: number; dates: Date[] };

const dayMonth = (d: Date) => `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`;

export function stopLabel(dates: Date[], roomy: boolean): string {
  const [first, last] = [dates[0], dates[dates.length - 1]];
  const more = dates.length > 3 ? `${dates.length} due, ` : "";
  if (first.toDateString() === last.toDateString()) return `${more}${roomy ? `${first.toLocaleDateString("en-GB", { weekday: "short" })} ` : ""}${dayMonth(first)}`;
  return `${more}${first.getMonth() === last.getMonth() ? first.getDate() : dayMonth(first)} to ${dayMonth(last)}`;
}

/** Places work along a road `width` pixels wide. Work whose dates would print
 *  over each other shares one label, with a dot for each piece. */
export function roadStops(dueAt: string[], now: Date, width: number): RoadStop[] {
  const roomy = width >= ROOMY;
  const from = width * (roomy ? 0.13 : 0.22), to = width * (roomy ? 0.91 : 0.82);
  const today = new Date(now).setHours(0, 0, 0, 0);
  const place = ({ want, dates }: Group) => {
    const label = stopLabel(dates, roomy);
    const dots = dates.length > 3 ? 1 : dates.length;
    const size = DOT + (dots - 1) * DOT_STEP + DOT_GAP + label.length * LETTER;
    const x = Math.max(from, Math.min(want, width - size - EDGE));
    return { x, dots, label, end: x + size };
  };
  const groups: Group[] = [];
  const dates = dueAt.map((iso) => new Date(iso)).filter((d) => d.getTime() >= today && d.getTime() <= now.getTime() + DAYS_SHOWN * DAY).sort((a, b) => a.getTime() - b.getTime());
  for (const date of dates) {
    const days = Math.max(0, (date.getTime() - now.getTime()) / DAY);
    groups.push({ want: from + (days / DAYS_SHOWN) * (to - from), dates: [date] });
    while (groups.length > 1 && place(groups[groups.length - 1]).x < place(groups[groups.length - 2]).end + APART) {
      const last = groups.pop()!;
      groups[groups.length - 1].dates.push(...last.dates);
    }
  }
  return groups.map((group) => { const { x, dots, label } = place(group); return { x, dots, label }; });
}
