import sharp from 'sharp';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath, pathToFileURL } from 'url';

import { getConfig } from '../config.js';
import logger from '../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Cover Image Generator
 * Creates EPUB cover images with the configured artwork and a typographic overlay.
 */
class CoverGenerator {
  constructor() {
    // The artwork lives in the repository root, next to backend/
    this.defaultCoverPath = path.join(__dirname, '../../../news-1.png');
    this.outputDir = path.resolve(getConfig('EPUB_EXPORT_DIR', './epub-exports'));
    this.fontsDir = path.join(__dirname, '../../assets/fonts/literata');
    this.targetWidth = 1600;
  }

  /**
   * Generate a cover image for EPUB
   * @param {string} title - EPUB title
   * @param {number} articleCount - Number of articles
   * @param {string} author - Author name
   * @param {string|null} customImagePath - Path to custom background image
   * @param {object} options - { language, labels, date }
   * @returns {Promise<string>} Path to generated cover image
   */
  async generateCover(title, articleCount, author = 'Bookmark Digest', customImagePath = null, options = {}) {
    const timestamp = Date.now();
    const coverPath = path.join(this.outputDir, `cover-${timestamp}.jpg`);
    const backgroundPath = customImagePath || this.defaultCoverPath;

    try {
      await fs.mkdir(this.outputDir, { recursive: true });

      const metadata = await sharp(backgroundPath).metadata();
      const sourceWidth = metadata.width || 1200;
      const sourceHeight = metadata.height || 1600;
      const width = this.targetWidth;
      const height = Math.min(
        Math.max(Math.round(width * sourceHeight / sourceWidth), 1600),
        3200
      );

      const svg = this._createSvgOverlay(
        title,
        articleCount,
        author,
        width,
        height,
        options
      );

      await sharp(backgroundPath)
        .rotate()
        .resize({
          width,
          height,
          fit: 'cover',
          position: 'centre',
          kernel: 'lanczos3'
        })
        .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
        .jpeg({ quality: 88, progressive: true, mozjpeg: true })
        .toFile(coverPath);

      logger.info('Cover image generated', {
        path: coverPath,
        title,
        articleCount,
        width,
        height
      });
      return coverPath;
    } catch (error) {
      logger.error('Failed to generate cover image', { error: error.message });
      throw error;
    }
  }

  /**
   * Create the SVG overlay with the cover typography
   */
  _createSvgOverlay(title, articleCount, author, width, height, options = {}) {
    const language = options.language || 'en';
    const labels = options.labels || {
      articles: n => `${n} article${n === 1 ? '' : 's'}`
    };
    const date = options.date instanceof Date ? options.date : new Date();

    const dateText = this._formatDate(date, language);
    const countText = String(labels.articles(articleCount)).toUpperCase();
    const padding = Math.round(width * 0.07);
    const contentWidth = width - padding * 2;

    const displayTitle = this._truncateText(title, 95);
    const titleLength = displayTitle.length;
    let titleSize = Math.round(width * 0.072);
    if (titleLength > 26) titleSize = Math.round(width * 0.064);
    if (titleLength > 42) titleSize = Math.round(width * 0.056);
    if (titleLength > 58) titleSize = Math.round(width * 0.050);
    if (titleLength > 72) titleSize = Math.round(width * 0.045);

    const maxWidth = contentWidth * 0.96;
    let lines = this._wrapToWidth(displayTitle, titleSize, maxWidth);

    // Cyrillic and accented capitals are wider than a character count implies;
    // shrink the title until every line is estimated to fit the cover.
    let guard = 0;
    while (lines.some(line => this._estimateWidth(line, titleSize) > maxWidth)
      && titleSize > 56
      && guard < 24) {
      titleSize -= 2;
      guard += 1;
      lines = this._wrapToWidth(displayTitle, titleSize, maxWidth);
    }

    // A single very long word can still exceed the line; clip it with an ellipsis.
    lines = lines.map(line => this._truncateToWidth(line, titleSize, maxWidth));

    if (lines.length > 3) {
      lines = lines.slice(0, 3);
      const last = lines[2].replace(/…$/, '');
      lines[2] = this._truncateToWidth(`${last}…`, titleSize, maxWidth);
    }

    const lineHeight = Math.round(titleSize * 1.16);
    const titleTop = Math.round(height * 0.45);
    const ruleY = titleTop + lines.length * lineHeight + Math.round(titleSize * 0.45);

    const titleSpans = lines.map((line, index) => (
      index === 0
        ? `<tspan x="${padding}">${this._escapeXml(line)}</tspan>`
        : `<tspan x="${padding}" dy="${lineHeight}">${this._escapeXml(line)}</tspan>`
    )).join('');

    const badgeFont = Math.round(width * 0.016);
    const badgeHeight = Math.round(width * 0.042);
    const badgeWidth = Math.max(
      Math.round(width * 0.12),
      Math.round(countText.length * badgeFont * 0.62) + 56
    );
    const badgeX = width - padding - badgeWidth;
    const badgeY = padding;

    const authorText = this._truncateText(author, 42);
    const authorY = height - padding - Math.round(width * 0.032);
    const imprintY = height - padding;
    const accentY = imprintY + Math.round(width * 0.018);

    return `
      <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="overlay" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.72"/>
            <stop offset="55%" stop-color="#0f172a" stop-opacity="0.64"/>
            <stop offset="100%" stop-color="#0f172a" stop-opacity="0.88"/>
          </linearGradient>
          <linearGradient id="text-shade" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.38"/>
            <stop offset="70%" stop-color="#0f172a" stop-opacity="0"/>
          </linearGradient>
          <style>
            ${this._fontFaces()}
          </style>
        </defs>

        <rect width="100%" height="100%" fill="url(#overlay)"/>
        <rect width="100%" height="100%" fill="url(#text-shade)"/>

        <g font-family="Literata Cover, 'DejaVu Serif', Georgia, serif" style="font-variation-settings: 'opsz' 16, 'wght' 400">
          <text x="${padding}" y="${padding + Math.round(width * 0.022)}"
                font-size="${Math.round(width * 0.016)}"
                font-weight="400"
                fill="#f0eadf"
                letter-spacing="1.5">
            ${this._escapeXml(dateText)}
          </text>

          <g transform="translate(${badgeX}, ${badgeY})">
            <rect width="${badgeWidth}" height="${badgeHeight}" rx="${badgeHeight / 2}"
                  fill="#c9a86a"/>
            <text x="${badgeWidth / 2}" y="${badgeHeight / 2 + badgeFont * 0.35}"
                  font-size="${badgeFont}"
                  font-weight="700"
                  style="font-variation-settings: 'opsz' 24, 'wght' 700"
                  fill="#1b2430"
                  text-anchor="middle"
                  letter-spacing="0.8">
              ${this._escapeXml(countText)}
            </text>
          </g>

          <text x="${padding}" y="${titleTop}"
                font-family="Literata Cover, 'DejaVu Serif', Georgia, serif" style="font-variation-settings: 'opsz' 72, 'wght' 700"
                font-size="${titleSize}"
                font-weight="700"
                fill="#faf6ec"
                letter-spacing="-0.5">
            ${titleSpans}
          </text>

          <line x1="${padding}" y1="${ruleY}" x2="${width - padding}" y2="${ruleY}"
                stroke="#c9a86a" stroke-width="1.5" stroke-dasharray="6 6" opacity="0.8"/>

          <text x="${padding}" y="${authorY}"
                font-size="${Math.round(width * 0.02)}"
                font-weight="400"
                fill="#f0eadf">
            ${this._escapeXml(authorText)}
          </text>

          <text x="${padding}" y="${imprintY}"
                font-size="${Math.round(width * 0.0135)}"
                font-weight="700"
                fill="#cbc4b6"
                letter-spacing="4">
            BOOKMARK DIGEST
          </text>

          <line x1="${padding}" y1="${accentY}" x2="${padding + Math.round(width * 0.06)}" y2="${accentY}"
                stroke="#c9a86a" stroke-width="3" stroke-linecap="round"/>
        </g>
      </svg>
    `.trim();
  }

  _fontFaces() {
    const variable = pathToFileURL(path.join(this.fontsDir, 'Literata-Variable.ttf')).href;

    return `
      @font-face {
        font-family: "Literata Cover";
        font-style: normal;
        font-weight: 400;
        src: url("${variable}") format("truetype");
      }
    `.replace(/&/g, '&amp;');
  }

  _formatDate(date, language) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(language || 'en', { dateStyle: 'long' }).format(date);
    } catch {
      return date.toISOString().slice(0, 10);
    }
  }

  /**
   * Truncate text to max length
   */
  _truncateText(text, maxLength) {
    const value = String(text || '');
    if (value.length <= maxLength) return value;
    return `${value.substring(0, maxLength - 1).trimEnd()}…`;
  }

  /**
   * Escape special XML characters
   */
  _escapeXml(text) {
    if (!text) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  /**
   * Approximate the rendered width of a string in Literata. A little
   * conservative, which keeps long Cyrillic or accented titles inside the cover.
   */
  _estimateWidth(text, fontSize) {
    let units = 0;
    for (const character of String(text || '')) {
      if (character === ' ') units += 0.27;
      else if ('—–'.includes(character)) units += 0.6;
      else if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(character)) units += 1;
      else if (/\p{Script=Arabic}|\p{Script=Hebrew}|\p{Script=Devanagari}/u.test(character)) units += 0.6;
      else if (/\p{Lu}/u.test(character)) units += 0.72;
      else if (/\p{Ll}/u.test(character)) units += 0.58;
      else if (/\p{Nd}/u.test(character)) units += 0.58;
      else if (character.codePointAt(0) > 0x7f) units += 0.6;
      else units += 0.34;
    }
    return units * fontSize;
  }

  _wrapToWidth(text, fontSize, maxWidth) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';

    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (!line || this._estimateWidth(candidate, fontSize) <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }

    if (line) lines.push(line);
    return lines;
  }

  _truncateToWidth(text, fontSize, maxWidth) {
    let value = String(text || '');
    if (this._estimateWidth(value, fontSize) <= maxWidth) return value;

    while (value.length > 1 && this._estimateWidth(value, fontSize) > maxWidth) {
      value = value.slice(0, -1);
    }
    return `${value.trimEnd()}…`;
  }
}

// Create singleton instance
const coverGenerator = new CoverGenerator();

export default coverGenerator;
