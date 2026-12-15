import {openDB, type IDBPDatabase} from 'idb';
import type {
  Box2D,
  ComicMeta,
  ComicPage,
  ComicPanel,
  LayoutType,
  PageAnalysis,
  ReadingDirection,
  RollingStoryContext,
  TextBox,
  TextBoxKind,
} from '../types/comic';
import {resolveTextSafePanels} from './panelGeometry';
import {CURRENT_ANALYSIS_VERSION} from './aiAnalyzer';

export const COMIX_ANALYSIS_FORMAT = 'comix-ai-analysis' as const;
export const COMIX_EXPORT_VERSION = CURRENT_ANALYSIS_VERSION;

export interface ComixAnalysisExport {
  format: typeof COMIX_ANALYSIS_FORMAT;
  version: number;
  comicName: string;
  pageCount: number;
  exportedAt: string;
  pages: Record<number, PageAnalysis>;
}

const DB_NAME = 'comix-ai-db';
const DB_VERSION = 1;

interface StoredPageRecord extends ComicPage {
  key: string;
  comicId: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('comics')) {
          db.createObjectStore('comics', {keyPath: 'id'});
        }
        if (!db.objectStoreNames.contains('pages')) {
          const pageStore = db.createObjectStore('pages', {keyPath: 'key'});
          pageStore.createIndex('by-comic', 'comicId');
        }
      },
    });
  }
  return dbPromise;
}

export function buildComicId(fileName: string, fileSize: number): string {
  return `${fileName.trim()}_${fileSize}`;
}

export function buildPageKey(comicId: string, pageIndex: number): string {
  return `${comicId}__page_${pageIndex}`;
}

export async function getAllComics(): Promise<ComicMeta[]> {
  const db = await getDB();
  const all = (await db.getAll('comics')) as ComicMeta[];
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getComicMeta(comicId: string): Promise<ComicMeta | undefined> {
  const db = await getDB();
  return (await db.get('comics', comicId)) as ComicMeta | undefined;
}

export async function getComicPages(comicId: string): Promise<ComicPage[]> {
  const db = await getDB();
  const records = (await db.getAllFromIndex('pages', 'by-comic', comicId)) as StoredPageRecord[];
  return records
    .sort((a, b) => a.index - b.index)
    .map(({key: _k, comicId: _c, ...page}) => page);
}

export async function saveNewComic(
  meta: ComicMeta,
  pages: ComicPage[]
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['comics', 'pages'], 'readwrite');
  await tx.objectStore('comics').put(meta);
  const pageStore = tx.objectStore('pages');
  for (const page of pages) {
    const record: StoredPageRecord = {
      ...page,
      key: buildPageKey(meta.id, page.index),
      comicId: meta.id,
    };
    await pageStore.put(record);
  }
  await tx.done;
}

export async function savePageAnalysis(
  comicId: string,
  pageIndex: number,
  analysis: PageAnalysis,
  updatedContext?: RollingStoryContext
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['comics', 'pages'], 'readwrite');
  const pageKey = buildPageKey(comicId, pageIndex);
  const pageRecord = (await tx.objectStore('pages').get(pageKey)) as StoredPageRecord | undefined;

  if (pageRecord) {
    pageRecord.analysis = analysis;
    pageRecord.status = 'done';
    pageRecord.errorMessage = undefined;
    await tx.objectStore('pages').put(pageRecord);
  }

  const comic = (await tx.objectStore('comics').get(comicId)) as ComicMeta | undefined;
  if (comic) {
    const allPages = (await tx
      .objectStore('pages')
      .index('by-comic')
      .getAll(comicId)) as StoredPageRecord[];
    const analyzedCount = allPages.filter((p) =>
      p.index === pageIndex ? true : Boolean(p.analysis)
    ).length;

    comic.analyzedCount = analyzedCount;
    comic.updatedAt = Date.now();
    if (updatedContext) {
      comic.rollingContext = updatedContext;
    }
    await tx.objectStore('comics').put(comic);
  }

  await tx.done;
}

export async function updateReadingProgress(
  comicId: string,
  lastPageIndex: number,
  lastBubbleIndex = 0
): Promise<void> {
  const db = await getDB();
  const comic = (await db.get('comics', comicId)) as ComicMeta | undefined;
  if (comic) {
    comic.lastPageIndex = lastPageIndex;
    comic.lastBubbleIndex = lastBubbleIndex;
    comic.updatedAt = Date.now();
    await db.put('comics', comic);
  }
}

export async function updateComicDirection(
  comicId: string,
  readingDirection: ReadingDirection
): Promise<void> {
  const db = await getDB();
  const comic = (await db.get('comics', comicId)) as ComicMeta | undefined;
  if (comic) {
    comic.readingDirection = readingDirection;
    comic.updatedAt = Date.now();
    await db.put('comics', comic);
  }
}

export async function clearComicAnalyses(comicId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['comics', 'pages'], 'readwrite');
  const pageStore = tx.objectStore('pages');
  const allPages = (await pageStore
    .index('by-comic')
    .getAll(comicId)) as StoredPageRecord[];

  for (const record of allPages) {
    record.analysis = undefined;
    record.status = 'pending';
    record.errorMessage = undefined;
    await pageStore.put(record);
  }

  const comic = (await tx
    .objectStore('comics')
    .get(comicId)) as ComicMeta | undefined;
  if (comic) {
    comic.analyzedCount = 0;
    comic.rollingContext = {
      previousSummary: '',
      characterGlossary: {},
      tone: comic.rollingContext?.tone || '',
    };
    comic.updatedAt = Date.now();
    await tx.objectStore('comics').put(comic);
  }

  await tx.done;
}

export async function deleteComic(comicId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['comics', 'pages'], 'readwrite');
  await tx.objectStore('comics').delete(comicId);
  const pageStore = tx.objectStore('pages');
  const keys = await pageStore.index('by-comic').getAllKeys(comicId);
  for (const k of keys) {
    await pageStore.delete(k);
  }
  await tx.done;
}

function clampBoxCoord(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1000, Math.round(n)));
}

function normalizeImportedBox(raw: unknown, fallback: Box2D): Box2D {
  if (!Array.isArray(raw) || raw.length < 4) return fallback;
  let ymin = clampBoxCoord(raw[0]);
  let xmin = clampBoxCoord(raw[1]);
  let ymax = clampBoxCoord(raw[2]);
  let xmax = clampBoxCoord(raw[3]);
  if (ymax <= ymin) ymax = Math.min(1000, ymin + 10);
  if (xmax <= xmin) xmax = Math.min(1000, xmin + 10);
  return [ymin, xmin, ymax, xmax];
}

export function buildComixAnalysisExport(params: {
  comicName: string;
  pageCount: number;
  pages: ComicPage[];
}): ComixAnalysisExport {
  const exportedPages: Record<number, PageAnalysis> = {};
  for (const page of params.pages) {
    if (
      page.analysis &&
      Array.isArray(page.analysis.panels) &&
      page.analysis.panels.length > 0
    ) {
      exportedPages[page.index] = page.analysis;
    }
  }
  return {
    format: COMIX_ANALYSIS_FORMAT,
    version: COMIX_EXPORT_VERSION,
    comicName: params.comicName,
    pageCount: params.pageCount,
    exportedAt: new Date().toISOString(),
    pages: exportedPages,
  };
}

export function normalizeImportedPageAnalysis(
  rawPage: unknown,
  readingDirection: ReadingDirection = 'ltr'
): PageAnalysis | null {
  if (!rawPage || typeof rawPage !== 'object') return null;
  const obj = rawPage as Record<string, unknown>;

  const rawPanels = Array.isArray(obj.panels) ? obj.panels : [];
  const rawTextBoxes = Array.isArray(obj.text_boxes) ? obj.text_boxes : [];
  const isSplashFlag = Boolean(obj.is_splash);

  if (rawPanels.length === 0 && !isSplashFlag) {
    return null;
  }

  const validKinds = new Set<TextBoxKind>(['bubble', 'caption', 'title']);
  const textBoxes: TextBox[] = rawTextBoxes
    .filter((tb): tb is Record<string, unknown> => Boolean(tb && typeof tb === 'object'))
    .map((tb, idx) => ({
      id: String(tb.id || `t${idx + 1}`),
      box_2d: normalizeImportedBox(tb.box_2d, [100, 100, 200, 360]),
      kind: validKinds.has(tb.kind as TextBoxKind)
        ? (tb.kind as TextBoxKind)
        : 'bubble',
      ...(typeof tb.original_text === 'string'
        ? {original_text: tb.original_text}
        : {}),
      ...(typeof tb.russian_text === 'string'
        ? {russian_text: tb.russian_text}
        : {}),
      ...(typeof tb.speaker === 'string' ? {speaker: tb.speaker} : {}),
    }));

  const panels: ComicPanel[] =
    rawPanels.length > 0
      ? rawPanels
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
          .map((p, idx) => ({
            id: String(p.id || `p${idx + 1}`),
            box_2d: normalizeImportedBox(p.box_2d, [0, 0, 1000, 1000]),
            text_ids: Array.isArray(p.text_ids)
              ? p.text_ids.map((id) => String(id))
              : [],
            ...(typeof p.story_beat === 'string' && p.story_beat.trim()
              ? {story_beat: p.story_beat.trim()}
              : {}),
          }))
      : [
          {
            id: 'p1',
            box_2d: [0, 0, 1000, 1000],
            text_ids: textBoxes.map((t) => t.id),
          },
        ];

  if (panels.length === 0) return null;

  const isSplash = panels.length >= 2 ? false : isSplashFlag || panels.length === 1;
  const validLayouts = new Set<LayoutType>([
    'single_standard',
    'spread_left_then_right',
    'spread_across_gutter',
    'complex_custom',
  ]);
  const layoutType = validLayouts.has(obj.layout_type as LayoutType)
    ? (obj.layout_type as LayoutType)
    : undefined;

  const panelIdSet = new Set(panels.map((p) => p.id));
  const rawOrder = Array.isArray(obj.reading_order)
    ? obj.reading_order.map((id) => String(id)).filter((id) => panelIdSet.has(id))
    : [];
  const explicitOrder = Array.from(new Set(rawOrder));

  const candidate: PageAnalysis = {
    is_splash: isSplash,
    ...(layoutType ? {layout_type: layoutType} : {}),
    text_boxes: textBoxes,
    panels,
    ...(explicitOrder.length > 0 ? {reading_order: explicitOrder} : {}),
    ...(typeof obj.order_rationale === 'string' && obj.order_rationale.trim()
      ? {order_rationale: obj.order_rationale.trim()}
      : {}),
    analyzedDirection:
      obj.analyzedDirection === 'rtl' || obj.analyzedDirection === 'ltr'
        ? obj.analyzedDirection
        : readingDirection,
    // Always stamp with CURRENT_ANALYSIS_VERSION after normalizing through panelGeometry.ts
    // so v10 .comix.json files work immediately without triggering AI re-analysis
    analysisVersion: CURRENT_ANALYSIS_VERSION,
    analyzedByModel:
      typeof obj.analyzedByModel === 'string' && obj.analyzedByModel.trim()
        ? obj.analyzedByModel.trim()
        : 'antigravity-comix-json',
    verifiedSplash: panels.length === 1,
    analyzedAt:
      typeof obj.analyzedAt === 'number' && Number.isFinite(obj.analyzedAt)
        ? obj.analyzedAt
        : Date.now(),
  };

  // Normalize through panelGeometry.ts to ensure valid reading order & geometry
  const resolved = resolveTextSafePanels(candidate, 'normal', readingDirection);
  const normalizedOrder = resolved
    .map((r) => r.id)
    .filter((id) => panelIdSet.has(id));

  if (normalizedOrder.length > 0 && !candidate.reading_order) {
    candidate.reading_order = normalizedOrder;
  }

  return candidate;
}

export function parseAndValidateComixJson(
  rawText: string,
  readingDirection: ReadingDirection = 'ltr'
): {
  comicName: string;
  pageCount: number;
  version: number;
  pages: Record<number, PageAnalysis>;
  importedCount: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid JSON file');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid .comix.json structure');
  }

  const root = parsed as Record<string, unknown>;
  if (root.format !== COMIX_ANALYSIS_FORMAT) {
    throw new Error(`Unsupported format: expected "${COMIX_ANALYSIS_FORMAT}"`);
  }

  if (!root.pages || typeof root.pages !== 'object' || Array.isArray(root.pages)) {
    throw new Error('Missing or invalid "pages" map in .comix.json');
  }

  const normalizedPages: Record<number, PageAnalysis> = {};
  let importedCount = 0;

  for (const [key, value] of Object.entries(root.pages as Record<string, unknown>)) {
    const pageIndex = Number(key);
    if (!Number.isInteger(pageIndex) || pageIndex < 0) continue;
    const normalized = normalizeImportedPageAnalysis(value, readingDirection);
    if (normalized) {
      normalizedPages[pageIndex] = normalized;
      importedCount++;
    }
  }

  if (importedCount === 0) {
    throw new Error('No valid page analyses found in .comix.json');
  }

  return {
    comicName: typeof root.comicName === 'string' ? root.comicName : 'Comic',
    pageCount:
      typeof root.pageCount === 'number' && Number.isFinite(root.pageCount)
        ? root.pageCount
        : importedCount,
    version:
      typeof root.version === 'number' && Number.isFinite(root.version)
        ? root.version
        : COMIX_EXPORT_VERSION,
    pages: normalizedPages,
    importedCount,
  };
}

export async function saveBatchPageAnalyses(
  comicId: string,
  analyses: Record<number, PageAnalysis>
): Promise<number> {
  const db = await getDB();
  const tx = db.transaction(['comics', 'pages'], 'readwrite');
  const pageStore = tx.objectStore('pages');
  let updatedCount = 0;

  for (const [idxStr, analysis] of Object.entries(analyses)) {
    const pageIndex = Number(idxStr);
    if (!Number.isInteger(pageIndex) || pageIndex < 0) continue;
    const pageKey = buildPageKey(comicId, pageIndex);
    const pageRecord = (await pageStore.get(pageKey)) as
      | StoredPageRecord
      | undefined;
    if (pageRecord) {
      pageRecord.analysis = analysis;
      pageRecord.status = 'done';
      pageRecord.errorMessage = undefined;
      await pageStore.put(pageRecord);
      updatedCount++;
    }
  }

  const comic = (await tx.objectStore('comics').get(comicId)) as
    | ComicMeta
    | undefined;
  if (comic) {
    const allPages = (await pageStore
      .index('by-comic')
      .getAll(comicId)) as StoredPageRecord[];
    comic.analyzedCount = allPages.filter((p) => Boolean(p.analysis)).length;
    comic.updatedAt = Date.now();
    await tx.objectStore('comics').put(comic);
  }

  await tx.done;
  return updatedCount;
}
