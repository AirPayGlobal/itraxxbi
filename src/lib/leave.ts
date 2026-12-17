// Leave day counting for Namibia. Pure, no I/O.
//
// Under the Labour Act (s 23) annual leave is counted in working days: weekends
// and public holidays inside a leave period don't use up leave. Public holidays
// follow the Public Holidays Act 26 of 1990 (as amended): when a holiday falls
// on a Sunday, the following Monday is a public holiday.

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Easter Sunday (Gregorian), anonymous algorithm. */
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** Namibian public holidays for a year, as "YYYY-MM-DD" → name. */
export function namibiaPublicHolidays(year: number): Map<string, string> {
  const fixed: [number, number, string][] = [
    [1, 1, "New Year's Day"],
    [3, 21, "Independence Day"],
    [5, 1, "Workers' Day"],
    [5, 4, "Cassinga Day"],
    [5, 25, "Africa Day"],
    [8, 26, "Heroes' Day"],
    [12, 10, "Day of the Namibian Women and International Human Rights Day"],
    [12, 25, "Christmas Day"],
    [12, 26, "Family Day"],
  ];
  // Genocide Remembrance Day, a public holiday from 2025.
  if (year >= 2025) fixed.push([5, 28, "Genocide Remembrance Day"]);

  const out = new Map<string, string>();
  for (const [m, d, name] of fixed) {
    const date = new Date(year, m - 1, d);
    out.set(iso(date), name);
    if (date.getDay() === 0) {
      const monday = new Date(year, m - 1, d + 1);
      if (!out.has(iso(monday))) out.set(iso(monday), `${name} (observed)`);
    }
  }
  const easter = easterSunday(year);
  const offset = (days: number) => new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + days);
  out.set(iso(offset(-2)), "Good Friday");
  out.set(iso(offset(1)), "Easter Monday");
  out.set(iso(offset(39)), "Ascension Day");
  return out;
}

export type LeaveDayCount = {
  /** Working days charged against leave. */
  days: number;
  /** Public holidays on weekdays inside the period (not charged). */
  holidays: { date: string; name: string }[];
};

/**
 * Working days between two "YYYY-MM-DD" dates, inclusive: Monday–Friday,
 * excluding Namibian public holidays. (For a six-day working week, pass
 * `workSaturdays`.)
 */
export function countLeaveDays(start: string, end: string, opts: { workSaturdays?: boolean } = {}): LeaveDayCount {
  if (!start || !end) return { days: 0, holidays: [] };
  const s = new Date(`${start.slice(0, 10)}T00:00:00`);
  const e = new Date(`${end.slice(0, 10)}T00:00:00`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return { days: 0, holidays: [] };
  const byYear = new Map<number, Map<string, string>>();
  const holidaysFor = (y: number) => {
    if (!byYear.has(y)) byYear.set(y, namibiaPublicHolidays(y));
    return byYear.get(y)!;
  };
  let days = 0;
  const holidays: { date: string; name: string }[] = [];
  for (const d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
    const dow = d.getDay();
    if (dow === 0 || (dow === 6 && !opts.workSaturdays)) continue;
    const key = iso(d);
    const holiday = holidaysFor(d.getFullYear()).get(key);
    if (holiday) {
      holidays.push({ date: key, name: holiday });
      continue;
    }
    days++;
  }
  return { days, holidays };
}

/** Which employee balance a leave type draws from, if any. */
export function balanceColumn(
  leaveType: string
): "annual_leave_balance" | "sick_leave_balance" | "compassionate_leave_balance" | null {
  switch (leaveType) {
    case "ANNUAL":
      return "annual_leave_balance";
    case "SICK":
      return "sick_leave_balance";
    case "COMPASSIONATE":
      return "compassionate_leave_balance";
    default:
      return null;
  }
}
