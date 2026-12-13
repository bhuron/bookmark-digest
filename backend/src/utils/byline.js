const MONTH_FIRST = '[A-Z][a-z]{2,9}\\.?\\s+\\d{1,2},?\\s+\\d{4}';
const DAY_FIRST = '\\d{1,2}\\s+[A-Z][a-z]{2,9}\\.?\\s+\\d{4}';
const DATE_PATTERN = new RegExp(`(?:${MONTH_FIRST}|${DAY_FIRST})`);

const STOP_PATTERN = /(?:published|updated|last updated|print this page|\bsave\b|\bshare\b|\bcomments?\b|\blisten\b|\bfollow\b|\bsubscribe\b|\bsign in\b|\blog in\b|\b\d+\s*min(?:ute)?s?\s+read\b)/i;

/**
 * Turn a raw Readability byline into something a reader can use.
 *
 * Publishers concatenate the author, dateline, publish date, comment count and
 * toolbar labels into one text node; FT produces "Emma Jacobs in London
 * PublishedDec 12 2026478Print this page". The EPUB already prints the date
 * separately, so cut at the first publication/toolbar marker and keep the
 * author (and dateline) only.
 *
 * @param {string|null|undefined} raw
 * @returns {string}
 */
export function cleanByline(raw) {
  if (typeof raw !== 'string') return '';

  let value = raw.replace(/\s+/g, ' ').trim();
  if (!value) return '';

  const stop = value.search(STOP_PATTERN);
  if (stop !== -1) value = value.slice(0, stop);

  // A date appended without a "Published" marker: "Jane Doe, December 12, 2026"
  value = value.replace(new RegExp(`[\\s,;|·-]+${DATE_PATTERN.source}\\s*$`, 'i'), '');
  value = value.replace(/[\s,;|·-]+\d{1,6}\s*$/, '');

  value = value
    .replace(/^\s*(?:by|written by)\s+/i, '')
    .replace(/[\s,;:|·–—-]+$/g, '')
    .replace(/^\s*[\s,;:|·–—-]+/g, '')
    .trim();

  return value;
}

/**
 * Recover a publication date that a publisher embedded in the byline.
 *
 * @param {string|null|undefined} raw
 * @returns {Date|null}
 */
export function extractPublishedDate(raw) {
  if (typeof raw !== 'string') return null;

  const published = raw.match(new RegExp(`(?:published|updated)\\s*:?\\s*(${MONTH_FIRST}|${DAY_FIRST})`, 'i'));
  const candidate = published ? published[1] : (raw.match(DATE_PATTERN)?.[0] || null);
  if (!candidate) return null;

  const date = new Date(candidate);
  if (Number.isNaN(date.getTime())) return null;

  // These are calendar dates, not instants; anchor at local noon so a
  // western/eastern time zone cannot move the displayed day.
  date.setHours(12, 0, 0, 0);
  return date;
}
