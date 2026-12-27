import { EVERY_DAY, sameDays, WORK_DAYS, type When } from '../shared/schedule.ts';
import type { Language } from './i18n.ts';

/** Every day is the most usual one: it has its own button. */
export type Rhythm = 'once' | 'daily' | 'days' | 'hours';

/** What the person fills in. The fields of the other ways are kept while they look around. */
export interface Moment {
  kind: Rhythm;
  /** As the fields of the browser give them: "2026-12-31" and "08:30". */
  date: string;
  time: string;
  days: number[];
  every: string;
}

const two = (number: number): string => String(number).padStart(2, '0');
const dateOf = (at: Date): string =>
  `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;

export function momentOf(when: When | undefined, now: number): Moment {
  const day = new Date(now);
  const tomorrow = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  const moment = { kind: 'once', date: dateOf(tomorrow), time: '08:00', every: '3' } as const;
  const usual = { ...moment, days: WORK_DAYS };
  if (!when) return usual;
  if (when.kind === 'hours') return { ...usual, kind: 'hours', every: String(when.every) };
  if (when.kind === 'days')
    return {
      ...usual,
      ...(sameDays(when.days, EVERY_DAY) ? { kind: 'daily' } : { kind: 'days', days: when.days }),
      time: `${two(when.hour)}:${two(when.minute)}`,
    };
  const at = new Date(when.at);
  return { ...usual, date: dateOf(at), time: `${two(at.getHours())}:${two(at.getMinutes())}` };
}

/** Null while something is missing. */
export function whenOf({ kind, date, time, days, every }: Moment): When | null {
  const [hour = NaN, minute = NaN] = time.split(':').map(Number);
  if (kind === 'hours') {
    const count = Number(every);
    return Number.isInteger(count) && count >= 1 && count <= 168 ? { kind, every: count } : null;
  }
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
  if (kind === 'daily') return { kind: 'days', days: EVERY_DAY, hour, minute };
  if (kind === 'days') return days.length === 0 ? null : { kind, days, hour, minute };
  const at = new Date(`${date}T${time}`).getTime();
  return Number.isNaN(at) ? null : { kind, at };
}

/** From Monday. Any week does. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
export const dayName = (day: number, language: Language, weekday: 'long' | 'short'): string =>
  new Date(2026, 1, 1 + day).toLocaleDateString(language, { weekday });

const clock = (at: Date, language: Language): string =>
  at.toLocaleTimeString(language, { timeStyle: 'short' });
const AT = { fr: 'à', en: 'at' };

/** "tomorrow at 08:00", or the whole date when it is further. */
export function formatMoment(at: number, now: number, language: Language): string {
  const start = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((start(at) - start(now)) / 86_400_000);
  const date = new Date(at);
  const isThisYear = date.getFullYear() === new Date(now).getFullYear();
  const day =
    Math.abs(days) <= 1
      ? new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(days, 'day')
      : date.toLocaleDateString(language, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          ...(isThisYear ? {} : { year: 'numeric' }),
        });
  return `${day} ${AT[language]} ${clock(date, language)}`;
}

const upper = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

export function describeWhen(when: When, now: number, language: Language): string {
  if (when.kind === 'once') return upper(formatMoment(when.at, now, language));
  if (when.kind === 'hours') {
    if (when.every === 1) return { fr: 'Toutes les heures', en: 'Every hour' }[language];
    return { fr: `Toutes les ${when.every} heures`, en: `Every ${when.every} hours` }[language];
  }
  const { days, hour, minute } = when;
  const time = `${AT[language]} ${clock(new Date(2026, 0, 1, hour, minute), language)}`;
  if (sameDays(days, EVERY_DAY))
    return `${{ fr: 'Chaque jour', en: 'Every day' }[language]} ${time}`;
  if (sameDays(days, WORK_DAYS))
    return `${{ fr: 'Du lundi au vendredi', en: 'Monday to Friday' }[language]} ${time}`;
  const names = WEEK.filter((day) => days.includes(day)).map((day) =>
    dayName(day, language, 'long'),
  );
  const list = new Intl.ListFormat(language).format(names);
  return `${{ fr: 'Chaque', en: 'Every' }[language]} ${list} ${time}`;
}
