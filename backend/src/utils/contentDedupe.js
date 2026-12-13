import { JSDOM } from 'jsdom';

// The block-level elements that carry article content. Containers such as
// <div> and <article> are deliberately excluded so a flat sequence of blocks
// can be compared across the two copies.
const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, figure, ul, ol, blockquote, table, pre, dl';

function normalize(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function blockSignature(element) {
  if (element.tagName === 'FIGURE') {
    const caption = normalize(element.querySelector('figcaption')?.textContent);
    const alt = [...element.querySelectorAll('img')]
      .map(img => normalize(img.getAttribute('alt')))
      .join(' ');
    return `figure:${caption}|${alt}`;
  }

  return `${element.tagName}:${normalize(element.textContent)}`;
}

function pruneEmpty(element, body) {
  let current = element;

  while (current && current !== body) {
    const hasContent = normalize(current.textContent)
      || current.querySelector('img, picture, svg, video, audio, figcaption, table');
    if (hasContent) break;

    const parent = current.parentElement;
    current.remove();
    current = parent;
  }
}

/**
 * Remove a repeated trailing copy of an article body.
 *
 * Some sites (SCMP, for example) ship the server-rendered body and a second,
 * hidden React-rendered copy in the captured markup. Readability keeps both,
 * so the book shows the article twice and downloads every image twice.
 *
 * The function compares the flat sequence of content blocks and removes the
 * later copy only when a long, contiguous sequence is repeated at the end of
 * the article. Short repeated paragraphs are left alone.
 *
 * @param {string} html
 * @returns {string}
 */
export function dedupeRepeatedBlocks(html) {
  if (!html || typeof html !== 'string') return html;

  const dom = new JSDOM(`<body>${html}</body>`);
  const document = dom.window.document;
  const body = document.body;

  const blocks = [...body.querySelectorAll(BLOCK_SELECTOR)]
    .filter(element => !element.parentElement.closest(BLOCK_SELECTOR));

  if (blocks.length < 10) return html;

  const signatures = blocks.map(blockSignature);
  const total = blocks.length;
  const minBlocks = 5;
  const minFraction = 0.25;

  let best = null;

  for (let duplicateStart = 1; duplicateStart < total; duplicateStart++) {
    for (let originalStart = 0; originalStart < duplicateStart; originalStart++) {
      let length = 0;

      while (
        duplicateStart + length < total
        && signatures[originalStart + length] === signatures[duplicateStart + length]
      ) {
        length += 1;
      }

      const reachesEnd = duplicateStart + length === total;
      const substantial = length >= minBlocks && length >= Math.ceil(total * minFraction);

      if (reachesEnd && substantial && (!best || length > best.length)) {
        best = { duplicateStart, length };
      }
    }
  }

  if (!best) return html;

  for (let index = best.duplicateStart; index < total; index++) {
    const block = blocks[index];
    const parent = block.parentElement;
    block.remove();
    pruneEmpty(parent, body);
  }

  return body.innerHTML;
}
