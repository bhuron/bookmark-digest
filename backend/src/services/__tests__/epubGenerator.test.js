import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import fs from 'fs/promises';
import path from 'path';
import AdmZip from 'adm-zip';
import { execFileSync } from 'child_process';
import sharp from 'sharp';

import epubGenerator from '../epubGenerator.js';
import coverGenerator from '../coverGenerator.js';
import { getConnection } from '../../database/index.js';
import { setupTestDatabase, teardownTestDatabase } from '../../__tests__/utils/testDatabase.js';

jest.setTimeout(30000);

describe('EPUBGenerator', () => {
  // These tests exercise real SQL, so give the suite its own migrated database
  // instead of depending on one already existing on the machine
  beforeAll(async () => {
    await setupTestDatabase('epub-generator');
  });

  afterAll(() => {
    teardownTestDatabase();
  });

  describe('listExports', () => {
    it('should have listExports method', () => {
      expect(epubGenerator.listExports).toBeDefined();
      expect(typeof epubGenerator.listExports).toBe('function');
    });

    it('should return array of exports', () => {
      const result = epubGenerator.listExports(10);
      expect(Array.isArray(result)).toBe(true);
    });
  });

  describe('getExport', () => {
    it('should have getExport method', () => {
      expect(epubGenerator.getExport).toBeDefined();
      expect(typeof epubGenerator.getExport).toBe('function');
    });

    it('should throw error for non-existent export', () => {
      expect(() => {
        epubGenerator.getExport(999999);
      }).toThrow('Export not found');
    });
  });

  describe('_sanitizeFilename', () => {
    it('should sanitize filenames by removing special characters', () => {
      const filename = epubGenerator._sanitizeFilename('Test Title! With Special @#$ Characters');
      expect(filename).toMatch(/^[a-z0-9-]+$/);
      expect(filename).not.toContain('!');
      expect(filename).not.toContain('@');
      expect(filename).not.toContain('#');
      expect(filename).not.toContain('$');
    });

    it('should convert to lowercase', () => {
      const filename = epubGenerator._sanitizeFilename('UPPERCASE Title');
      expect(filename).toBe(filename.toLowerCase());
    });

    it('should replace spaces with hyphens', () => {
      const filename = epubGenerator._sanitizeFilename('test title here');
      expect(filename).toContain('-');
      expect(filename).not.toContain(' ');
    });

    it('should truncate long filenames', () => {
      const longTitle = 'a'.repeat(100);
      const filename = epubGenerator._sanitizeFilename(longTitle);
      expect(filename.length).toBeLessThanOrEqual(50);
    });

    it('should remove leading and trailing hyphens', () => {
      const filename = epubGenerator._sanitizeFilename('---test---');
      expect(filename).not.toMatch(/^-|-$/);
    });

    it('should keep accented Latin titles readable', () => {
      expect(epubGenerator._sanitizeFilename('Composer pour l’écran'))
        .toBe('composer-pour-l-ecran');
    });

    it('should fall back to a usable name for non-Latin titles', () => {
      expect(epubGenerator._sanitizeFilename('Типографика')).toBe('bookmark-digest');
    });
  });

  describe('_escapeHtml', () => {
    it('should escape HTML special characters', () => {
      expect(epubGenerator._escapeHtml('<div>')).toBe('&lt;div&gt;');
      expect(epubGenerator._escapeHtml('&')).toBe('&amp;');
      expect(epubGenerator._escapeHtml('"')).toBe('&quot;');
      expect(epubGenerator._escapeHtml("'")).toBe('&#039;');
    });

    it('should handle empty input', () => {
      expect(epubGenerator._escapeHtml('')).toBe('');
      expect(epubGenerator._escapeHtml(null)).toBe('');
      expect(epubGenerator._escapeHtml(undefined)).toBe('');
    });

    it('should escape mixed content', () => {
      const input = '<script>alert("XSS")</script>';
      const expected = '&lt;script&gt;alert(&quot;XSS&quot;)&lt;/script&gt;';
      expect(epubGenerator._escapeHtml(input)).toBe(expected);
    });
  });

  describe('_prepareCss', () => {
    it('should return CSS string', () => {
      const css = epubGenerator._prepareCss();
      expect(typeof css).toBe('string');
      expect(css.length).toBeGreaterThan(0);
    });

    it('should embed Literata and keep the body at the reader size', () => {
      const css = epubGenerator._prepareCss();
      expect(css).toContain('@font-face');
      expect(css).toContain('Literata');
      expect(css).toContain('font-size: 1em');
      expect(css).toContain('hyphens: auto');
      expect(css).toContain('text-align: justify');
      expect(css).toContain('line-height: 1.45');
      expect(css).toContain('Literata-Variable.ttf');
      expect(css).toContain('font-weight: 200 900');
      expect(css).toContain('font-optical-sizing: auto');
      expect(css).not.toContain('Literata Heading');
    });

    it('should include the book typography classes', () => {
      const css = epubGenerator._prepareCss();
      expect(css).toContain('.chapter-kicker');
      expect(css).toContain('.byline');
      expect(css).toContain('figure');
      expect(css).toContain('figcaption');
      expect(css).toContain('image-missing');
    });

    it('should include image styles', () => {
      const css = epubGenerator._prepareCss();
      expect(css).toContain('img');
      expect(css).toContain('max-width');
    });

    it('should include the font licence', () => {
      const css = epubGenerator._prepareCss();
      expect(css).toContain('SIL Open Font License');
    });
  });

  describe('_prepareArticleContent', () => {
    it('should build a book-like opener with language metadata', () => {
      const article = {
        title: 'Test Article',
        content_html: '<p>Test content</p>',
        author: 'Test Author',
        site_name: 'Test Site',
        published_at: '2024-01-01T00:00:00Z',
        url: 'https://example.com/test',
        language: 'en'
      };

      const content = epubGenerator._prepareArticleContent(article, 1, 3);
      expect(content).toContain('lang="en"');
      expect(content).toContain('Article 1 of 3');
      expect(content).toContain('Test Article');
      expect(content).toContain('Test Author');
      expect(content).toContain('Test Site');
      expect(content).toContain('epub:type="chapter"');
      expect(content).not.toContain('Chapter 1');
    });

    it('should localize the kicker and date per article language', () => {
      const french = epubGenerator._prepareArticleContent({
        title: 'Composer pour l’écran',
        content_html: '<p>Bonjour</p>',
        author: 'Élise Dupont',
        site_name: 'Le Journal',
        published_at: '2026-02-03',
        url: 'https://example.fr/typo',
        language: 'fr'
      }, 1, 3);

      expect(french).toContain('lang="fr"');
      expect(french).toContain('Article 1 sur 3');
      expect(french).toMatch(/3 février 2026/);

      const russian = epubGenerator._prepareArticleContent({
        title: 'Типографика',
        content_html: '<p>Привет</p>',
        author: 'Иван Петров',
        site_name: 'Читальный зал',
        published_at: '2026-03-21',
        url: 'https://example.ru/typo',
        language: 'ru'
      }, 2, 3);

      expect(russian).toContain('lang="ru"');
      expect(russian).toContain('Статья 2 из 3');
      expect(russian).toMatch(/21 марта 2026/);
    });

    it('should mark right-to-left languages', () => {
      const content = epubGenerator._prepareArticleContent({
        title: 'عنوان',
        content_html: '<p>نص</p>',
        author: null,
        site_name: null,
        published_at: null,
        url: 'https://example.com/ar',
        language: 'ar'
      }, 1, 2);

      expect(content).toContain('dir="rtl"');
      expect(content).toContain('lang="ar"');
    });

    it('should handle missing metadata', () => {
      const article = {
        title: 'Test Article',
        content_html: '<p>Test content</p>',
        author: null,
        site_name: null,
        published_at: null,
        url: 'https://example.com/test'
      };

      const content = epubGenerator._prepareArticleContent(article, 2, 5);
      expect(content).toContain('Article 2 of 5');
      expect(content).toContain('Test Article');
      expect(content).not.toContain('<p class="byline">');
    });

    it('should clean a publisher byline and salvage its date', () => {
      const content = epubGenerator._prepareArticleContent({
        title: 'The booming business of being alone',
        content_html: '<p>Body</p>',
        author: 'Emma Jacobs in LondonPublishedDec 12 2026478Print this page',
        site_name: 'Financial Times',
        published_at: null,
        url: 'https://www.ft.com/content/test',
        language: 'en'
      }, 1, 1);

      expect(content).toContain('Emma Jacobs in London');
      expect(content).not.toContain('Published');
      expect(content).toContain('December 12, 2026');
    });

    it('should escape HTML in metadata', () => {
      const article = {
        title: '<script>alert("XSS")</script>',
        content_html: '<p>Test content</p>',
        author: 'Test Author',
        site_name: null,
        published_at: null,
        url: 'https://example.com/test'
      };

      const content = epubGenerator._prepareArticleContent(article, 1);
      expect(content).not.toContain('<script>');
      expect(content).toContain('&lt;script&gt;');
    });
  });

  describe('_prepareSourcesPage', () => {
    it('should list every article with its safe original URL', () => {
      const page = epubGenerator._prepareSourcesPage([
        {
          title: 'Test Article',
          author: 'Test Author',
          site_name: 'Test Site',
          published_at: '2024-01-01T00:00:00Z',
          url: 'https://example.com/test',
          language: 'en'
        },
        {
          title: 'Bad URL',
          url: 'javascript:alert(1)',
          language: 'en'
        }
      ], 'en');

      expect(page).toContain('chapter-1.xhtml');
      expect(page).toContain('https://example.com/test');
      expect(page).not.toContain('javascript:alert(1)');
      expect(page).toContain('epub:type="backmatter"');
    });
  });

  describe('language helpers', () => {
    it('should pick the dominant language and keep the first on a tie', () => {
      expect(epubGenerator._dominantLanguage([
        { language: 'fr' },
        { language: 'en' },
        { language: 'fr' }
      ])).toBe('fr');

      expect(epubGenerator._dominantLanguage([
        { language: 'ru' },
        { language: 'en' }
      ])).toBe('ru');
    });

    it('should normalize language tags and reject nonsense', () => {
      expect(epubGenerator._normalizeLanguage('fr_FR')).toBe('fr-FR');
      expect(epubGenerator._normalizeLanguage('')).toBe('en');
      expect(epubGenerator._normalizeLanguage('not a language')).toBe('en');
      expect(epubGenerator._normalizeLanguage('und')).toBe('en');
    });

    it('should localize dates', () => {
      expect(epubGenerator._formatDate('2026-02-03', 'fr')).toMatch(/février/);
      expect(epubGenerator._formatDate('2026-03-21', 'ru')).toMatch(/марта/);
      expect(epubGenerator._formatDate('2026-02-03', 'de')).toMatch(/Februar/);
      expect(epubGenerator._formatDate(null, 'fr')).toBe('');
    });

    it('should have labels for the common article languages', () => {
      expect(epubGenerator._labels('es').articleOf(1, 3)).toBe('Artículo 1 de 3');
      expect(epubGenerator._labels('de').articles(3)).toBe('3 Artikel');
      expect(epubGenerator._labels('pt-BR').contents).toBe('Índice');
      expect(epubGenerator._labels('nl').contents).toBe('Contents');
    });
  });

  describe('_htmlToXhtml', () => {
    it('should convert HTML entities to XML entities', () => {
      const html = '<p>Test&nbsp;content&nbsp;&ndash;with&mdash;entities</p>';
      const xhtml = epubGenerator._htmlToXhtml(html);
      expect(xhtml).toContain('&#160;');
      expect(xhtml).toContain('&#8211;');
      expect(xhtml).toContain('&#8212;');
    });

    it('should close self-closing tags', () => {
      const html = '<p>Test<br>content<hr>here</p>';
      const xhtml = epubGenerator._htmlToXhtml(html);
      expect(xhtml).toContain('<br/>');
      expect(xhtml).toContain('<hr/>');
    });

    it('should remove a footnote reference whose target was dropped', () => {
      const xhtml = epubGenerator._htmlToXhtml(
        '<p>Text<sup><a href="#footnote-1">1</a></sup></p>',
        { baseUrl: 'https://example.com/posts/one' }
      );
      expect(xhtml).not.toContain('footnote-1');
      expect(xhtml).not.toContain('<sup>');
      expect(xhtml).toContain('Text');
    });

    it('should remove a bare footnote reference whose target was dropped', () => {
      const xhtml = epubGenerator._htmlToXhtml(
        '<p>Text<a href="#footnote-1">1</a></p>',
        { baseUrl: 'https://example.com/posts/one' }
      );
      expect(xhtml).not.toContain('footnote-1');
      expect(xhtml).not.toContain('<a');
      expect(xhtml).toContain('Text');
    });

    it('should keep the words of a broken non-footnote fragment link', () => {
      const xhtml = epubGenerator._htmlToXhtml(
        '<p><a href="#missing">details</a></p>',
        { baseUrl: 'https://example.com/posts/one' }
      );
      expect(xhtml).toContain('details');
      expect(xhtml).not.toContain('<a');
    });

    it('should keep a fragment link whose target exists', () => {
      const xhtml = epubGenerator._htmlToXhtml(
        '<p id="note">Note</p><p><a href="#note">Back</a></p>',
        { baseUrl: 'https://example.com/posts/one' }
      );
      expect(xhtml).toContain('href="#note"');
    });

    it('should resolve relative links against the article URL', () => {
      const xhtml = epubGenerator._htmlToXhtml(
        '<p><a href="/about">About</a></p>',
        { baseUrl: 'https://example.com/posts/one' }
      );
      expect(xhtml).toContain('href="https://example.com/about"');
    });

    it('should handle empty input', () => {
      expect(epubGenerator._htmlToXhtml('')).toBe('');
      expect(epubGenerator._htmlToXhtml(null)).toBe('');
    });

    it('should preserve valid HTML structure', () => {
      const html = '<p>Test content</p>';
      const xhtml = epubGenerator._htmlToXhtml(html);
      expect(xhtml).toContain('<p>');
      expect(xhtml).toContain('Test content');
    });
  });

  describe('generateFromArticles', () => {
    it('should have generateFromArticles method', () => {
      expect(epubGenerator.generateFromArticles).toBeDefined();
      expect(typeof epubGenerator.generateFromArticles).toBe('function');
    });

    it('should throw error for empty article array', async () => {
      await expect(epubGenerator.generateFromArticles([]))
        .rejects.toThrow('No valid articles found');
    });

    it('should throw error when no articles found in database', async () => {
      // Using non-existent article IDs
      await expect(epubGenerator.generateFromArticles([999999, 999998]))
        .rejects.toThrow();
    });
  });

  describe('_dedupeImages', () => {
    it('drops the CDN variant of the same image, including its caption', () => {
      const sourceMap = new Map([
        ['/images/a/image-0.jpg', 'https://cdn.example.com/sites/x/photo.jpg'],
        ['/images/a/image-2.jpg', 'https://img.example.com/cdn-cgi/image/fit=contain,width=1024,format=auto/sites/x/photo.jpg']
      ]);
      const html = '<figure><img src="/images/a/image-0.jpg"><figcaption>First caption</figcaption></figure>'
        + '<figure><img src="/images/a/image-2.jpg"><figcaption>Second caption</figcaption></figure>';

      const out = epubGenerator._dedupeImages(html, sourceMap);

      expect(out).toContain('First caption');
      expect(out).not.toContain('Second caption');
      expect((out.match(/<img/g) || []).length).toBe(1);
    });

    it('keeps different images', () => {
      const sourceMap = new Map([
        ['/images/a/one.jpg', 'https://cdn.example.com/sites/x/one.jpg'],
        ['/images/a/two.jpg', 'https://cdn.example.com/sites/x/two.jpg']
      ]);
      const html = '<p><img src="/images/a/one.jpg"></p><p><img src="/images/a/two.jpg"></p>';

      const out = epubGenerator._dedupeImages(html, sourceMap);

      expect((out.match(/<img/g) || []).length).toBe(2);
    });

    it('normalises CDN image paths for comparison', () => {
      expect(epubGenerator._imageSignature(
        'https://img.example.com/cdn-cgi/image/fit=contain,width=1024,format=auto/sites/x/photo.jpg'
      )).toBe('/sites/x/photo.jpg');
      expect(epubGenerator._imageSignature('https://cdn.example.com/sites/x/photo.jpg?w=800'))
        .toBe('/sites/x/photo.jpg');
    });
  });

  describe('_processImagesInHtml', () => {
    it('should remove picture tags and keep img', () => {
      const html = '<picture><source srcset="image.webp"><img src="image.jpg" alt="Test"></picture>';
      const processed = epubGenerator._processImagesInHtml(html);
      expect(processed).not.toContain('<picture>');
      expect(processed).not.toContain('<source');
      expect(processed).toContain('<img');
    });

    it('should replace non-existent local images with a readable placeholder', () => {
      const html = '<img src="/images/non-existent.jpg" alt="Test">';
      const processed = epubGenerator._processImagesInHtml(html, { missingLabel: 'Image unavailable' });
      expect(processed).not.toContain('/images/non-existent.jpg');
      expect(processed).toContain('image-missing');
      expect(processed).toContain('Test');
    });

    it('should use the stored alt text when the article had none', () => {
      const html = '<img src="/images/non-existent.jpg">';
      const processed = epubGenerator._processImagesInHtml(html, {
        altMap: new Map([['/images/non-existent.jpg', 'A caption from the database']]),
        missingLabel: 'Image unavailable'
      });
      expect(processed).toContain('A caption from the database');
    });
  });

  describe('EPUB Generation Integration', () => {
    it('should have ensureOutputDir method', () => {
      expect(epubGenerator.ensureOutputDir).toBeDefined();
      expect(typeof epubGenerator.ensureOutputDir).toBe('function');
    });

    it('should have _fileExists helper method', () => {
      expect(epubGenerator._fileExists).toBeDefined();
      expect(typeof epubGenerator._fileExists).toBe('function');
    });

    it('generates a multilingual book with embedded fonts and metadata', async () => {
      const db = getConnection();
      const outputDir = path.join(process.cwd(), 'data', 'test-epub-exports');
      const previousOutputDir = epubGenerator.outputDir;
      const previousCoverOutputDir = coverGenerator.outputDir;

      const imageDir = path.join(process.cwd(), 'images', 'test-epub');
      await fs.rm(outputDir, { recursive: true, force: true });
      await fs.rm(imageDir, { recursive: true, force: true });
      epubGenerator.outputDir = outputDir;
      coverGenerator.outputDir = outputDir;

      try {
        await fs.mkdir(imageDir, { recursive: true });
        await sharp({
          create: { width: 900, height: 600, channels: 3, background: '#335577' }
        }).jpeg({ quality: 85 }).toFile(path.join(imageDir, 'photo.jpg'));

        const insert = db.prepare(`
          INSERT INTO articles
            (url, title, content_html, content_text, author, site_name, published_at, language, word_count, reading_time_minutes, capture_success)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          RETURNING id
        `);

        const french = insert.get(
          'https://example.fr/typo',
          'Composer pour l’écran',
          '<p>Bonjour &amp; bienvenue.</p><p><a href="/suite">La suite</a></p>',
          'Bonjour et bienvenue',
          'Élise Dupont',
          'Le Journal du Texte',
          '2026-01-03',
          'fr',
          300,
          2
        );

        const english = insert.get(
          'https://example.com/typography',
          'Why Typography Matters',
          '<p>Hello.</p><img src="/images/test-epub/photo.jpg" alt="A blue test image"><img src="/images/missing.jpg" alt="A missing photo">',
          'Hello',
          'Ada Lovelace',
          'The Reading Desk',
          '2026-02-12',
          'en',
          300,
          2
        );

        const result = await epubGenerator.generateFromArticles(
          [french.id, english.id],
          { title: 'Test Book', author: 'Tester' }
        );

        const zip = new AdmZip(result.filepath);
        const opf = zip.readAsText('OEBPS/content.opf');
        const chapterOne = zip.readAsText('OEBPS/chapter-1.xhtml');
        const chapterTwo = zip.readAsText('OEBPS/chapter-2.xhtml');
        const navigation = zip.readAsText('OEBPS/toc.xhtml');
        const ncx = zip.readAsText('OEBPS/toc.ncx');

        expect(opf).toContain('<dc:language>fr</dc:language>');
        expect(opf).toContain('<dc:language>en</dc:language>');
        expect(opf).toContain('media-type="font/ttf"');
        expect(opf).toContain('schema:accessMode');
        expect(opf).toContain('urn:uuid:');
        expect(opf).toContain('Bookmark Digest');

        expect(chapterOne).toContain('lang="fr"');
        expect(chapterOne).toContain('Article 1 sur 2');
        expect(chapterOne).toContain('https://example.fr/suite');
        expect(chapterTwo).toContain('lang="en"');
        expect(chapterTwo).toContain('Article 2 of 2');
        expect(chapterTwo).toContain('alt="A blue test image"');
        expect(zip.getEntries().some(entry => entry.entryName.startsWith('OEBPS/images/'))).toBe(true);

        expect(navigation).toContain('Table des matières');
        expect(ncx).not.toContain('2. ');

        expect(zip.getEntry('OEBPS/fonts/Literata-Variable.ttf')).toBeTruthy();
        expect(zip.getEntry('OEBPS/fonts/Literata-Italic-Variable.ttf')).toBeTruthy();
        expect(zip.getEntry('OEBPS/titlepage.xhtml')).toBeTruthy();
        expect(zip.getEntry('OEBPS/sources.xhtml')).toBeTruthy();

        if (process.env.EPUBCHECK_JAR) {
          expect(() => execFileSync(
            'java',
            ['-jar', process.env.EPUBCHECK_JAR, result.filepath],
            { stdio: 'pipe' }
          )).not.toThrow();
        }
      } finally {
        epubGenerator.outputDir = previousOutputDir;
        coverGenerator.outputDir = previousCoverOutputDir;
        await fs.rm(outputDir, { recursive: true, force: true });
        await fs.rm(imageDir, { recursive: true, force: true });
      }
    });
  });
});
