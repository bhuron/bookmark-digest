import { describe, it, expect } from '@jest/globals';
import { dedupeRepeatedBlocks } from '../contentDedupe.js';

const BODY = [
  '<p>One paragraph.</p>',
  '<figure><img src="/a.jpg" alt="A caption"><figcaption>A caption</figcaption></figure>',
  '<p>Two paragraph.</p>',
  '<p>Three paragraph.</p>',
  '<p>Four paragraph.</p>'
].join('');

describe('dedupeRepeatedBlocks', () => {
  it('removes a repeated trailing copy of the article body', () => {
    const html = `<div class="body"><p>Unique intro.</p>${BODY}<div class="duplicate">${BODY}</div></div>`;

    const out = dedupeRepeatedBlocks(html);

    expect((out.match(/<img/g) || []).length).toBe(1);
    expect((out.match(/One paragraph\./g) || []).length).toBe(1);
    expect(out).toContain('Unique intro.');
    expect(out).not.toContain('class="duplicate"');
  });

  it('leaves an article without a repeated tail untouched', () => {
    const html = `<p>Intro.</p>${BODY}`;
    expect(dedupeRepeatedBlocks(html)).toBe(html);
  });

  it('does not remove a short repeated phrase at the end', () => {
    const html = `${BODY}<p>One paragraph.</p><p>Two paragraph.</p>`;
    expect(dedupeRepeatedBlocks(html)).toBe(html);
  });

  it('handles empty input', () => {
    expect(dedupeRepeatedBlocks('')).toBe('');
    expect(dedupeRepeatedBlocks(null)).toBe(null);
  });
});
