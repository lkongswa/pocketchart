/** Reads a date typed into the calendar's "Go to a date" box. Month comes first (US).
 *  Takes 3/14, 3-14-27, 03.14.2027, mar 14, March 14 2027, today, tomorrow, yesterday.
 *  With no year it picks the one nearest to today. Returns null when it isn't a date. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FULL = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export function readTypedDate(raw: string, now: Date = new Date()): Date | null {
  const s = raw.trim().toLowerCase();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const shift = { today: 0, tomorrow: 1, yesterday: -1 }[s];
  if (shift !== undefined) return new Date(today.getFullYear(), today.getMonth(), today.getDate() + shift);

  let y: string | undefined, month = -1, day = 0, m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) { y = m[1]; month = +m[2] - 1; day = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[\s/.-]+(\d{1,2})(?:[\s/.-]+(\d{4}|\d{2}))?$/))) { month = +m[1] - 1; day = +m[2]; y = m[3]; }
  else if ((m = s.match(/^([a-z]{3,9})\.?\s*(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+(\d{4}|\d{2}))?$/))) {
    const name = m[1] === 'sept' ? 'sep' : m[1];
    month = MONTHS.indexOf(name) >= 0 ? MONTHS.indexOf(name) : FULL.indexOf(name);
    day = +m[2]; y = m[3];
  } else return null;

  const make = (year: number) => {
    const d = new Date(year, month, day);
    return month >= 0 && d.getFullYear() === year && d.getMonth() === month && d.getDate() === day ? d : null;
  };
  if (y) return make(y.length === 2 ? 2000 + +y : +y);
  const near = [-1, 0, 1].map((n) => make(today.getFullYear() + n)).filter((d): d is Date => !!d);
  near.sort((a, b) => Math.abs(+a - +today) - Math.abs(+b - +today));
  return near[0] || null;
}
