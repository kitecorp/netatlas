import { describe, expect, it } from 'vitest';
import { hhmm, type LocalDay, type LocalMinute, timeCellText } from './local-time';

const DEC_5_2026: LocalDay = { year: 2026, month: 12, day: 5 };

it('writes hours and minutes with two digits each', () => {
  expect(hhmm(9, 5)).toBe('09:05');
});

// The page keeps alerts for days, so an alert of another day says its day, and one of another year its year too.
describe('the time of an alert in a cell', () => {
  it.each<[string, LocalMinute, LocalDay | null, string]>([
    ["is the time alone on the viewer's today", { year: 2026, month: 12, day: 5, hours: 14, minutes: 2 }, DEC_5_2026, '14:02'],
    ['gives the day before the time on another day', { year: 2026, month: 12, day: 4, hours: 23, minutes: 59 }, DEC_5_2026, '4 Dec 23:59'],
    ['gives the year too in another year', { year: 2025, month: 12, day: 5, hours: 9, minutes: 5 }, DEC_5_2026, '5 Dec 2025 09:05'],
    // The server does not know the viewer's day, so it gives the day, never the year.
    ["gives the day where the viewer's day is not known",{ year: 2026, month: 1, day: 31, hours: 0, minutes: 0 }, null, '31 Jan 00:00'],
    ["gives the day where the viewer's day is not known, even for what may be today", { year: 2026, month: 12, day: 5, hours: 14, minutes: 2 }, null, '5 Dec 14:02'],
  ])('%s', (_case, at, today, expected) => {
    expect(timeCellText(at, today)).toBe(expected);
  });
});
