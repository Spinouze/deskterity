/** When a request leaves by itself. The hours are those of the computer. */
export type When =
  | { kind: 'once'; at: number }
  /** From 0, Sunday, to 6. */
  | { kind: 'days'; days: number[]; hour: number; minute: number }
  | { kind: 'hours'; every: number };

const HOUR_MS = 60 * 60_000;
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const WORK_DAYS = [1, 2, 3, 4, 5];

/** The first time after a moment. Null when there is none any more. */
export function nextOf(when: When, after: number): number | null {
  switch (when.kind) {
    case 'once':
      return when.at > after ? when.at : null;
    case 'hours':
      return after + when.every * HOUR_MS;
    case 'days': {
      const day = new Date(after);
      // One day more than a week: today may be too late.
      for (let ahead = 0; ahead <= 7; ahead += 1) {
        // Made again from the date: a day has 23 or 25 hours when the clocks change.
        const at = new Date(
          day.getFullYear(),
          day.getMonth(),
          day.getDate() + ahead,
          when.hour,
          when.minute,
        );
        if (at.getTime() > after && when.days.includes(at.getDay())) return at.getTime();
      }
      return null;
    }
  }
}

export const sameDays = (one: number[], other: number[]): boolean =>
  one.length === other.length && one.every((day) => other.includes(day));
