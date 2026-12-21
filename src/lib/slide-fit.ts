import type { SlideData } from '@/types/presentation';
import { getFontMetrics } from './slide-fit-metrics-registry';
import { DEFAULT_THEME, type SlideTheme } from './themes';
import {
  SLIDE_WIDTH, hasVisual, slideLayoutFor,
  CONTENT_BULLET_FLOOR_PT, CONTENT_TITLE_FLOOR_PT, TITLE_SLIDE_TITLE_FLOOR_PT,
  TITLE_SLIDE_POINT_FLOOR_PT, TEXT_FIT_WIDTH_MARGIN, TEXT_FIT_HEIGHT_MARGIN,
  type SlideCoordinate,
} from './slide-theme';
import { parseFormulaToSegments } from './utils/formula-parser';

export interface FitResult {
  fontSize: number;
  fits: boolean;
  lines: number;
  lineHeightPt: number;
}
export interface FitTextOptions {
  paragraphs: string[];
  widthIn: number;
  heightIn: number;
  baseSizePt: number;
  floorPt: number;
  bold?: boolean;
  bulletIndentIn?: number;
  lineHeight: number | ((size: number) => number);
}

// pre-wrap preserves spaces and newlines. Move whole words when possible, then
// break words wider than a complete line, matching overflow-wrap: anywhere.
function wrappedLines(text: string, width: number, size: number, bold: boolean, theme: SlideTheme): number {
  const face = getFontMetrics(theme.typography.metricsId)[bold ? 'bold' : 'regular'];
  const advance = (char: string) => (face.widths[char] ?? face.fallback) * size / 1000;
  return text.split(/\r\n|\r|\n/).reduce((sum, paragraph) => {
    let lines = 1, used = 0;
    for (const token of paragraph.match(/[^\S\n]+|\S+/g) ?? []) {
      const tokenWidth = Array.from(token).reduce((n, c) => n + advance(c), 0);
      if (!/^\s+$/.test(token) && used > 0 && used + tokenWidth > width) { lines++; used = 0; }
      for (const char of token) {
        const w = advance(char);
        if (used > 0 && used + w > width) { lines++; used = 0; }
        used += w;
      }
    }
    return sum + lines;
  }, 0);
}

type ParagraphStyle = (index: number, size: number) => { size: number; bold: boolean };
function search(options: FitTextOptions, style?: ParagraphStyle, indentAtSize?: (size: number) => number, theme: SlideTheme = DEFAULT_THEME): FitResult {
  const { paragraphs, widthIn, heightIn, baseSizePt, floorPt, bold = false, bulletIndentIn = 0, lineHeight } = options;
  for (let size = baseSizePt; ; size = Math.max(floorPt, size - 1)) {
    const indent = indentAtSize?.(size) ?? bulletIndentIn;
    const width = Math.max(0, (widthIn - indent) * 72 * (1 - TEXT_FIT_WIDTH_MARGIN));
    const lineHeightPt = typeof lineHeight === 'function' ? lineHeight(size) : size * lineHeight;
    let lines = 0;
    for (let i = 0; i < paragraphs.length; i++) {
      const face = style?.(i, size) ?? { size, bold };
      lines += wrappedLines(paragraphs[i], width, face.size, face.bold, theme);
    }
    const fits = lines * lineHeightPt <= heightIn * 72 * (1 - TEXT_FIT_HEIGHT_MARGIN);
    if (fits || size <= floorPt) return { fontSize: size, fits, lines, lineHeightPt };
  }
}

export function fitText(options: FitTextOptions, theme: SlideTheme = DEFAULT_THEME): FitResult {
  return search(options, undefined, undefined, theme);
}

export function titleSlidePoints(slide: SlideData, originalWriters?: string): string[] {
  const points = [...(slide.contentPoints || [])];
  if (originalWriters && !points.some(point => /writer|author/i.test(point) || point.toLowerCase().includes(originalWriters.toLowerCase()))) {
    points.push(`Original Lesson Plan Writers: ${originalWriters}`);
  }
  return points;
}

/** Preserve the title card's mixed sizes; every point has the same 16pt floor. */
export function titlePointSize(index: number, fittedSize: number, theme: SlideTheme = DEFAULT_THEME): number {
  const TITLE_LAYOUT = theme.layout.title;
  return index === 0 ? fittedSize : Math.max(TITLE_SLIDE_POINT_FLOOR_PT, TITLE_LAYOUT.pointFontSize * fittedSize / TITLE_LAYOUT.firstPointFontSize);
}
const inches = (value: SlideCoordinate) => typeof value === 'number' ? value : parseFloat(value) * SLIDE_WIDTH / 100;
// Measure displayed formula text, conservatively using full-size glyphs for scripts.
const displayed = (text: string) => parseFormulaToSegments(text).map(segment => segment.text).join('');

export function fitSlide(slide: SlideData, index: number, originalWriters?: string, theme: SlideTheme = DEFAULT_THEME): { title: FitResult; body: FitResult } {
  const { title: TITLE_LAYOUT, content: CONTENT_LAYOUT } = theme.layout;
  const hero = slideLayoutFor(index) === 'title';
  const layout = hero ? TITLE_LAYOUT : CONTENT_LAYOUT;
  const titleBase = !hero && slide.title.length > CONTENT_LAYOUT.longTitleThreshold ? CONTENT_LAYOUT.longTitleFontSize : layout.title.fontSize;
  const title = fitText({ paragraphs: [displayed(slide.title || (hero ? 'Lesson Presentation' : ''))],
    widthIn: inches(layout.title.w), heightIn: layout.title.h, baseSizePt: titleBase,
    floorPt: hero ? TITLE_SLIDE_TITLE_FLOOR_PT : CONTENT_TITLE_FLOOR_PT, bold: true,
    lineHeight: getFontMetrics(theme.typography.metricsId).bold.lineHeight }, theme);
  if (hero) {
    const points = titleSlidePoints(slide, originalWriters);
    const body = search({ paragraphs: points.map(displayed),
      widthIn: inches(slide.imageMetadata ? TITLE_LAYOUT.pointsWithImageWidth : TITLE_LAYOUT.points.w),
      heightIn: TITLE_LAYOUT.points.h, baseSizePt: TITLE_LAYOUT.firstPointFontSize, floorPt: TITLE_SLIDE_POINT_FLOOR_PT,
      lineHeight: TITLE_LAYOUT.points.lineSpacing / TITLE_LAYOUT.firstPointFontSize,
    }, (i, size) => ({ size: titlePointSize(i, size, theme), bold: i === 0 || /writer|author/i.test(points[i]) }), undefined, theme);
    return { title, body };
  }
  return { title, body: search({ paragraphs: (slide.contentPoints || []).map(displayed),
    widthIn: inches(hasVisual(slide) ? CONTENT_LAYOUT.bulletsWithVisualWidth : CONTENT_LAYOUT.bullets.w),
    heightIn: CONTENT_LAYOUT.bullets.h, baseSizePt: CONTENT_LAYOUT.bullets.fontSize, floorPt: CONTENT_BULLET_FLOOR_PT,
    lineHeight: CONTENT_LAYOUT.bullets.lineSpacing / CONTENT_LAYOUT.bullets.fontSize,
    // EditableSlideView reserves 2em beside each bullet, even before editing.
  }, undefined, size => 2 * size / 72, theme) };
}

export interface SlideOverflow { title: boolean; body: boolean; any: boolean }

/** Give landscape pictures more space only if the existing text still fits at the same size.
 * Chalkboard and Paper Notebook have fixed decorations around their content pictures. */
export function fitSlideLayout(slide: SlideData, index: number, originalWriters: string | undefined, theme: SlideTheme) {
  const normal = { layout: theme.layout, fit: fitSlide(slide, index, originalWriters, theme), cardRadius: theme.shape.visualCornerRadius };
  const source = slide.imageMetadata?.source;
  if ((source !== 'cloudflare' && source !== 'pexels') || !normal.fit.body.fits) return normal;
  const title = slideLayoutFor(index) === 'title';
  if (!title && (!hasVisual(slide) || theme.decorations?.some(d => d.when.needsVisual))) return normal;

  let layout = theme.layout;
  if (title) {
    const box = layout.title.image;
    const width = box.h * 16 / 9;
    layout = { ...layout, title: { ...layout.title, pointsWithImageWidth: '51%',
      image: { ...box, x: box.x + box.w - width, w: width } } };
  } else {
    layout = { ...layout, content: { ...layout.content, bulletsWithVisualWidth: '47%',
      visualCard: { x: '55%', y: 2.8, w: '40%', h: 3.1 },
      libraryImage: { x: 7.44, y: 2.91, w: 5.12, h: 2.88 } } };
  }
  const fit = fitSlide(slide, index, originalWriters, { ...theme, layout });
  if (!fit.body.fits || fit.body.fontSize !== normal.fit.body.fontSize) return normal;
  return { layout, fit, cardRadius: title ? normal.cardRadius : '5%' };
}

/**
 * Overflow results by the slide's bullet array, then theme, then the other inputs. The deck selectors keep
 * the same bullet array for a slide until its bullets are edited, so typing in one slide recomputes only that
 * slide instead of measuring all of them again. The cache holds nothing once the arrays are garbage collected.
 */
const overflowCache = new WeakMap<readonly string[], WeakMap<SlideTheme, Map<string, SlideOverflow>>>();
const MAX_CACHED_RESULTS_PER_SLIDE = 8;

/** Shared overflow state for notices and both thumbnail lists. */
export function getSlideOverflow(slide: SlideData, index: number, originalWriters?: string, theme: SlideTheme = DEFAULT_THEME): SlideOverflow {
  const measure = (): SlideOverflow => {
    const fit = fitSlide(slide, index, originalWriters, theme);
    const title = !fit.title.fits, body = !fit.body.fits;
    return Object.freeze({ title, body, any: title || body });
  };
  const points = slide.contentPoints;
  if (!Array.isArray(points)) return measure();
  // Everything fitSlide reads besides the bullets and the theme: position (title slide or not), text, picture presence.
  const key = [index, originalWriters ?? '', slide.title, slide.part, slide.visualDescription, slide.imageMetadata ? 1 : 0].join('\u0000');
  let byTheme = overflowCache.get(points);
  if (!byTheme) overflowCache.set(points, byTheme = new WeakMap());
  let results = byTheme.get(theme);
  if (!results) byTheme.set(theme, results = new Map());
  let overflow = results.get(key);
  if (!overflow) {
    // Editing a title changes the key but not the bullet array, so keep only a few recent results per slide.
    if (results.size >= MAX_CACHED_RESULTS_PER_SLIDE) results.clear();
    results.set(key, overflow = measure());
  }
  return overflow;
}
