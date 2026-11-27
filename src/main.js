import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import {
  PRICES,
  PRICES_VERIFIED,
  UI_LOCALE,
  beijingDateKey,
  formatCountdown,
  formatLocalDuration,
  formatLocalTime,
  formatLocalWeekday,
  formatLocalWeekdayLong,
  isHttpUrl,
  isPeakAt,
  localDateKey,
  localDay,
  localDays,
  nextTransition,
  wallTimeToUtc,
} from './schedule.js';
import { loadCalendar } from './calendar.js';

const host = connectHost();
const root = document.querySelector('#root');

let context = null;
let view = null;
let started = false;
let calendar = emptyCalendar();
let calendarLoaded = false;
let calendarBusy = false;
let calendarStamp = 0;
let loadedYear = null;
let statusHeight = 0;
let refreshTimer = null;

const REFRESH_OK_MS = 6 * 60 * 60 * 1000;
const REFRESH_RETRY_MS = 60 * 1000;

// Polish weekday names arrive in the nominative; a date "on Wednesday" needs
// the accusative, and "we" instead of "w" before a word starting with "w".
const WEEKDAY_ACCUSATIVE = {
  poniedziałek: 'poniedziałek',
  wtorek: 'wtorek',
  środa: 'środę',
  czwartek: 'czwartek',
  piątek: 'piątek',
  sobota: 'sobotę',
  niedziela: 'niedzielę',
};

function emptyCalendar() {
  return {
    offDays: new Set(),
    papers: [],
    entries: [],
    incomplete: false,
    stale: false,
    fetchedAt: null,
  };
}

function beijingYear(ms) {
  return Number(beijingDateKey(ms).slice(0, 4));
}

function calendarEntry(result, year) {
  if (!result || !Array.isArray(result.entries)) return null;
  return result.entries.find((entry) => entry.year === year) ?? null;
}

function currentYearUsable(result, now) {
  const entry = calendarEntry(result, beijingYear(now));
  return Boolean(entry) && entry.status !== 'missing' && entry.notPublished !== true;
}

function dateKeyToMs(key) {
  const [year, month, day] = key.split('-').map(Number);
  return wallTimeToUtc(year, month, day, 12);
}

function formatCalendarDate(ms) {
  return new Intl.DateTimeFormat(UI_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Warsaw',
  }).format(new Date(ms));
}

function formatPrice(value) {
  return value >= 0.1 ? `$${value.toFixed(2)}` : `$${value.toFixed(3)}`;
}

function hoursLabel(count) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return `${count} godzina`;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} godziny`;
  return `${count} godzin`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function nowMarkerLeft(now, day) {
  const percentage = ((now - day.start) / (day.end - day.start)) * 100;
  return `clamp(1px, ${clamp(percentage, 0, 100)}%, calc(100% - 2px))`;
}

function daylineText(day, now) {
  const holiday = calendar.offDays.has(beijingDateKey(now));
  if (day.intervals.length === 0) {
    return holiday ? 'Święto · poza szczytem cały dzień' : 'Dziś · poza szczytem cały dzień';
  }
  return `Dziś · ${day.intervals.map(formatLocalDuration).join(' · ')}`;
}

function ribbonTitle(day) {
  if (day.intervals.length === 0) return 'Poza szczytem cały dzień.';
  return `Szczyt dziś: ${day.intervals.map(formatLocalDuration).join(', ')} czasu lokalnego. Poza tym poza szczytem.`;
}

function relativeDay(now, transition) {
  const today = localDay(now, calendar.offDays);
  const target = localDay(transition, calendar.offDays);
  if (target.dateKey === today.dateKey) return 'dziś';
  const tomorrow = localDay(today.end + 1000, calendar.offDays);
  if (target.dateKey === tomorrow.dateKey) return 'jutro';
  const weekday = formatLocalWeekdayLong(transition);
  const preposition = weekday.startsWith('w') ? 'we' : 'w';
  return `${preposition} ${WEEKDAY_ACCUSATIVE[weekday] ?? weekday}`;
}

async function loadCalendarData(force) {
  if (calendarBusy) return;
  calendarBusy = true;
  view?.setBusy(true);

  const now = Date.now();
  const year = beijingYear(now);
  try {
    const result = await loadCalendar({
      years: [...new Set([new Date(now).getFullYear(), year, year + 1])],
      storage: host.storage,
      fetchImpl: (url, init) => fetch(url, init),
      now,
      force,
      onUpdate: (next) => {
        calendar = next;
        calendarLoaded = true;
        loadedYear = year;
        calendarStamp += 1;
        view?.update(true);
        scheduleRefresh();
      },
    });
    calendar = result;
    calendarLoaded = true;
    loadedYear = year;
    calendarStamp += 1;

    if (force) {
      const ok = currentYearUsable(result, now);
      void host.toast({
        kind: ok ? 'success' : 'error',
        message: ok ? 'Kalendarz świąt odświeżony' : 'Nie udało się odświeżyć kalendarza',
      });
    }
  } catch {
    calendarLoaded = true;
    if (force) {
      void host.toast({ kind: 'error', message: 'Nie udało się odświeżyć kalendarza' });
    }
  } finally {
    calendarBusy = false;
    view?.setBusy(false);
    view?.update(true);
    scheduleRefresh();
  }
}

function scheduleRefresh(now = Date.now()) {
  if (refreshTimer !== null) {
    window.clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  const delay = currentYearUsable(calendar, now) ? REFRESH_OK_MS : REFRESH_RETRY_MS;
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void loadCalendarData(false);
  }, delay);
}

function tick() {
  if (!view) return;
  const year = beijingYear(Date.now());
  if (loadedYear !== null && year !== loadedYear) {
    void loadCalendarData(false);
  }
  view.update(false);
}

function scheduleStatusHeight(el) {
  requestAnimationFrame(() => {
    if (!el.isConnected) return;
    if (view?.kind !== 'status') return;
    const height = clamp(Math.ceil(el.getBoundingClientRect().height), 24, 480);
    if (height !== statusHeight) {
      statusHeight = height;
      void host.setHeight(height).catch(() => {});
    }
  });
}

function buildRibbon(container, day) {
  container.replaceChildren();
  const span = day.end - day.start;
  for (const interval of day.intervals) {
    const block = document.createElement('span');
    block.className = 'dh-ribbon-block';
    block.style.left = `${((interval.start - day.start) / span) * 100}%`;
    block.style.width = `${((interval.end - interval.start) / span) * 100}%`;
    container.append(block);
  }
}

function mountStatus() {
  const el = document.createElement('div');
  el.className = 'dh dh-status';
  el.innerHTML = `
    <div class="dh-status-top">
      <span class="dh-state" role="status" aria-live="polite"><span class="dh-dot" aria-hidden="true"></span><span class="dh-state-text"></span></span>
      <span class="dh-mult"></span>
    </div>
    <div class="dh-status-next">
      <span class="dh-next-label"></span>
      <span class="dh-countdown"></span>
    </div>
    <div class="dh-ribbon" role="img">
      <div class="dh-ribbon-track">
        <div class="dh-ribbon-peaks"></div>
        <div class="dh-ribbon-now"></div>
      </div>
    </div>
    <div class="dh-dayline">
      <span class="dh-dayline-text"></span>
      <span class="dh-warn" hidden title="Kalendarz świąt niedostępny — pokazuję tylko szczyty pon–pt" aria-label="Kalendarz świąt niedostępny — pokazuję tylko szczyty pon–pt">!</span>
    </div>`;
  root.append(el);

  const refs = {
    state: el.querySelector('.dh-state'),
    stateText: el.querySelector('.dh-state-text'),
    mult: el.querySelector('.dh-mult'),
    nextLabel: el.querySelector('.dh-next-label'),
    countdown: el.querySelector('.dh-countdown'),
    ribbon: el.querySelector('.dh-ribbon'),
    peaks: el.querySelector('.dh-ribbon-peaks'),
    now: el.querySelector('.dh-ribbon-now'),
    dayline: el.querySelector('.dh-dayline-text'),
    warn: el.querySelector('.dh-warn'),
  };

  let lastStructural = '';

  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => scheduleStatusHeight(el))
    : null;
  observer?.observe(el);
  const handleResize = () => scheduleStatusHeight(el);
  window.addEventListener('resize', handleResize);

  return {
    kind: 'status',
    destroy() {
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
    },
    setBusy() {},
    update() {
      const now = Date.now();
      const peak = isPeakAt(now, calendar.offDays);
      const transition = nextTransition(now, calendar.offDays);
      const day = localDay(now, calendar.offDays);
      const structural = `${day.dateKey}|${calendarStamp}`;

      refs.state.classList.toggle('is-peak', peak);
      refs.state.classList.toggle('is-off', !peak);
      const stateLabel = peak ? 'Szczyt' : 'Poza szczytem';
      if (refs.stateText.textContent !== stateLabel) {
        refs.stateText.textContent = stateLabel;
      }
      refs.mult.textContent = peak ? '2× poza szczytem' : '50% taniej';
      refs.nextLabel.textContent = peak ? 'Poza szczytem za' : 'Szczyt za';
      refs.countdown.textContent = formatCountdown(transition - now);

      const title = ribbonTitle(day);
      refs.ribbon.title = title;
      refs.ribbon.setAttribute('aria-label', title);

      if (structural !== lastStructural) {
        lastStructural = structural;
        buildRibbon(refs.peaks, day);
      }

      refs.now.style.left = nowMarkerLeft(now, day);
      if (!calendarLoaded) {
        refs.dayline.textContent = 'Ładowanie kalendarza świąt…';
      } else if (!currentYearUsable(calendar, now)) {
        refs.dayline.textContent = 'Tylko pon–pt · brak kalendarza';
      } else {
        refs.dayline.textContent = daylineText(day, now);
      }
      refs.warn.hidden = !(calendarLoaded && !currentYearUsable(calendar, now));

      scheduleStatusHeight(el);
    },
  };
}

function buildPriceTable() {
  const table = document.createElement('table');
  table.className = 'dh-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const [label, className] of [
    ['Ceny za 1M tokenów', ''],
    ['Szczyt', 'dh-price-peak'],
    ['Poza szczytem', 'dh-price-off'],
  ]) {
    const th = document.createElement('th');
    th.textContent = label;
    if (className) th.className = className;
    headRow.append(th);
  }
  thead.append(headRow);
  table.append(thead);

  const tbody = document.createElement('tbody');
  const items = [
    ['Wejście (bez cache)', 'cacheMiss'],
    ['Wejście (cache)', 'cacheHit'],
    ['Wyjście', 'output'],
  ];
  for (const [model, prices] of Object.entries(PRICES)) {
    const modelRow = document.createElement('tr');
    modelRow.className = 'dh-model-row';
    const modelCell = document.createElement('th');
    modelCell.colSpan = 3;
    modelCell.textContent = model;
    modelRow.append(modelCell);
    tbody.append(modelRow);

    for (const [label, key] of items) {
      const row = document.createElement('tr');
      const name = document.createElement('td');
      name.textContent = label;
      const peak = document.createElement('td');
      peak.className = 'dh-price-peak';
      peak.textContent = formatPrice(prices.peak[key]);
      const off = document.createElement('td');
      off.className = 'dh-price-off';
      off.textContent = formatPrice(prices.off[key]);
      row.append(name, peak, off);
      tbody.append(row);
    }
  }
  table.append(tbody);
  return table;
}

function buildPriceCards() {
  const cards = document.createElement('div');
  cards.className = 'dh-cards';
  const items = [
    ['Wejście (bez cache)', 'cacheMiss'],
    ['Wejście (cache)', 'cacheHit'],
    ['Wyjście', 'output'],
  ];

  for (const [tone, label] of [['peak', 'Szczyt'], ['off', 'Poza szczytem']]) {
    const card = document.createElement('div');
    card.className = `dh-price-card dh-price-card-${tone}`;
    const head = document.createElement('div');
    head.className = 'dh-price-card-head';
    head.textContent = label;
    card.append(head);

    for (const [model, prices] of Object.entries(PRICES)) {
      const modelName = document.createElement('div');
      modelName.className = 'dh-card-model';
      modelName.textContent = model;
      card.append(modelName);
      for (const [itemLabel, key] of items) {
        const row = document.createElement('div');
        row.className = 'dh-card-row';
        const name = document.createElement('span');
        name.textContent = itemLabel;
        const value = document.createElement('span');
        value.className = 'dh-card-value';
        value.textContent = formatPrice(prices[tone][key]);
        row.append(name, value);
        card.append(row);
      }
    }
    cards.append(card);
  }
  return cards;
}

function mountFull() {
  const el = document.createElement('div');
  el.className = 'dh dh-panel';
  el.innerHTML = `
    <header class="dh-header">
      <div class="dh-header-top">
        <span class="dh-pill"><span class="dh-dot" aria-hidden="true"></span><span class="dh-pill-text" role="status" aria-live="polite"></span></span>
        <span class="dh-mult"></span>
      </div>
      <div class="dh-next-label"></div>
      <div class="dh-countdown"></div>
      <div class="dh-transition"></div>
    </header>
    <section class="dh-section">
      <div class="dh-section-head"><span class="dh-hours-label">24 godziny</span><span class="dh-timeline-date"></span></div>
      <div class="dh-timeline" role="img">
        <div class="dh-timeline-track">
          <div class="dh-timeline-peaks"></div>
          <div class="dh-timeline-now"></div>
        </div>
        <div class="dh-ticks" aria-hidden="true"></div>
      </div>
    </section>
    <section class="dh-section">
      <div class="dh-section-head"><span>Kolejne 7 dni</span></div>
      <div class="dh-days-note">Szczyt w dni robocze według UTC; godziny w strefie Europe/Warsaw.</div>
      <div class="dh-days"></div>
    </section>
    <section class="dh-section dh-prices">
      <div class="dh-price-table-wrap"></div>
      <div class="dh-cards-wrap"></div>
      <div class="dh-price-note"></div>
    </section>
    <footer class="dh-footer">
      <div class="dh-source-line"></div>
      <button type="button" class="dh-refresh" data-action="refresh">Odśwież</button>
    </footer>
    <div class="dh-notes"></div>`;
  root.append(el);

  const refs = {
    pill: el.querySelector('.dh-pill'),
    pillText: el.querySelector('.dh-pill-text'),
    mult: el.querySelector('.dh-mult'),
    nextLabel: el.querySelector('.dh-next-label'),
    countdown: el.querySelector('.dh-countdown'),
    transition: el.querySelector('.dh-transition'),
    timeline: el.querySelector('.dh-timeline'),
    hoursLabel: el.querySelector('.dh-hours-label'),
    timelineDate: el.querySelector('.dh-timeline-date'),
    peaks: el.querySelector('.dh-timeline-peaks'),
    now: el.querySelector('.dh-timeline-now'),
    ticks: el.querySelector('.dh-ticks'),
    days: el.querySelector('.dh-days'),
    sourceLine: el.querySelector('.dh-source-line'),
    refresh: el.querySelector('.dh-refresh'),
    notes: el.querySelector('.dh-notes'),
    priceNote: el.querySelector('.dh-price-note'),
    tableWrap: el.querySelector('.dh-price-table-wrap'),
    cardsWrap: el.querySelector('.dh-cards-wrap'),
  };

  refs.tableWrap.append(buildPriceTable());
  refs.cardsWrap.append(buildPriceCards());

  const priceNote = document.createTextNode(`Ceny zweryfikowane ${formatCalendarDate(dateKeyToMs(PRICES_VERIFIED))} · `);
  const pricingLink = document.createElement('button');
  pricingLink.type = 'button';
  pricingLink.className = 'dh-link';
  pricingLink.dataset.action = 'pricing';
  pricingLink.textContent = 'Cennik DeepSeek ↗';
  refs.priceNote.append(priceNote, pricingLink);

  el.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'pricing') {
      void host.openUrl('https://api-docs.deepseek.com/quick_start/pricing/');
    } else if (action === 'refresh') {
      void loadCalendarData(true);
    } else if (action === 'source') {
      const url = target.dataset.url;
      if (url && isHttpUrl(url)) void host.openUrl(url);
    }
  });

  let lastDayKey = '';
  let lastStamp = -1;
  let lastLocale = '';

  const paintTimeline = (day) => {
    refs.peaks.replaceChildren();
    const span = day.end - day.start;
    refs.hoursLabel.textContent = hoursLabel(Math.round(span / 3600000));
    for (const interval of day.intervals) {
      const block = document.createElement('span');
      block.className = 'dh-timeline-block';
      block.style.left = `${((interval.start - day.start) / span) * 100}%`;
      block.style.width = `${((interval.end - interval.start) / span) * 100}%`;
      block.title = `Szczyt ${formatLocalDuration(interval)} czasu lokalnego`;
      refs.peaks.append(block);
    }

    refs.ticks.replaceChildren();
    const [year, month, date] = localDateKey(day.start).split('-').map(Number);
    const marks = [0, 6, 12, 18].map((hour) => ({
      hour,
      at: clamp(wallTimeToUtc(year, month, date, hour), day.start, day.end),
    }));
    marks.push({ hour: null, at: day.end });
    for (const mark of marks) {
      const tick = document.createElement('span');
      tick.className = 'dh-tick';
      if (mark.hour === 0) tick.classList.add('is-first');
      if (mark.hour === null) tick.classList.add('is-last');
      if (mark.hour === 6 || mark.hour === 18) tick.classList.add('dh-tick-6');
      tick.style.left = `${clamp(((mark.at - day.start) / span) * 100, 0, 100)}%`;
      tick.textContent = mark.hour === null
        ? String(Math.round(span / 3600000))
        : String(mark.hour).padStart(2, '0');
      refs.ticks.append(tick);
    }
    refs.timelineDate.textContent = formatLocalWeekday(day.start + (day.end - day.start) / 2);
  };

  const paintDays = (now) => {
    refs.days.replaceChildren();
    const days = localDays(now, calendar.offDays, 7);
    days.forEach((day, index) => {
      const row = document.createElement('div');
      row.className = 'dh-day-row';
      if (index === 0) {
        row.classList.add('is-today');
        row.setAttribute('aria-current', 'date');
      }
      if (day.intervals.length === 0) row.classList.add('is-off');

      const label = document.createElement('span');
      label.className = 'dh-day-label';
      label.textContent = formatLocalWeekday(day.start + (day.end - day.start) / 2);
      row.append(label);

      const windows = document.createElement('span');
      windows.className = 'dh-day-windows';
      if (day.intervals.length === 0) {
        const off = document.createElement('span');
        off.className = 'dh-off';
        const dot = document.createElement('span');
        dot.className = 'dh-dot dh-dot-off';
        dot.setAttribute('aria-hidden', 'true');
        off.append(dot, document.createTextNode('poza szczytem cały dzień'));
        windows.append(off);
      } else {
        for (const interval of day.intervals) {
          const pill = document.createElement('span');
          pill.className = 'dh-window';
          pill.textContent = formatLocalDuration(interval);
          windows.append(pill);
        }
      }
      row.append(windows);
      refs.days.append(row);
    });
  };

  const paintSource = (now) => {
    refs.sourceLine.replaceChildren();
    const year = beijingYear(now);
    const entry = calendar.entries.find((item) => item.year === year);
    const usable = Boolean(entry) && entry.status !== 'missing' && entry.notPublished !== true;

    if (!calendarLoaded) {
      refs.sourceLine.append(document.createTextNode('Kalendarz: ładowanie…'));
    } else if (!usable) {
      refs.sourceLine.append(
        document.createTextNode('Kalendarz niedostępny — tylko pon–pt'),
      );
    } else {
      const datasetLabel = entry.dataset === 'chinese-days'
        ? 'Kalendarz: zapasowy chinese-days'
        : 'Kalendarz: oficjalny harmonogram Rady Państwa';
      refs.sourceLine.append(document.createTextNode(
        entry.fetchedAt
          ? `${datasetLabel} · pobrano ${formatCalendarDate(entry.fetchedAt)}`
          : datasetLabel,
      ));

      const sourceUrl = entry.papers?.[0] ?? null;
      if (sourceUrl && isHttpUrl(sourceUrl)) {
        refs.sourceLine.append(document.createTextNode(' · '));
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'dh-link';
        link.dataset.action = 'source';
        link.dataset.url = sourceUrl;
        link.textContent = 'źródło ↗';
        refs.sourceLine.append(link);
      }
    }

    refs.notes.replaceChildren();
    if (!calendarLoaded) {
      const note = document.createElement('div');
      note.className = 'dh-note';
      note.textContent = 'Ładowanie kalendarza świąt…';
      refs.notes.append(note);
    } else if (!usable) {
      const note = document.createElement('div');
      note.className = 'dh-note is-warn';
      note.textContent = 'Kalendarz świąt niedostępny — pokazuję tylko godziny szczytu pon–pt';
      refs.notes.append(note);
    } else if (calendar.stale) {
      const note = document.createElement('div');
      note.className = 'dh-note';
      note.textContent = 'Pokazuję zapisany kalendarz';
      refs.notes.append(note);
    }
    const nextEntry = calendar.entries.find((item) => item.year === year + 1);
    if (nextEntry?.notPublished) {
      const note = document.createElement('div');
      note.className = 'dh-note';
      note.textContent = `Kalendarz na ${year + 1} jeszcze nieopublikowany`;
      refs.notes.append(note);
    } else if (nextEntry?.status === 'missing') {
      const note = document.createElement('div');
      note.className = 'dh-note';
      note.textContent = 'Kalendarz na przyszły rok niedostępny';
      refs.notes.append(note);
    }
  };

  return {
    kind: 'full',
    setBusy(busy) {
      refs.refresh.disabled = busy;
    },
    update(force) {
      const now = Date.now();
      const peak = isPeakAt(now, calendar.offDays);
      const transition = nextTransition(now, calendar.offDays);
      const day = localDay(now, calendar.offDays);

      refs.pill.classList.toggle('is-peak', peak);
      refs.pill.classList.toggle('is-off', !peak);
      const pillLabel = peak ? 'SZCZYT' : 'POZA SZCZYTEM';
      if (refs.pillText.textContent !== pillLabel) {
        refs.pillText.textContent = pillLabel;
      }
      refs.mult.textContent = peak ? '2× poza szczytem' : '50% ceny szczytu';
      refs.nextLabel.textContent = peak ? 'Ceny poza szczytem od' : 'Ceny szczytu od';
      refs.countdown.textContent = formatCountdown(transition - now);
      refs.transition.textContent = `o ${formatLocalTime(transition)} czasu lokalnego · ${relativeDay(now, transition)}`;

      const locale = UI_LOCALE;
      const structural = force === true
        || day.dateKey !== lastDayKey
        || calendarStamp !== lastStamp
        || locale !== lastLocale;
      if (structural) {
        lastDayKey = day.dateKey;
        lastStamp = calendarStamp;
        lastLocale = locale;
        paintTimeline(day);
        paintDays(now);
        paintSource(now);
      }

      refs.now.style.left = nowMarkerLeft(now, day);

      const labelTitle = ribbonTitle(day);
      refs.timeline.setAttribute(
        'aria-label',
        `${labelTitle} Teraz ${formatLocalTime(now)}.`,
      );
    },
  };
}

host.onReady((next) => {
  applyHostReady(next, document.documentElement);
  if (next.surface === 'background') return;
  if (!['panel', 'dialog', 'page', 'status'].includes(next.surface)) return;
  context = next;

  const kind = next.surface === 'status' ? 'status' : 'full';
  if (!view || view.kind !== kind) {
    view?.destroy?.();
    root.replaceChildren();
    view = kind === 'status' ? mountStatus() : mountFull();
  }
  view.update(true);

  if (!started) {
    started = true;
    window.setInterval(tick, 1000);
    void loadCalendarData(false);
  }
});
