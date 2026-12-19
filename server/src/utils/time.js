// India has no DST: IST is always UTC+05:30. All "days" are IST days.
const IST_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function istStartOfDay(date = new Date()) {
  const t = new Date(date).getTime();
  return new Date(Math.floor((t + IST_MS) / DAY_MS) * DAY_MS - IST_MS);
}

export function istDayRange(date = new Date()) {
  const from = istStartOfDay(date);
  return { from, to: new Date(from.getTime() + DAY_MS) }; // [from, to)
}

export function addDays(date, n) {
  return new Date(new Date(date).getTime() + n * DAY_MS);
}

// "YYYY-MM-DD" for the IST calendar day containing `date`
export function istYmd(date = new Date()) {
  return new Date(new Date(date).getTime() + IST_MS).toISOString().slice(0, 10);
}

// Parse "YYYY-MM-DD" as the start of that IST day
export function parseIstYmd(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - IST_MS);
}

// IST weekday: 0=Sunday..6=Saturday
export function istWeekday(date = new Date()) {
  return new Date(new Date(date).getTime() + IST_MS).getUTCDay();
}

export function istStartOfWeek(date = new Date()) {
  const wd = (istWeekday(date) + 6) % 7; // Monday=0
  return addDays(istStartOfDay(date), -wd);
}

export function istStartOfMonth(date = new Date()) {
  const [y, m] = istYmd(date).split('-').map(Number);
  return parseIstYmd(`${y}-${String(m).padStart(2, '0')}-01`);
}

export function istStartOfNextMonth(date = new Date()) {
  const [y, m] = istYmd(date).split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return parseIstYmd(`${ny}-${String(nm).padStart(2, '0')}-01`);
}

export function istStartOfPrevMonth(date = new Date()) {
  const [y, m] = istYmd(date).split('-').map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return parseIstYmd(`${py}-${String(pm).padStart(2, '0')}-01`);
}

export function fmtDate(date) {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(new Date(date)); // 27 Nov 2026
}

// Hour of day (0-23) in IST on a given IST day offset; used by demo data.
export function istAt(daysAgo, hour, minute = 0, now = new Date()) {
  const start = addDays(istStartOfDay(now), -daysAgo);
  return new Date(start.getTime() + (hour * 60 + minute) * 60 * 1000);
}
