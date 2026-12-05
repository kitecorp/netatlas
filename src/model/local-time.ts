/** A calendar day: month is 1 to 12. */
export interface LocalDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface LocalMinute extends LocalDay {
  readonly hours: number;
  readonly minutes: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const twoDigits = (n: number): string => String(n).padStart(2, '0');

/** `09:05`. */
export function hhmm(hours: number, minutes: number): string {
  return `${twoDigits(hours)}:${twoDigits(minutes)}`;
}

/**
 * The time of an alert as a cell shows it: the time alone on the viewer's today, the day before it on another day, the
 * year too in another year. `today` is null where the viewer's day is not known (the server): then the day, no year.
 */
export function timeCellText(at: LocalMinute, today: LocalDay | null): string {
  const time = hhmm(at.hours, at.minutes);
  if (today !== null && at.year === today.year && at.month === today.month && at.day === today.day) return time;
  const day = `${at.day} ${MONTHS[at.month - 1] ?? ''}`;
  return today !== null && at.year !== today.year ? `${day} ${at.year} ${time}` : `${day} ${time}`;
}
