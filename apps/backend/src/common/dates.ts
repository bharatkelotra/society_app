/** Business dates are stored as DATE (no time). These helpers convert between YYYY-MM-DD strings and Date at UTC midnight. */
export const toDate = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`);
export const toYmd = (d: Date): string => d.toISOString().slice(0, 10);

const IST_YMD = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's date in the society timezone (Asia/Kolkata) as YYYY-MM-DD. */
export const todayIst = (now: Date = new Date()): string => IST_YMD.format(now);

/** First day of the current month (IST) as YYYY-MM-01. */
export const currentMonthIst = (now: Date = new Date()): string => `${todayIst(now).slice(0, 7)}-01`;

/** YYYY-MM-01 + n months (n may be negative). */
export function addMonths(monthStart: string, n: number): string {
  const [y, m] = monthStart.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** Day `day` of the month starting at monthStart, clamped to the month's last day. */
export function dayOfMonth(monthStart: string, day: number): string {
  const [y, m] = monthStart.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${monthStart.slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`;
}

/** Whole days from fromYmd to toYmd (negative when toYmd is earlier). Both are YYYY-MM-DD calendar dates. */
export function daysBetween(fromYmd: string, toYmd: string): number {
  const ms = (ymd: string) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(toYmd) - ms(fromYmd)) / 86_400_000);
}
