import { EPub } from '@lesjoursfr/html-to-epub';
import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';

import logger from '../utils/logger.js';
import { cleanByline, extractPublishedDate } from '../utils/byline.js';
import { dedupeRepeatedBlocks } from '../utils/contentDedupe.js';
import { getConfig } from '../config.js';
import { getConnection } from '../database/index.js';
import coverGenerator from './coverGenerator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RTL_LANGUAGES = new Set([
  'ar', 'he', 'fa', 'ur', 'yi', 'dv', 'ps', 'sd', 'ug', 'ckb'
]);

const EPUB_IMAGE_MAX_WIDTH = 1600;
const EPUB_IMAGE_MAX_HEIGHT = 2400;
const EPUB_IMAGE_RECOMPRESS_BYTES = 500 * 1024;
const EPUB_PNG_ENTROPY_THRESHOLD = 2.5;

function russianArticles(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} статья`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} статьи`;
  return `${count} статей`;
}

const LABELS = {
  en: {
    articleOf: (n, total) => `Article ${n} of ${total}`,
    articles: n => `${n} article${n === 1 ? '' : 's'}`,
    contents: 'Contents',
    landmarks: 'Guide',
    cover: 'Cover',
    startOfContent: 'Start of Reading',
    sources: 'Sources',
    titlePage: 'Title Page',
    imageUnavailable: 'Image unavailable',
    description: n => `A collection of ${n} article${n === 1 ? '' : 's'} from Bookmark Digest.`,
    rights: 'Personal compilation for reading. Article texts and images remain the property of their original authors and publishers.',
    accessibilitySummary: n => `A compilation of ${n} web article${n === 1 ? '' : 's'} with structured headings, lists, links and a table of contents. Images carry alternative text when the source provided it.`
  },
  fr: {
    articleOf: (n, total) => `Article ${n} sur ${total}`,
    articles: n => `${n} article${n === 1 ? '' : 's'}`,
    contents: 'Table des matières',
    landmarks: 'Repères',
    cover: 'Couverture',
    startOfContent: 'Début de la lecture',
    sources: 'Sources',
    titlePage: 'Page de titre',
    imageUnavailable: 'Image indisponible',
    description: n => `Une sélection de ${n} article${n === 1 ? '' : 's'} issue de Bookmark Digest.`,
    rights: 'Compilation personnelle destinée à la lecture. Les textes et les images des articles restent la propriété de leurs auteurs et éditeurs d’origine.',
    accessibilitySummary: n => `Une compilation de ${n} article${n === 1 ? '' : 's'} web avec des titres, des listes, des liens et une table des matières structurés. Les images comportent un texte alternatif lorsque la source en fournissait un.`
  },
  de: {
    articleOf: (n, total) => `Artikel ${n} von ${total}`,
    articles: n => `${n} Artikel`,
    contents: 'Inhalt',
    landmarks: 'Orientierung',
    cover: 'Cover',
    startOfContent: 'Beginn der Lektüre',
    sources: 'Quellen',
    titlePage: 'Titelseite',
    imageUnavailable: 'Bild nicht verfügbar',
    description: n => `Eine Sammlung von ${n} ${n === 1 ? 'Artikel' : 'Artikeln'} aus Bookmark Digest.`,
    rights: 'Persönliche Zusammenstellung zum Lesen. Die Texte und Bilder der Artikel bleiben Eigentum ihrer ursprünglichen Autoren und Verlage.',
    accessibilitySummary: n => `Eine Sammlung von ${n} Webartikeln mit strukturierten Überschriften, Listen, Links und einem Inhaltsverzeichnis. Bilder tragen Alternativtext, wenn die Quelle welchen bereitstellte.`
  },
  es: {
    articleOf: (n, total) => `Artículo ${n} de ${total}`,
    articles: n => `${n} artículo${n === 1 ? '' : 's'}`,
    contents: 'Índice',
    landmarks: 'Guía',
    cover: 'Portada',
    startOfContent: 'Inicio de la lectura',
    sources: 'Fuentes',
    titlePage: 'Página de título',
    imageUnavailable: 'Imagen no disponible',
    description: n => `Una selección de ${n} artículo${n === 1 ? '' : 's'} de Bookmark Digest.`,
    rights: 'Compilación personal para lectura. Los textos e imágenes de los artículos siguen siendo propiedad de sus autores y editores originales.',
    accessibilitySummary: n => `Una compilación de ${n} artículo${n === 1 ? '' : 's'} web con títulos, listas, enlaces y un índice estructurados. Las imágenes incluyen texto alternativo cuando la fuente lo proporcionaba.`
  },
  it: {
    articleOf: (n, total) => `Articolo ${n} di ${total}`,
    articles: n => `${n} articolo${n === 1 ? '' : 'i'}`,
    contents: 'Indice',
    landmarks: 'Guida',
    cover: 'Copertina',
    startOfContent: 'Inizio della lettura',
    sources: 'Fonti',
    titlePage: 'Frontespizio',
    imageUnavailable: 'Immagine non disponibile',
    description: n => `Una selezione di ${n} articol${n === 1 ? 'o' : 'i'} da Bookmark Digest.`,
    rights: 'Compilazione personale per la lettura. I testi e le immagini degli articoli restano di proprietà dei rispettivi autori ed editori.',
    accessibilitySummary: n => `Una raccolta di ${n} articol${n === 1 ? 'o' : 'i'} web con titoli, elenchi, collegamenti e indice strutturati. Le immagini riportano testo alternativo quando la fonte lo forniva.`
  },
  pt: {
    articleOf: (n, total) => `Artigo ${n} de ${total}`,
    articles: n => `${n} artigo${n === 1 ? '' : 's'}`,
    contents: 'Índice',
    landmarks: 'Guia',
    cover: 'Capa',
    startOfContent: 'Início da leitura',
    sources: 'Fontes',
    titlePage: 'Página de título',
    imageUnavailable: 'Imagem indisponível',
    description: n => `Uma seleção de ${n} artigo${n === 1 ? '' : 's'} do Bookmark Digest.`,
    rights: 'Compilação pessoal para leitura. Os textos e as imagens dos artigos continuam a ser propriedade dos seus autores e editores originais.',
    accessibilitySummary: n => `Uma compilação de ${n} artigo${n === 1 ? '' : 's'} web com títulos, listas, ligações e índice estruturados. As imagens incluem texto alternativo quando a fonte o fornecia.`
  },
  ru: {
    articleOf: (n, total) => `Статья ${n} из ${total}`,
    articles: russianArticles,
    contents: 'Содержание',
    landmarks: 'Ориентиры',
    cover: 'Обложка',
    startOfContent: 'Начало чтения',
    sources: 'Источники',
    titlePage: 'Титульная страница',
    imageUnavailable: 'Изображение недоступно',
    description: () => 'Сборник веб-статей Bookmark Digest.',
    rights: 'Личный сборник для чтения. Тексты и изображения статей остаются собственностью их авторов и издателей.',
    accessibilitySummary: n => `Сборник веб-статей (${n}) со структурированными заголовками, списками, ссылками и оглавлением. Изображения снабжены альтернативным текстом, если он был в источнике.`
  }
};

class EPUBGenerator {
  constructor() {
    this.outputDir = path.resolve(getConfig('EPUB_EXPORT_DIR', './epub-exports'));
    this.imagesDir = path.join(__dirname, '../../images');
    this.fontsDir = path.join(__dirname, '../../assets/fonts/literata');
    this.cssPath = path.join(__dirname, '../../assets/epub/style.css');
    this.oflPath = path.join(this.fontsDir, 'OFL.txt');
    this.templatesDir = path.join(__dirname, 'epub/templates');
    this._cssCache = null;
    this.ensureOutputDir();
  }

  /**
   * Ensure output directory exists
   */
  async ensureOutputDir() {
    try {
      await fs.access(this.outputDir);
    } catch {
      await fs.mkdir(this.outputDir, { recursive: true });
      logger.info('Created EPUB export directory', { path: this.outputDir });
    }
  }

  /**
   * Generate EPUB from article IDs
   */
  async generateFromArticles(articleIds, options = {}) {
    if (!Array.isArray(articleIds) || articleIds.length === 0) {
      throw new Error('No valid articles found for EPUB generation');
    }

    await this.ensureOutputDir();

    const db = getConnection();

    // Fetch articles from database
    const placeholders = articleIds.map(() => '?').join(',');
    const articles = db.prepare(`
      SELECT id, title, content_html, author, published_at, url, site_name, language
      FROM articles
      WHERE id IN (${placeholders})
        AND capture_success = 1
        AND deleted_at IS NULL
      ORDER BY published_at ASC, created_at ASC
    `).all(...articleIds).map(article => ({
      ...article,
      content_html: dedupeRepeatedBlocks(article.content_html)
    }));

    if (articles.length === 0) {
      throw new Error('No valid articles found for EPUB generation');
    }

    const primaryLanguage = this._dominantLanguage(articles);
    const bookLanguages = this._bookLanguages(articles, primaryLanguage);
    const labels = this._labels(primaryLanguage);
    const bookDate = options.date ? new Date(options.date) : new Date();
    const title = (options.title && String(options.title).trim())
      || `Bookmark Digest — ${this._formatDate(bookDate, primaryLanguage)}`;
    const author = (options.author && String(options.author).trim()) || 'Bookmark Digest';
    const description = labels.description(articles.length);

    logger.info('Generating EPUB', {
      articleCount: articles.length,
      title,
      primaryLanguage,
      languages: bookLanguages
    });

    const imageContext = await this._prepareImageContext(articles);

    try {
      // Generate filename
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const safeTitle = this._sanitizeFilename(title);
      const filename = `${safeTitle}-${timestamp}.epub`;
      const filepath = path.join(this.outputDir, filename);

      // Generate cover image automatically, keeping the configured artwork
      let coverPath = null;
      try {
        coverPath = await coverGenerator.generateCover(
          title,
          articles.length,
          author,
          options.cover,
          { language: primaryLanguage, labels, date: bookDate }
        );
        logger.info('Cover image generated successfully', { coverPath });
      } catch (coverError) {
        logger.warn('Failed to generate cover image, continuing without cover', {
          error: coverError.message
        });
      }

      const content = [];

      content.push({
        title: labels.titlePage,
        data: this._prepareTitlePage({
          title,
          author,
          articleCount: articles.length,
          language: primaryLanguage,
          labels,
          date: bookDate
        }),
        filename: 'titlepage',
        beforeToc: true,
        excludeFromToc: true
      });

      for (let i = 0; i < articles.length; i++) {
        const article = articles[i];
        content.push({
          title: article.title,
          data: this._prepareArticleContent(article, i + 1, articles.length, {
            fallbackLanguage: primaryLanguage,
            imageMap: imageContext.map,
            altMap: imageContext.altMap,
            sourceMap: imageContext.sourceMap,
            badSources: imageContext.badSources
          }),
          filename: `chapter-${i + 1}`
        });

        logger.debug('Chapter prepared', {
          chapter: i + 1,
          title: article.title,
          language: this._normalizeLanguage(article.language, primaryLanguage)
        });
      }

      content.push({
        title: labels.sources,
        data: this._prepareSourcesPage(articles, primaryLanguage),
        filename: 'sources'
      });

      const epubOptions = {
        title,
        description,
        author,
        publisher: 'Bookmark Digest',
        lang: primaryLanguage,
        date: bookDate.toISOString(),
        version: 3,
        css: this._prepareCss(),
        content,
        fonts: this._fontPaths(),
        downloadAudioVideoFiles: false,
        appendChapterTitles: false,
        useSelfClosingTags: true,
        cover: coverPath || null,
        tocTitle: labels.contents,
        customOpfTemplatePath: path.join(this.templatesDir, 'content.opf.ejs'),
        customNcxTocTemplatePath: path.join(this.templatesDir, 'toc.ncx.ejs'),
        customHtmlTocTemplatePath: path.join(this.templatesDir, 'toc.xhtml.ejs')
      };

      const epub = new EPub(epubOptions, filepath);
      Object.assign(epub, {
        bookLanguages,
        primaryLanguage,
        bookDirection: this._isRtl(primaryLanguage) ? 'rtl' : 'ltr',
        bookDate: bookDate.toISOString().slice(0, 10),
        subjects: ['Web articles'],
        rights: labels.rights,
        accessibility: this._accessibility(articles, primaryLanguage),
        labels
      });

      await epub.render();

      logger.info('EPUB written to disk', { filepath });

      // Get file stats
      const stats = await fs.stat(filepath);

      // Save export record to database
      const exportStmt = db.prepare(`
        INSERT INTO epub_exports
        (name, article_count, file_path, file_size)
        VALUES (?, ?, ?, ?)
        RETURNING id
      `);

      const exportResult = exportStmt.get(
        title,
        articles.length,
        filepath,
        stats.size
      );

      logger.info('EPUB generation completed', {
        exportId: exportResult.id,
        filename,
        size: stats.size,
        articleCount: articles.length
      });

      return {
        id: exportResult.id,
        filename,
        filepath,
        size: stats.size,
        articleCount: articles.length,
        title
      };
    } catch (error) {
      logger.error('EPUB generation failed', {
        error: error.message,
        articleCount: articles.length
      });
      throw error;
    } finally {
      await imageContext.cleanup();
    }
  }

  /**
   * Prepare the book's title page
   */
  _prepareTitlePage({ title, author, articleCount, language, labels, date }) {
    const lang = this._normalizeLanguage(language, 'en');
    const dir = this._isRtl(lang) ? ' dir="rtl"' : '';
    const dateText = this._formatDate(date, lang);
    const subtitle = [labels.articles(articleCount), dateText].filter(Boolean).join(' · ');

    return `
    <section class="titlepage" epub:type="titlepage" lang="${lang}" xml:lang="${lang}"${dir}>
      <p class="titlepage-imprint">Bookmark Digest</p>
      <h1 class="titlepage-title">${this._escapeHtml(title)}</h1>
      <p class="titlepage-subtitle">${this._escapeHtml(subtitle)}</p>
      <hr class="rule">
      <p class="titlepage-author">${this._escapeHtml(author)}</p>
    </section>`;
  }

  /**
   * Prepare chapter HTML with styling and per-article language metadata
   */
  _prepareArticleContent(article, chapterNumber, total = chapterNumber, options = {}) {
    const fallbackLanguage = options.fallbackLanguage || 'en';
    const language = this._normalizeLanguage(article.language, fallbackLanguage);
    const labels = this._labels(language);
    const dir = this._isRtl(language) ? ' dir="rtl"' : '';

    const kickerParts = [labels.articleOf(chapterNumber, total)];
    if (article.site_name) kickerParts.push(article.site_name);
    const kicker = kickerParts.map(part => this._escapeHtml(part)).join(' · ');

    const author = cleanByline(article.author);
    const publishedAt = article.published_at || extractPublishedDate(article.author);
    const bylineParts = [];
    if (author) {
      bylineParts.push(`<span class="byline-author">${this._escapeHtml(author)}</span>`);
    }
    const dateText = this._formatDate(publishedAt, language);
    if (dateText) {
      bylineParts.push(`<span class="byline-date">${this._escapeHtml(dateText)}</span>`);
    }
    const byline = bylineParts.join('<span class="separator">·</span>');

    const body = this._htmlToXhtml(article.content_html, {
      imageMap: options.imageMap,
      altMap: options.altMap,
      sourceMap: options.sourceMap,
      badSources: options.badSources,
      missingLabel: labels.imageUnavailable,
      baseUrl: article.url
    });

    return `
    <section class="chapter" epub:type="chapter" role="doc-chapter" lang="${language}" xml:lang="${language}"${dir}>
      <header class="chapter-header">
        <p class="chapter-kicker">${kicker}</p>
        <h1 class="chapter-title">${this._escapeHtml(article.title)}</h1>
        ${byline ? `<p class="byline">${byline}</p>` : ''}
        <hr class="rule">
      </header>
      <div class="chapter-body">
        ${body}
      </div>
    </section>`;
  }

  /**
   * Prepare the back-matter page listing every original article
   */
  _prepareSourcesPage(articles, primaryLanguage) {
    const language = this._normalizeLanguage(primaryLanguage, 'en');
    const labels = this._labels(language);
    const dir = this._isRtl(language) ? ' dir="rtl"' : '';

    const items = articles.map((article, index) => {
      const articleLanguage = this._normalizeLanguage(article.language, language);
      const publishedAt = article.published_at || extractPublishedDate(article.author);
      const dateText = this._formatDate(publishedAt, articleLanguage);
      const meta = [article.site_name, dateText]
        .filter(Boolean)
        .map(value => this._escapeHtml(value))
        .join(' · ');

      const safeUrl = this._safeUrl(article.url);
      const urlLine = safeUrl
        ? `<a class="source-url" href="${this._escapeAttr(safeUrl)}">${this._escapeHtml(safeUrl)}</a>`
        : '';

      return `
      <li class="source-item">
        <a class="source-title" href="chapter-${index + 1}.xhtml" lang="${articleLanguage}" xml:lang="${articleLanguage}">${this._escapeHtml(article.title)}</a>
        ${meta ? `<span class="source-meta">${meta}</span>` : ''}
        ${urlLine}
      </li>`;
    }).join('\n');

    return `
    <section class="backmatter" epub:type="backmatter" lang="${language}" xml:lang="${language}"${dir}>
      <h1 class="sources-title">${labels.sources}</h1>
      <ol class="sources-list">${items}
      </ol>
    </section>`;
  }

  /**
   * Read the stylesheet and append the Literata licence so it travels with the font
   */
  _prepareCss() {
    if (!this._cssCache) {
      let css;
      try {
        css = fsSync.readFileSync(this.cssPath, 'utf8');
      } catch (error) {
        throw new Error(`EPUB stylesheet not found at ${this.cssPath}: ${error.message}`);
      }

      try {
        const license = fsSync.readFileSync(this.oflPath, 'utf8').replace(/\*\//g, '* /');
        this._cssCache = `${css}\n\n/* Literata — SIL Open Font License 1.1\n${license}\n*/\n`;
      } catch (error) {
        logger.warn('Literata licence file not found, EPUB will lack the embedded font licence', {
          path: this.oflPath,
          error: error.message
        });
        this._cssCache = css;
      }
    }

    return this._cssCache;
  }

  _fontPaths() {
    return [
      'Literata-Variable.ttf',
      'Literata-Italic-Variable.ttf'
    ].map(file => path.join(this.fontsDir, file));
  }

  /**
   * Prepare optimized EPUB copies of the article images.
   *
   * The originals stay untouched for the web reader. Images that are already
   * small JPEGs are reused as-is; oversized or mislabelled files are resized
   * and re-encoded into a temporary directory that is removed after rendering.
   */
  async _prepareImageContext(articles) {
    const db = getConnection();
    const ids = articles.map(article => article.id);
    const placeholders = ids.map(() => '?').join(',');
    const altMap = new Map();
    const sourceMap = new Map();

    const rows = db.prepare(`
      SELECT local_path, alt_text, original_url
      FROM article_images
      WHERE article_id IN (${placeholders})
    `).all(...ids);

    for (const row of rows) {
      if (!row.local_path) continue;
      if (row.alt_text && row.alt_text.trim()) altMap.set(row.local_path, row.alt_text);
      if (row.original_url) sourceMap.set(row.local_path, row.original_url);
    }

    const sources = new Set();
    for (const article of articles) {
      const html = article.content_html || '';
      for (const match of html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
        if (match[1].startsWith('/images/')) sources.add(match[1]);
      }
    }

    const map = new Map();
    const badSources = new Set();
    let tempDir = null;

    const cleanup = async () => {
      if (!tempDir) return;
      try {
        await fs.rm(tempDir, { recursive: true, force: true });
      } catch (error) {
        logger.warn('Could not remove temporary EPUB image directory', {
          path: tempDir,
          error: error.message
        });
      }
    };

    if (sources.size === 0) {
      return { map, altMap, sourceMap, badSources, cleanup };
    }

    tempDir = path.join(this.outputDir, `.epub-images-${crypto.randomUUID()}`);
    await fs.mkdir(tempDir, { recursive: true });

    for (const src of sources) {
      const absolutePath = path.resolve(this.imagesDir, src.slice('/images/'.length));
      if (!absolutePath.startsWith(path.resolve(this.imagesDir) + path.sep)) {
        logger.warn('Skipping EPUB image outside the images directory', { src });
        continue;
      }

      const hash = crypto.createHash('sha1').update(src).digest('hex').slice(0, 16);

      try {
        await fs.access(absolutePath);
        const metadata = await sharp(absolutePath).metadata();
        const format = String(metadata.format || '').toLowerCase();

        // SVG stays vector: the library copies it as image/svg+xml.
        if (format === 'svg') {
          map.set(src, absolutePath);
          continue;
        }

        const originalExtension = path.extname(absolutePath).slice(1).toLowerCase();
        const isJpeg = format === 'jpeg' || format === 'jpg';
        const isPng = format === 'png';
        const extensionMismatch = (isPng && originalExtension !== 'png')
          || (isJpeg && originalExtension !== 'jpg' && originalExtension !== 'jpeg');
        const tooLarge = (metadata.width || 0) > EPUB_IMAGE_MAX_WIDTH
          || (metadata.height || 0) > EPUB_IMAGE_MAX_HEIGHT;
        const tooHeavy = (await fs.stat(absolutePath)).size > EPUB_IMAGE_RECOMPRESS_BYTES;

        // Keep diagrams, screenshots and transparent images as PNG; convert a
        // photographic opaque PNG to JPEG so the book does not carry megabytes
        // of lossless pixels.
        let keepPng = false;
        if (isPng) {
          const stats = await sharp(absolutePath).stats();
          const isPalette = metadata.paletteBitDepth !== undefined;
          keepPng = !stats.isOpaque || isPalette || stats.entropy <= EPUB_PNG_ENTROPY_THRESHOLD;
        }

        const canReuse = !extensionMismatch && !tooLarge && !tooHeavy
          && (isJpeg || (isPng && keepPng));

        if (canReuse) {
          map.set(src, absolutePath);
          continue;
        }

        const outputExtension = isPng && keepPng ? 'png' : 'jpg';
        const outputPath = path.join(tempDir, `${hash}.${outputExtension}`);
        const pipeline = sharp(absolutePath)
          .rotate()
          .resize({
            width: EPUB_IMAGE_MAX_WIDTH,
            height: EPUB_IMAGE_MAX_HEIGHT,
            fit: 'inside',
            withoutEnlargement: true
          });

        if (outputExtension === 'png') {
          await pipeline.png({ compressionLevel: 9 }).toFile(outputPath);
        } else {
          await pipeline.jpeg({ quality: 86, progressive: true, mozjpeg: true }).toFile(outputPath);
        }

        map.set(src, outputPath);
      } catch (error) {
        // Existing libraries can contain AVIF (or another unreadable payload)
        // saved under a .jpg name. Ask the source once for a plain JPEG before
        // giving up on the image.
        const originalUrl = sourceMap.get(src);
        if (originalUrl) {
          try {
            const recoveryPath = path.join(tempDir, `${hash}-source.jpg`);
            await this._downloadSourceAsJpeg(originalUrl, recoveryPath);
            map.set(src, recoveryPath);
            logger.debug('Recovered EPUB image from its source URL', { src, originalUrl });
            continue;
          } catch (recoveryError) {
            logger.warn('Could not recover an EPUB image from its source URL', {
              src,
              originalUrl,
              error: error.message,
              recoveryError: recoveryError.message
            });
          }
        } else {
          logger.warn('Could not prepare an EPUB image', {
            src,
            error: error.message
          });
        }
        badSources.add(src);
      }
    }

    logger.debug('EPUB images prepared', { count: map.size, badSources: badSources.size, tempDir });
    return { map, altMap, sourceMap, badSources, cleanup };
  }

  /**
   * Re-fetch an image with a conservative Accept so a CDN returns JPEG/PNG
   * instead of AVIF, then normalize it to a JPEG for the EPUB.
   */
  async _downloadSourceAsJpeg(url, outputPath) {
    const safeUrl = this._safeUrl(url);
    if (!safeUrl) throw new Error('Unsafe image URL');

    const response = await fetch(safeUrl, {
      headers: {
        Accept: 'image/jpeg,image/png',
        'User-Agent': 'Mozilla/5.0 (compatible; BookmarkDigest/1.0)'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const buffer = Buffer.from(await response.arrayBuffer());
    await sharp(buffer)
      .rotate()
      .resize({
        width: EPUB_IMAGE_MAX_WIDTH,
        height: EPUB_IMAGE_MAX_HEIGHT,
        fit: 'inside',
        withoutEnlargement: true
      })
      .jpeg({ quality: 86, progressive: true, mozjpeg: true })
      .toFile(outputPath);

    const metadata = await sharp(outputPath).metadata();
    if (metadata.format !== 'jpeg') {
      throw new Error(`Unexpected image format: ${metadata.format || 'unknown'}`);
    }
  }

  /**
   * Return a localized set of labels for the publication language
   */
  _labels(language) {
    const base = String(language || 'en').split('-')[0].toLowerCase();
    return LABELS[base] || LABELS.en;
  }

  /**
   * Most frequent article language; the first article wins ties
   */
  _dominantLanguage(articles) {
    const counts = new Map();
    for (const article of articles) {
      const language = this._normalizeLanguage(article.language, 'en');
      counts.set(language, (counts.get(language) || 0) + 1);
    }

    let best = 'en';
    let bestCount = -1;
    for (const [language, count] of counts) {
      if (count > bestCount) {
        best = language;
        bestCount = count;
      }
    }
    return best;
  }

  /**
   * Primary language first, then every other language in first-seen order
   */
  _bookLanguages(articles, primaryLanguage) {
    const seen = new Set([primaryLanguage]);
    const languages = [primaryLanguage];

    for (const article of articles) {
      const language = this._normalizeLanguage(article.language, primaryLanguage);
      if (!seen.has(language)) {
        seen.add(language);
        languages.push(language);
      }
    }

    return languages;
  }

  _normalizeLanguage(value, fallback = 'en') {
    if (typeof value !== 'string') return fallback;
    const tag = value.trim().replace(/_/g, '-');
    if (!tag || /^und$/i.test(tag)) return fallback;
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(tag)) return fallback;
    return tag;
  }

  _isRtl(language) {
    return RTL_LANGUAGES.has(String(language || '').split('-')[0].toLowerCase());
  }

  /**
   * Localized long date, e.g. "3 février 2026"
   */
  _formatDate(value, language) {
    if (!value) return '';

    let date;
    if (value instanceof Date) {
      date = value;
    } else {
      const text = String(value);
      // A date-only value is not an instant; anchor it at local noon so the
      // displayed day cannot slip backwards in a western time zone.
      date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00` : text);
    }

    if (Number.isNaN(date.getTime())) return '';

    try {
      return new Intl.DateTimeFormat(this._normalizeLanguage(language, 'en'), {
        dateStyle: 'long'
      }).format(date);
    } catch {
      return date.toISOString().slice(0, 10);
    }
  }

  _safeUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value.trim());
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  /**
   * EPUB Accessibility 1.1 discovery metadata
   */
  _accessibility(articles, primaryLanguage) {
    const labels = this._labels(primaryLanguage);
    const imageTags = [];

    for (const article of articles) {
      for (const match of (article.content_html || '').matchAll(/<img\b[^>]*>/gi)) {
        imageTags.push(match[0]);
      }
    }

    const hasImages = imageTags.length > 0;
    const allHaveAlt = hasImages && imageTags.every(tag => {
      const alt = this._extractAttr(tag, 'alt');
      return Boolean(alt && alt.trim() && !/^image-placeholder$/i.test(alt.trim()));
    });

    const features = ['structuralNavigation', 'tableOfContents', 'readingOrder'];
    if (hasImages && allHaveAlt) features.push('alternativeText');

    return [
      { property: 'accessMode', value: 'textual' },
      ...(hasImages ? [{ property: 'accessMode', value: 'visual' }] : []),
      {
        property: 'accessModeSufficient',
        value: hasImages && !allHaveAlt ? 'textual,visual' : 'textual'
      },
      ...features.map(feature => ({ property: 'accessibilityFeature', value: feature })),
      { property: 'accessibilityHazard', value: 'none' },
      {
        property: 'accessibilitySummary',
        value: labels.accessibilitySummary(articles.length)
      }
    ];
  }

  /**
   * Escape HTML special characters
   */
  _escapeHtml(text) {
    if (!text) return '';
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return String(text).replace(/[&<>"']/g, m => map[m]);
  }

  _escapeAttr(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  _extractAttr(attributes, name) {
    if (!attributes) return null;
    const match = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
    if (!match) return null;
    return match[2] !== undefined ? match[2] : match[3];
  }

  /**
   * Convert HTML to well-formed XHTML for EPUB
   */
  _htmlToXhtml(html, options = {}) {
    if (!html) return '';

    let xhtml = html;

    // Replace HTML entities that are not valid in XML
    xhtml = xhtml.replace(/&nbsp;/g, '&#160;');
    xhtml = xhtml.replace(/&ndash;/g, '&#8211;');
    xhtml = xhtml.replace(/&mdash;/g, '&#8212;');
    xhtml = xhtml.replace(/&lsquo;/g, '&#8216;');
    xhtml = xhtml.replace(/&rsquo;/g, '&#8217;');
    xhtml = xhtml.replace(/&ldquo;/g, '&#8220;');
    xhtml = xhtml.replace(/&rdquo;/g, '&#8221;');
    xhtml = xhtml.replace(/&hellip;/g, '&#8230;');

    // Drop duplicate copies of the same source image (publishers often emit a
    // <picture> variant and a CDN variant of every photo).
    xhtml = this._dedupeImages(xhtml, options.sourceMap);

    // Process images: extract from picture tags, convert paths to local files
    xhtml = this._processImagesInHtml(xhtml, options);

    // Close self-closing tags (void elements in HTML)
    const voidElements = ['br', 'hr', 'meta', 'link', 'input', 'area', 'base', 'col', 'command', 'embed', 'keygen', 'param', 'track', 'wbr'];
    voidElements.forEach(tag => {
      const regex = new RegExp(`<${tag}([^>]*)(?<!/)>`, 'gi');
      xhtml = xhtml.replace(regex, `<${tag}$1/>`);
    });

    // Resolve relative links against the article URL
    xhtml = this._resolveLinks(xhtml, options.baseUrl);

    return xhtml;
  }

  /**
   * Drop later duplicates of the same image within one chapter.
   *
   * A same photo is often present twice: once from cdn.example.com/.../photo.jpg
   * and once from img.example.com/cdn-cgi/image/.../photo.jpg. Comparing the
   * local paths would miss this; comparing the normalized source path catches
   * it and lets a broken AVIF variant disappear instead of duplicating the
   * working JPEG.
   */
  _dedupeImages(html, sourceMap) {
    if (!html || !html.includes('<img')) return html;

    try {
      const dom = new JSDOM(`<body>${html}</body>`);
      const document = dom.window.document;
      const seen = new Set();

      for (const img of [...document.querySelectorAll('img')]) {
        const src = img.getAttribute('src');
        if (!src) continue;

        const originalUrl = sourceMap instanceof Map ? sourceMap.get(src) : null;
        const signature = this._imageSignature(originalUrl) || src;
        if (!seen.has(signature)) {
          seen.add(signature);
          continue;
        }

        const figure = img.closest('figure');
        if (figure) {
          const parent = figure.parentElement;
          figure.remove();
          this._removeEmptyAncestor(parent);
        } else {
          const parent = img.parentElement;
          img.remove();
          this._removeEmptyAncestor(parent);
        }

        logger.debug('Dropped duplicate EPUB image', { src, signature });
      }

      return document.body.innerHTML;
    } catch (error) {
      logger.debug('Could not deduplicate EPUB images', { error: error.message });
      return html;
    }
  }

  _removeEmptyAncestor(element) {
    let current = element;
    while (current
      && ['P', 'DIV', 'SECTION', 'FIGURE'].includes(current.tagName)
      && !current.textContent.trim()
      && !current.querySelector('img, picture, svg, video, audio, figcaption')) {
      const parent = current.parentElement;
      current.remove();
      current = parent;
    }
  }

  _imageSignature(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

      let pathname = parsed.pathname;
      try {
        pathname = decodeURIComponent(pathname);
      } catch {
        // Keep the encoded path
      }

      pathname = pathname.replace(/^\/cdn-cgi\/image\/[^/]+/i, '');
      return pathname.replace(/\/+$/, '') || null;
    } catch {
      return null;
    }
  }

  /**
   * Process images in HTML for EPUB generation
   */
  _processImagesInHtml(html, options = {}) {
    let processed = html;

    // Extract img from picture tags and remove picture/source wrappers
    processed = processed.replace(/<picture[^>]*>([\s\S]*?)<\/picture>/gi, (match, inner) => {
      const imgMatch = inner.match(/<img[^>]*>/i);
      return imgMatch ? imgMatch[0] : '';
    });

    // Remove source tags (not needed for EPUB)
    processed = processed.replace(/<source[^>]*>/gi, '');

    processed = processed.replace(/<img([^>]*)>/gi, (match, attributes) => {
      const srcMatch = attributes.match(/(?:^|\s)src\s*=\s*["']([^"']*)["']/i);
      if (!srcMatch) return match;

      const src = srcMatch[1];
      if (!src.startsWith('/images/')) {
        // Remote, data and file URLs are left for the library to handle
        return match;
      }

      let alt = this._extractAttr(attributes, 'alt');
      const mappedAlt = options.altMap && options.altMap.get(src);
      if ((!alt || !alt.trim()) && mappedAlt) {
        alt = mappedAlt;
      }

      if (options.badSources && options.badSources.has(src)) {
        return this._missingImage(alt, options.missingLabel || 'Image unavailable');
      }

      const optimizedPath = options.imageMap && options.imageMap.get(src);
      const absolutePath = optimizedPath || path.join(this.imagesDir, src.substring('/images/'.length));

      try {
        fsSync.accessSync(absolutePath, fsSync.constants.R_OK);
        return this._rewriteImgTag(attributes, absolutePath, alt);
      } catch {
        logger.warn('Image file not found, replacing with a placeholder', {
          path: absolutePath,
          originalSrc: src
        });
        return this._missingImage(alt, options.missingLabel || 'Image unavailable');
      }
    });

    return processed;
  }

  _rewriteImgTag(attributes, absolutePath, alt) {
    const escapedPath = this._escapeAttr(absolutePath);
    let result = attributes.replace(
      /(^|\s)src\s*=\s*("[^"]*"|'[^']*')/i,
      (match, prefix) => `${prefix}src="${escapedPath}"`
    );

    const currentAlt = this._extractAttr(result, 'alt');
    if (alt && (!currentAlt || !currentAlt.trim())) {
      const escapedAlt = this._escapeAttr(alt);
      if (/(?:^|\s)alt\s*=\s*("[^"]*"|'[^']*')/i.test(result)) {
        result = result.replace(
          /(^|\s)alt\s*=\s*("[^"]*"|'[^']*')/i,
          (match, prefix) => `${prefix}alt="${escapedAlt}"`
        );
      } else {
        result += ` alt="${escapedAlt}"`;
      }
    }

    return `<img${result}>`;
  }

  _missingImage(alt, label) {
    const description = alt && alt.trim() ? `${label}: ${alt.trim()}` : label;
    return `<span class="image-missing">${this._escapeHtml(description)}</span>`;
  }

  /**
   * Resolve relative anchors so links still work inside the EPUB
   */
  _resolveLinks(html, baseUrl) {
    const safeBase = this._safeUrl(baseUrl);
    if (!safeBase) return html;

    try {
      const dom = new JSDOM(`<body>${html}</body>`, { url: safeBase });
      const document = dom.window.document;

      document.querySelectorAll('a[href]').forEach(anchor => {
        const href = anchor.getAttribute('href');
        if (!href) return;

        if (href.startsWith('#')) {
          const rawId = href.slice(1);
          let id = rawId;
          try {
            id = decodeURIComponent(rawId);
          } catch {
            // Keep the raw fragment
          }

          if (!id || !document.getElementById(id)) {
            // Readability can keep footnote references after dropping their
            // definitions. Remove the orphan reference entirely; for other
            // broken fragment links, keep the words and drop the link. Never
            // leave an <a> without href, which is invalid XHTML.
            const sup = anchor.closest('sup');
            const isFootnote = /^(?:footnote|fn|note)/i.test(rawId);

            if (isFootnote) {
              if (sup) sup.remove();
              else anchor.remove();
            } else if (sup
              && sup.textContent.replace(/\s+/g, '') === anchor.textContent.replace(/\s+/g, '')) {
              sup.remove();
            } else {
              const parent = anchor.parentNode;
              while (anchor.firstChild) parent.insertBefore(anchor.firstChild, anchor);
              anchor.remove();
            }
          }
          return;
        }

        if (/^\s*javascript:/i.test(href)) {
          anchor.removeAttribute('href');
          return;
        }
        if (/^(mailto|tel|data):/i.test(href)) return;

        try {
          const url = new URL(href, safeBase);
          if (url.protocol === 'http:' || url.protocol === 'https:') {
            anchor.setAttribute('href', url.href);
          }
        } catch {
          // Leave unparseable hrefs alone
        }
      });

      return document.body.innerHTML;
    } catch (error) {
      logger.debug('Could not resolve EPUB links', { error: error.message });
      return html;
    }
  }

  /**
   * Sanitize filename
   */
  _sanitizeFilename(name) {
    const sanitized = String(name || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .substring(0, 50)
      .replace(/-+$/g, '');

    return sanitized || 'bookmark-digest';
  }

  /**
   * Check if file exists
   */
  async _fileExists(filepath) {
    try {
      await fs.access(filepath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get export by ID
   */
  getExport(exportId) {
    const db = getConnection();
    const exportRecord = db.prepare(`
      SELECT * FROM epub_exports WHERE id = ?
    `).get(exportId);

    if (!exportRecord) {
      throw new Error('Export not found');
    }

    return exportRecord;
  }

  /**
   * List all exports
   */
  listExports(limit = 50) {
    const db = getConnection();
    const exports = db.prepare(`
      SELECT * FROM epub_exports
      ORDER BY created_at DESC
      LIMIT ?
    `).all(limit);

    return exports;
  }
}

// Create singleton instance
const epubGenerator = new EPUBGenerator();

export default epubGenerator;
