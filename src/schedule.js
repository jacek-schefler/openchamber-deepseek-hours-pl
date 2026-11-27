// Pure scheduling and pricing logic for DeepSeek API peak / off-peak hours.
// No imports: everything here is deterministic and testable in isolation.

export const PEAK_WINDOWS_UTC = [[1, 4], [6, 10]];

const HOUR_MS = 60 * 60 * 1000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Peak windows belong to DeepSeek's price list and stay in UTC. Everything
// the user sees — days, weekdays, clocks — is rendered in Poland's time zone.
export const LOCAL_TIME_ZONE = 'Europe/Warsaw';
export const UI_LOCALE = 'pl-PL';

const WARSAW_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: LOCAL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const BEIJING_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const EMPTY_OFF_DAYS = new Set();

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** Wall-clock components in Europe/Warsaw for a UTC instant. */
function localParts(ms) {
  const parts = WARSAW_PARTS.formatToParts(new Date(ms));
  const values = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function zoneOffsetAt(ms) {
  const parts = localParts(ms);
  const asUtc = Date.UTC(
    parts.year, parts.month - 1, parts.day,
    parts.hour, parts.minute, parts.second,
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * UTC instant of a wall-clock time in Europe/Warsaw. The second correction
 * covers the hour in which Poland changes its offset.
 */
export function wallTimeToUtc(year, month, day, hour = 0, minute = 0, second = 0) {
  const naive = Date.UTC(year, month - 1, day, hour, minute, second);
  let offset = zoneOffsetAt(naive);
  let utc = naive - offset;
  const corrected = zoneOffsetAt(utc);
  if (corrected !== offset) {
    offset = corrected;
    utc = naive - offset;
  }
  return utc;
}

/** Warsaw calendar date (`YYYY-MM-DD`) containing the instant. */
export function localDateKey(ms) {
  const parts = localParts(ms);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function isValidDateKey(key) {
  if (typeof key !== 'string' || !DATE_KEY_RE.test(key)) return false;
  const [, year, month, day] = key.match(DATE_KEY_RE);
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
}

/** Beijing calendar date (`YYYY-MM-DD`) containing the instant. */
export function beijingDateKey(ms) {
  const parts = BEIJING_DATE.formatToParts(new Date(ms));
  let year = '';
  let month = '';
  let day = '';
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/** True only for a non-empty string that parses as an http(s) URL. */
export function isHttpUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Parse one holiday-cn calendar document.
 * Throws on anything that does not look like the documented shape.
 */
export function parseCalendar(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new TypeError('Calendar must be an object');
  }
  if (!Number.isInteger(json.year) || json.year < 1970 || json.year > 9999) {
    throw new TypeError('Calendar year must be an integer');
  }
  if (!Array.isArray(json.days)) {
    throw new TypeError('Calendar days must be an array');
  }
  const offDays = new Set();
  for (const entry of json.days) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError('Calendar day entry must be an object');
    }
    if (!isValidDateKey(entry.date)) {
      throw new TypeError(`Invalid calendar date: ${String(entry.date)}`);
    }
    if (typeof entry.isOffDay !== 'boolean') {
      throw new TypeError(`Calendar day ${entry.date} needs a boolean isOffDay`);
    }
    if (entry.isOffDay) offDays.add(entry.date);
  }
  const papers = Array.isArray(json.papers)
    ? json.papers.filter((paper) => isHttpUrl(paper))
    : [];
  return { year: json.year, offDays, papers };
}

/** Source link used when the chinese-days dataset supplies a year. */
export const CHINESE_DAYS_SOURCE = 'https://github.com/vsme/chinese-days';

/**
 * Normalize the chinese-days year document. It has no `year` field and a
 * completely different shape: `holidays` maps every off day to a name.
 * `workdays` is ignored because weekends are already off-peak.
 */
export function parseChineseDays(json, year = null) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new TypeError('chinese-days calendar must be an object');
  }
  if (year !== null && (!Number.isInteger(year) || year < 1970 || year > 9999)) {
    throw new TypeError('chinese-days year must be an integer');
  }
  const holidays = json.holidays;
  if (!holidays || typeof holidays !== 'object' || Array.isArray(holidays)) {
    throw new TypeError('chinese-days calendar needs a holidays object');
  }
  const keys = Object.keys(holidays);
  if (keys.length === 0) {
    throw new TypeError('chinese-days calendar has no holidays');
  }
  const offDays = new Set();
  let detectedYear = null;
  for (const key of keys) {
    if (!isValidDateKey(key)) {
      throw new TypeError(`Invalid chinese-days date: ${key}`);
    }
    const keyYear = Number(key.slice(0, 4));
    if (year !== null && keyYear !== year) {
      throw new TypeError(`chinese-days date ${key} is outside ${year}`);
    }
    if (detectedYear === null) detectedYear = keyYear;
    else if (detectedYear !== keyYear) {
      throw new TypeError('chinese-days calendar mixes years');
    }
    offDays.add(key);
  }
  return {
    year: year ?? detectedYear,
    offDays,
    papers: [CHINESE_DAYS_SOURCE],
  };
}

/**
 * Peak evaluation order: Beijing holiday, then UTC weekend, then UTC window.
 * Windows are end-exclusive.
 */
export function isPeakAt(ms, offDays = EMPTY_OFF_DAYS) {
  const off = offDays ?? EMPTY_OFF_DAYS;
  if (off.has(beijingDateKey(ms))) return false;

  const date = new Date(ms);
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;

  const hour = date.getUTCHours();
  for (const [start, end] of PEAK_WINDOWS_UTC) {
    if (hour >= start && hour < end) return true;
  }
  return false;
}

/**
 * First instant strictly after `ms` where peak state changes.
 * Peak state only changes on UTC hour boundaries, so an hourly scan is exact.
 * The scan covers 60 days, well beyond the longest Chinese holiday break.
 */
export function nextTransition(ms, offDays = EMPTY_OFF_DAYS) {
  const current = isPeakAt(ms, offDays);
  let cursor = Math.floor(ms / HOUR_MS) * HOUR_MS + HOUR_MS;
  for (let i = 0; i < 24 * 60; i += 1) {
    if (isPeakAt(cursor, offDays) !== current) return cursor;
    cursor += HOUR_MS;
  }
  return cursor;
}

/**
 * Warsaw calendar day containing `ms`, with peak intervals clipped to it.
 * Boundaries are walked on UTC hour boundaries, never fixed steps, so a
 * daylight-saving change does not lose or shift an interval.
 */
export function localDay(ms, offDays = EMPTY_OFF_DAYS) {
  const parts = localParts(ms);
  const start = wallTimeToUtc(parts.year, parts.month, parts.day);
  const end = wallTimeToUtc(parts.year, parts.month, parts.day + 1);

  const intervals = [];
  let current = isPeakAt(start, offDays);
  let intervalStart = current ? start : null;
  let boundary = Math.ceil(start / HOUR_MS) * HOUR_MS;
  if (boundary <= start) boundary += HOUR_MS;

  while (boundary < end) {
    const state = isPeakAt(boundary, offDays);
    if (state !== current) {
      if (current) intervals.push({ start: intervalStart, end: boundary });
      else intervalStart = boundary;
      current = state;
    }
    boundary += HOUR_MS;
  }
  if (current) intervals.push({ start: intervalStart, end });

  return { dateKey: localDateKey(ms), start, end, intervals };
}

/** The Warsaw day containing `ms` plus the following `count - 1` days. */
export function localDays(ms, offDays = EMPTY_OFF_DAYS, count = 7) {
  const parts = localParts(ms);
  const days = [];
  for (let i = 0; i < count; i += 1) {
    // Noon sidesteps the hour in which Poland changes its offset.
    const noon = wallTimeToUtc(parts.year, parts.month, parts.day + i, 12);
    days.push(localDay(noon, offDays));
  }
  return days;
}

/** `HH:MM:SS` under 24h, `Nd HHh MMm` at or above, clamped at zero. */
export function formatCountdown(ms) {
  const safe = Number.isFinite(ms) ? ms : 0;
  const totalSeconds = Math.max(0, Math.floor(safe / 1000));
  if (totalSeconds >= 86400) {
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    return `${days}d ${pad2(hours)}h ${pad2(minutes)}m`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/** `HH:MM` in Warsaw time, 24-hour cycle. */
export function formatLocalTime(ms, locale = UI_LOCALE) {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat(locale || UI_LOCALE, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: LOCAL_TIME_ZONE,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: LOCAL_TIME_ZONE,
    });
  }
  return formatter.format(new Date(ms));
}

/** Short Polish weekday plus two-digit day number, for example `śr. 25`. */
export function formatLocalWeekday(ms, locale = UI_LOCALE) {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat(locale || UI_LOCALE, {
      weekday: 'short',
      day: '2-digit',
      timeZone: LOCAL_TIME_ZONE,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: '2-digit',
      timeZone: LOCAL_TIME_ZONE,
    });
  }
  const parts = formatter.formatToParts(new Date(ms));
  const weekday = parts.find((part) => part.type === 'weekday')?.value ?? '';
  const day = parts.find((part) => part.type === 'day')?.value ?? '';
  return `${weekday} ${day}`.trim();
}

/** Full Polish weekday name, used when a transition lands on another day. */
export function formatLocalWeekdayLong(ms, locale = UI_LOCALE) {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat(locale || UI_LOCALE, {
      weekday: 'long',
      timeZone: LOCAL_TIME_ZONE,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      timeZone: LOCAL_TIME_ZONE,
    });
  }
  return formatter.format(new Date(ms));
}

/** `20:00–23:00` in Warsaw time. */
export function formatLocalDuration(interval) {
  const start = localParts(interval.start);
  const end = localParts(interval.end);
  return `${pad2(start.hour)}:${pad2(start.minute)}–${pad2(end.hour)}:${pad2(end.minute)}`;
}

// USD per 1M tokens. Off-peak is exactly half of peak.
export const PRICES = {
  'deepseek-flash': {
    peak: { cacheHit: 0.006, cacheMiss: 0.3, output: 1.2 },
    off: { cacheHit: 0.003, cacheMiss: 0.15, output: 0.6 },
  },
  'deepseek-v4-pro': {
    peak: { cacheHit: 0.044, cacheMiss: 1.32, output: 3.96 },
    off: { cacheHit: 0.022, cacheMiss: 0.66, output: 1.98 },
  },
};

export const PRICES_VERIFIED = '2026-11-24';
