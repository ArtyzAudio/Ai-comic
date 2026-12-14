import {openDB, type IDBPDatabase} from 'idb';
import type {
  ComicMeta,
  ComicPage,
  PageAnalysis,
  ReadingDirection,
  RollingStoryContext,
} from '../types/comic';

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
