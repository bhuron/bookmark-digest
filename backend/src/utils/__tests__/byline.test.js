import { describe, it, expect } from '@jest/globals';
import { cleanByline, extractPublishedDate } from '../byline.js';

describe('cleanByline', () => {
  it('removes the date, comment count and print button glued to an FT byline', () => {
    const raw = 'Emma Jacobs in LondonPublishedDec 12 2026478Print this page';
    expect(cleanByline(raw)).toBe('Emma Jacobs in London');
  });

  it('keeps a plain author and dateline', () => {
    expect(cleanByline('Jane Doe in Paris')).toBe('Jane Doe in Paris');
  });

  it('removes a leading By and a Published marker', () => {
    expect(cleanByline('By Jane Doe | Published: 12 December 2026')).toBe('Jane Doe');
  });

  it('removes a trailing date without a Published marker', () => {
    expect(cleanByline('Jane Doe, December 12, 2026')).toBe('Jane Doe');
  });

  it('keeps a reporter role', () => {
    expect(cleanByline('Jane Doe, Senior Reporter')).toBe('Jane Doe, Senior Reporter');
  });

  it('returns an empty string for toolbar-only input', () => {
    expect(cleanByline('Print this page')).toBe('');
    expect(cleanByline('PublishedDec 12 2026478Print this page')).toBe('');
  });

  it('handles non-strings', () => {
    expect(cleanByline(null)).toBe('');
    expect(cleanByline(undefined)).toBe('');
    expect(cleanByline(42)).toBe('');
  });
});

describe('extractPublishedDate', () => {
  it('recovers the FT date glued to the byline', () => {
    const date = extractPublishedDate('Emma Jacobs in LondonPublishedDec 12 2026478Print this page');
    expect(date).toBeInstanceOf(Date);
    expect(date.toISOString().slice(0, 10)).toBe('2026-12-12');
  });

  it('recovers a day-first date after Published', () => {
    const date = extractPublishedDate('By Jane Doe, Published 12 December 2026');
    expect(date.toISOString().slice(0, 10)).toBe('2026-12-12');
  });

  it('returns null when there is no date', () => {
    expect(extractPublishedDate('Jane Doe')).toBeNull();
    expect(extractPublishedDate(null)).toBeNull();
  });
});
